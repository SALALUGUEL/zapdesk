// ---------------------------------------------------------------------------
// Contabilidade gerencial (Missão M15).
//  PLANO DE CONTAS: um plano por empresa do sistema, usado por todas as empresas do grupo (CNPJs); cada
//    lançamento leva o CNPJ (legal_entities), e balancete, DRE, razão, fechamento e exportação são por CNPJ.
//    Código hierárquico (1, 1.1, 1.1.01...), tipo (ativo, passivo, PL, receita, custo, despesa), natureza
//    (devedora/credora), analítica (recebe lançamento) ou sintética (só soma), ativa/inativa. Nada é apagado:
//    conta que não serve mais é desativada. Há um PLANO SUGERIDO para locadora de veículos, que só entra quando
//    uma pessoa clica (nunca automático) e deve ser revisado com o contador. Importação/exportação CSV.
//  LANÇAMENTOS: partidas dobradas (soma dos débitos = soma dos créditos, sempre conferida), data, CNPJ,
//    histórico, documento, origem (manual, financeiro, caixa, faturamento, estorno). rascunho → lançado.
//    Lançado NÃO se altera nem se apaga: corrige-se com ESTORNO (lançamento inverso, ligado ao original).
//  GERAÇÃO ASSISTIDA: regras de "de-para" (categoria do caixa, conta bancária, tipo/origem da cobrança do
//    Financeiro, fatura) apontam para contas. "Gerar do Financeiro" cria RASCUNHOS para o período a partir de
//    faturas (M06), cobranças/pagamentos (Financeiro), baixas sem conta e movimentações de caixa (M08) ainda
//    não contabilizadas (idempotente: source_key única, nunca duplica). Uma PESSOA revisa e lança (um a um
//    ou em lote). Nada é lançado automaticamente.
//  FECHAMENTO: mês fechado por CNPJ não aceita lançar, estornar nem gerar rascunho com data nele. Reabrir só
//    o administrador, com motivo (fica no histórico e na auditoria).
//  RELATÓRIOS: balancete de verificação (saldo anterior, débitos, créditos, saldo atual; sintéticas somadas),
//    DRE gerencial e razão por conta; tela, impressão (HTML), CSV e XLSX. Exportação genérica ao contador
//    (lançamentos + plano, CSV/XLSX, layout em docs/CONTABILIDADE.md).
//  NÃO substitui o contador e NÃO transmite nada (sem SPED, ECD, ECF). PERMISSÕES contabil.ver,
//    contabil.lancar e contabil.fechar só de pessoas (HUMAN_ONLY): o Lion não vê nem lança.
// Documentação: docs/CONTABILIDADE.md
// ---------------------------------------------------------------------------
import express from 'express';
import { db } from './db.js';
import { migration } from './core/migrate.js';
import { audit, companyOf } from './core/tenancy.js';
import { isoDate, fmtDoc, ValidationError } from './core/validate.js';
import { PermissionError, requirePerm, can } from './core/permissions.js';
import { writeXlsx } from './core/xlsx.js';
import { parseCents } from './caixa.js';       // fin_accounts, fin_movements, fin_categories (046)
import './financeiro.js';                       // fin_entries
import './faturamento.js';                      // invoices (043)
import './empresas.js';                         // legal_entities (042)

migration('052_contabilidade', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS acc_accounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    code TEXT NOT NULL,                         -- 1, 1.1, 1.1.01 ... (não muda depois de criado)
    name TEXT NOT NULL,
    parent_id INTEGER REFERENCES acc_accounts(id),
    type TEXT NOT NULL,                         -- ativo | passivo | pl | receita | custo | despesa
    nature TEXT NOT NULL,                       -- devedora | credora
    analytic INTEGER NOT NULL DEFAULT 1,        -- 1 analítica (recebe lançamento) | 0 sintética (só soma)
    active INTEGER NOT NULL DEFAULT 1,
    referential_code TEXT,                      -- código da conta no plano do contador (de-para da exportação)
    notes TEXT,
    suggested INTEGER NOT NULL DEFAULT 0,       -- veio do plano sugerido
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    UNIQUE (company_id, code)
  );
  CREATE TABLE IF NOT EXISTS acc_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    entity_id INTEGER NOT NULL,                 -- CNPJ do grupo (legal_entities)
    number INTEGER NOT NULL,                    -- sequência por empresa (LC-000001)
    date TEXT NOT NULL,
    history TEXT NOT NULL,
    doc_ref TEXT,
    origin TEXT NOT NULL DEFAULT 'manual',      -- manual | financeiro | caixa | faturamento | estorno
    source_type TEXT, source_id INTEGER,        -- registro de origem (fatura, fin_lancamento, fin_baixa, caixa_mov)
    source_key TEXT,                            -- 'tipo:id' enquanto a origem está contabilizada (única)
    status TEXT NOT NULL DEFAULT 'rascunho',    -- rascunho | lancado | descartado
    total_cents INTEGER NOT NULL DEFAULT 0,
    posted_at INTEGER, posted_by INTEGER,
    reversal_of INTEGER,                        -- este é o estorno do lançamento X
    reversed_by_entry INTEGER, reversed_at INTEGER, reversed_by INTEGER, reversal_reason TEXT,
    discarded_at INTEGER, discarded_by INTEGER, discard_reason TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    UNIQUE (company_id, number)
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_acc_entries_source ON acc_entries(company_id, source_key) WHERE source_key IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_acc_entries_date ON acc_entries(company_id, entity_id, status, date);
  CREATE TABLE IF NOT EXISTS acc_lines (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    entry_id INTEGER NOT NULL REFERENCES acc_entries(id),
    position INTEGER NOT NULL,
    account_id INTEGER NOT NULL REFERENCES acc_accounts(id),
    debit_cents INTEGER NOT NULL DEFAULT 0,
    credit_cents INTEGER NOT NULL DEFAULT 0,
    memo TEXT,
    removed_at INTEGER                          -- linha trocada na edição de um RASCUNHO (fica guardada)
  );
  CREATE INDEX IF NOT EXISTS idx_acc_lines_entry ON acc_lines(entry_id);
  CREATE INDEX IF NOT EXISTS idx_acc_lines_account ON acc_lines(account_id);
  CREATE TABLE IF NOT EXISTS acc_mappings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    key TEXT NOT NULL,                          -- clientes | fornecedores | ... | cat:ID | conta:ID | fin:audiencia:origem
    account_id INTEGER REFERENCES acc_accounts(id),
    updated_by INTEGER, updated_at INTEGER NOT NULL,
    UNIQUE (company_id, key)
  );
  CREATE TABLE IF NOT EXISTS acc_periods (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    entity_id INTEGER NOT NULL,
    period TEXT NOT NULL,                       -- AAAA-MM
    status TEXT NOT NULL,                       -- fechado | reaberto
    closed_by INTEGER, closed_at INTEGER,
    reopened_by INTEGER, reopened_at INTEGER, reopen_reason TEXT,
    UNIQUE (company_id, entity_id, period)
  );
  CREATE TABLE IF NOT EXISTS acc_period_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    entity_id INTEGER NOT NULL,
    period TEXT NOT NULL,
    action TEXT NOT NULL,                       -- fechado | reaberto
    reason TEXT,
    user_id INTEGER, at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_acc_period_log ON acc_period_log(company_id, entity_id, period);`);
});

// ========================================================================== CONSTANTES
export const TYPES = { ativo: 'Ativo', passivo: 'Passivo', pl: 'Patrimônio líquido', receita: 'Receita', custo: 'Custo', despesa: 'Despesa' };
export const NATURES = { devedora: 'Devedora', credora: 'Credora' };
export const DEFAULT_NATURE = { ativo: 'devedora', custo: 'devedora', despesa: 'devedora', passivo: 'credora', pl: 'credora', receita: 'credora' };
export const ORIGINS = { manual: 'Manual', financeiro: 'Financeiro', caixa: 'Caixa', faturamento: 'Faturamento', estorno: 'Estorno' };
export const STATUS = { rascunho: 'Rascunho', lancado: 'Lançado', descartado: 'Descartado' };
export const SOURCE_TYPES = {
  fatura: 'Fatura emitida (M06)', fin_lancamento: 'Cobrança/pagamento do Financeiro', fin_baixa: 'Baixa sem conta bancária', caixa_mov: 'Movimentação de caixa (M08)',
};
const SOURCE_ORIGIN = { fatura: 'faturamento', fin_lancamento: 'financeiro', fin_baixa: 'financeiro', caixa_mov: 'caixa' };
/** Regras fixas do de-para (as outras são por categoria, por conta bancária e por origem da cobrança). */
export const MAP_KEYS = {
  clientes: 'Clientes a receber (contrapartida das faturas e cobranças)',
  fornecedores: 'Fornecedores a pagar (contrapartida dos pagamentos)',
  fatura_receita: 'Receita das faturas emitidas',
  receita_padrao: 'Receita quando a cobrança/categoria não tem regra',
  despesa_padrao: 'Despesa quando o pagamento/categoria não tem regra',
  banco_padrao: 'Conta bancária sem regra própria',
  caixa_padrao: 'Caixa (dinheiro) sem regra própria',
  transferencias: 'Transferências entre contas (transitória)',
  baixa_sem_conta: 'Baixa dada no Financeiro sem escolher a conta',
};
/** Origens conhecidas das cobranças/pagamentos (fin_entries.source). */
export const FIN_SOURCES = { manual: 'Manual', planilha: 'Planilha importada', manutencao: 'Manutenção (OS)', seguro: 'Seguro (apólice)', sinistro: 'Sinistro', compras: 'Compras', juridico: 'Jurídico' };

/** PLANO SUGERIDO para locadora de veículos — SUGESTÃO para revisar com o contador; não é o plano oficial. */
export const SUGGESTED_PLAN = [
  ['1', 'ATIVO', 'ativo', 0], ['1.1', 'Ativo circulante', 'ativo', 0], ['1.1.1', 'Disponível', 'ativo', 0],
  ['1.1.1.01', 'Caixa', 'ativo', 1], ['1.1.1.02', 'Bancos conta movimento', 'ativo', 1], ['1.1.1.03', 'Aplicações financeiras de liquidez imediata', 'ativo', 1],
  ['1.1.1.09', 'Transferências entre contas (transitória)', 'ativo', 1],
  ['1.1.2', 'Créditos', 'ativo', 0], ['1.1.2.01', 'Clientes — locações a receber', 'ativo', 1], ['1.1.2.02', 'Clientes — multas, avarias e franquias a receber', 'ativo', 1],
  ['1.1.2.03', 'Indenizações de seguradoras a receber', 'ativo', 1], ['1.1.2.04', 'Adiantamentos a fornecedores', 'ativo', 1],
  ['1.1.3', 'Tributos a recuperar', 'ativo', 0], ['1.1.3.01', 'Tributos a recuperar', 'ativo', 1],
  ['1.1.4', 'Estoques', 'ativo', 0], ['1.1.4.01', 'Peças, pneus e materiais', 'ativo', 1],
  ['1.1.5', 'Despesas antecipadas', 'ativo', 0], ['1.1.5.01', 'Seguros e IPVA a apropriar', 'ativo', 1],
  ['1.2', 'Ativo não circulante', 'ativo', 0], ['1.2.1', 'Realizável a longo prazo', 'ativo', 0], ['1.2.1.01', 'Depósitos judiciais', 'ativo', 1],
  ['1.2.2', 'Imobilizado', 'ativo', 0], ['1.2.2.01', 'Veículos da frota de locação', 'ativo', 1], ['1.2.2.02', 'Móveis, equipamentos e informática', 'ativo', 1],
  ['1.2.2.91', '(−) Depreciação acumulada — veículos', 'ativo', 1, 'credora'], ['1.2.2.92', '(−) Depreciação acumulada — outros bens', 'ativo', 1, 'credora'],
  ['2', 'PASSIVO E PATRIMÔNIO LÍQUIDO', 'passivo', 0], ['2.1', 'Passivo circulante', 'passivo', 0],
  ['2.1.1', 'Fornecedores', 'passivo', 0], ['2.1.1.01', 'Fornecedores a pagar', 'passivo', 1],
  ['2.1.2', 'Obrigações trabalhistas', 'passivo', 0], ['2.1.2.01', 'Salários a pagar', 'passivo', 1], ['2.1.2.02', 'Encargos sociais a recolher (INSS/FGTS)', 'passivo', 1],
  ['2.1.3', 'Obrigações tributárias', 'passivo', 0], ['2.1.3.01', 'Tributos a recolher', 'passivo', 1],
  ['2.1.4', 'Empréstimos e financiamentos', 'passivo', 0], ['2.1.4.01', 'Financiamento de veículos (curto prazo)', 'passivo', 1],
  ['2.1.5', 'Outras obrigações', 'passivo', 0], ['2.1.5.01', 'Cauções de clientes', 'passivo', 1], ['2.1.5.02', 'Adiantamentos de clientes', 'passivo', 1],
  ['2.2', 'Passivo não circulante', 'passivo', 0], ['2.2.1', 'Exigível a longo prazo', 'passivo', 0],
  ['2.2.1.01', 'Financiamento de veículos (longo prazo)', 'passivo', 1], ['2.2.1.02', 'Provisão para contingências', 'passivo', 1],
  ['2.3', 'Patrimônio líquido', 'pl', 0], ['2.3.1', 'Capital social', 'pl', 0], ['2.3.1.01', 'Capital social subscrito', 'pl', 1],
  ['2.3.2', 'Lucros ou prejuízos', 'pl', 0], ['2.3.2.01', 'Lucros ou prejuízos acumulados', 'pl', 1],
  ['3', 'RECEITAS', 'receita', 0], ['3.1', 'Receita bruta', 'receita', 0], ['3.1.01', 'Locação de veículos', 'receita', 1],
  ['3.1.02', 'Franquias, avarias e taxas', 'receita', 1], ['3.1.03', 'Multas repassadas a clientes', 'receita', 1], ['3.1.04', 'Venda de veículos', 'receita', 1],
  ['3.2', '(−) Deduções da receita', 'receita', 0, 'devedora'], ['3.2.01', 'Impostos sobre o faturamento', 'receita', 1, 'devedora'], ['3.2.02', 'Cancelamentos e descontos', 'receita', 1, 'devedora'],
  ['3.3', 'Outras receitas', 'receita', 0], ['3.3.01', 'Receitas financeiras', 'receita', 1], ['3.3.02', 'Outras receitas operacionais', 'receita', 1], ['3.3.03', 'Indenizações de seguro', 'receita', 1],
  ['4', 'CUSTOS', 'custo', 0], ['4.1', 'Custo da locação', 'custo', 0], ['4.1.01', 'Manutenção — peças e pneus', 'custo', 1], ['4.1.02', 'Manutenção — mão de obra', 'custo', 1],
  ['4.1.03', 'Combustível e lavagem', 'custo', 1], ['4.1.04', 'Seguro da frota', 'custo', 1], ['4.1.05', 'IPVA e licenciamento', 'custo', 1], ['4.1.06', 'Depreciação de veículos', 'custo', 1],
  ['4.1.07', 'Sinistros e franquias pagas', 'custo', 1], ['4.1.08', 'Custo dos veículos vendidos', 'custo', 1],
  ['5', 'DESPESAS', 'despesa', 0], ['5.1', 'Despesas administrativas', 'despesa', 0], ['5.1.01', 'Salários e ordenados', 'despesa', 1], ['5.1.02', 'Encargos sociais', 'despesa', 1],
  ['5.1.03', 'Benefícios', 'despesa', 1], ['5.1.04', 'Aluguel e condomínio', 'despesa', 1], ['5.1.05', 'Serviços de terceiros (contabilidade, jurídico)', 'despesa', 1],
  ['5.1.06', 'Multas de trânsito não repassadas', 'despesa', 1], ['5.1.07', 'Despesas judiciais e acordos', 'despesa', 1], ['5.1.09', 'Outras despesas administrativas', 'despesa', 1],
  ['5.2', 'Despesas comerciais', 'despesa', 0], ['5.2.01', 'Marketing e publicidade', 'despesa', 1], ['5.2.02', 'Comissões', 'despesa', 1],
  ['5.3', 'Despesas financeiras', 'despesa', 0], ['5.3.01', 'Juros e encargos de financiamentos', 'despesa', 1], ['5.3.02', 'Tarifas bancárias', 'despesa', 1],
  ['5.4', 'Despesas tributárias', 'despesa', 0], ['5.4.01', 'Impostos e taxas diversos', 'despesa', 1],
  ['5.5', 'Tributos sobre o lucro', 'despesa', 0], ['5.5.01', 'IRPJ e CSLL', 'despesa', 1],
];
/** De-para sugerido junto com o plano (só preenche regra vazia). */
const SUGGESTED_MAP = {
  clientes: '1.1.2.01', fornecedores: '2.1.1.01', fatura_receita: '3.1.01', receita_padrao: '3.3.02', despesa_padrao: '5.1.09',
  banco_padrao: '1.1.1.02', caixa_padrao: '1.1.1.01', transferencias: '1.1.1.09', baixa_sem_conta: '1.1.1.02',
  'fin:fornecedor:manutencao': '4.1.01', 'fin:fornecedor:seguro': '4.1.04', 'fin:fornecedor:juridico': '5.1.07', 'fin:fornecedor:compras': '1.1.4.01',
  'fin:cliente:sinistro': '3.1.02', 'fin:cliente:juridico': '3.3.02',
};
/** Categorias do caixa (plano gerencial inicial do M08, pelo nome) → conta sugerida. */
const SUGGESTED_CATEGORY = {
  'locacao': '3.1.01', 'diarias e mensalidades': '3.1.01', 'franquia e avarias': '3.1.02', 'taxas e adicionais': '3.1.02', 'multas repassadas': '3.1.03',
  'venda de veiculos': '3.1.04', 'rendimentos de aplicacao': '3.3.01', 'outras receitas': '3.3.02',
  'manutencao': '4.1.01', 'pecas': '4.1.01', 'pneus': '4.1.01', 'mao de obra': '4.1.02', 'lavagem': '4.1.03', 'combustivel': '4.1.03', 'seguro': '4.1.04',
  'ipva licenciamento': '4.1.05', 'multas de transito': '5.1.06', 'folha': '5.1.01', 'salarios': '5.1.01', 'encargos': '5.1.02', 'beneficios': '5.1.03',
  'impostos': '5.4.01', 'aluguel': '5.1.04', 'marketing': '5.2.01', 'tarifas bancarias': '5.3.02', 'juros': '5.3.01', 'compra de veiculos': '1.2.2.01',
  'financiamento de veiculos': '2.1.4.01', 'outras despesas': '5.1.09',
};

const now = () => Math.floor(Date.now() / 1000);
/** Data de hoje em Cuiabá (UTC−4), AAAA-MM-DD. */
export const today = (ts = Date.now()) => new Date(ts - 4 * 3600 * 1000).toISOString().slice(0, 10);
const dayOf = (unix) => today(Number(unix) * 1000);
const fail = (code, msg, status = 400) => Object.assign(new ValidationError(code, msg), { status });
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const truthy = (v) => v === true || v === 1 || v === '1' || v === 'true' || v === 'on' || v === 'sim';
const norm = (s) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const brDate = (iso) => (iso ? String(iso).split('-').reverse().join('/') : '');
export const brl = (c) => (Number(c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dec = (c) => (Number(c || 0) / 100).toFixed(2).replace('.', ',');
export const code = (n) => `LC-${String(n).padStart(6, '0')}`;
export const periodOf = (iso) => String(iso).slice(0, 7);
const validPeriod = (p) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(p || ''));
const monthEnd = (p) => { const [y, m] = p.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
const dateOr = (v, label, fallback = null) => { if (v === '' || v == null) return fallback; const x = isoDate(v); if (!x) throw fail('DATA_INVALIDA', `${label}: data inválida`); return x; };
const CODE_RE = /^\d{1,4}(\.\d{1,4}){0,7}$/;
const parentCodeOf = (c) => String(c).split('.').slice(0, -1).join('.');
const codeSort = (a, b) => { const x = a.split('.').map(Number); const y = b.split('.').map(Number); for (let i = 0; i < Math.max(x.length, y.length); i++) { if (x[i] === undefined) return -1; if (y[i] === undefined) return 1; if (x[i] !== y[i]) return x[i] - y[i]; } return 0; };

// ========================================================================== QUEM PODE
function human(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Somente funcionários acessam a Contabilidade. O Lion não vê nem lança.');
  return actor.user;
}
function viewer(actor) {
  const u = human(actor);
  if (!['contabil.ver', 'contabil.lancar', 'contabil.fechar'].some((p) => can(actor, p))) throw new PermissionError('Sem permissão: ver a Contabilidade');
  return u;
}
function launcher(actor) {
  const u = human(actor);
  requirePerm(actor, 'contabil.lancar', 'Sem permissão: criar, gerar, lançar e estornar lançamentos contábeis e mexer no plano de contas (precisa de "Contabilidade: lançar")');
  return u;
}
function closer(actor) {
  const u = human(actor);
  requirePerm(actor, 'contabil.fechar', 'Sem permissão: fechar o mês contábil (precisa de "Contabilidade: fechar")');
  return u;
}
const isAdmin = (u) => u?.role === 'admin' || !!u?.is_superadmin;
const who = (u) => ({ type: 'user', id: u.id });

// ========================================================================== EMPRESAS (CNPJ)
function entityRow(cid, id, { required = true } = {}) {
  if (id === '' || id == null) {
    const d = db.prepare('SELECT * FROM legal_entities WHERE company_id = ? AND is_default = 1').get(cid);
    if (!d && required) throw fail('SEM_EMPRESA', 'Cadastre a empresa do grupo (CNPJ) em Ajustes › 🏢 Empresas e unidades');
    return d || null;
  }
  const e = db.prepare('SELECT * FROM legal_entities WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!e) throw fail('EMPRESA_INVALIDA', 'Empresa do grupo não encontrada');
  return e;
}
const entityName = (e) => (e ? `${e.fantasia || e.razao} · ${fmtDoc(e.cnpj)}` : '');
const defaultEntityId = (cid) => db.prepare('SELECT id FROM legal_entities WHERE company_id = ? AND is_default = 1').pluck().get(cid) || null;

// ========================================================================== PLANO DE CONTAS
function accountRow(cid, id) {
  const a = db.prepare('SELECT * FROM acc_accounts WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!a) throw fail('CONTA_NAO_ENCONTRADA', 'Conta contábil não encontrada', 404);
  return a;
}
const accountByCode = (cid, c) => db.prepare('SELECT * FROM acc_accounts WHERE company_id = ? AND code = ?').get(cid, String(c || '').trim()) || null;
const hasLines = (accountId) => !!db.prepare('SELECT 1 FROM acc_lines WHERE account_id = ? AND removed_at IS NULL LIMIT 1').get(accountId);
const shapeAccount = (a) => ({
  ...a, level: a.code.split('.').length, type_label: TYPES[a.type] || a.type, nature_label: NATURES[a.nature] || a.nature,
  kind_label: a.analytic ? 'Analítica' : 'Sintética', label: `${a.code} ${a.name}`,
});

export function listAccounts(cid, actor, { all = '' } = {}) {
  viewer(actor);
  const rows = db.prepare(`SELECT a.*, (SELECT COUNT(*) FROM acc_lines l WHERE l.account_id = a.id AND l.removed_at IS NULL) AS lines
    FROM acc_accounts a WHERE a.company_id = ? ${truthy(all) ? '' : 'AND a.active = 1'}`).all(cid);
  return rows.sort((a, b) => codeSort(a.code, b.code)).map(shapeAccount);
}

function cleanAccount(cid, b, cur = null) {
  const v = {};
  if (!cur) {
    const c = String(b.code ?? '').trim();
    if (!CODE_RE.test(c)) throw fail('CODIGO_INVALIDO', 'Código inválido: use números separados por ponto (ex.: 1, 1.1, 1.1.01)');
    if (accountByCode(cid, c)) throw fail('CODIGO_REPETIDO', `Já existe a conta ${c}`);
    v.code = c;
    const pc = parentCodeOf(c);
    if (pc) {
      const p = accountByCode(cid, pc);
      if (!p) throw fail('SEM_CONTA_MAE', `Crie antes a conta-mãe ${pc} (sintética)`);
      if (p.analytic) throw fail('MAE_ANALITICA', `A conta-mãe ${pc} é analítica: torne-a sintética (se não tiver lançamentos) antes de criar subcontas`);
      v.parent_id = p.id;
      if (b.type === undefined || b.type === '') b = { ...b, type: p.type };
    } else v.parent_id = null;
  }
  if (!cur || b.name !== undefined) { const n = txt(b.name, 120); if (!n || n.length < 2) throw fail('SEM_NOME', 'Informe o nome da conta'); v.name = n; }
  if (!cur || b.type !== undefined) { if (!TYPES[b.type]) throw fail('TIPO_INVALIDO', 'Escolha o tipo: ativo, passivo, PL, receita, custo ou despesa'); v.type = b.type; }
  if (!cur || b.nature !== undefined) {
    const n = b.nature || DEFAULT_NATURE[v.type || cur?.type];
    if (!NATURES[n]) throw fail('NATUREZA_INVALIDA', 'Natureza: devedora ou credora');
    v.nature = n;
  }
  if (!cur || b.analytic !== undefined) v.analytic = b.analytic === undefined || b.analytic === '' ? 1 : truthy(b.analytic) || b.analytic === 'analitica' ? 1 : 0;
  if (b.active !== undefined) v.active = truthy(b.active) ? 1 : 0;
  if (b.referential_code !== undefined) v.referential_code = txt(b.referential_code, 40);
  if (b.notes !== undefined) v.notes = txt(b.notes, 500);
  if (cur && v.analytic !== undefined && v.analytic !== cur.analytic) {
    if (!v.analytic && hasLines(cur.id)) throw fail('TEM_LANCAMENTOS', 'Esta conta já tem lançamentos: não pode virar sintética');
    if (!v.analytic && db.prepare('SELECT 1 FROM acc_mappings WHERE company_id = ? AND account_id = ?').get(cid, cur.id)) throw fail('TEM_DE_PARA', 'Esta conta está no de-para: troque a regra antes de torná-la sintética');
    if (v.analytic && db.prepare('SELECT 1 FROM acc_accounts WHERE parent_id = ?').get(cur.id)) throw fail('TEM_SUBCONTAS', 'Conta com subcontas é sintética');
  }
  return v;
}

export function createAccount(cid, actor, b = {}) {
  const u = launcher(actor);
  const v = cleanAccount(cid, b);
  const t = now();
  const id = Number(db.prepare(`INSERT INTO acc_accounts (company_id, code, name, parent_id, type, nature, analytic, active, referential_code, notes, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`).run(cid, v.code, v.name, v.parent_id, v.type, v.nature, v.analytic, v.referential_code ?? null, v.notes ?? null, u.id, t, t).lastInsertRowid);
  audit(cid, who(u), 'contabil.conta_criada', 'acc_account', id, { codigo: v.code });
  return shapeAccount(accountRow(cid, id));
}

/** Altera nome, tipo, natureza, analítica/sintética, ativa, código referencial e observação. O código não muda. */
export function updateAccount(cid, actor, id, b = {}) {
  const u = launcher(actor);
  const cur = accountRow(cid, id);
  if (b.code !== undefined && String(b.code).trim() !== cur.code) throw fail('CODIGO_FIXO', 'O código não muda: crie a conta nova e desative esta (o histórico fica)');
  const v = cleanAccount(cid, b, cur);
  const keys = Object.keys(v).filter((k) => v[k] !== cur[k]);
  if (keys.length) {
    db.prepare(`UPDATE acc_accounts SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...keys.map((k) => v[k]), now(), cur.id);
    audit(cid, who(u), 'contabil.conta_alterada', 'acc_account', cur.id, { codigo: cur.code, campos: keys });
  }
  return shapeAccount(accountRow(cid, cur.id));
}

function insertAccountRaw(cid, uid, { code: c, name, type, nature, analytic, referential_code = null, suggested = 0 }) {
  const pc = parentCodeOf(c);
  const parent = pc ? accountByCode(cid, pc) : null;
  if (pc && !parent) throw fail('SEM_CONTA_MAE', `Conta ${c}: falta a conta-mãe ${pc}`);
  if (parent?.analytic) throw fail('MAE_ANALITICA', `Conta ${c}: a conta-mãe ${pc} é analítica`);
  const t = now();
  return Number(db.prepare(`INSERT INTO acc_accounts (company_id, code, name, parent_id, type, nature, analytic, active, referential_code, suggested, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`).run(cid, c, name, parent?.id ?? null, type, nature || DEFAULT_NATURE[type], analytic ? 1 : 0, referential_code, suggested, uid, t, t).lastInsertRowid);
}

/**
 * Carrega o PLANO SUGERIDO (locadora de veículos) — só por clique de uma pessoa. Não mexe em conta que já
 * existe (mesmo código); só cria as que faltam. Também preenche o de-para que estiver vazio.
 */
export function seedSuggested(cid, actor) {
  const u = launcher(actor);
  let created = 0; let existing = 0; let mapped = 0;
  db.transaction(() => {
    for (const [c, name, type, analytic, nature] of SUGGESTED_PLAN) {
      if (accountByCode(cid, c)) { existing++; continue; }
      insertAccountRaw(cid, u.id, { code: c, name, type, nature, analytic, suggested: 1 });
      created++;
    }
    const setIfEmpty = (key, c) => {
      const a = accountByCode(cid, c);
      if (!a || !a.analytic || !a.active) return;
      const cur = db.prepare('SELECT account_id FROM acc_mappings WHERE company_id = ? AND key = ?').get(cid, key);
      if (cur?.account_id) return;
      db.prepare('INSERT INTO acc_mappings (company_id, key, account_id, updated_by, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(company_id, key) DO UPDATE SET account_id = excluded.account_id, updated_by = excluded.updated_by, updated_at = excluded.updated_at')
        .run(cid, key, a.id, u.id, now());
      mapped++;
    };
    for (const [k, c] of Object.entries(SUGGESTED_MAP)) if (c) setIfEmpty(k, c);
    for (const cat of db.prepare('SELECT id, name FROM fin_categories WHERE company_id = ?').all(cid)) {
      const c = SUGGESTED_CATEGORY[norm(cat.name)];
      if (c) setIfEmpty(`cat:${cat.id}`, c);
    }
    audit(cid, who(u), 'contabil.plano_sugerido', 'acc_account', null, { criadas: created, ja_existiam: existing, regras: mapped });
  })();
  return { created, existing, mapped };
}

// ---------- CSV ----------
const SEP = ';';
/** Célula CSV: protege contra fórmula (=, +, -, @ no começo de texto que não é número) e põe aspas quando precisa. */
const csvCell = (v) => {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s) && !/^-?[\d.]+(,\d+)?$/.test(s)) s = `'${s}`;
  return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const toCsv = (rows) => `﻿${rows.map((r) => r.map(csvCell).join(SEP)).join('\r\n')}\r\n`;
/** Lê CSV com ; ou , (detecta pela primeira linha), aspas e quebra de linha dentro de aspas. */
export function parseCsv(text) {
  const s = String(text || '').replace(/^﻿/, '');
  const first = s.split(/\r?\n/, 1)[0] || '';
  const sep = (first.match(/;/g) || []).length >= (first.match(/,/g) || []).length ? ';' : ',';
  const rows = []; let row = []; let cell = ''; let q = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) { if (ch === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; continue; }
    if (ch === '"') q = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && s[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some((c) => c !== ''));
}
export const PLAN_COLUMNS = ['codigo', 'nome', 'tipo', 'natureza', 'analitica', 'ativa', 'codigo_referencial'];

export function planCsv(cid, actor) {
  const u = viewer(actor);
  const rows = listAccounts(cid, actor, { all: '1' });
  audit(cid, who(u), 'contabil.plano_exportado', 'acc_account', null, { contas: rows.length });
  return toCsv([PLAN_COLUMNS, ...rows.map((a) => [a.code, a.name, a.type, a.nature, a.analytic ? 'S' : 'N', a.active ? 'S' : 'N', a.referential_code || ''])]);
}

/**
 * Importa plano de contas (CSV com as colunas de PLAN_COLUMNS). Conta nova é criada; conta que já existe
 * (mesmo código) tem nome, natureza, ativa e código referencial atualizados. Nunca apaga. dry=1 só confere.
 */
export function importPlan(cid, actor, text, { dry = false } = {}) {
  const u = launcher(actor);
  const rows = parseCsv(text);
  if (!rows.length) throw fail('ARQUIVO_VAZIO', 'Arquivo vazio');
  const head = rows[0].map(norm);
  const idx = (n) => head.indexOf(n);
  let data = rows;
  let col = { codigo: 0, nome: 1, tipo: 2, natureza: 3, analitica: 4, ativa: 5, codigo_referencial: 6 };
  if (idx('codigo') >= 0) { col = Object.fromEntries(PLAN_COLUMNS.map((c) => [c, idx(c.replace('_', ' '))])); col.codigo = idx('codigo'); data = rows.slice(1); }
  if (col.nome < 0) throw fail('SEM_COLUNA', 'O arquivo precisa das colunas codigo e nome (ver docs/CONTABILIDADE.md)');
  const typeOf = (v) => { const n = norm(v); if (TYPES[n]) return n; if (n.startsWith('patrimonio')) return 'pl'; return Object.keys(TYPES).find((k) => norm(TYPES[k]) === n) || null; };
  const yes = (v, dflt) => (v === undefined || v === '' ? dflt : ['s', 'sim', '1', 'a', 'analitica', 'true', 'x'].includes(norm(v)));
  const items = data.map((r, i) => ({
    line: i + (data === rows ? 1 : 2), code: (r[col.codigo] || '').trim(), name: txt(r[col.nome], 120), type: col.tipo >= 0 ? typeOf(r[col.tipo]) : null,
    nature: col.natureza >= 0 && r[col.natureza] ? norm(r[col.natureza]) : null, analytic: col.analitica >= 0 ? yes(r[col.analitica], true) : true,
    active: col.ativa >= 0 ? yes(r[col.ativa], true) : true, referential_code: col.codigo_referencial >= 0 ? txt(r[col.codigo_referencial], 40) : null,
  }));
  items.sort((a, b) => { const va = CODE_RE.test(a.code); const vb = CODE_RE.test(b.code); return va && vb ? codeSort(a.code, b.code) : va ? -1 : vb ? 1 : 0; });
  const result = { created: 0, updated: 0, unchanged: 0, errors: [] };
  const run = () => {
    for (const it of items) {
      try {
        if (!CODE_RE.test(it.code)) throw fail('CODIGO_INVALIDO', `código "${it.code}" inválido`);
        if (!it.name) throw fail('SEM_NOME', 'sem nome');
        if (it.nature && !NATURES[it.nature]) throw fail('NATUREZA_INVALIDA', `natureza "${it.nature}" inválida (devedora/credora)`);
        const cur = accountByCode(cid, it.code);
        if (cur) {
          const set = {};
          if (it.name !== cur.name) set.name = it.name;
          if (it.nature && it.nature !== cur.nature) set.nature = it.nature;
          if ((it.active ? 1 : 0) !== cur.active) set.active = it.active ? 1 : 0;
          if (it.referential_code !== null && it.referential_code !== cur.referential_code) set.referential_code = it.referential_code;
          const keys = Object.keys(set);
          if (keys.length) { db.prepare(`UPDATE acc_accounts SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...Object.values(set), now(), cur.id); result.updated++; } else result.unchanged++;
        } else {
          const parent = parentCodeOf(it.code) ? accountByCode(cid, parentCodeOf(it.code)) : null;
          const type = it.type || parent?.type;
          if (!type) throw fail('TIPO_INVALIDO', 'tipo vazio ou inválido (ativo, passivo, pl, receita, custo, despesa)');
          const hasKids = items.some((x) => x.code.startsWith(`${it.code}.`));
          insertAccountRaw(cid, u.id, { code: it.code, name: it.name, type, nature: it.nature, analytic: hasKids ? 0 : it.analytic, referential_code: it.referential_code });
          if (!it.active) db.prepare('UPDATE acc_accounts SET active = 0 WHERE company_id = ? AND code = ?').run(cid, it.code);
          result.created++;
        }
      } catch (err) { result.errors.push({ line: it.line, code: it.code, error: err.message }); }
    }
    if (dry) throw Object.assign(new Error('dry'), { dryRun: true });
  };
  try { db.transaction(run)(); } catch (err) { if (!err.dryRun) throw err; }
  if (!dry) audit(cid, who(u), 'contabil.plano_importado', 'acc_account', null, { criadas: result.created, alteradas: result.updated, erros: result.errors.length });
  return { ...result, dry: !!dry };
}

// ========================================================================== PERÍODOS
export function isClosed(cid, entityId, iso) {
  return !!db.prepare("SELECT 1 FROM acc_periods WHERE company_id = ? AND entity_id = ? AND period = ? AND status = 'fechado'").get(cid, entityId, periodOf(iso));
}
function assertOpen(cid, entityId, iso, what = 'lançar') {
  if (isClosed(cid, entityId, iso)) throw fail('PERIODO_FECHADO', `O mês ${periodOf(iso).split('-').reverse().join('/')} está fechado para este CNPJ: não dá para ${what} com data nele (o administrador pode reabrir, com motivo)`);
}

export function listPeriods(cid, actor, { entity_id = '' } = {}) {
  viewer(actor);
  const e = entityRow(cid, entity_id, { required: false });
  if (!e) return { entity: null, periods: [], log: [], last_closed: null };
  const periods = db.prepare(`SELECT p.*, cu.name AS closed_by_name, ru.name AS reopened_by_name FROM acc_periods p
    LEFT JOIN users cu ON cu.id = p.closed_by LEFT JOIN users ru ON ru.id = p.reopened_by
    WHERE p.company_id = ? AND p.entity_id = ? ORDER BY p.period DESC`).all(cid, e.id);
  const log = db.prepare(`SELECT l.*, u.name AS user_name FROM acc_period_log l LEFT JOIN users u ON u.id = l.user_id
    WHERE l.company_id = ? AND l.entity_id = ? ORDER BY l.id DESC LIMIT 100`).all(cid, e.id);
  const pending = db.prepare(`SELECT substr(date, 1, 7) AS period, COUNT(*) AS n FROM acc_entries WHERE company_id = ? AND entity_id = ? AND status = 'rascunho' GROUP BY 1 ORDER BY 1`).all(cid, e.id);
  return { entity: { id: e.id, name: entityName(e) }, periods, log, pending, last_closed: periods.find((p) => p.status === 'fechado')?.period || null };
}

/** Fecha o mês (AAAA-MM) de um CNPJ. Recusa se houver rascunhos com data no mês (lance ou descarte antes). */
export function closePeriod(cid, actor, b = {}) {
  const u = closer(actor);
  const e = entityRow(cid, b.entity_id);
  const p = String(b.period || '');
  if (!validPeriod(p)) throw fail('PERIODO_INVALIDO', 'Informe o mês (AAAA-MM)');
  if (p > periodOf(today())) throw fail('PERIODO_FUTURO', 'Não dá para fechar um mês que ainda não começou');
  const cur = db.prepare('SELECT * FROM acc_periods WHERE company_id = ? AND entity_id = ? AND period = ?').get(cid, e.id, p);
  if (cur?.status === 'fechado') throw fail('JA_FECHADO', 'Este mês já está fechado');
  const drafts = db.prepare("SELECT COUNT(*) FROM acc_entries WHERE company_id = ? AND entity_id = ? AND status = 'rascunho' AND substr(date, 1, 7) = ?").pluck().get(cid, e.id, p);
  if (drafts) throw fail('RASCUNHOS_PENDENTES', `Há ${drafts} rascunho(s) com data neste mês: lance ou descarte antes de fechar`);
  const t = now();
  db.transaction(() => {
    if (cur) db.prepare("UPDATE acc_periods SET status = 'fechado', closed_by = ?, closed_at = ? WHERE id = ?").run(u.id, t, cur.id);
    else db.prepare("INSERT INTO acc_periods (company_id, entity_id, period, status, closed_by, closed_at) VALUES (?, ?, ?, 'fechado', ?, ?)").run(cid, e.id, p, u.id, t);
    db.prepare("INSERT INTO acc_period_log (company_id, entity_id, period, action, reason, user_id, at) VALUES (?, ?, ?, 'fechado', ?, ?, ?)").run(cid, e.id, p, txt(b.note, 300), u.id, t);
    audit(cid, who(u), 'contabil.mes_fechado', 'legal_entity', e.id, { periodo: p });
  })();
  return listPeriods(cid, actor, { entity_id: e.id });
}

/** Reabre um mês fechado: SÓ o administrador, com motivo (fica no histórico e na auditoria). */
export function reopenPeriod(cid, actor, b = {}) {
  const u = human(actor);
  if (!isAdmin(u)) throw new PermissionError('Só o administrador reabre um mês contábil fechado');
  const e = entityRow(cid, b.entity_id);
  const p = String(b.period || '');
  const cur = db.prepare("SELECT * FROM acc_periods WHERE company_id = ? AND entity_id = ? AND period = ? AND status = 'fechado'").get(cid, e.id, p);
  if (!cur) throw fail('NAO_FECHADO', 'Este mês não está fechado');
  const reason = txt(b.reason, 500);
  if (!reason || reason.length < 10) throw fail('MOTIVO', 'Explique o motivo da reabertura (mínimo 10 letras): fica registrado');
  const t = now();
  db.transaction(() => {
    db.prepare("UPDATE acc_periods SET status = 'reaberto', reopened_by = ?, reopened_at = ?, reopen_reason = ? WHERE id = ?").run(u.id, t, reason, cur.id);
    db.prepare("INSERT INTO acc_period_log (company_id, entity_id, period, action, reason, user_id, at) VALUES (?, ?, ?, 'reaberto', ?, ?, ?)").run(cid, e.id, p, reason, u.id, t);
    audit(cid, who(u), 'contabil.mes_reaberto', 'legal_entity', e.id, { periodo: p, motivo: reason });
  })();
  return listPeriods(cid, actor, { entity_id: e.id });
}

// ========================================================================== LANÇAMENTOS
function entryRow(cid, id) {
  const e = db.prepare('SELECT * FROM acc_entries WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!e) throw fail('NAO_ENCONTRADO', 'Lançamento não encontrado', 404);
  return e;
}
const linesOf = (entryId) => db.prepare(`SELECT l.*, a.code AS account_code, a.name AS account_name FROM acc_lines l JOIN acc_accounts a ON a.id = l.account_id
  WHERE l.entry_id = ? AND l.removed_at IS NULL ORDER BY l.position, l.id`).all(entryId);
function shapeEntry(cid, e, withLines = true) {
  const ent = db.prepare('SELECT razao, fantasia, cnpj FROM legal_entities WHERE id = ?').get(e.entity_id);
  return {
    ...e, code: code(e.number), status_label: STATUS[e.status] || e.status, origin_label: ORIGINS[e.origin] || e.origin,
    source_label: e.source_type ? `${SOURCE_TYPES[e.source_type] || e.source_type} #${e.source_id}` : null,
    entity_name: ent ? entityName(ent) : null, closed: isClosed(cid, e.entity_id, e.date),
    ...(withLines ? { lines: linesOf(e.id) } : {}),
  };
}

/** Confere as partidas: ≥ 2 linhas, cada uma só débito ou só crédito, contas analíticas ativas, débitos = créditos. */
function cleanLines(cid, list) {
  if (!Array.isArray(list)) throw fail('SEM_PARTIDAS', 'Informe as partidas (débitos e créditos)');
  const out = [];
  for (const [i, raw] of list.entries()) {
    const l = raw || {};
    const empty = !l.account_id && !l.account_code && !l.debit && !l.credit && !l.debit_cents && !l.credit_cents;
    if (empty) continue;
    const acc = l.account_id ? accountRow(cid, l.account_id) : accountByCode(cid, l.account_code);
    if (!acc) throw fail('CONTA_NAO_ENCONTRADA', `Linha ${i + 1}: conta não encontrada`);
    if (!acc.analytic) throw fail('CONTA_SINTETICA', `Linha ${i + 1}: a conta ${acc.code} é sintética (só soma); escolha uma analítica`);
    if (!acc.active) throw fail('CONTA_INATIVA', `Linha ${i + 1}: a conta ${acc.code} está inativa`);
    const d = Number.isInteger(l.debit_cents) ? l.debit_cents : parseCents(l.debit, { label: `Linha ${i + 1}: débito` }) || 0;
    const c = Number.isInteger(l.credit_cents) ? l.credit_cents : parseCents(l.credit, { label: `Linha ${i + 1}: crédito` }) || 0;
    if (d < 0 || c < 0) throw fail('VALOR_INVALIDO', `Linha ${i + 1}: valor inválido`);
    if ((d > 0) === (c > 0)) throw fail('LINHA_INVALIDA', `Linha ${i + 1}: informe débito OU crédito (um dos dois, maior que zero)`);
    out.push({ account_id: acc.id, debit_cents: d, credit_cents: c, memo: txt(l.memo, 200) });
  }
  if (out.length < 2) throw fail('SEM_PARTIDAS', 'Um lançamento precisa de pelo menos duas partidas (um débito e um crédito)');
  const deb = out.reduce((s, l) => s + l.debit_cents, 0);
  const cre = out.reduce((s, l) => s + l.credit_cents, 0);
  if (deb !== cre) throw fail('NAO_BALANCEADO', `Débitos (${brl(deb)}) diferentes dos créditos (${brl(cre)}): em partidas dobradas as somas precisam ser iguais`);
  return { lines: out, total: deb };
}

function insertEntry(cid, uid, { entity_id, date, history, doc_ref = null, origin = 'manual', source_type = null, source_id = null, lines, total, status = 'rascunho', reversal_of = null }) {
  const t = now();
  const number = (db.prepare('SELECT MAX(number) FROM acc_entries WHERE company_id = ?').pluck().get(cid) || 0) + 1;
  const id = Number(db.prepare(`INSERT INTO acc_entries (company_id, entity_id, number, date, history, doc_ref, origin, source_type, source_id, source_key, status, total_cents, posted_at, posted_by, reversal_of, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(cid, entity_id, number, date, history, doc_ref, origin, source_type, source_id, source_type ? `${source_type}:${source_id}` : null,
    status, total, status === 'lancado' ? t : null, status === 'lancado' ? uid : null, reversal_of, uid, t, t).lastInsertRowid);
  const ins = db.prepare('INSERT INTO acc_lines (company_id, entry_id, position, account_id, debit_cents, credit_cents, memo) VALUES (?, ?, ?, ?, ?, ?, ?)');
  lines.forEach((l, i) => ins.run(cid, id, i + 1, l.account_id, l.debit_cents, l.credit_cents, l.memo ?? null));
  return id;
}

export function listEntries(cid, actor, { from = '', to = '', entity_id = '', status = '', origin = '', q = '', account_id = '' } = {}) {
  viewer(actor);
  const where = ['e.company_id = ?']; const args = [cid];
  const f = isoDate(from); const t = isoDate(to);
  if (f) { where.push('e.date >= ?'); args.push(f); }
  if (t) { where.push('e.date <= ?'); args.push(t); }
  if (entity_id) { where.push('e.entity_id = ?'); args.push(Number(entity_id)); }
  if (status === 'abertos' || !status) where.push("e.status IN ('rascunho','lancado')");
  else if (STATUS[status]) { where.push('e.status = ?'); args.push(status); }
  if (ORIGINS[origin]) { where.push('e.origin = ?'); args.push(origin); }
  const s = txt(q, 80);
  if (s) { where.push('(e.history LIKE ? OR e.doc_ref LIKE ? OR CAST(e.number AS TEXT) = ?)'); args.push(`%${s}%`, `%${s}%`, s.replace(/\D/g, '').replace(/^0+/, '')); }
  if (account_id) { where.push('EXISTS (SELECT 1 FROM acc_lines l WHERE l.entry_id = e.id AND l.removed_at IS NULL AND l.account_id = ?)'); args.push(Number(account_id)); }
  const rows = db.prepare(`SELECT e.* FROM acc_entries e WHERE ${where.join(' AND ')} ORDER BY e.date DESC, e.number DESC LIMIT 500`).all(...args);
  return rows.map((e) => shapeEntry(cid, e));
}
export function entryDetail(cid, actor, id) { viewer(actor); return shapeEntry(cid, entryRow(cid, id)); }

/** Lançamento manual: nasce rascunho (b.lancar=1 lança na hora). */
export function createEntry(cid, actor, b = {}) {
  const u = launcher(actor);
  const ent = entityRow(cid, b.entity_id);
  const date = dateOr(b.date, 'Data', today());
  const history = txt(b.history, 300);
  if (!history || history.length < 3) throw fail('SEM_HISTORICO', 'Escreva o histórico (o que é o lançamento)');
  const { lines, total } = cleanLines(cid, b.lines);
  assertOpen(cid, ent.id, date);
  const post = truthy(b.lancar);
  let id;
  db.transaction(() => {
    id = insertEntry(cid, u.id, { entity_id: ent.id, date, history, doc_ref: txt(b.doc_ref, 80), origin: 'manual', lines, total, status: post ? 'lancado' : 'rascunho' });
    audit(cid, who(u), post ? 'contabil.lancado' : 'contabil.rascunho_criado', 'acc_entry', id, { total_cents: total, data: date, entity_id: ent.id });
  })();
  return shapeEntry(cid, entryRow(cid, id));
}

/** Edita um RASCUNHO (lançado não se altera: estorne). As partidas trocadas ficam guardadas (removed_at). */
export function updateDraft(cid, actor, id, b = {}) {
  const u = launcher(actor);
  const e = entryRow(cid, id);
  if (e.status !== 'rascunho') throw fail('NAO_EDITAVEL', e.status === 'lancado' ? 'Lançamento já lançado não se altera: faça o estorno e lance de novo' : 'Rascunho descartado: restaure antes de editar');
  const set = {};
  if (b.entity_id !== undefined) set.entity_id = entityRow(cid, b.entity_id).id;
  if (b.date !== undefined) set.date = dateOr(b.date, 'Data', e.date);
  if (b.history !== undefined) { set.history = txt(b.history, 300); if (!set.history || set.history.length < 3) throw fail('SEM_HISTORICO', 'Escreva o histórico'); }
  if (b.doc_ref !== undefined) set.doc_ref = txt(b.doc_ref, 80);
  assertOpen(cid, set.entity_id ?? e.entity_id, set.date ?? e.date);
  const nl = b.lines !== undefined ? cleanLines(cid, b.lines) : null;
  if (nl) set.total_cents = nl.total;
  db.transaction(() => {
    const keys = Object.keys(set);
    if (keys.length) db.prepare(`UPDATE acc_entries SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...Object.values(set), now(), e.id);
    if (nl) {
      db.prepare('UPDATE acc_lines SET removed_at = ? WHERE entry_id = ? AND removed_at IS NULL').run(now(), e.id);
      const ins = db.prepare('INSERT INTO acc_lines (company_id, entry_id, position, account_id, debit_cents, credit_cents, memo) VALUES (?, ?, ?, ?, ?, ?, ?)');
      nl.lines.forEach((l, i) => ins.run(cid, e.id, i + 1, l.account_id, l.debit_cents, l.credit_cents, l.memo ?? null));
    }
    audit(cid, who(u), 'contabil.rascunho_alterado', 'acc_entry', e.id, { campos: [...keys, ...(nl ? ['partidas'] : [])] });
  })();
  return shapeEntry(cid, entryRow(cid, e.id));
}

function postOne(cid, u, e) {
  if (e.status !== 'rascunho') throw fail('NAO_RASCUNHO', e.status === 'lancado' ? `${code(e.number)} já está lançado` : `${code(e.number)} foi descartado`);
  assertOpen(cid, e.entity_id, e.date);
  const lines = linesOf(e.id).map((l) => ({ account_id: l.account_id, debit_cents: l.debit_cents, credit_cents: l.credit_cents, memo: l.memo }));
  const { total } = cleanLines(cid, lines); // confere de novo (conta pode ter sido desativada)
  db.prepare("UPDATE acc_entries SET status = 'lancado', total_cents = ?, posted_at = ?, posted_by = ?, updated_at = ? WHERE id = ? AND status = 'rascunho'").run(total, now(), u.id, now(), e.id);
  audit(cid, who(u), 'contabil.lancado', 'acc_entry', e.id, { total_cents: total, data: e.date, origem: e.origin });
}
/** Lança um rascunho (decisão de uma pessoa). */
export function postEntry(cid, actor, id) {
  const u = launcher(actor);
  const e = entryRow(cid, id);
  db.transaction(() => postOne(cid, u, e))();
  return shapeEntry(cid, entryRow(cid, e.id));
}
/** Lança vários rascunhos (cada um confere sozinho; os que falham ficam rascunho, com o motivo). */
export function postBatch(cid, actor, b = {}) {
  const u = launcher(actor);
  const ids = (Array.isArray(b.ids) ? b.ids : []).map(Number).filter(Boolean).slice(0, 1000);
  if (!ids.length) throw fail('NADA_SELECIONADO', 'Selecione os rascunhos para lançar');
  const posted = []; const errors = [];
  for (const id of ids) {
    try { const e = entryRow(cid, id); db.transaction(() => postOne(cid, u, e))(); posted.push(id); } catch (err) { errors.push({ id, error: err.message }); }
  }
  return { posted: posted.length, errors };
}

/** Descarta um rascunho (fica guardado; a origem continua ligada e não é gerada de novo, a menos que restaure). */
export function discardDraft(cid, actor, id, b = {}) {
  const u = launcher(actor);
  const e = entryRow(cid, id);
  if (e.status !== 'rascunho') throw fail('NAO_RASCUNHO', 'Só rascunho pode ser descartado; lançado se corrige com estorno');
  const reason = txt(b.reason, 300);
  if (!reason || reason.length < 4) throw fail('MOTIVO', 'Informe o motivo do descarte');
  db.prepare("UPDATE acc_entries SET status = 'descartado', discarded_at = ?, discarded_by = ?, discard_reason = ?, updated_at = ? WHERE id = ?").run(now(), u.id, reason, now(), e.id);
  audit(cid, who(u), 'contabil.rascunho_descartado', 'acc_entry', e.id, { motivo: reason });
  return shapeEntry(cid, entryRow(cid, e.id));
}
export function restoreDraft(cid, actor, id) {
  const u = launcher(actor);
  const e = entryRow(cid, id);
  if (e.status !== 'descartado') throw fail('NAO_DESCARTADO', 'Este lançamento não está descartado');
  assertOpen(cid, e.entity_id, e.date, 'restaurar rascunho');
  db.prepare("UPDATE acc_entries SET status = 'rascunho', discarded_at = NULL, discarded_by = NULL, discard_reason = NULL, updated_at = ? WHERE id = ?").run(now(), e.id);
  audit(cid, who(u), 'contabil.rascunho_restaurado', 'acc_entry', e.id, null);
  return shapeEntry(cid, entryRow(cid, e.id));
}

/**
 * ESTORNO: cria o lançamento inverso (débitos ↔ créditos), já lançado, ligado ao original, que fica marcado
 * como estornado. Os dois ficam. A data do estorno precisa estar em mês aberto e não antes do original.
 * Se o original veio de uma origem (fatura, caixa...), a origem fica livre para gerar de novo, a não ser que
 * b.manter_origem = 1 (a geração só refaz se a origem ainda valer — fatura cancelada, por exemplo, não volta).
 */
export function reverseEntry(cid, actor, id, b = {}) {
  const u = launcher(actor);
  const e = entryRow(cid, id);
  if (e.status !== 'lancado') throw fail('NAO_LANCADO', 'Só lançamento lançado se estorna (rascunho: edite ou descarte)');
  if (e.reversal_of) throw fail('JA_ESTORNO', 'Este lançamento já é um estorno');
  if (e.reversed_at) throw fail('JA_ESTORNADO', 'Este lançamento já foi estornado');
  const reason = txt(b.reason, 300);
  if (!reason || reason.length < 4) throw fail('MOTIVO', 'Informe o motivo do estorno');
  const date = dateOr(b.date, 'Data do estorno', today() < e.date ? e.date : today());
  if (date < e.date) throw fail('DATA_ANTERIOR', 'O estorno não pode ter data anterior ao lançamento original');
  assertOpen(cid, e.entity_id, date, 'estornar');
  const lines = linesOf(e.id).map((l) => ({ account_id: l.account_id, debit_cents: l.credit_cents, credit_cents: l.debit_cents, memo: l.memo }));
  let rid;
  db.transaction(() => {
    rid = insertEntry(cid, u.id, { entity_id: e.entity_id, date, history: `Estorno de ${code(e.number)}: ${e.history}`.slice(0, 300), doc_ref: e.doc_ref, origin: 'estorno', lines, total: e.total_cents, status: 'lancado', reversal_of: e.id });
    db.prepare(`UPDATE acc_entries SET reversed_by_entry = ?, reversed_at = ?, reversed_by = ?, reversal_reason = ?, ${truthy(b.manter_origem) ? '' : 'source_key = NULL, '}updated_at = ? WHERE id = ?`)
      .run(rid, now(), u.id, reason, now(), e.id);
    audit(cid, who(u), 'contabil.estorno', 'acc_entry', e.id, { estorno_id: rid, motivo: reason, data: date, origem_liberada: !!e.source_key && !truthy(b.manter_origem) });
  })();
  return shapeEntry(cid, entryRow(cid, rid));
}

// ========================================================================== DE-PARA
function mapAll(cid) {
  const m = new Map();
  for (const r of db.prepare(`SELECT m.key, a.id, a.code, a.name, a.analytic, a.active FROM acc_mappings m JOIN acc_accounts a ON a.id = m.account_id
    WHERE m.company_id = ? AND m.account_id IS NOT NULL`).all(cid)) if (r.analytic && r.active) m.set(r.key, r);
  return m;
}
const KEY_RE = /^(cat|conta):\d+$|^fin:(cliente|fornecedor):[a-z_]{1,20}$/;

export function listMappings(cid, actor) {
  viewer(actor);
  const raw = Object.fromEntries(db.prepare(`SELECT m.key, m.account_id, a.code, a.name FROM acc_mappings m LEFT JOIN acc_accounts a ON a.id = m.account_id WHERE m.company_id = ?`).all(cid).map((r) => [r.key, r]));
  const acc = (k) => (raw[k]?.account_id ? { account_id: raw[k].account_id, account_label: `${raw[k].code} ${raw[k].name}` } : { account_id: null, account_label: null });
  const fixed = Object.entries(MAP_KEYS).map(([key, label]) => ({ key, label, ...acc(key) }));
  const cats = db.prepare('SELECT c.id, c.kind, c.name, c.active, p.name AS parent_name FROM fin_categories c LEFT JOIN fin_categories p ON p.id = c.parent_id WHERE c.company_id = ? ORDER BY c.kind DESC, COALESCE(p.name, c.name), c.parent_id IS NOT NULL, c.name').all(cid)
    .map((c) => ({ key: `cat:${c.id}`, label: `${c.kind === 'receita' ? 'Receita' : 'Despesa'} · ${c.parent_name ? `${c.parent_name} › ` : ''}${c.name}${c.active ? '' : ' (inativa)'}`, ...acc(`cat:${c.id}`) }));
  const banks = db.prepare('SELECT id, name, type, active FROM fin_accounts WHERE company_id = ? ORDER BY active DESC, name').all(cid)
    .map((a) => ({ key: `conta:${a.id}`, label: `${a.name}${a.type === 'caixa' ? ' (caixa)' : ''}${a.active ? '' : ' (inativa)'}`, ...acc(`conta:${a.id}`) }));
  const seen = db.prepare("SELECT DISTINCT audience, source FROM fin_entries WHERE company_id = ? AND source <> 'faturamento'").all(cid);
  const fins = new Map();
  for (const aud of ['cliente', 'fornecedor']) for (const s of ['manual']) fins.set(`fin:${aud}:${s}`, [aud, s]);
  for (const [k, v] of Object.entries(SUGGESTED_MAP)) if (k.startsWith('fin:') && v) { const [, aud, s] = k.split(':'); fins.set(k, [aud, s]); }
  for (const r of seen) if (/^[a-z_]{1,20}$/.test(r.source)) fins.set(`fin:${r.audience}:${r.source}`, [r.audience, r.source]);
  const finRules = [...fins.entries()].map(([key, [aud, s]]) => ({ key, label: `${aud === 'cliente' ? 'A receber' : 'A pagar'} · origem ${FIN_SOURCES[s] || s}`, ...acc(key) }));
  return { fixed, categories: cats, banks, fin: finRules };
}

/** Grava uma regra do de-para (account_id vazio limpa a regra). */
export function setMapping(cid, actor, b = {}) {
  const u = launcher(actor);
  const key = String(b.key || '');
  if (!MAP_KEYS[key] && !KEY_RE.test(key)) throw fail('REGRA_INVALIDA', 'Regra de de-para inválida');
  if (key.startsWith('cat:') && !db.prepare('SELECT 1 FROM fin_categories WHERE id = ? AND company_id = ?').get(Number(key.slice(4)), cid)) throw fail('REGRA_INVALIDA', 'Categoria não encontrada');
  if (key.startsWith('conta:') && !db.prepare('SELECT 1 FROM fin_accounts WHERE id = ? AND company_id = ?').get(Number(key.slice(6)), cid)) throw fail('REGRA_INVALIDA', 'Conta bancária não encontrada');
  let accountId = null;
  if (b.account_id !== '' && b.account_id != null) {
    const a = accountRow(cid, b.account_id);
    if (!a.analytic) throw fail('CONTA_SINTETICA', 'Escolha uma conta analítica');
    if (!a.active) throw fail('CONTA_INATIVA', 'A conta está inativa');
    accountId = a.id;
  }
  db.prepare('INSERT INTO acc_mappings (company_id, key, account_id, updated_by, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(company_id, key) DO UPDATE SET account_id = excluded.account_id, updated_by = excluded.updated_by, updated_at = excluded.updated_at')
    .run(cid, key, accountId, u.id, now());
  audit(cid, who(u), 'contabil.de_para', 'acc_mapping', null, { regra: key, conta: accountId });
  return listMappings(cid, actor);
}

// ========================================================================== GERAÇÃO ASSISTIDA (rascunhos)
const linked = (cid, type, id) => !!db.prepare('SELECT 1 FROM acc_entries WHERE company_id = ? AND source_key = ?').get(cid, `${type}:${id}`);

/**
 * Monta as propostas de lançamento do período a partir das origens ainda não contabilizadas.
 * Cada proposta: { source_type, source_id, entity_id, date, history, doc_ref, lines } ou pendência com motivo.
 */
function proposals(cid, from, to, entityFilter) {
  const map = mapAll(cid);
  const defEnt = defaultEntityId(cid);
  const out = []; const pend = [];
  let already = 0;
  const label = (k) => MAP_KEYS[k] || k;
  const push = (p, need) => {
    if (entityFilter && p.entity_id !== entityFilter) return;
    const missing = need.filter(([, acc]) => !acc).map(([k]) => k);
    if (!p.entity_id) return pend.push({ ...p, reason: 'Sem empresa do grupo (CNPJ) padrão cadastrada' });
    if (missing.length) return pend.push({ ...p, reason: `Sem conta no de-para: ${missing.map(label).join(', ')}` });
    if (isClosed(cid, p.entity_id, p.date)) return pend.push({ ...p, reason: 'Mês fechado para este CNPJ' });
    const [dAcc, cAcc] = [need[0][1], need[1][1]];
    out.push({ ...p, lines: [{ account_id: dAcc.id, account_code: dAcc.code, account_name: dAcc.name, debit_cents: p.amount, credit_cents: 0 }, { account_id: cAcc.id, account_code: cAcc.code, account_name: cAcc.name, debit_cents: 0, credit_cents: p.amount }] });
  };
  const seenOrLinked = (type, id) => { if (linked(cid, type, id)) { already++; return true; } return false; };

  // 1) FATURAS emitidas (competência = data de emissão): D clientes / C receita das faturas
  for (const x of db.prepare("SELECT * FROM invoices WHERE company_id = ? AND status <> 'cancelada' AND issue_date BETWEEN ? AND ? ORDER BY issue_date, id").all(cid, from, to)) {
    if (seenOrLinked('fatura', x.id) || x.total_cents <= 0) continue;
    push({ source_type: 'fatura', source_id: x.id, entity_id: x.entity_id, date: x.issue_date, amount: x.total_cents, history: `Fatura nº ${x.number} — ${x.customer_name}`.slice(0, 300), doc_ref: `Fatura ${x.number}` },
      [['clientes', map.get('clientes')], ['fatura_receita', map.get('fatura_receita')]]);
  }
  // 2) COBRANÇAS e PAGAMENTOS do Financeiro (reconhecidos na data do registro); os da fatura já entraram em (1)
  for (const f of db.prepare("SELECT * FROM fin_entries WHERE company_id = ? AND status <> 'cancelado' AND source <> 'faturamento' ORDER BY id").all(cid)) {
    const date = dayOf(f.created_at);
    if (date < from || date > to || seenOrLinked('fin_lancamento', f.id) || f.amount_cents <= 0) continue;
    const ruleKey = `fin:${f.audience}:${f.source}`;
    const p = { source_type: 'fin_lancamento', source_id: f.id, entity_id: defEnt, date, amount: f.amount_cents, history: `${f.audience === 'cliente' ? 'A receber' : 'A pagar'}: ${f.description}${f.name ? ` · ${f.name}` : ''}`.slice(0, 300), doc_ref: f.ref || `Fin ${f.id}` };
    if (f.audience === 'cliente') {
      const rk = map.get(ruleKey) ? ruleKey : 'receita_padrao';
      push(p, [['clientes', map.get('clientes')], [rk, map.get(rk)]]);
    } else {
      const rk = map.get(ruleKey) ? ruleKey : 'despesa_padrao';
      push(p, [[rk, map.get(rk)], ['fornecedores', map.get('fornecedores')]]);
    }
  }
  // 3) BAIXAS dadas no Financeiro SEM conta bancária (com conta, a movimentação de caixa (4) cuida)
  for (const f of db.prepare(`SELECT f.*, (SELECT i.entity_id FROM invoices i WHERE i.fin_entry_id = f.id AND i.company_id = f.company_id LIMIT 1) AS inv_entity
    FROM fin_entries f WHERE f.company_id = ? AND f.status = 'pago' AND f.paid_at BETWEEN ? AND ?
    AND NOT EXISTS (SELECT 1 FROM fin_movements m WHERE m.fin_entry_id = f.id AND m.kind <> 'estorno') ORDER BY f.paid_at, f.id`).all(cid, from, to)) {
    if (seenOrLinked('fin_baixa', f.id)) continue;
    const amount = f.paid_cents || f.amount_cents;
    if (amount <= 0) continue;
    const p = { source_type: 'fin_baixa', source_id: f.id, entity_id: f.inv_entity || defEnt, date: f.paid_at, amount, history: `${f.audience === 'cliente' ? 'Recebimento' : 'Pagamento'}: ${f.description}${f.name ? ` · ${f.name}` : ''}`.slice(0, 300), doc_ref: f.ref || `Fin ${f.id}` };
    if (f.audience === 'cliente') push(p, [['baixa_sem_conta', map.get('baixa_sem_conta')], ['clientes', map.get('clientes')]]);
    else push(p, [['fornecedores', map.get('fornecedores')], ['baixa_sem_conta', map.get('baixa_sem_conta')]]);
  }
  // 4) MOVIMENTAÇÕES DE CAIXA: entrada D banco / C contrapartida; saída D contrapartida / C banco
  const movs = db.prepare(`SELECT m.*, a.entity_id AS acc_entity, a.type AS acc_type, a.name AS acc_name FROM fin_movements m JOIN fin_accounts a ON a.id = m.account_id
    WHERE m.company_id = ? AND m.date BETWEEN ? AND ? ORDER BY m.date, m.id`).all(cid, from, to);
  const movRow = db.prepare('SELECT * FROM fin_movements WHERE id = ? AND company_id = ?');
  const finAud = db.prepare('SELECT audience FROM fin_entries WHERE id = ? AND company_id = ?');
  const catParent = db.prepare('SELECT parent_id FROM fin_categories WHERE id = ? AND company_id = ?');
  for (const m of movs) {
    if (seenOrLinked('caixa_mov', m.id) || !m.amount_cents) continue;
    const eff = m.kind === 'estorno' && m.reversal_of ? movRow.get(m.reversal_of, cid) || m : m;
    const bankKey = map.get(`conta:${m.account_id}`) ? `conta:${m.account_id}` : m.acc_type === 'caixa' ? 'caixa_padrao' : 'banco_padrao';
    let cpKey;
    if (eff.fin_entry_id) cpKey = finAud.get(eff.fin_entry_id, cid)?.audience === 'fornecedor' ? 'fornecedores' : 'clientes';
    else if (eff.kind === 'transferencia') cpKey = 'transferencias';
    else {
      if (eff.category_id) {
        if (map.get(`cat:${eff.category_id}`)) cpKey = `cat:${eff.category_id}`;
        else { const par = catParent.get(eff.category_id, cid)?.parent_id; if (par && map.get(`cat:${par}`)) cpKey = `cat:${par}`; }
      }
      if (!cpKey) cpKey = eff.amount_cents > 0 ? 'receita_padrao' : 'despesa_padrao';
    }
    const amount = Math.abs(m.amount_cents);
    const p = { source_type: 'caixa_mov', source_id: m.id, entity_id: m.acc_entity || defEnt, date: m.date, amount, history: `${m.acc_name}: ${m.description}`.slice(0, 300), doc_ref: `Caixa ${m.id}` };
    const bank = [bankKey, map.get(bankKey)]; const cp = [cpKey, map.get(cpKey)];
    push(p, m.amount_cents > 0 ? [bank, cp] : [cp, bank]);
  }
  return { out, pend, already };
}

/** Lançamentos (não estornados) cuja origem foi cancelada ou desfeita depois: precisam de estorno/descarte. */
function divergences(cid, entityFilter) {
  const rows = db.prepare(`SELECT e.* FROM acc_entries e WHERE e.company_id = ? AND e.source_key IS NOT NULL AND e.status IN ('rascunho','lancado') AND e.reversed_at IS NULL ${entityFilter ? 'AND e.entity_id = ?' : ''}`).all(cid, ...(entityFilter ? [entityFilter] : []));
  const out = [];
  for (const e of rows) {
    let why = null;
    if (e.source_type === 'fatura') { const x = db.prepare('SELECT status FROM invoices WHERE id = ? AND company_id = ?').get(e.source_id, cid); if (!x || x.status === 'cancelada') why = 'A fatura foi cancelada'; }
    if (e.source_type === 'fin_lancamento') { const f = db.prepare('SELECT status FROM fin_entries WHERE id = ? AND company_id = ?').get(e.source_id, cid); if (!f || f.status === 'cancelado') why = 'A cobrança/pagamento foi cancelada no Financeiro'; }
    if (e.source_type === 'fin_baixa') { const f = db.prepare('SELECT status FROM fin_entries WHERE id = ? AND company_id = ?').get(e.source_id, cid); if (!f || f.status !== 'pago') why = 'A baixa foi desfeita no Financeiro'; }
    if (why) out.push({ id: e.id, code: code(e.number), date: e.date, history: e.history, status: e.status, status_label: STATUS[e.status], reason: why, action: e.status === 'rascunho' ? 'Descarte o rascunho' : 'Estorne o lançamento' });
  }
  return out;
}

/**
 * GERAR DO FINANCEIRO: cria RASCUNHOS para o período (from..to, opcional um CNPJ) a partir das origens ainda não
 * contabilizadas. dry=1 só mostra a prévia. Idempotente: a mesma origem nunca gera dois lançamentos. NADA é
 * lançado: uma pessoa revisa e lança (um a um ou em lote).
 */
export function generate(cid, actor, b = {}) {
  const u = launcher(actor);
  const from = dateOr(b.from, 'Início', `${periodOf(today())}-01`);
  const to = dateOr(b.to, 'Fim', today());
  if (to < from) throw fail('PERIODO_INVALIDO', 'O fim do período é antes do início');
  const ent = b.entity_id ? entityRow(cid, b.entity_id).id : null;
  const dry = truthy(b.dry);
  let created = 0; const ids = [];
  const run = () => {
    const { out, pend, already } = proposals(cid, from, to, ent);
    if (!dry) {
      for (const p of out) {
        if (linked(cid, p.source_type, p.source_id)) continue; // corrida: outra geração já pegou
        ids.push(insertEntry(cid, u.id, { entity_id: p.entity_id, date: p.date, history: p.history, doc_ref: p.doc_ref, origin: SOURCE_ORIGIN[p.source_type], source_type: p.source_type, source_id: p.source_id, lines: p.lines, total: p.amount }));
        created++;
      }
      audit(cid, who(u), 'contabil.rascunhos_gerados', 'acc_entry', null, { de: from, ate: to, entity_id: ent, criados: created, pendentes: pend.length });
    }
    return { out, pend, already };
  };
  const { out, pend, already } = db.transaction(run)();
  return {
    from, to, entity_id: ent, dry, created, ids, already_accounted: already,
    proposals: out.map((p) => ({ ...p, source_label: SOURCE_TYPES[p.source_type] })), pending: pend.map((p) => ({ ...p, source_label: SOURCE_TYPES[p.source_type] })),
    divergences: divergences(cid, ent),
  };
}

// ========================================================================== RELATÓRIOS
function periodArgs(cid, b) {
  const from = dateOr(b.from, 'Início', `${periodOf(today())}-01`);
  const to = dateOr(b.to, 'Fim', today() < monthEnd(periodOf(from)) ? today() : monthEnd(periodOf(from)));
  if (to < from) throw fail('PERIODO_INVALIDO', 'O fim do período é antes do início');
  const ent = b.entity_id ? entityRow(cid, b.entity_id) : null;
  return { from, to, ent };
}
/** Somas por conta analítica: prev (antes de from, D−C), deb e cre (no período). Só lançados. */
function sums(cid, from, to, entityId) {
  const rows = db.prepare(`SELECT l.account_id,
      COALESCE(SUM(CASE WHEN e.date < @from THEN l.debit_cents - l.credit_cents END), 0) AS prev,
      COALESCE(SUM(CASE WHEN e.date >= @from THEN l.debit_cents END), 0) AS deb,
      COALESCE(SUM(CASE WHEN e.date >= @from THEN l.credit_cents END), 0) AS cre
    FROM acc_lines l JOIN acc_entries e ON e.id = l.entry_id
    WHERE e.company_id = @cid AND e.status = 'lancado' AND l.removed_at IS NULL AND e.date <= @to ${entityId ? 'AND e.entity_id = @ent' : ''}
    GROUP BY l.account_id`).all({ cid, from, to, ...(entityId ? { ent: entityId } : {}) });
  return new Map(rows.map((r) => [r.account_id, r]));
}
const sideOf = (c) => (c > 0 ? 'D' : c < 0 ? 'C' : '');

/** BALANCETE DE VERIFICAÇÃO: por conta, saldo anterior, débitos, créditos e saldo atual; sintéticas somam as filhas. */
export function balancete(cid, actor, b = {}) {
  viewer(actor);
  const { from, to, ent } = periodArgs(cid, b);
  const s = sums(cid, from, to, ent?.id);
  const accounts = db.prepare('SELECT * FROM acc_accounts WHERE company_id = ?').all(cid).sort((x, y) => codeSort(x.code, y.code));
  const byId = new Map(accounts.map((a) => [a.id, { ...a, prev: 0, deb: 0, cre: 0 }]));
  for (const [id, r] of s) {
    let a = byId.get(id);
    while (a) { a.prev += r.prev; a.deb += r.deb; a.cre += r.cre; a = a.parent_id ? byId.get(a.parent_id) : null; }
  }
  const rows = [...byId.values()].map((a) => ({
    id: a.id, code: a.code, name: a.name, level: a.code.split('.').length, analytic: a.analytic, type: a.type, nature: a.nature, active: a.active,
    saldo_anterior_cents: a.prev, debitos_cents: a.deb, creditos_cents: a.cre, saldo_atual_cents: a.prev + a.deb - a.cre,
  })).filter((r) => truthy(b.todas) || r.saldo_anterior_cents || r.debitos_cents || r.creditos_cents);
  const an = [...s.values()];
  const totals = { debitos_cents: an.reduce((x, r) => x + r.deb, 0), creditos_cents: an.reduce((x, r) => x + r.cre, 0), saldo_anterior_cents: an.reduce((x, r) => x + r.prev, 0) };
  totals.saldo_atual_cents = totals.saldo_anterior_cents + totals.debitos_cents - totals.creditos_cents;
  totals.ok = totals.debitos_cents === totals.creditos_cents && totals.saldo_atual_cents === 0;
  return { from, to, entity: ent ? { id: ent.id, name: entityName(ent) } : null, rows, totals };
}

export const DRE_GROUPS = [
  { key: 'receita', label: 'Receitas (líquidas das deduções)', sign: -1 },
  { key: 'custo', label: '(−) Custos', sign: 1 },
  { key: 'despesa', label: '(−) Despesas', sign: 1 },
];
/** DRE GERENCIAL do período: receitas − custos = resultado bruto; − despesas = resultado do período. */
export function dre(cid, actor, b = {}) {
  viewer(actor);
  return dreData(cid, b);
}
/** DRE sem checar permissão (uso interno: estimativa do Lucro Real no Fiscal, M16). */
export function dreData(cid, b = {}) {
  const { from, to, ent } = periodArgs(cid, b);
  const s = sums(cid, from, to, ent?.id);
  const accounts = db.prepare("SELECT * FROM acc_accounts WHERE company_id = ? AND type IN ('receita','custo','despesa')").all(cid).sort((x, y) => codeSort(x.code, y.code));
  const groups = DRE_GROUPS.map((g) => {
    const contas = accounts.filter((a) => a.type === g.key && a.analytic).map((a) => { const r = s.get(a.id); const v = r ? (g.sign < 0 ? r.cre - r.deb : r.deb - r.cre) : 0; return { id: a.id, code: a.code, name: a.name, valor_cents: v }; }).filter((x) => x.valor_cents);
    return { key: g.key, label: g.label, total_cents: contas.reduce((x, c) => x + c.valor_cents, 0), contas };
  });
  const [rec, cus, des] = groups.map((g) => g.total_cents);
  return { from, to, entity: ent ? { id: ent.id, name: entityName(ent) } : null, groups, receitas_cents: rec, custos_cents: cus, resultado_bruto_cents: rec - cus, despesas_cents: des, resultado_cents: rec - cus - des };
}

/** RAZÃO de uma conta (sintética: soma as filhas): saldo anterior, cada partida com saldo corrido, saldo final. */
export function razao(cid, actor, b = {}) {
  viewer(actor);
  const { from, to, ent } = periodArgs(cid, b);
  const a = accountRow(cid, b.account_id);
  const ids = db.prepare('SELECT id FROM acc_accounts WHERE company_id = ? AND (id = ? OR code LIKE ?)').pluck().all(cid, a.id, `${a.code}.%`);
  const ph = ids.map(() => '?').join(',');
  const entArgs = ent ? [ent.id] : [];
  const prev = db.prepare(`SELECT COALESCE(SUM(l.debit_cents - l.credit_cents), 0) FROM acc_lines l JOIN acc_entries e ON e.id = l.entry_id
    WHERE e.company_id = ? AND e.status = 'lancado' AND l.removed_at IS NULL AND e.date < ? AND l.account_id IN (${ph}) ${ent ? 'AND e.entity_id = ?' : ''}`).pluck().get(cid, from, ...ids, ...entArgs);
  let bal = prev;
  const lines = db.prepare(`SELECT e.id AS entry_id, e.number, e.date, e.history, e.doc_ref, e.origin, l.debit_cents, l.credit_cents, l.memo, ac.code AS account_code, ac.name AS account_name
    FROM acc_lines l JOIN acc_entries e ON e.id = l.entry_id JOIN acc_accounts ac ON ac.id = l.account_id
    WHERE e.company_id = ? AND e.status = 'lancado' AND l.removed_at IS NULL AND e.date BETWEEN ? AND ? AND l.account_id IN (${ph}) ${ent ? 'AND e.entity_id = ?' : ''}
    ORDER BY e.date, e.number, l.position`).all(cid, from, to, ...ids, ...entArgs)
    .map((l) => { bal += l.debit_cents - l.credit_cents; return { ...l, code: code(l.number), saldo_cents: bal }; });
  return {
    from, to, entity: ent ? { id: ent.id, name: entityName(ent) } : null, account: shapeAccount(a), saldo_anterior_cents: prev, lines,
    debitos_cents: lines.reduce((x, l) => x + l.debit_cents, 0), creditos_cents: lines.reduce((x, l) => x + l.credit_cents, 0), saldo_final_cents: bal,
  };
}

// ---------- tabelas para CSV/XLSX/HTML ----------
const sval = (c) => `${dec(Math.abs(c))}${c ? ` ${sideOf(c)}` : ''}`;
function table(kind, r, numeric = false) {
  const n = (c) => (numeric ? Number((c / 100).toFixed(2)) : dec(c));
  if (kind === 'balancete') {
    return [['Código', 'Conta', 'Tipo', 'Saldo anterior', 'D/C', 'Débitos', 'Créditos', 'Saldo atual', 'D/C'],
      ...r.rows.map((x) => [x.code, `${'  '.repeat(x.level - 1)}${x.name}${x.analytic ? '' : ' (S)'}`, TYPES[x.type], n(Math.abs(x.saldo_anterior_cents)), sideOf(x.saldo_anterior_cents), n(x.debitos_cents), n(x.creditos_cents), n(Math.abs(x.saldo_atual_cents)), sideOf(x.saldo_atual_cents)]),
      ['', 'TOTAIS (contas analíticas)', '', '', '', n(r.totals.debitos_cents), n(r.totals.creditos_cents), '', '']];
  }
  if (kind === 'dre') {
    const out = [['Código', 'Descrição', 'Valor']];
    r.groups.forEach((g, i) => {
      out.push(['', g.label, n(g.total_cents)]);
      for (const c of g.contas) out.push([c.code, `  ${c.name}`, n(c.valor_cents)]);
      if (i === 1) out.push(['', '= Resultado bruto', n(r.resultado_bruto_cents)]);
    });
    out.push(['', '= Resultado do período', n(r.resultado_cents)]);
    return out;
  }
  if (kind === 'razao') {
    return [['Data', 'Lançamento', 'Conta', 'Histórico', 'Documento', 'Débito', 'Crédito', 'Saldo', 'D/C'],
      ['', '', '', 'Saldo anterior', '', '', '', n(Math.abs(r.saldo_anterior_cents)), sideOf(r.saldo_anterior_cents)],
      ...r.lines.map((l) => [brDate(l.date), l.code, l.account_code, l.history, l.doc_ref || '', l.debit_cents ? n(l.debit_cents) : '', l.credit_cents ? n(l.credit_cents) : '', n(Math.abs(l.saldo_cents)), sideOf(l.saldo_cents)]),
      ['', '', '', 'Totais / saldo final', '', n(r.debitos_cents), n(r.creditos_cents), n(Math.abs(r.saldo_final_cents)), sideOf(r.saldo_final_cents)]];
  }
  throw fail('RELATORIO_INVALIDO', 'Relatório inválido');
}
const TITLES = { balancete: 'Balancete de verificação', dre: 'DRE gerencial', razao: 'Razão' };
function compute(cid, actor, kind, b) {
  if (kind === 'balancete') return balancete(cid, actor, b);
  if (kind === 'dre') return dre(cid, actor, b);
  if (kind === 'razao') return razao(cid, actor, b);
  throw fail('RELATORIO_INVALIDO', 'Relatório inválido');
}
/** Relatório em csv | xlsx | html (para imprimir/salvar em PDF). */
export function reportFile(cid, actor, kind, fmt, b = {}) {
  const u = viewer(actor);
  const r = compute(cid, actor, kind, b);
  const base = `${kind}_${r.from}_${r.to}`;
  audit(cid, who(u), 'contabil.relatorio', 'acc_report', null, { relatorio: kind, formato: fmt, de: r.from, ate: r.to, entity_id: r.entity?.id || null });
  if (fmt === 'csv') return { mime: 'text/csv; charset=utf-8', name: `${base}.csv`, body: toCsv(table(kind, r)) };
  if (fmt === 'xlsx') return { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', name: `${base}.xlsx`, body: writeXlsx(table(kind, r, true), TITLES[kind]) };
  if (fmt !== 'html') throw fail('FORMATO_INVALIDO', 'Formato inválido');
  const t = table(kind, r);
  const title = `${TITLES[kind]}${kind === 'razao' ? ` — ${r.account.code} ${r.account.name}` : ''}`;
  const html = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>body{font:13px/1.4 system-ui,Arial,sans-serif;margin:24px;color:#111}h1{font-size:18px;margin:0 0 4px}p{margin:2px 0 12px;color:#444}
table{border-collapse:collapse;width:100%}th,td{border-bottom:1px solid #ddd;padding:4px 6px;text-align:left;white-space:pre}th{background:#f3f3f3}
td.n,th.n{text-align:right}tr.tot td{font-weight:bold;border-top:2px solid #333}.warn{color:#a00;font-weight:bold}
@media print{button{display:none}body{margin:8mm}}</style></head><body>
<button onclick="print()">🖨️ Imprimir / salvar em PDF</button>
<h1>${esc(title)}</h1>
<p>${esc(r.entity ? r.entity.name : 'Todas as empresas do grupo (consolidado simples)')} · período ${brDate(r.from)} a ${brDate(r.to)} · contabilidade GERENCIAL (não substitui a escrituração do contador)</p>
${kind === 'balancete' && !r.totals.ok ? '<p class="warn">Atenção: débitos e créditos não fecham.</p>' : ''}
<table><thead><tr>${t[0].map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>
${t.slice(1).map((row, i, all) => `<tr class="${i === all.length - 1 ? 'tot' : ''}">${row.map((c) => `<td class="${/^-?[\d.]+,\d{2}$/.test(String(c)) ? 'n' : ''}">${esc(c)}</td>`).join('')}</tr>`).join('\n')}
</tbody></table><p style="margin-top:16px">Emitido em ${esc(new Date().toLocaleString('pt-BR', { timeZone: 'America/Cuiaba' }))} por ${esc(u.name || u.username || '')}.</p></body></html>`;
  return { mime: 'text/html; charset=utf-8', name: `${base}.html`, body: html };
}

// ========================================================================== EXPORTAÇÃO AO CONTADOR
export const EXPORT_COLUMNS = ['data', 'lancamento', 'cnpj', 'empresa', 'conta_codigo', 'conta_nome', 'conta_referencial', 'debito', 'credito', 'historico', 'documento', 'origem', 'estorno_de'];
/**
 * Lançamentos LANÇADOS do período (uma linha por partida), layout genérico documentado em docs/CONTABILIDADE.md.
 * O layout do sistema do contador (Domínio etc.) depende de confirmação (PENDENCIAS P-18).
 */
export function exportEntries(cid, actor, b = {}, fmt = 'csv') {
  const u = viewer(actor);
  const { from, to, ent } = periodArgs(cid, b);
  const rows = db.prepare(`SELECT e.date, e.number, e.history, e.doc_ref, e.origin, e.reversal_of, le.cnpj, le.razao, a.code, a.name, a.referential_code, l.debit_cents, l.credit_cents,
      (SELECT number FROM acc_entries r WHERE r.id = e.reversal_of) AS rev_number
    FROM acc_lines l JOIN acc_entries e ON e.id = l.entry_id JOIN acc_accounts a ON a.id = l.account_id JOIN legal_entities le ON le.id = e.entity_id
    WHERE e.company_id = ? AND e.status = 'lancado' AND l.removed_at IS NULL AND e.date BETWEEN ? AND ? ${ent ? 'AND e.entity_id = ?' : ''}
    ORDER BY e.date, e.number, l.position`).all(cid, from, to, ...(ent ? [ent.id] : []));
  const numeric = fmt === 'xlsx';
  const n = (c) => (c ? (numeric ? Number((c / 100).toFixed(2)) : dec(c)) : (numeric ? 0 : '0,00'));
  const data = [EXPORT_COLUMNS, ...rows.map((r) => [brDate(r.date), code(r.number), fmtDoc(r.cnpj), r.razao, r.code, r.name, r.referential_code || '', n(r.debit_cents), n(r.credit_cents), r.history, r.doc_ref || '', ORIGINS[r.origin] || r.origin, r.rev_number ? code(r.rev_number) : ''])];
  audit(cid, who(u), 'contabil.exportado_contador', 'acc_entry', null, { de: from, ate: to, entity_id: ent?.id || null, partidas: rows.length, formato: fmt });
  const base = `lancamentos_${ent ? ent.cnpj : 'grupo'}_${from}_${to}`;
  if (fmt === 'xlsx') return { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', name: `${base}.xlsx`, body: writeXlsx(data, 'Lancamentos') };
  return { mime: 'text/csv; charset=utf-8', name: `${base}.csv`, body: toCsv(data) };
}

// ========================================================================== RESUMO, META E ROTAS
/** Contadores para o Painel (sem checar permissão: uso interno). */
export function companySummary(cid) {
  const last = db.prepare(`SELECT p.period, le.razao, le.fantasia FROM acc_periods p JOIN legal_entities le ON le.id = p.entity_id
    WHERE p.company_id = ? AND p.status = 'fechado' ORDER BY p.period DESC LIMIT 1`).get(cid);
  return {
    rascunhos: db.prepare("SELECT COUNT(*) FROM acc_entries WHERE company_id = ? AND status = 'rascunho'").pluck().get(cid),
    lancados_mes: db.prepare("SELECT COUNT(*) FROM acc_entries WHERE company_id = ? AND status = 'lancado' AND substr(date, 1, 7) = ?").pluck().get(cid, periodOf(today())),
    contas: db.prepare('SELECT COUNT(*) FROM acc_accounts WHERE company_id = ? AND active = 1').pluck().get(cid),
    ultimo_mes_fechado: last?.period || null, ultimo_mes_fechado_empresa: last ? last.fantasia || last.razao : null,
    hoje: today(),
  };
}
export const hasData = (cid) => !!db.prepare('SELECT 1 FROM acc_accounts WHERE company_id = ? LIMIT 1').get(cid);
export function summary(cid, actor) { viewer(actor); return companySummary(cid); }

export function meta(cid, actor) {
  const u = viewer(actor);
  return {
    types: TYPES, natures: NATURES, origins: ORIGINS, status: STATUS, source_types: SOURCE_TYPES, map_keys: MAP_KEYS, plan_columns: PLAN_COLUMNS, export_columns: EXPORT_COLUMNS,
    today: today(), can_post: can(actor, 'contabil.lancar'), can_close: can(actor, 'contabil.fechar'), is_admin: isAdmin(u),
    entities: db.prepare('SELECT id, razao, fantasia, cnpj, is_default FROM legal_entities WHERE company_id = ? AND active = 1 ORDER BY is_default DESC, razao').all(cid)
      .map((e) => ({ ...e, label: entityName(e) })),
    has_plan: hasData(cid),
  };
}

export function contabilRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Contabilidade:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const b = (req) => req.body || {};
  const qs = (req) => Object.fromEntries(Object.entries(req.query || {}).map(([k, v]) => [k, String(v ?? '')]));
  const file = (fn) => (req, res) => {
    try {
      const f = fn(req);
      res.set({ 'Content-Type': f.mime, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
        'Content-Disposition': `${f.mime.startsWith('text/html') ? 'inline' : 'attachment'}; filename="${encodeURIComponent(f.name)}"`,
        ...(f.mime.startsWith('text/html') ? { 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'" } : {}) });
      res.send(f.body);
    } catch (err) { res.status(err.status || 400).type('text').send(err.message); }
  };
  r.get('/meta', auth, wrap((req) => meta(cid(req), actor(req))));
  r.get('/resumo', auth, wrap((req) => summary(cid(req), actor(req))));
  r.get('/contas', auth, wrap((req) => ({ list: listAccounts(cid(req), actor(req), qs(req)) })));
  r.post('/contas', auth, wrap((req) => createAccount(cid(req), actor(req), b(req))));
  r.put('/contas/:id', auth, wrap((req) => updateAccount(cid(req), actor(req), req.params.id, b(req))));
  r.post('/contas/sugerido', auth, wrap((req) => seedSuggested(cid(req), actor(req))));
  r.post('/contas/importar', auth, wrap((req) => importPlan(cid(req), actor(req), b(req).csv, { dry: truthy(b(req).dry) })));
  r.get('/contas/exportar.csv', auth, file((req) => ({ mime: 'text/csv; charset=utf-8', name: 'plano_de_contas.csv', body: planCsv(cid(req), actor(req)) })));
  r.get('/lancamentos', auth, wrap((req) => ({ list: listEntries(cid(req), actor(req), qs(req)) })));
  r.post('/lancamentos', auth, wrap((req) => createEntry(cid(req), actor(req), b(req))));
  r.post('/lancamentos/lancar-lote', auth, wrap((req) => postBatch(cid(req), actor(req), b(req))));
  r.get('/lancamentos/:id', auth, wrap((req) => entryDetail(cid(req), actor(req), req.params.id)));
  r.put('/lancamentos/:id', auth, wrap((req) => updateDraft(cid(req), actor(req), req.params.id, b(req))));
  r.post('/lancamentos/:id/lancar', auth, wrap((req) => postEntry(cid(req), actor(req), req.params.id)));
  r.post('/lancamentos/:id/descartar', auth, wrap((req) => discardDraft(cid(req), actor(req), req.params.id, b(req))));
  r.post('/lancamentos/:id/restaurar', auth, wrap((req) => restoreDraft(cid(req), actor(req), req.params.id)));
  r.post('/lancamentos/:id/estornar', auth, wrap((req) => reverseEntry(cid(req), actor(req), req.params.id, b(req))));
  r.get('/de-para', auth, wrap((req) => listMappings(cid(req), actor(req))));
  r.put('/de-para', auth, wrap((req) => setMapping(cid(req), actor(req), b(req))));
  r.post('/gerar', auth, wrap((req) => generate(cid(req), actor(req), b(req))));
  r.get('/periodos', auth, wrap((req) => listPeriods(cid(req), actor(req), qs(req))));
  r.post('/periodos/fechar', auth, wrap((req) => closePeriod(cid(req), actor(req), b(req))));
  r.post('/periodos/reabrir', auth, wrap((req) => reopenPeriod(cid(req), actor(req), b(req))));
  r.get('/balancete', auth, wrap((req) => balancete(cid(req), actor(req), qs(req))));
  r.get('/dre', auth, wrap((req) => dre(cid(req), actor(req), qs(req))));
  r.get('/razao', auth, wrap((req) => razao(cid(req), actor(req), qs(req))));
  r.get('/relatorios/:kind.:fmt', auth, file((req) => reportFile(cid(req), actor(req), req.params.kind, req.params.fmt, qs(req))));
  r.get('/exportar/lancamentos.:fmt', auth, file((req) => exportEntries(cid(req), actor(req), qs(req), req.params.fmt === 'xlsx' ? 'xlsx' : 'csv')));
  return r;
}
