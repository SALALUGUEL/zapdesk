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
//  FECHAMENTO DO MÊS (068): depreciação dos veículos da frota, provisões mensais por modelo configurável e
//    encerramento do resultado (zera receitas/custos/despesas contra a conta de apuração; bloqueio opcional dos
//    meses ao lançar). Tudo RASCUNHO e idempotente; números informados pela empresa (conferir com o contador, P-18).
//  FRENTE SAL ACCOUNTING (097): ACORDOS de dívida (Cobrança, 088) — as cobranças renegociadas não viram
//    "divergência" e as parcelas não contam receita de novo; só a diferença do acordo (encargos − desconto) vira
//    rascunho. CARRO VENDIDO (Frota, 087: fleet_vehicles.sale_date/sale_cents) — a depreciação para na data da venda
//    (mês da venda proporcional aos dias) e a BAIXA do veículo (custo, depreciação acumulada, ganho/perda) vira
//    rascunho, no modo escolhido pela empresa. Lote mensal ao escritório de contabilidade: src/contabil-lotes.js.
//  RELATÓRIOS: balancete de verificação (saldo anterior, débitos, créditos, saldo atual; sintéticas somadas),
//    DRE gerencial e razão por conta; tela, impressão (HTML), CSV e XLSX. Exportação genérica ao contador
//    (lançamentos + plano, CSV/XLSX, layout em docs/CONTABILIDADE.md).
//  NÃO substitui o contador e NÃO transmite nada (sem SPED, ECD, ECF). PERMISSÕES contabil.ver,
//    contabil.lancar e contabil.fechar só de pessoas (HUMAN_ONLY): o Lion não vê nem lança.
// Documentação: docs/CONTABILIDADE.md
// ---------------------------------------------------------------------------
import express from 'express';
import { botaoImprimir } from './core/csp.js'; // 147: botão Imprimir sem handler inline (CSP rígida)
import { db } from './db.js';
import { preparada as pq } from './core/preparada.js'; // 225 (P-216a): consulta preparada uma vez ("Gerar do Financeiro" e "lançar em lote" repetem as mesmas milhares de vezes)
import { comTeto, levarTeto, tetoDe } from './core/lista-teto.js'; // 219 (P-215a): lançamentos
import { migration } from './core/migrate.js';
import { audit, companyOf } from './core/tenancy.js';
import { isoDate, fmtDoc, ValidationError } from './core/validate.js';
import { PermissionError, requirePerm, can } from './core/permissions.js';
import { writeXlsx } from './core/xlsx.js';
import { separadorCsv } from './core/csv-separador.js'; // 214 (P-209e): separador pelo arquivo, não só pela primeira linha
import { parseCents } from './caixa.js';       // fin_accounts, fin_movements, fin_categories (046)
import { ENTRY_UNIT_SQL } from './financeiro.js'; // fin_entries (115: unidade do recebível)
import './faturamento.js';                      // invoices (043)
import './empresas.js';                         // legal_entities (042)
import { marcaOuLogo, MARCA_CSS } from './core/marca.js'; // 163: logo oficial SAL nos relatórios impressos; 179 (P-176a): logo próprio da empresa de outra marca
import { escopoP55, clausulaP55, vePelaUnidadeP55, naoEncontradoP55 } from './core/escopo-p55.js'; // 172 (P-55)
import { contemSemAcento } from './core/sem-acento.js'; // 220 (P-219d): procura sem acento (função crm_norm)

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

// Fechamento do mês: provisões configuráveis, depreciação dos veículos da frota e encerramento do resultado.
// Só ADICIONA tabelas. Tudo nasce RASCUNHO em acc_entries; as tabelas abaixo só ligam a origem ao rascunho
// (idempotência) e guardam a configuração escolhida pela empresa (nada vem pré-preenchido).
migration('068_contabilidade_provisoes_encerramento', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS acc_settings (
    company_id INTEGER NOT NULL,
    key TEXT NOT NULL,                          -- apuracao_account_id | veic_* (ver CLOSING_SETTINGS)
    value TEXT,
    updated_by INTEGER, updated_at INTEGER NOT NULL,
    PRIMARY KEY (company_id, key)
  );
  CREATE TABLE IF NOT EXISTS acc_provision_models (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    entity_id INTEGER NOT NULL,                 -- CNPJ do grupo (legal_entities)
    name TEXT NOT NULL,
    kind TEXT NOT NULL,                         -- folha | recebiveis_vencidos | valor_fixo
    debit_account_id INTEGER REFERENCES acc_accounts(id),
    credit_account_id INTEGER REFERENCES acc_accounts(id),
    rate_ppm INTEGER,                           -- percentual informado pela empresa, em partes por milhão (8,3333% = 83333)
    amount_cents INTEGER,                       -- valor fixo mensal (kind = valor_fixo)
    overdue_days INTEGER,                       -- recebíveis vencidos há mais de N dias (kind = recebiveis_vencidos)
    reverse_next INTEGER NOT NULL DEFAULT 0,    -- 1: no mês seguinte gera o rascunho de reversão
    legal_ref TEXT,                             -- referência informada pela empresa (conferir com o contador, P-18)
    notes TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_acc_prov_models ON acc_provision_models(company_id, entity_id, active);
  CREATE TABLE IF NOT EXISTS acc_provision_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    model_id INTEGER NOT NULL REFERENCES acc_provision_models(id),
    entity_id INTEGER NOT NULL,
    period TEXT NOT NULL,                       -- AAAA-MM do rascunho
    kind TEXT NOT NULL,                         -- provisao | reversao (reversão da provisão do mês anterior)
    ref_run_id INTEGER,                         -- reversão: a provisão revertida
    base_cents INTEGER, rate_ppm INTEGER, amount_cents INTEGER NOT NULL,
    entry_id INTEGER NOT NULL REFERENCES acc_entries(id),
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    UNIQUE (company_id, model_id, period, kind)
  );
  CREATE TABLE IF NOT EXISTS acc_vehicle_depr (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    vehicle_id INTEGER NOT NULL,                -- fleet_vehicles.id
    period TEXT NOT NULL,
    entity_id INTEGER NOT NULL,
    amount_cents INTEGER NOT NULL,
    entry_id INTEGER NOT NULL REFERENCES acc_entries(id),
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    UNIQUE (company_id, vehicle_id, period)
  );
  CREATE TABLE IF NOT EXISTS acc_closings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    entity_id INTEGER NOT NULL,
    period_from TEXT NOT NULL,                  -- AAAA-MM
    period_to TEXT NOT NULL,                    -- AAAA-MM (o rascunho tem a data do último dia deste mês)
    apuracao_account_id INTEGER NOT NULL REFERENCES acc_accounts(id),
    result_cents INTEGER NOT NULL,              -- lucro (+) ou prejuízo (−) zerado por este lançamento
    entry_id INTEGER NOT NULL REFERENCES acc_entries(id),
    lock_on_post INTEGER NOT NULL DEFAULT 0,    -- bloquear os meses quando o rascunho for lançado
    locked_at INTEGER, locked_by INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_acc_closings ON acc_closings(company_id, entity_id, period_from, period_to);`);
});

// Frente SAL ACCOUNTING: baixa contábil do carro vendido/baixado na Frota (fleet_vehicles.sale_date/sale_cents, 087).
// Só ADICIONA: liga o carro ao rascunho da baixa (idempotência; um vivo por carro).
migration('097_contabil_baixa_veiculos', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS acc_vehicle_disposals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    vehicle_id INTEGER NOT NULL,                -- fleet_vehicles.id
    entity_id INTEGER NOT NULL,
    sale_date TEXT NOT NULL,                    -- data da venda/baixa usada no rascunho
    sale_cents INTEGER NOT NULL DEFAULT 0,      -- valor de venda usado (0 em perda/furto sem valor)
    cost_cents INTEGER NOT NULL,                -- valor de compra (custo do bem)
    accum_cents INTEGER NOT NULL,               -- depreciação acumulada calculada até a data da venda
    book_cents INTEGER NOT NULL,                -- valor contábil = custo − depreciação acumulada
    result_cents INTEGER NOT NULL,              -- ganho (+) ou perda (−) = venda − valor contábil
    mode TEXT NOT NULL,                         -- custo | ganho_perda
    entry_id INTEGER NOT NULL REFERENCES acc_entries(id),
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    UNIQUE (company_id, vehicle_id)
  );`);
});

// Unidade nos lançamentos (rodada 2 do SAL CORE, 108): coluna OPCIONAL acc_entries.unit_id, preenchida só nos rascunhos
// gerados de origens que já têm unidade (fatura e cobrança/pagamento com unidade, conta do caixa com unidade, carro
// da baixa). Lançamentos antigos e manuais ficam sem unidade. Relatórios sem filtro de unidade: exatamente como antes.
// 113 (SAL BI + ACCOUNTING r3): a depreciação dos veículos também leva a unidade do carro (um rascunho por CNPJ × unidade;
// carro sem unidade segue no rascunho sem unidade). Sem coluna nova: a soma por CNPJ é a mesma de antes.
migration('108_contabil_unidade', (d) => {
  if (!d.prepare('PRAGMA table_info(acc_entries)').all().some((c) => c.name === 'unit_id')) d.exec('ALTER TABLE acc_entries ADD COLUMN unit_id INTEGER');
  d.exec('CREATE INDEX IF NOT EXISTS idx_acc_entries_unit ON acc_entries(company_id, unit_id, date)');
});

// Frente 115 (sobras r3): PROVISÕES e ENCERRAMENTO por unidade, sem mudar os totais por CNPJ. Só ADICIONA colunas:
//  - acc_provision_models.unit_id (opcional): o rascunho da provisão leva acc_entries.unit_id; no modelo sobre
//    recebíveis vencidos, a base passa a ser só os recebíveis daquela unidade (unidade do lançamento ou do carro).
//    Vazio = como antes (CNPJ inteiro, rascunho sem unidade).
//  - acc_closings.unit_id + por_unidade: encerramento OPCIONALMENTE dividido em um rascunho por unidade (e um sem
//    unidade), cada um zerando o resultado daquela unidade contra a mesma conta de apuração. A soma das partidas por
//    conta é igual à do encerramento único do CNPJ. Sem por_unidade = exatamente como antes.
migration('115_contabil_unidade', (d) => {
  const has = (t, c) => d.prepare(`PRAGMA table_info(${t})`).all().some((x) => x.name === c);
  if (!has('acc_provision_models', 'unit_id')) d.exec('ALTER TABLE acc_provision_models ADD COLUMN unit_id INTEGER');
  if (!has('acc_closings', 'unit_id')) d.exec('ALTER TABLE acc_closings ADD COLUMN unit_id INTEGER');
  if (!has('acc_closings', 'por_unidade')) d.exec('ALTER TABLE acc_closings ADD COLUMN por_unidade INTEGER NOT NULL DEFAULT 0');
});

// ========================================================================== CONSTANTES
export const TYPES = { ativo: 'Ativo', passivo: 'Passivo', pl: 'Patrimônio líquido', receita: 'Receita', custo: 'Custo', despesa: 'Despesa' };
export const NATURES = { devedora: 'Devedora', credora: 'Credora' };
export const DEFAULT_NATURE = { ativo: 'devedora', custo: 'devedora', despesa: 'devedora', passivo: 'credora', pl: 'credora', receita: 'credora' };
export const ORIGINS = {
  manual: 'Manual', financeiro: 'Financeiro', caixa: 'Caixa', faturamento: 'Faturamento', estorno: 'Estorno',
  provisao: 'Provisão do mês', depreciacao: 'Depreciação (veículos da frota)', encerramento: 'Encerramento do resultado',
  baixa_veiculo: 'Baixa de veículo vendido/baixado',
};
export const STATUS = { rascunho: 'Rascunho', lancado: 'Lançado', descartado: 'Descartado' };
export const SOURCE_TYPES = {
  fatura: 'Fatura emitida (M06)', fin_lancamento: 'Cobrança/pagamento do Financeiro', fin_baixa: 'Baixa sem conta bancária', caixa_mov: 'Movimentação de caixa (M08)',
  acordo: 'Acordo de dívida aprovado (Cobrança)',
  recibo: 'Recibo parcial de fatura (recebido sem conta bancária)', // 207
};
const SOURCE_ORIGIN = { fatura: 'faturamento', fin_lancamento: 'financeiro', fin_baixa: 'financeiro', caixa_mov: 'caixa', acordo: 'financeiro' };
/** Cobranças criadas pelos acordos (parcelas e saldo da quebra): a dívida já estava em Clientes; não é receita nova. */
const AGREEMENT_SOURCES = new Set(['acordo', 'acordo_saldo']);
/** Acordo aprovado cujas cobranças originais continuam renegociadas (não canceladas de verdade). */
const AGREEMENT_LIVE = new Set(['ativo', 'quitado', 'quebrado']);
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
  acordo_encargos: 'Acordos de dívida: encargos (multa/juros) acrescentados na renegociação',
  acordo_descontos: 'Acordos de dívida: desconto concedido na renegociação',
  // 152: diferença entre o valor pago e o valor da cobrança/pagamento na baixa (sem regra: receita/despesa padrão)
  baixa_juros_recebidos: 'Baixa: juros/multa recebidos acima do valor da cobrança',
  baixa_descontos_concedidos: 'Baixa: desconto concedido (recebido abaixo do valor da cobrança)',
  baixa_juros_pagos: 'Baixa: juros/multa pagos acima do valor do pagamento',
  baixa_descontos_obtidos: 'Baixa: desconto obtido (pago abaixo do valor do pagamento)',
};
/** 152: regra de cada diferença na baixa e a regra usada quando ela está vazia. */
const DIFF_KEYS = {
  cliente: { mais: ['baixa_juros_recebidos', 'receita_padrao'], menos: ['baixa_descontos_concedidos', 'despesa_padrao'] },
  fornecedor: { mais: ['baixa_juros_pagos', 'despesa_padrao'], menos: ['baixa_descontos_obtidos', 'receita_padrao'] },
};
/** Origens conhecidas das cobranças/pagamentos (fin_entries.source). */
export const FIN_SOURCES = { manual: 'Manual', planilha: 'Planilha importada', manutencao: 'Manutenção (OS)', seguro: 'Seguro (apólice)', sinistro: 'Sinistro', compras: 'Compras', juridico: 'Jurídico', frota_venda: 'Venda de carro (Frota)', frota_compra: 'Compra de carro (Frota)',
  // 201 (P-200d): nomes de tela das demais origens de cobrança (antes saía o código, ex.: "rent_fechamento"). Só rótulo.
  rent_fechamento: 'Fechamento de locação', rent_prorrogacao: 'Prorrogação de locação', rent_troca: 'Troca de categoria na locação', recorrente: 'Cobrança recorrente',
  pedagio: 'Pedágio', multa_orgao: 'Multa de trânsito (órgão)', frota_taxa: 'Taxa do veículo (Frota)', frota_doc: 'Documento do veículo (Frota)', fleet_master: 'Contrato de gestão de frotas (Fleet)',
  cartao_fatura: 'Fatura de cartão', migracao_fatura: 'Fatura migrada', migracao_alienacao: 'Financiamento migrado', saldo: 'Saldo', reserva: 'Reserva', frota: 'Frota', importacao: 'Importação' };
/** Origem sem nome cadastrado: nunca o código cru — "nova_origem" vira "Nova origem". */
const finSourceLabel = (s) => FIN_SOURCES[s] || String(s).replace(/_+/g, ' ').replace(/^./, (c) => c.toUpperCase());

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
  'fin:fornecedor:manutencao': '4.1.01', 'fin:fornecedor:seguro': '4.1.04', 'fin:fornecedor:juridico': '5.1.07', 'fin:fornecedor:compras': '1.1.4.01', 'fin:fornecedor:frota_compra': '1.2.2.01', // 122: compra do carro = imobilizado (veículos)
  'fin:cliente:sinistro': '3.1.02', 'fin:cliente:juridico': '3.3.02',
  acordo_encargos: '3.3.01', acordo_descontos: '3.2.02',
  baixa_juros_recebidos: '3.3.01', baixa_descontos_concedidos: '3.2.02', baixa_juros_pagos: '5.3.01', baixa_descontos_obtidos: '3.3.01', // 152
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
// 211 (P-208n): no relatório IMPRESSO o valor leva ponto de milhar (55.742,86). CSV e planilha continuam sem (viram número).
const decMilhar = (c) => dec(c).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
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
  const a = pq('SELECT * FROM acc_accounts WHERE id = ? AND company_id = ?').get(Number(id), cid);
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
/** Lê CSV com ; ou , (detecta pelas primeiras linhas — src/core/csv-separador.js), aspas e quebra de linha dentro de aspas. */
export function parseCsv(text) {
  const s = String(text || '').replace(/^﻿/, '');
  const sep = separadorCsv(s, [';', ',']); // 214 (P-209e)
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
  if (col.nome < 0) throw fail('SEM_COLUNA', 'O arquivo precisa das colunas codigo e nome');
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
  return !!pq("SELECT 1 FROM acc_periods WHERE company_id = ? AND entity_id = ? AND period = ? AND status = 'fechado'").get(cid, entityId, periodOf(iso));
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
  const e = pq('SELECT * FROM acc_entries WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!e) throw fail('NAO_ENCONTRADO', 'Lançamento não encontrado', 404);
  return e;
}
const linesOf = (entryId) => pq(`SELECT l.*, a.code AS account_code, a.name AS account_name FROM acc_lines l JOIN acc_accounts a ON a.id = l.account_id
  WHERE l.entry_id = ? AND l.removed_at IS NULL ORDER BY l.position, l.id`).all(entryId);
function shapeEntry(cid, e, withLines = true) {
  const ent = db.prepare('SELECT razao, fantasia, cnpj FROM legal_entities WHERE id = ?').get(e.entity_id);
  return {
    ...e, code: code(e.number), status_label: STATUS[e.status] || e.status, origin_label: ORIGINS[e.origin] || e.origin,
    source_label: e.source_type ? `${SOURCE_TYPES[e.source_type] || e.source_type} #${e.source_id}` : null,
    entity_name: ent ? entityName(ent) : null, closed: isClosed(cid, e.entity_id, e.date),
    unit_name: e.unit_id ? db.prepare('SELECT name FROM units WHERE id = ? AND company_id = ?').pluck().get(e.unit_id, cid) || null : null, // 108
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

function insertEntry(cid, uid, { entity_id, date, history, doc_ref = null, origin = 'manual', source_type = null, source_id = null, lines, total, status = 'rascunho', reversal_of = null, unit_id = null }) {
  const t = now();
  // 216 (P-212e): as três instruções são preparadas uma vez (o "Gerar do Financeiro" de um mês grava milhares de
  // lançamentos e preparava as mesmas instruções de novo a cada um). Só o texto da instrução fica guardado, nenhum dado.
  const q = (insertEntry.q ||= {
    numero: db.prepare('SELECT MAX(number) FROM acc_entries WHERE company_id = ?').pluck(),
    entrada: db.prepare(`INSERT INTO acc_entries (company_id, entity_id, number, date, history, doc_ref, origin, source_type, source_id, source_key, status, total_cents, posted_at, posted_by, reversal_of, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    linha: db.prepare('INSERT INTO acc_lines (company_id, entry_id, position, account_id, debit_cents, credit_cents, memo) VALUES (?, ?, ?, ?, ?, ?, ?)'),
  });
  const number = (q.numero.get(cid) || 0) + 1;
  const id = Number(q.entrada.run(cid, entity_id, number, date, history, doc_ref, origin, source_type, source_id, source_type ? `${source_type}:${source_id}` : null,
    status, total, status === 'lancado' ? t : null, status === 'lancado' ? uid : null, reversal_of, uid, t, t).lastInsertRowid);
  lines.forEach((l, i) => q.linha.run(cid, id, i + 1, l.account_id, l.debit_cents, l.credit_cents, l.memo ?? null));
  if (unit_id != null) pq('UPDATE acc_entries SET unit_id = ? WHERE id = ?').run(Number(unit_id), id); // 108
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
  if (s) { const sa = contemSemAcento(['e.history', 'e.doc_ref'], s); where.push(`(e.history LIKE ? OR e.doc_ref LIKE ? OR CAST(e.number AS TEXT) = ? OR ${sa.sql})`); args.push(`%${s}%`, `%${s}%`, s.replace(/\D/g, '').replace(/^0+/, ''), ...sa.args); } // 220 (P-219d): sem acento
  if (account_id) { where.push('EXISTS (SELECT 1 FROM acc_lines l WHERE l.entry_id = e.id AND l.removed_at IS NULL AND l.account_id = ?)'); args.push(Number(account_id)); }
  const u55 = clausulaP55(actor, cid, 'e.unit_id'); // 172 (P-55): restrito vê só as suas unidades
  const rows = comTeto(`SELECT e.* FROM acc_entries e WHERE ${where.join(' AND ')}${u55.sql} ORDER BY e.date DESC, e.number DESC`, [...args, ...u55.args], 500); // 219 (P-215a)
  return levarTeto(rows, rows.map((e) => shapeEntry(cid, e)));
}
export function entryDetail(cid, actor, id) { viewer(actor); const e = entryRow(cid, id); if (!vePelaUnidadeP55(actor, cid, e.unit_id)) throw naoEncontradoP55(); return shapeEntry(cid, e); } // 172 (P-55)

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

function postOne(cid, u, e, actor = null) {
  if (e.status !== 'rascunho') throw fail('NAO_RASCUNHO', e.status === 'lancado' ? `${code(e.number)} já está lançado` : `${code(e.number)} foi descartado`);
  assertOpen(cid, e.entity_id, e.date);
  const lines = linesOf(e.id).map((l) => ({ account_id: l.account_id, debit_cents: l.debit_cents, credit_cents: l.credit_cents, memo: l.memo }));
  const { total } = cleanLines(cid, lines); // confere de novo (conta pode ter sido desativada)
  const closing = e.origin === 'encerramento' ? beforePostClosing(cid, e, lines) : null;
  pq("UPDATE acc_entries SET status = 'lancado', total_cents = ?, posted_at = ?, posted_by = ?, updated_at = ? WHERE id = ? AND status = 'rascunho'").run(total, now(), u.id, now(), e.id);
  audit(cid, who(u), 'contabil.lancado', 'acc_entry', e.id, { total_cents: total, data: e.date, origem: e.origin });
  if (closing?.lock_on_post && actor && can(actor, 'contabil.fechar')) lockClosingMonths(cid, u, closing);
}
/** Lança um rascunho (decisão de uma pessoa). */
export function postEntry(cid, actor, id) {
  const u = launcher(actor);
  const e = entryRow(cid, id);
  db.transaction(() => postOne(cid, u, e, actor))();
  return shapeEntry(cid, entryRow(cid, e.id));
}
/** Lança vários rascunhos (cada um confere sozinho; os que falham ficam rascunho, com o motivo). */
export function postBatch(cid, actor, b = {}) {
  const u = launcher(actor);
  const ids = (Array.isArray(b.ids) ? b.ids : []).map(Number).filter(Boolean).slice(0, 1000);
  if (!ids.length) throw fail('NADA_SELECIONADO', 'Selecione os rascunhos para lançar');
  const posted = []; const errors = [];
  for (const id of ids) {
    try { const e = entryRow(cid, id); db.transaction(() => postOne(cid, u, e, actor))(); posted.push(id); } catch (err) { errors.push({ id, error: err.message }); }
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
  if (CLOSING_ORIGINS.has(e.origin) && !closingLinkActive(cid, e)) throw fail('JA_GERADO_DE_NOVO', 'Este rascunho do fechamento do mês já foi gerado de novo (outro rascunho ocupa o lugar dele): use o novo');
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
    rid = insertEntry(cid, u.id, { entity_id: e.entity_id, date, history: `Estorno de ${code(e.number)}: ${e.history}`.slice(0, 300), doc_ref: e.doc_ref, origin: 'estorno', lines, total: e.total_cents, status: 'lancado', reversal_of: e.id, unit_id: e.unit_id ?? null });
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
  for (const r of seen) if (/^[a-z_]{1,20}$/.test(r.source) && !AGREEMENT_SOURCES.has(r.source)) fins.set(`fin:${r.audience}:${r.source}`, [r.audience, r.source]);
  const finRules = [...fins.entries()].map(([key, [aud, s]]) => ({ key, label: `${aud === 'cliente' ? 'A receber' : 'A pagar'} · origem ${finSourceLabel(s)}`, ...acc(key) }));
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
const linked = (cid, type, id) => !!pq('SELECT 1 FROM acc_entries WHERE company_id = ? AND source_key = ?').get(cid, `${type}:${id}`);
/**
 * 120: o saldo de uma baixa parcial (114, source 'saldo', source_ref '<id da cobrança de origem>:<n>') não é receita nova
 * quando a cobrança de origem (ou uma acima dela) já foi contabilizada pelo valor cheio, de antes da baixa parcial —
 * a baixa parcial muda o valor da original para o recebido. Contabilizada depois (já pelo valor recebido), o saldo entra.
 */
function balanceCovered(cid, f) {
  let cur = f;
  for (let i = 0; i < 50 && cur?.source === 'saldo'; i++) {
    const parent = db.prepare('SELECT id, amount_cents, source, source_ref FROM fin_entries WHERE id = ? AND company_id = ?').get(Number(String(cur.source_ref || '').split(':')[0]), cid);
    if (!parent) return false;
    const acc = db.prepare("SELECT total_cents FROM acc_entries WHERE company_id = ? AND source_key = ? AND status IN ('rascunho','lancado') AND reversed_at IS NULL").get(cid, `fin_lancamento:${parent.id}`);
    if (acc) return acc.total_cents > parent.amount_cents;
    cur = parent;
  }
  return false;
}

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
  const push = (p0, need) => {
    const { split, ...p } = p0;
    if (split) p.amount = split.reduce((t, [d]) => t + d, 0); // 152: total = soma dos débitos
    if (entityFilter && p.entity_id !== entityFilter) return;
    const missing = need.filter(([, acc]) => !acc).map(([k]) => k);
    if (!p.entity_id) return pend.push({ ...p, reason: 'Sem empresa do grupo (CNPJ) padrão cadastrada' });
    if (missing.length) return pend.push({ ...p, reason: `Sem conta no de-para: ${missing.map(label).join(', ')}` });
    if (isClosed(cid, p.entity_id, p.date)) return pend.push({ ...p, reason: 'Mês fechado para este CNPJ' });
    // 2 regras = débito/crédito do valor todo; 152: com `split`, cada regra traz o próprio débito/crédito (diferença na baixa)
    const ln = (a, d, c) => ({ account_id: a.id, account_code: a.code, account_name: a.name, debit_cents: d, credit_cents: c });
    const lines = split ? need.map(([, a], i) => ln(a, split[i][0], split[i][1]))
      : [ln(need[0][1], p.amount, 0), ln(need[1][1], 0, p.amount)];
    out.push({ ...p, lines });
  };
  /**
   * 152: baixa com valor diferente do esperado (juros/multa a mais, desconto a menos). Sem diferença devolve null
   * (lançamento de 2 partidas de sempre). Com diferença: [regras, split] — o banco/baixa pelo valor que entrou ou saiu,
   * Clientes/Fornecedores pelo valor esperado e a diferença na regra própria (vazia → receita/despesa padrão).
   * `cash` = regra do banco/baixa sem conta; `party` = clientes/fornecedores; `paid` e `expected` positivos.
   */
  const diffSplit = (audience, cash, party, paid, expected) => {
    const diff = paid - expected;
    if (!diff || expected <= 0) return null;
    const [k, fb] = DIFF_KEYS[audience][diff > 0 ? 'mais' : 'menos'];
    const dk = map.get(k) ? k : fb;
    const dl = [dk, map.get(dk)];
    const abs = Math.abs(diff);
    if (audience === 'cliente') { // D banco paid · C clientes expected · (C juros | D desconto)
      return [[cash, party, dl], [[paid, 0], [0, expected], diff > 0 ? [0, abs] : [abs, 0]]];
    } // D fornecedores expected · C banco paid · (D juros | C desconto)
    return [[party, cash, dl], [[expected, 0], [0, paid], diff > 0 ? [abs, 0] : [0, abs]]];
  };
  const seenOrLinked = (type, id) => { if (linked(cid, type, id)) { already++; return true; } return false; };

  // 1) FATURAS emitidas (competência = data de emissão): D clientes / C receita das faturas
  for (const x of db.prepare("SELECT * FROM invoices WHERE company_id = ? AND status <> 'cancelada' AND issue_date BETWEEN ? AND ? ORDER BY issue_date, id").all(cid, from, to)) {
    if (seenOrLinked('fatura', x.id) || x.total_cents <= 0) continue;
    // 120: fatura de uma cobrança que já existia (fechamento, prorrogação…) e que já foi contabilizada: a receita já entrou
    if (x.fin_entry_id && linked(cid, 'fin_lancamento', x.fin_entry_id) && db.prepare("SELECT 1 FROM fin_entries WHERE id = ? AND company_id = ? AND source <> 'faturamento'").get(x.fin_entry_id, cid)) { already++; continue; }
    push({ source_type: 'fatura', source_id: x.id, entity_id: x.entity_id, unit_id: x.unit_id ?? null, date: x.issue_date, amount: x.total_cents, history: `Fatura nº ${x.number} — ${x.customer_name}`.slice(0, 300), doc_ref: `Fatura ${x.number}` },
      [['clientes', map.get('clientes')], ['fatura_receita', map.get('fatura_receita')]]);
  }
  // 2) COBRANÇAS e PAGAMENTOS do Financeiro (reconhecidos na data do registro); os da fatura já entraram em (1)
  // 120: a cobrança que ganhou fatura (fatura ativa ligada a ela) entra pela fatura em (1), não aqui de novo
  for (const f of db.prepare(`SELECT * FROM fin_entries f WHERE company_id = ? AND status <> 'cancelado' AND source <> 'faturamento'
    AND NOT (NOT EXISTS (SELECT 1 FROM acc_entries a WHERE a.company_id = f.company_id AND a.source_key = 'fin_lancamento:' || f.id)
      AND EXISTS (SELECT 1 FROM invoices i WHERE i.company_id = f.company_id AND i.fin_entry_id = f.id AND i.status <> 'cancelada')) ORDER BY id`).all(cid)) {
    const date = dayOf(f.created_at);
    // 107: a conta a receber da venda do carro (source 'frota_venda') não vira receita: a baixa do veículo já reconhece a venda
    if (date < from || date > to || AGREEMENT_SOURCES.has(f.source) || f.source === 'frota_venda' || seenOrLinked('fin_lancamento', f.id) || f.amount_cents <= 0) continue;
    if (f.source === 'saldo' && balanceCovered(cid, f)) { already++; continue; } // 120: saldo da baixa parcial já contado na original
    const ruleKey = `fin:${f.audience}:${f.source}`;
    const p = { source_type: 'fin_lancamento', source_id: f.id, entity_id: defEnt, unit_id: f.unit_id ?? null, date, amount: f.amount_cents, history: `${f.audience === 'cliente' ? 'A receber' : 'A pagar'}: ${f.description}${f.name ? ` · ${f.name}` : ''}`.slice(0, 300), doc_ref: f.ref || `Fin ${f.id}` };
    if (f.audience === 'cliente') {
      const rk = map.get(ruleKey) ? ruleKey : 'receita_padrao';
      push(p, [['clientes', map.get('clientes')], [rk, map.get(rk)]]);
    } else {
      // 122: a compra do carro é imobilizado, nunca despesa: sem regra própria no de-para fica pendente (não cai na despesa padrão)
      const rk = map.get(ruleKey) || f.source === 'frota_compra' ? ruleKey : 'despesa_padrao';
      push(p, [[rk, map.get(rk)], ['fornecedores', map.get('fornecedores')]]);
    }
  }
  // 3) BAIXAS dadas no Financeiro SEM conta bancária (com conta, a movimentação de caixa (4) cuida)
  for (const f of db.prepare(`SELECT f.*, (SELECT i.entity_id FROM invoices i WHERE i.fin_entry_id = f.id AND i.company_id = f.company_id LIMIT 1) AS inv_entity
    FROM fin_entries f WHERE f.company_id = ? AND f.status = 'pago' AND f.paid_at BETWEEN ? AND ?
    AND NOT EXISTS (SELECT 1 FROM fin_movements m WHERE m.fin_entry_id = f.id AND m.kind <> 'estorno' AND m.reversed_at IS NULL) ORDER BY f.paid_at, f.id`).all(cid, from, to)) {
    // 152: a movimentação ESTORNADA no Caixa não conta (antes a nova baixa sem conta depois do estorno sumia da Contabilidade)
    if (seenOrLinked('fin_baixa', f.id)) continue;
    const amount = f.paid_cents || f.amount_cents;
    if (amount <= 0) continue;
    const p = { source_type: 'fin_baixa', source_id: f.id, entity_id: f.inv_entity || defEnt, unit_id: f.unit_id ?? null, date: f.paid_at, amount, history: `${f.audience === 'cliente' ? 'Recebimento' : 'Pagamento'}: ${f.description}${f.name ? ` · ${f.name}` : ''}`.slice(0, 300), doc_ref: f.ref || `Fin ${f.id}` };
    const sp = diffSplit(f.audience === 'cliente' ? 'cliente' : 'fornecedor', ['baixa_sem_conta', map.get('baixa_sem_conta')],
      f.audience === 'cliente' ? ['clientes', map.get('clientes')] : ['fornecedores', map.get('fornecedores')], amount, f.amount_cents);
    if (sp) push({ ...p, split: sp[1] }, sp[0]);
    else if (f.audience === 'cliente') push(p, [['baixa_sem_conta', map.get('baixa_sem_conta')], ['clientes', map.get('clientes')]]);
    else push(p, [['fornecedores', map.get('fornecedores')], ['baixa_sem_conta', map.get('baixa_sem_conta')]]);
  }
  // 4) MOVIMENTAÇÕES DE CAIXA: entrada D banco / C contrapartida; saída D contrapartida / C banco
  const movs = db.prepare(`SELECT m.*, a.entity_id AS acc_entity, a.type AS acc_type, a.name AS acc_name${tableHas('fin_accounts', 'unit_id') ? ', a.unit_id AS acc_unit' : ''} FROM fin_movements m JOIN fin_accounts a ON a.id = m.account_id
    WHERE m.company_id = ? AND m.date BETWEEN ? AND ? ORDER BY m.date, m.id`).all(cid, from, to);
  const movRow = db.prepare('SELECT * FROM fin_movements WHERE id = ? AND company_id = ?');
  const finAud = db.prepare('SELECT audience, amount_cents, received_cents FROM fin_entries WHERE id = ? AND company_id = ?');
  const catParent = db.prepare('SELECT parent_id FROM fin_categories WHERE id = ? AND company_id = ?');
  for (const m of movs) {
    if (seenOrLinked('caixa_mov', m.id) || !m.amount_cents) continue;
    const eff = m.kind === 'estorno' && m.reversal_of ? movRow.get(m.reversal_of, cid) || m : m;
    const bankKey = map.get(`conta:${m.account_id}`) ? `conta:${m.account_id}` : m.acc_type === 'caixa' ? 'caixa_padrao' : 'banco_padrao';
    let cpKey; let fe = null;
    if (eff.fin_entry_id) { fe = finAud.get(eff.fin_entry_id, cid); cpKey = fe?.audience === 'fornecedor' ? 'fornecedores' : 'clientes'; }
    else if (eff.kind === 'transferencia') cpKey = 'transferencias';
    else {
      if (eff.category_id) {
        if (map.get(`cat:${eff.category_id}`)) cpKey = `cat:${eff.category_id}`;
        else { const par = catParent.get(eff.category_id, cid)?.parent_id; if (par && map.get(`cat:${par}`)) cpKey = `cat:${par}`; }
      }
      if (!cpKey) cpKey = eff.amount_cents > 0 ? 'receita_padrao' : 'despesa_padrao';
    }
    const amount = Math.abs(m.amount_cents);
    const p = { source_type: 'caixa_mov', source_id: m.id, entity_id: m.acc_entity || defEnt, unit_id: m.acc_unit ?? null, date: m.date, amount, history: `${m.acc_name}: ${m.description}`.slice(0, 300), doc_ref: `Caixa ${m.id}` };
    const bank = [bankKey, map.get(bankKey)]; const cp = [cpKey, map.get(cpKey)];
    // 152: baixa de cobrança/pagamento com valor diferente do saldo esperado (valor − recibo parcial da fatura)
    const aud = fe?.audience === 'fornecedor' ? 'fornecedor' : 'cliente';
    const sp = fe && eff.kind !== 'transferencia' && (aud === 'cliente' ? eff.amount_cents > 0 : eff.amount_cents < 0)
      ? diffSplit(aud, bank, cp, Math.abs(eff.amount_cents), Math.max(0, fe.amount_cents - Number(fe.received_cents || 0))) : null;
    if (sp) {
      // estorno: as mesmas partidas da baixa original, com débito e crédito trocados
      const split = m.id !== eff.id ? sp[1].map(([d, c]) => [c, d]) : sp[1];
      push({ ...p, split }, sp[0]);
    } else push(p, m.amount_cents > 0 ? [bank, cp] : [cp, bank]);
  }
  // 4b) 207: RECIBO PARCIAL de fatura cujo SALDO foi baixado no Caixa. A movimentação do Caixa (4) credita em Clientes só o
  // saldo (valor − recibo parcial); o recibo parcial, dado no Faturamento sem conta bancária, não tinha lançamento nenhum e
  // "Clientes" ficava para sempre com esse resto. Entra aqui como a baixa sem conta (3): D baixa sem conta / C clientes, na
  // data da baixa do saldo. Quando a fatura é quitada SEM conta, a baixa (3) já leva o valor todo e nada entra aqui.
  // 225 (P-216a): o "+" em m.company_id só escolhe o caminho — a data da última baixa de CADA cobrança é procurada pelo índice da
  // cobrança (idx_fin_mov_entry). Sem ele o banco, para achar o MAX(date), percorria o índice (empresa, data) inteiro para cada
  // recibo: 48 s por mês gerado com 18 mil recibos e 24 mil movimentações. O resultado da consulta é o mesmo.
  if (tableExists('receipts')) {
    for (const r of db.prepare(`SELECT r.id, r.number, r.amount_cents, r.payer_name, i.number AS inv_number, i.entity_id AS inv_entity, f.unit_id,
        (SELECT MAX(m.date) FROM fin_movements m WHERE +m.company_id = f.company_id AND m.fin_entry_id = f.id AND m.kind <> 'estorno' AND m.reversed_at IS NULL) AS baixa
      FROM receipts r JOIN invoices i ON i.id = r.invoice_id AND i.company_id = r.company_id JOIN fin_entries f ON f.id = i.fin_entry_id AND f.company_id = i.company_id
      WHERE r.company_id = ? AND r.status = 'emitido' AND i.status <> 'cancelada' AND f.status = 'pago' AND f.audience = 'cliente' AND r.id IS NOT COALESCE(i.paid_receipt_id, 0) ORDER BY r.id`).all(cid)) {
      if (!r.baixa || r.baixa < from || r.baixa > to || r.amount_cents <= 0 || seenOrLinked('recibo', r.id)) continue;
      push({ source_type: 'recibo', source_id: r.id, entity_id: r.inv_entity || defEnt, unit_id: r.unit_id ?? null, date: r.baixa, amount: r.amount_cents, history: `Recibo parcial nº ${r.number} da Fatura nº ${r.inv_number} — ${r.payer_name}`.slice(0, 300), doc_ref: `Recibo ${r.number}` },
        [['baixa_sem_conta', map.get('baixa_sem_conta')], ['clientes', map.get('clientes')]]);
    }
  }
  // 5) ACORDOS de dívida aprovados (Cobrança, 088): as cobranças originais já estão em Clientes e as parcelas não
  //    são receita nova; só a DIFERENÇA do acordo (total − original = encargos − desconto) vira lançamento, na data
  //    da aprovação. Encargos: D Clientes / C encargos. Desconto: D descontos / C Clientes. CNPJ: o da fatura das
  //    cobranças renegociadas, se for um só; senão o padrão.
  if (tableExists('fin_agreements')) {
    for (const a of db.prepare("SELECT * FROM fin_agreements WHERE company_id = ? AND approved_at IS NOT NULL AND status IN ('ativo','quitado','quebrado') ORDER BY approved_at, id").all(cid)) {
      const date = dayOf(a.approved_at);
      if (date < from || date > to || seenOrLinked('acordo', a.id)) continue;
      const diff = a.total_cents - a.original_cents;
      if (!diff) continue;
      const ents = db.prepare(`SELECT DISTINCT i.entity_id FROM fin_agreement_items it JOIN invoices i ON i.fin_entry_id = it.fin_entry_id AND i.company_id = ? WHERE it.agreement_id = ?`).pluck().all(cid, a.id);
      const p = { source_type: 'acordo', source_id: a.id, entity_id: ents.length === 1 ? ents[0] : defEnt, date, amount: Math.abs(diff),
        history: `Acordo ${a.number} — ${diff > 0 ? 'encargos da renegociação' : 'desconto concedido na renegociação'}${a.name ? ` · ${a.name}` : ''}`.slice(0, 300), doc_ref: `Acordo ${a.number}` };
      if (diff > 0) push(p, [['clientes', map.get('clientes')], ['acordo_encargos', map.get('acordo_encargos')]]);
      else push(p, [['acordo_descontos', map.get('acordo_descontos')], ['clientes', map.get('clientes')]]);
    }
  }
  return { out, pend, already };
}
const tableExists = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
/** A cobrança cancelada foi renegociada num acordo que continua valendo? (então não é divergência) */
function renegotiated(cid, finEntryId) {
  if (!tableExists('fin_agreement_items')) return false;
  return !!db.prepare(`SELECT 1 FROM fin_agreement_items it JOIN fin_agreements a ON a.id = it.agreement_id
    WHERE it.fin_entry_id = ? AND a.company_id = ? AND a.status IN ('ativo','quitado','quebrado') LIMIT 1`).get(finEntryId, cid);
}

/** 152: soma dos saldos de baixa parcial (114) ainda valendo, descendo pelos saldos dos saldos. */
function saldoChildren(cid, id, depth = 0) {
  if (depth > 50) return 0;
  let total = 0;
  for (const c of db.prepare("SELECT id, amount_cents FROM fin_entries WHERE company_id = ? AND source = 'saldo' AND source_ref LIKE ? AND status <> 'cancelado'").all(cid, `${id}:%`)) {
    total += c.amount_cents + saldoChildren(cid, c.id, depth + 1);
  }
  return total;
}
/** Lançamentos (não estornados) cuja origem foi cancelada ou desfeita depois: precisam de estorno/descarte. */
function divergences(cid, entityFilter) {
  const rows = db.prepare(`SELECT e.* FROM acc_entries e WHERE e.company_id = ? AND e.source_key IS NOT NULL AND e.status IN ('rascunho','lancado') AND e.reversed_at IS NULL ${entityFilter ? 'AND e.entity_id = ?' : ''}`).all(cid, ...(entityFilter ? [entityFilter] : []));
  const out = [];
  // 216 (P-212e): cada lançamento contabilizado confere a sua origem (1 a 3 consultas). As consultas eram PREPARADAS de
  // novo a cada lançamento — com 51 mil lançamentos, 60% do tempo de "Gerar do Financeiro" (1 s por mês gerado). Agora
  // cada consulta é preparada uma vez por chamada; o que se lê do banco, e a ordem em que se lê, é igual.
  const prep = {};
  const q = (k, sql) => (prep[k] ||= db.prepare(sql));
  const temAcordos = tableExists('fin_agreements'); const temRecibos = tableExists('receipts');
  const statusFin = (id) => q('fin', 'SELECT status FROM fin_entries WHERE id = ? AND company_id = ?').get(id, cid);
  for (const e of rows) {
    let why = null;
    if (e.source_type === 'fatura') { const x = q('fat', 'SELECT status FROM invoices WHERE id = ? AND company_id = ?').get(e.source_id, cid); if (!x || x.status === 'cancelada') why = 'A fatura foi cancelada'; }
    if (e.source_type === 'fin_lancamento') { const f = statusFin(e.source_id); if (!f || (f.status === 'cancelado' && !renegotiated(cid, e.source_id))) why = 'A cobrança/pagamento foi cancelada no Financeiro'; }
    if (e.source_type === 'acordo') { const a = temAcordos ? q('aco', 'SELECT status FROM fin_agreements WHERE id = ? AND company_id = ?').get(e.source_id, cid) : null; if (!a || !AGREEMENT_LIVE.has(a.status)) why = 'O acordo foi cancelado na Cobrança (as cobranças originais voltaram)'; }
    if (e.source_type === 'fin_baixa') {
      const f = statusFin(e.source_id);
      if (!f || f.status !== 'pago') why = 'A baixa foi desfeita no Financeiro';
      // 152: a baixa sem conta já contabilizada ganhou movimentação no Caixa depois (o dinheiro entraria duas vezes)
      else if (q('mov', "SELECT 1 FROM fin_movements WHERE company_id = ? AND fin_entry_id = ? AND kind <> 'estorno' AND reversed_at IS NULL").get(cid, e.source_id)) why = 'A baixa sem conta ganhou movimentação no Caixa depois (o dinheiro entraria duas vezes)';
    }
    if (e.source_type === 'recibo') { // 207: recibo cancelado, ou a baixa do saldo no Caixa foi estornada
      const r = temRecibos ? q('rec', `SELECT r.status, (SELECT 1 FROM fin_movements m WHERE m.company_id = r.company_id AND m.fin_entry_id = i.fin_entry_id AND m.kind <> 'estorno' AND m.reversed_at IS NULL) AS baixa
        FROM receipts r JOIN invoices i ON i.id = r.invoice_id WHERE r.id = ? AND r.company_id = ?`).get(e.source_id, cid) : null;
      if (!r || r.status !== 'emitido') why = 'O recibo parcial foi cancelado';
      else if (!r.baixa) why = 'A baixa do saldo da fatura no Caixa foi estornada';
    }
    let action = e.status === 'rascunho' ? 'Descarte o rascunho' : 'Estorne o lançamento';
    // 152: valor da cobrança/pagamento alterado depois de contabilizado (o saldo de baixa parcial conta junto)
    if (!why && e.source_type === 'fin_lancamento') {
      const f = q('val', 'SELECT amount_cents, status FROM fin_entries WHERE id = ? AND company_id = ?').get(e.source_id, cid);
      if (f && f.status !== 'cancelado' && f.amount_cents !== e.total_cents && f.amount_cents + saldoChildren(cid, e.source_id) !== e.total_cents) {
        why = `O valor no Financeiro (${brl(f.amount_cents)}) não bate com o contabilizado (${brl(e.total_cents)})`;
        action = e.status === 'rascunho' ? 'Corrija o valor do rascunho' : 'Estorne o lançamento e gere de novo';
      }
    }
    if (why) out.push({ id: e.id, code: code(e.number), date: e.date, history: e.history, status: e.status, status_label: STATUS[e.status], reason: why, action });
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
        ids.push(insertEntry(cid, u.id, { entity_id: p.entity_id, date: p.date, history: p.history, doc_ref: p.doc_ref, origin: SOURCE_ORIGIN[p.source_type], source_type: p.source_type, source_id: p.source_id, lines: p.lines, total: p.amount, unit_id: p.unit_id ?? null }));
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

/** Situação de um período para conferência (lote ao escritório): rascunhos, origens ainda não geradas, pendências e divergências. Sem checar permissão: uso interno. */
export function periodReadiness(cid, from, to, entityId) {
  const { out, pend } = proposals(cid, from, to, entityId || null);
  return {
    rascunhos: db.prepare(`SELECT COUNT(*) FROM acc_entries WHERE company_id = ? AND status = 'rascunho' AND date BETWEEN ? AND ? ${entityId ? 'AND entity_id = ?' : ''}`).pluck().get(cid, from, to, ...(entityId ? [entityId] : [])),
    lancados: db.prepare(`SELECT COUNT(*) FROM acc_entries WHERE company_id = ? AND status = 'lancado' AND date BETWEEN ? AND ? ${entityId ? 'AND entity_id = ?' : ''}`).pluck().get(cid, from, to, ...(entityId ? [entityId] : [])),
    nao_gerados: out.length, pendentes: pend.length, divergencias: divergences(cid, entityId || null).length,
    fechado: entityId ? isClosed(cid, entityId, from) : false,
  };
}
/** CSV de um relatório (balancete, dre ou razao) sem registrar auditoria (quem chama audita) — usado pelo lote mensal. */
export function reportCsv(cid, actor, kind, b = {}) { viewer(actor); return toCsv(table(kind, compute(cid, actor, kind, b))); }

// ========================================================================== RELATÓRIOS
function periodArgs(cid, b) {
  const from = dateOr(b.from, 'Início', `${periodOf(today())}-01`);
  const to = dateOr(b.to, 'Fim', today() < monthEnd(periodOf(from)) ? today() : monthEnd(periodOf(from)));
  if (to < from) throw fail('PERIODO_INVALIDO', 'O fim do período é antes do início');
  const ent = b.entity_id ? entityRow(cid, b.entity_id) : null;
  return { from, to, ent, unit: unitArg(cid, b.unit_id) };
}
/** 108: filtro OPCIONAL por unidade nos relatórios (só lançamentos com essa unidade). Vazio = sem filtro (como antes). */
function unitArg(cid, raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  const u = db.prepare('SELECT id, name FROM units WHERE id = ? AND company_id = ?').get(Number(raw), cid);
  if (!u) throw fail('UNIDADE_INVALIDA', 'Unidade não encontrada', 404);
  return u;
}
const UNIT_REPORT_NOTE = 'Filtro por unidade: só os lançamentos com unidade (gerados de faturas, cobranças, contas do caixa e baixas e depreciação de carros que têm unidade). Lançamentos manuais e antigos ficam sem unidade e só aparecem sem o filtro.';
/** Somas por conta analítica: prev (antes de from, D−C), deb e cre (no período). Só lançados. */
function sums(cid, from, to, entityId, { semEncerramento = false, unitId = null } = {}) {
  const rows = db.prepare(`SELECT l.account_id,
      COALESCE(SUM(CASE WHEN e.date < @from THEN l.debit_cents - l.credit_cents END), 0) AS prev,
      COALESCE(SUM(CASE WHEN e.date >= @from THEN l.debit_cents END), 0) AS deb,
      COALESCE(SUM(CASE WHEN e.date >= @from THEN l.credit_cents END), 0) AS cre
    FROM acc_lines l JOIN acc_entries e ON e.id = l.entry_id
    WHERE e.company_id = @cid AND e.status = 'lancado' AND l.removed_at IS NULL AND e.date <= @to ${entityId ? 'AND e.entity_id = @ent' : ''}
      ${semEncerramento ? "AND e.origin <> 'encerramento'" : ''}${unitId ? ' AND e.unit_id = @unit' : ''}
    GROUP BY l.account_id`).all({ cid, from, to, ...(entityId ? { ent: entityId } : {}), ...(unitId ? { unit: unitId } : {}) });
  return new Map(rows.map((r) => [r.account_id, r]));
}
const sideOf = (c) => (c > 0 ? 'D' : c < 0 ? 'C' : '');

/** BALANCETE DE VERIFICAÇÃO: por conta, saldo anterior, débitos, créditos e saldo atual; sintéticas somam as filhas. */
export function balancete(cid, actor, b = {}) {
  viewer(actor);
  const { from, to, ent, unit } = periodArgs(cid, b);
  const s = sums(cid, from, to, ent?.id, { unitId: unit?.id });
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
  return { from, to, entity: ent ? { id: ent.id, name: entityName(ent) } : null, rows, totals, ...(unit ? { unit, unit_note: UNIT_REPORT_NOTE } : {}) };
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
/**
 * DRE sem checar permissão (uso interno: estimativa do Lucro Real no Fiscal, M16; Orçamento). O lançamento de
 * ENCERRAMENTO do resultado (que zera as contas de resultado contra a apuração) não entra: a DRE mostra o
 * resultado apurado do período mesmo depois do encerramento. O balancete e o razão mostram o encerramento.
 */
export function dreData(cid, b = {}) {
  const { from, to, ent, unit } = periodArgs(cid, b);
  const s = sums(cid, from, to, ent?.id, { semEncerramento: true, unitId: unit?.id });
  const accounts = db.prepare("SELECT * FROM acc_accounts WHERE company_id = ? AND type IN ('receita','custo','despesa')").all(cid).sort((x, y) => codeSort(x.code, y.code));
  const groups = DRE_GROUPS.map((g) => {
    const contas = accounts.filter((a) => a.type === g.key && a.analytic).map((a) => { const r = s.get(a.id); const v = r ? (g.sign < 0 ? r.cre - r.deb : r.deb - r.cre) : 0; return { id: a.id, code: a.code, name: a.name, valor_cents: v }; }).filter((x) => x.valor_cents);
    return { key: g.key, label: g.label, total_cents: contas.reduce((x, c) => x + c.valor_cents, 0), contas };
  });
  const [rec, cus, des] = groups.map((g) => g.total_cents);
  return { from, to, entity: ent ? { id: ent.id, name: entityName(ent) } : null, groups, receitas_cents: rec, custos_cents: cus, resultado_bruto_cents: rec - cus, despesas_cents: des, resultado_cents: rec - cus - des, ...(unit ? { unit, unit_note: UNIT_REPORT_NOTE } : {}) };
}

/** RAZÃO de uma conta (sintética: soma as filhas): saldo anterior, cada partida com saldo corrido, saldo final. */
export function razao(cid, actor, b = {}) {
  viewer(actor);
  const { from, to, ent, unit } = periodArgs(cid, b);
  const a = accountRow(cid, b.account_id);
  const ids = db.prepare('SELECT id FROM acc_accounts WHERE company_id = ? AND (id = ? OR code LIKE ?)').pluck().all(cid, a.id, `${a.code}.%`);
  const ph = ids.map(() => '?').join(',');
  const entArgs = [...(ent ? [ent.id] : []), ...(unit ? [unit.id] : [])];
  const unitSql = unit ? ' AND e.unit_id = ?' : ''; // 108
  const prev = db.prepare(`SELECT COALESCE(SUM(l.debit_cents - l.credit_cents), 0) FROM acc_lines l JOIN acc_entries e ON e.id = l.entry_id
    WHERE e.company_id = ? AND e.status = 'lancado' AND l.removed_at IS NULL AND e.date < ? AND l.account_id IN (${ph}) ${ent ? 'AND e.entity_id = ?' : ''}${unitSql}`).pluck().get(cid, from, ...ids, ...entArgs);
  let bal = prev;
  const lines = db.prepare(`SELECT e.id AS entry_id, e.number, e.date, e.history, e.doc_ref, e.origin, l.debit_cents, l.credit_cents, l.memo, ac.code AS account_code, ac.name AS account_name
    FROM acc_lines l JOIN acc_entries e ON e.id = l.entry_id JOIN acc_accounts ac ON ac.id = l.account_id
    WHERE e.company_id = ? AND e.status = 'lancado' AND l.removed_at IS NULL AND e.date BETWEEN ? AND ? AND l.account_id IN (${ph}) ${ent ? 'AND e.entity_id = ?' : ''}${unitSql}
    ORDER BY e.date, e.number, l.position`).all(cid, from, to, ...ids, ...entArgs)
    .map((l) => { bal += l.debit_cents - l.credit_cents; return { ...l, code: code(l.number), saldo_cents: bal }; });
  return {
    from, to, entity: ent ? { id: ent.id, name: entityName(ent) } : null, account: shapeAccount(a), saldo_anterior_cents: prev, lines,
    debitos_cents: lines.reduce((x, l) => x + l.debit_cents, 0), creditos_cents: lines.reduce((x, l) => x + l.credit_cents, 0), saldo_final_cents: bal,
    ...(unit ? { unit, unit_note: UNIT_REPORT_NOTE } : {}),
  };
}

// ---------- tabelas para CSV/XLSX/HTML ----------
const sval = (c) => `${dec(Math.abs(c))}${c ? ` ${sideOf(c)}` : ''}`;
function table(kind, r, numeric = false, milhar = false) {
  const n = (c) => (numeric ? Number((c / 100).toFixed(2)) : milhar ? decMilhar(c) : dec(c));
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
  const s55 = escopoP55(actor, cid); // 172 (P-55): restrito só tira relatório de uma das suas unidades
  if (s55) {
    if ((b.unit_id === undefined || b.unit_id === null || b.unit_id === '') && s55.length === 1) b = { ...b, unit_id: s55[0] };
    if (!s55.includes(Number(b.unit_id))) throw Object.assign(new Error('Escolha uma das suas unidades para o relatório'), { code: 'FORA_DA_UNIDADE', status: 403 });
  }
  if (kind === 'balancete') return balancete(cid, actor, b);
  if (kind === 'dre') return dre(cid, actor, b);
  if (kind === 'razao') return razao(cid, actor, b);
  throw fail('RELATORIO_INVALIDO', 'Relatório inválido');
}
/**
 * 179 (P-176a): marca do relatório impresso — o logo oficial quando a empresa do relatório é SAL (como antes); o logo
 * PRÓPRIO quando é CNPJ de outra marca ou empresa licenciada com logo cadastrado (frente 176); senão nada.
 */
function marcaRelatorio(cid, entity) {
  const e = entity?.id ? db.prepare('SELECT razao, fantasia FROM legal_entities WHERE id = ? AND company_id = ?').get(entity.id, cid) : null;
  return marcaOuLogo(cid, e ? [e.razao, e.fantasia].filter(Boolean) : [], { faixa: true });
}
/** Relatório em csv | xlsx | html (para imprimir/salvar em PDF). */
export function reportFile(cid, actor, kind, fmt, b = {}) {
  const u = viewer(actor);
  const r = compute(cid, actor, kind, b);
  const base = `${kind}_${r.from}_${r.to}`;
  audit(cid, who(u), 'contabil.relatorio', 'acc_report', null, { relatorio: kind, formato: fmt, de: r.from, ate: r.to, entity_id: r.entity?.id || null, ...(r.unit ? { unit_id: r.unit.id } : {}) });
  if (fmt === 'csv') return { mime: 'text/csv; charset=utf-8', name: `${base}.csv`, body: toCsv(table(kind, r)) };
  if (fmt === 'xlsx') return { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', name: `${base}.xlsx`, body: writeXlsx(table(kind, r, true), TITLES[kind]) };
  if (fmt !== 'html') throw fail('FORMATO_INVALIDO', 'Formato inválido');
  const t = table(kind, r, false, true); // 211 (P-208n): impresso com ponto de milhar
  const title = `${TITLES[kind]}${kind === 'razao' ? ` — ${r.account.code} ${r.account.name}` : ''}`;
  const html = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>body{font:13px/1.4 system-ui,Arial,sans-serif;margin:24px;color:#111;-webkit-text-size-adjust:100%}h1{font-size:18px;margin:0 0 4px}p{margin:2px 0 12px;color:#444}
table{border-collapse:collapse;width:100%}th,td{border-bottom:1px solid #ddd;padding:4px 6px;text-align:left;white-space:pre}th{background:#f3f3f3}
td.n,th.n{text-align:right}tr.tot td{font-weight:bold;border-top:2px solid #333}.warn{color:#a00;font-weight:bold}
button{font:inherit;min-height:40px;padding:8px 14px}.rolar{overflow-x:auto;-webkit-overflow-scrolling:touch;max-width:100%}
@media (max-width:640px){body{margin:12px}h1{font-size:16px;overflow-wrap:anywhere}p{overflow-wrap:anywhere}th,td{padding:6px 8px}}
@media print{button{display:none}body{margin:8mm}.rolar{overflow:visible}}${MARCA_CSS}</style></head><body>
${botaoImprimir('🖨️ Imprimir / salvar em PDF')}
${marcaRelatorio(cid, r.entity)}
<h1>${esc(title)}</h1>
<p>${esc(r.entity ? r.entity.name : 'Todas as empresas do grupo (consolidado simples)')}${r.unit ? ` · unidade ${esc(r.unit.name)}` : ''} · período ${brDate(r.from)} a ${brDate(r.to)} · contabilidade GERENCIAL (não substitui a escrituração do contador)</p>
${kind === 'balancete' && !r.totals.ok ? '<p class="warn">Atenção: débitos e créditos não fecham.</p>' : ''}
<div class="rolar"><table><thead><tr>${t[0].map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>
${t.slice(1).map((row, i, all) => `<tr class="${i === all.length - 1 ? 'tot' : ''}">${row.map((c) => `<td class="${/^-?[\d.]+,\d{2}$/.test(String(c)) ? 'n' : ''}">${esc(c)}</td>`).join('')}</tr>`).join('\n')}
</tbody></table></div><p style="margin-top:16px">Emitido em ${esc(new Date().toLocaleString('pt-BR', { timeZone: 'America/Cuiaba', dateStyle: 'short', timeStyle: 'short' }))} por ${esc(u.name || u.username || '')}.</p></body></html>`;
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
  const { rows, data } = exportData(cid, from, to, ent?.id || null, fmt === 'xlsx');
  audit(cid, who(u), 'contabil.exportado_contador', 'acc_entry', null, { de: from, ate: to, entity_id: ent?.id || null, partidas: rows.length, formato: fmt });
  const base = `lancamentos_${ent ? ent.cnpj : 'grupo'}_${from}_${to}`;
  if (fmt === 'xlsx') return { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', name: `${base}.xlsx`, body: writeXlsx(data, 'Lancamentos') };
  return { mime: 'text/csv; charset=utf-8', name: `${base}.csv`, body: toCsv(data) };
}
/** Linhas da exportação (uma por partida dos lançamentos LANÇADOS) — usado também pelo lote mensal (contabil-lotes.js). */
export function exportData(cid, from, to, entityId = null, numeric = false) {
  const ent = entityId ? { id: entityId } : null;
  const rows = db.prepare(`SELECT e.date, e.number, e.history, e.doc_ref, e.origin, e.reversal_of, le.cnpj, le.razao, a.code, a.name, a.referential_code, l.debit_cents, l.credit_cents,
      (SELECT number FROM acc_entries r WHERE r.id = e.reversal_of) AS rev_number
    FROM acc_lines l JOIN acc_entries e ON e.id = l.entry_id JOIN acc_accounts a ON a.id = l.account_id JOIN legal_entities le ON le.id = e.entity_id
    WHERE e.company_id = ? AND e.status = 'lancado' AND l.removed_at IS NULL AND e.date BETWEEN ? AND ? ${ent ? 'AND e.entity_id = ?' : ''}
    ORDER BY e.date, e.number, l.position`).all(cid, from, to, ...(ent ? [ent.id] : []));
  const n = (c) => (c ? (numeric ? Number((c / 100).toFixed(2)) : dec(c)) : (numeric ? 0 : '0,00'));
  const data = [EXPORT_COLUMNS, ...rows.map((r) => [brDate(r.date), code(r.number), fmtDoc(r.cnpj), r.razao, r.code, r.name, r.referential_code || '', n(r.debit_cents), n(r.credit_cents), r.history, r.doc_ref || '', ORIGINS[r.origin] || r.origin, r.rev_number ? code(r.rev_number) : ''])];
  return { rows, data };
}

// ========================================================================== FECHAMENTO DO MÊS
// Depreciação dos veículos da frota, provisões mensais configuráveis e encerramento do resultado. Tudo nasce
// RASCUNHO (uma pessoa revisa e lança). Nenhum percentual, vida útil ou regra fiscal vem pré-preenchido: a
// empresa informa, e a referência legal de cada número deve ser conferida com o contador (PENDENCIAS P-18).
export const PROVISION_KINDS = {
  folha: 'Percentual sobre a folha do mês (informada na geração) — ex.: férias e 13º',
  recebiveis_vencidos: 'Percentual sobre recebíveis vencidos há mais de N dias — ex.: devedores duvidosos',
  valor_fixo: 'Valor fixo mensal — outras provisões',
};
export const VEHICLE_START = { mes_compra: 'No mês da compra', mes_seguinte: 'No mês seguinte ao da compra' };
/** Ajustes do fechamento (acc_settings). Vazios por padrão: a empresa escolhe. */
export const CLOSING_SETTINGS = {
  apuracao_account_id: 'Conta de apuração / lucros ou prejuízos (contrapartida do encerramento)',
  veic_expense_account_id: 'Veículos: conta de despesa/custo de depreciação',
  veic_accum_account_id: 'Veículos: conta de depreciação acumulada',
  veic_life_months: 'Veículos: vida útil em meses',
  veic_residual_ppm: 'Veículos: valor residual (% do valor de compra)',
  veic_start: 'Veículos: quando começa a depreciar',
  veic_asset_account_id: 'Veículos: conta do imobilizado (custo dos veículos da frota)',
  veic_baixa_modo: 'Veículos: como lançar a baixa do carro vendido',
  veic_cost_sold_account_id: 'Veículos (baixa, modo custo): custo dos veículos vendidos',
  veic_sale_account_id: 'Veículos (baixa, modo ganho/perda): contrapartida do valor de venda (a receber ou transitória)',
  veic_gain_account_id: 'Veículos (baixa, modo ganho/perda): ganho na venda',
  veic_loss_account_id: 'Veículos (baixa, modo ganho/perda): perda na venda/baixa',
};
/** Como a BAIXA do carro vendido vira lançamento (a empresa escolhe com o contador). */
export const VEHICLE_DISPOSAL_MODES = {
  custo: 'Valor contábil como custo dos veículos vendidos (o valor da venda entra como receita pelo Financeiro/caixa)',
  ganho_perda: 'Ganho ou perda de capital (o valor da venda é baixado contra a conta de contrapartida escolhida)',
};
const CLOSING_ORIGINS = new Set(['provisao', 'depreciacao', 'encerramento', 'baixa_veiculo']);
const RESULT_TYPES = ['receita', 'custo', 'despesa'];
const P18 = 'conferir com o contador'; // pendência P-18 do dono
const brMonth = (p) => String(p).split('-').reverse().join('/');
const addMonths = (p, n) => { const [y, m] = p.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7); };
const monthsDiff = (a, b) => { const [ya, ma] = a.split('-').map(Number); const [yb, mb] = b.split('-').map(Number); return (yb - ya) * 12 + (mb - ma); };
const periodArg = (v, label) => { const p = String(v || '').trim(); if (!validPeriod(p)) throw fail('PERIODO_INVALIDO', `${label}: informe o mês (AAAA-MM)`); return p; };
const pctOf = (ppm) => (ppm == null ? null : (ppm / 10000).toLocaleString('pt-BR', { maximumFractionDigits: 4 }));
/** "8,3333" → 83333 (partes por milhão). Vazio → null. 0 a 100, até 4 casas. */
export function parsePct(v, label = 'Percentual') {
  if (v === '' || v == null) return null;
  const s = String(v).trim().replace('%', '').replace(/\s/g, '').replace(',', '.');
  if (!/^\d{1,3}(\.\d{1,4})?$/.test(s)) throw fail('PERCENTUAL_INVALIDO', `${label}: use um número de 0 a 100 (até 4 casas decimais)`);
  const n = Number(s);
  if (n < 0 || n > 100) throw fail('PERCENTUAL_INVALIDO', `${label}: use um número de 0 a 100`);
  return Math.round(n * 10000);
}
const intOrNull = (v, label, min, max) => {
  if (v === '' || v == null) return null;
  const n = Number(String(v).trim());
  if (!Number.isInteger(n) || n < min || n > max) throw fail('NUMERO_INVALIDO', `${label}: use um número inteiro de ${min} a ${max}`);
  return n;
};
function resultAccountRef(cid, id, label, { allowResult = true } = {}) {
  if (id === '' || id == null) return null;
  const a = accountRow(cid, id);
  if (!a.analytic) throw fail('CONTA_SINTETICA', `${label}: escolha uma conta analítica`);
  if (!a.active) throw fail('CONTA_INATIVA', `${label}: a conta ${a.code} está inativa`);
  if (!allowResult && RESULT_TYPES.includes(a.type)) throw fail('CONTA_RESULTADO', `${label}: escolha uma conta patrimonial (PL, passivo ou ativo), não de receita, custo ou despesa`);
  return a.id;
}

// ---------- ajustes ----------
function settingsOf(cid) {
  const raw = Object.fromEntries(db.prepare('SELECT key, value FROM acc_settings WHERE company_id = ?').all(cid).map((r) => [r.key, r.value]));
  const num = (k) => (raw[k] == null || raw[k] === '' ? null : Number(raw[k]));
  const acc = (k) => { const id = num(k); if (!id) return null; const a = db.prepare('SELECT id, code, name, active, analytic FROM acc_accounts WHERE id = ? AND company_id = ?').get(id, cid); return a ? { ...a, label: `${a.code} ${a.name}` } : null; };
  return {
    apuracao_account_id: num('apuracao_account_id'), apuracao_account: acc('apuracao_account_id'),
    veic_expense_account_id: num('veic_expense_account_id'), veic_expense_account: acc('veic_expense_account_id'),
    veic_accum_account_id: num('veic_accum_account_id'), veic_accum_account: acc('veic_accum_account_id'),
    veic_life_months: num('veic_life_months'), veic_residual_ppm: num('veic_residual_ppm'), veic_residual_pct: pctOf(num('veic_residual_ppm')),
    veic_start: raw.veic_start || null,
    veic_rate_pct: num('veic_life_months') ? (1200 / num('veic_life_months')).toLocaleString('pt-BR', { maximumFractionDigits: 4 }) : null,
    veic_asset_account_id: num('veic_asset_account_id'), veic_asset_account: acc('veic_asset_account_id'),
    veic_baixa_modo: raw.veic_baixa_modo || null,
    veic_cost_sold_account_id: num('veic_cost_sold_account_id'), veic_cost_sold_account: acc('veic_cost_sold_account_id'),
    veic_sale_account_id: num('veic_sale_account_id'), veic_sale_account: acc('veic_sale_account_id'),
    veic_gain_account_id: num('veic_gain_account_id'), veic_gain_account: acc('veic_gain_account_id'),
    veic_loss_account_id: num('veic_loss_account_id'), veic_loss_account: acc('veic_loss_account_id'),
  };
}
const putSetting = (cid, uid, key, value) => db.prepare(`INSERT INTO acc_settings (company_id, key, value, updated_by, updated_at) VALUES (?, ?, ?, ?, ?)
  ON CONFLICT(company_id, key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`).run(cid, key, value == null ? null : String(value), uid, now());

/** Grava os ajustes do fechamento (só os campos enviados; vazio limpa). */
export function saveClosingSettings(cid, actor, b = {}) {
  const u = launcher(actor);
  const v = {};
  if (b.apuracao_account_id !== undefined) v.apuracao_account_id = resultAccountRef(cid, b.apuracao_account_id, 'Conta de apuração', { allowResult: false });
  if (b.veic_expense_account_id !== undefined) v.veic_expense_account_id = resultAccountRef(cid, b.veic_expense_account_id, 'Despesa de depreciação dos veículos');
  if (b.veic_accum_account_id !== undefined) v.veic_accum_account_id = resultAccountRef(cid, b.veic_accum_account_id, 'Depreciação acumulada dos veículos', { allowResult: false });
  if (b.veic_life_months !== undefined) v.veic_life_months = intOrNull(b.veic_life_months, 'Vida útil (meses)', 1, 600);
  // taxa anual linear (%) → vida útil em meses (100% ÷ taxa × 12); precisa dar um número inteiro de meses
  if (b.veic_rate_pct !== undefined && b.veic_rate_pct !== '' && b.veic_life_months === undefined) {
    const ppm = parsePct(b.veic_rate_pct, 'Taxa anual de depreciação');
    if (!ppm) throw fail('TAXA_INVALIDA', 'Taxa anual de depreciação: informe um percentual maior que zero');
    const months = (1200 * 10000) / ppm;
    if (Math.abs(months - Math.round(months)) > 1e-9) throw fail('TAXA_MESES', `Com ${(ppm / 10000).toLocaleString('pt-BR')}% ao ano a vida útil não fecha em meses inteiros (${months.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}): informe a vida útil em meses`);
    v.veic_life_months = intOrNull(Math.round(months), 'Vida útil (meses)', 1, 600);
  }
  if (b.veic_asset_account_id !== undefined) v.veic_asset_account_id = resultAccountRef(cid, b.veic_asset_account_id, 'Imobilizado — veículos', { allowResult: false });
  if (b.veic_baixa_modo !== undefined) { if (b.veic_baixa_modo && !VEHICLE_DISPOSAL_MODES[b.veic_baixa_modo]) throw fail('MODO_INVALIDO', 'Modo da baixa: custo ou ganho/perda'); v.veic_baixa_modo = b.veic_baixa_modo || null; }
  if (b.veic_cost_sold_account_id !== undefined) v.veic_cost_sold_account_id = resultAccountRef(cid, b.veic_cost_sold_account_id, 'Custo dos veículos vendidos');
  if (b.veic_sale_account_id !== undefined) v.veic_sale_account_id = resultAccountRef(cid, b.veic_sale_account_id, 'Contrapartida do valor de venda', { allowResult: false });
  if (b.veic_gain_account_id !== undefined) v.veic_gain_account_id = resultAccountRef(cid, b.veic_gain_account_id, 'Ganho na venda');
  if (b.veic_loss_account_id !== undefined) v.veic_loss_account_id = resultAccountRef(cid, b.veic_loss_account_id, 'Perda na venda/baixa');
  if (b.veic_residual_pct !== undefined) v.veic_residual_ppm = parsePct(b.veic_residual_pct, 'Valor residual');
  if (b.veic_start !== undefined) { if (b.veic_start && !VEHICLE_START[b.veic_start]) throw fail('INICIO_INVALIDO', 'Início da depreciação: no mês da compra ou no mês seguinte'); v.veic_start = b.veic_start || null; }
  const cur = settingsOf(cid);
  const e = v.veic_expense_account_id === undefined ? cur.veic_expense_account_id : v.veic_expense_account_id;
  const a = v.veic_accum_account_id === undefined ? cur.veic_accum_account_id : v.veic_accum_account_id;
  if (e && a && e === a) throw fail('CONTAS_IGUAIS', 'A conta de despesa e a de depreciação acumulada precisam ser diferentes');
  db.transaction(() => {
    for (const [k, val] of Object.entries(v)) putSetting(cid, u.id, k, val);
    audit(cid, who(u), 'contabil.fechamento_ajustes', 'acc_settings', null, { campos: Object.keys(v) });
  })();
  return settingsOf(cid);
}

// ---------- modelos de provisão ----------
const modelRow = (cid, id) => {
  const m = db.prepare('SELECT * FROM acc_provision_models WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!m) throw fail('MODELO_NAO_ENCONTRADO', 'Modelo de provisão não encontrado', 404);
  return m;
};
function shapeModel(cid, m) {
  const acc = (id) => (id ? db.prepare('SELECT code, name FROM acc_accounts WHERE id = ?').get(id) : null);
  const d = acc(m.debit_account_id); const c = acc(m.credit_account_id);
  const ent = db.prepare('SELECT razao, fantasia, cnpj FROM legal_entities WHERE id = ?').get(m.entity_id);
  return {
    ...m, kind_label: PROVISION_KINDS[m.kind] || m.kind, rate_pct: pctOf(m.rate_ppm), entity_name: ent ? entityName(ent) : null,
    debit_label: d ? `${d.code} ${d.name}` : null, credit_label: c ? `${c.code} ${c.name}` : null, missing: modelMissing(m),
    unit_name: m.unit_id ? db.prepare('SELECT name FROM units WHERE id = ? AND company_id = ?').pluck().get(m.unit_id, cid) || null : null, // 115
  };
}
/** O que falta no modelo para gerar (a base da folha é informada na geração). */
function modelMissing(m) {
  const out = [];
  if (!m.debit_account_id) out.push('conta de débito');
  if (!m.credit_account_id) out.push('conta de crédito');
  if (m.kind === 'valor_fixo' && !m.amount_cents) out.push('valor mensal');
  if (m.kind !== 'valor_fixo' && m.rate_ppm == null) out.push('percentual');
  if (m.kind === 'recebiveis_vencidos' && m.overdue_days == null) out.push('dias de atraso');
  return out;
}
function cleanModel(cid, b, cur = null) {
  const v = {};
  if (!cur || b.name !== undefined) { const n = txt(b.name, 120); if (!n || n.length < 3) throw fail('SEM_NOME', 'Dê um nome ao modelo (ex.: Provisão de férias)'); v.name = n; }
  if (!cur || b.kind !== undefined) { if (!PROVISION_KINDS[b.kind]) throw fail('TIPO_INVALIDO', 'Escolha o tipo de provisão'); v.kind = b.kind; }
  if (!cur || b.entity_id !== undefined) v.entity_id = entityRow(cid, b.entity_id).id;
  if (b.debit_account_id !== undefined) v.debit_account_id = resultAccountRef(cid, b.debit_account_id, 'Conta de débito');
  if (b.credit_account_id !== undefined) v.credit_account_id = resultAccountRef(cid, b.credit_account_id, 'Conta de crédito');
  if (b.rate_pct !== undefined) v.rate_ppm = parsePct(b.rate_pct);
  if (b.amount !== undefined) v.amount_cents = parseCents(b.amount, { label: 'Valor mensal' }) || null;
  if (b.overdue_days !== undefined) v.overdue_days = intOrNull(b.overdue_days, 'Dias de atraso', 0, 3650);
  if (b.reverse_next !== undefined) v.reverse_next = truthy(b.reverse_next) ? 1 : 0;
  if (b.legal_ref !== undefined) v.legal_ref = txt(b.legal_ref, 300);
  if (b.notes !== undefined) v.notes = txt(b.notes, 500);
  if (b.active !== undefined) v.active = truthy(b.active) ? 1 : 0;
  if (b.unit_id !== undefined) v.unit_id = modelUnit(cid, b.unit_id, v.entity_id ?? cur?.entity_id); // 115: vazio = CNPJ inteiro
  else if (cur?.unit_id && v.entity_id !== undefined && v.entity_id !== cur.entity_id) modelUnit(cid, cur.unit_id, v.entity_id); // trocou o CNPJ: a unidade precisa ser dele
  const d = v.debit_account_id === undefined ? cur?.debit_account_id : v.debit_account_id;
  const c = v.credit_account_id === undefined ? cur?.credit_account_id : v.credit_account_id;
  if (d && c && d === c) throw fail('CONTAS_IGUAIS', 'Débito e crédito precisam ser contas diferentes');
  return v;
}
/** 115: unidade do modelo de provisão (da empresa; se a unidade tem CNPJ, precisa ser o do modelo). Vazio = null. */
function modelUnit(cid, raw, entityId) {
  if (raw === null || raw === '' || raw === undefined) return null;
  const u = db.prepare('SELECT * FROM units WHERE id = ? AND company_id = ?').get(Number(raw), cid);
  if (!u) throw fail('UNIDADE_INVALIDA', 'Unidade não encontrada', 404);
  if (u.entity_id && entityId && u.entity_id !== entityId) throw fail('UNIDADE_OUTRO_CNPJ', `A unidade ${u.name} é de outro CNPJ do grupo`);
  return u.id;
}
export function listProvisionModels(cid, actor, { entity_id = '' } = {}) {
  viewer(actor);
  const rows = db.prepare(`SELECT * FROM acc_provision_models WHERE company_id = ? ${entity_id ? 'AND entity_id = ?' : ''} ORDER BY active DESC, name`).all(cid, ...(entity_id ? [Number(entity_id)] : []));
  return rows.map((m) => shapeModel(cid, m));
}
/** Cria um modelo. Percentual, valor, dias e contas começam VAZIOS: a empresa informa (conferir com o contador). */
export function createProvisionModel(cid, actor, b = {}) {
  const u = launcher(actor);
  const v = cleanModel(cid, b);
  const t = now();
  const cols = Object.keys(v);
  const id = Number(db.prepare(`INSERT INTO acc_provision_models (company_id, ${cols.join(', ')}, created_by, created_at, updated_at) VALUES (?, ${cols.map(() => '?').join(', ')}, ?, ?, ?)`)
    .run(cid, ...cols.map((k) => v[k]), u.id, t, t).lastInsertRowid);
  audit(cid, who(u), 'contabil.provisao_modelo_criado', 'acc_provision_model', id, { nome: v.name, tipo: v.kind });
  return shapeModel(cid, modelRow(cid, id));
}
export function updateProvisionModel(cid, actor, id, b = {}) {
  const u = launcher(actor);
  const cur = modelRow(cid, id);
  const v = cleanModel(cid, b, cur);
  const keys = Object.keys(v).filter((k) => v[k] !== cur[k]);
  if (keys.length) {
    db.prepare(`UPDATE acc_provision_models SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...keys.map((k) => v[k]), now(), cur.id);
    audit(cid, who(u), 'contabil.provisao_modelo_alterado', 'acc_provision_model', cur.id, { campos: keys });
  }
  return shapeModel(cid, modelRow(cid, cur.id));
}

// ---------- ligação origem → rascunho (idempotência) ----------
const entryStatus = (id) => db.prepare('SELECT status, reversed_at FROM acc_entries WHERE id = ?').get(id);
/** O rascunho/lançamento ligado ainda vale? (descartado ou estornado libera a geração de novo) */
const linkAlive = (entryId) => { const e = entryStatus(entryId); return !!e && (e.status === 'rascunho' || (e.status === 'lancado' && !e.reversed_at)); };
function closingLinkActive(cid, e) {
  if (e.origin === 'provisao') return !!db.prepare('SELECT 1 FROM acc_provision_runs WHERE company_id = ? AND entry_id = ?').get(cid, e.id);
  if (e.origin === 'depreciacao') return !!db.prepare('SELECT 1 FROM acc_vehicle_depr WHERE company_id = ? AND entry_id = ?').get(cid, e.id);
  if (e.origin === 'baixa_veiculo') return !!db.prepare('SELECT 1 FROM acc_vehicle_disposals WHERE company_id = ? AND entry_id = ?').get(cid, e.id);
  if (e.origin === 'encerramento') {
    const c = db.prepare('SELECT * FROM acc_closings WHERE company_id = ? AND entry_id = ?').get(cid, e.id);
    if (!c) return false;
    return !db.prepare(`SELECT 1 FROM acc_closings c JOIN acc_entries e ON e.id = c.entry_id WHERE c.company_id = ? AND c.entity_id = ? AND c.period_from = ? AND c.period_to = ? AND c.id <> ? AND e.status = 'rascunho'
        AND c.por_unidade = ? AND COALESCE(c.unit_id, 0) = ?`) // 115: o lugar é por modo (único/por unidade) e unidade
      .get(cid, c.entity_id, c.period_from, c.period_to, c.id, c.por_unidade ? 1 : 0, c.unit_id ?? 0);
  }
  return true;
}
const twoLines = (debitId, creditId, amount, memo) => [
  { account_id: debitId, debit_cents: amount, credit_cents: 0, memo },
  { account_id: creditId, debit_cents: 0, credit_cents: amount, memo },
];
const accLabel = (cid, id) => { const a = db.prepare('SELECT code, name FROM acc_accounts WHERE id = ? AND company_id = ?').get(id, cid); return a ? `${a.code} ${a.name}` : '?'; };

// ---------- provisões ----------
/** Recebíveis (a receber, em aberto) vencidos há mais de N dias no fim do mês, por CNPJ (fatura → CNPJ dela; senão o padrão). */
function overdueReceivables(cid, entityId, period, days, unitId = null) {
  const cutoff = new Date(Date.parse(`${monthEnd(period)}T00:00:00Z`) - days * 86400000).toISOString().slice(0, 10);
  const defEnt = defaultEntityId(cid);
  // 115: modelo com unidade → só os recebíveis dessa unidade (a do lançamento ou, sem ela, a do carro da placa)
  const rows = db.prepare(`SELECT f.id, f.amount_cents, f.due_date, (SELECT i.entity_id FROM invoices i WHERE i.fin_entry_id = f.id AND i.company_id = f.company_id LIMIT 1) AS inv_entity
    FROM fin_entries f WHERE f.company_id = ? AND f.audience = 'cliente' AND f.status = 'aberto' AND f.due_date IS NOT NULL AND f.due_date < ?${unitId ? ` AND ${ENTRY_UNIT_SQL('f')} = ?` : ''}`).all(cid, cutoff, ...(unitId ? [unitId] : []));
  const mine = rows.filter((r) => (r.inv_entity || defEnt) === entityId);
  return { cutoff, count: mine.length, base_cents: mine.reduce((s, r) => s + Math.max(0, r.amount_cents), 0) };
}
function provisionProposals(cid, period, entityFilter, bases = {}) {
  const items = [];
  const models = db.prepare(`SELECT * FROM acc_provision_models WHERE company_id = ? AND active = 1 ${entityFilter ? 'AND entity_id = ?' : ''} ORDER BY entity_id, name`).all(cid, ...(entityFilter ? [entityFilter] : []));
  const runOf = db.prepare('SELECT * FROM acc_provision_runs WHERE company_id = ? AND model_id = ? AND period = ? AND kind = ?');
  for (const m of models) {
    const head = { model_id: m.id, model_name: m.name, kind_label: PROVISION_KINDS[m.kind], entity_id: m.entity_id, period, unit_id: m.unit_id ?? null }; // 115: unidade do modelo
    const closed = isClosed(cid, m.entity_id, `${period}-01`);
    // 1) reversão da provisão do mês anterior (se o modelo pede)
    if (m.reverse_next) {
      const prev = runOf.get(cid, m.id, addMonths(period, -1), 'provisao');
      if (prev && linkAlive(prev.entry_id)) {
        const r = runOf.get(cid, m.id, period, 'reversao');
        const base = { ...head, unit_id: db.prepare('SELECT unit_id FROM acc_entries WHERE id = ?').pluck().get(prev.entry_id) ?? null, type: 'reversao', ref_run_id: prev.id, amount_cents: prev.amount_cents, date: `${period}-01`, history: `Reversão da provisão de ${brMonth(addMonths(period, -1))} — ${m.name}`.slice(0, 300) }; // 115: a reversão herda a unidade da provisão revertida
        const lines = linesOf(prev.entry_id).map((l) => ({ account_id: l.account_id, debit_cents: l.credit_cents, credit_cents: l.debit_cents, memo: 'Reversão' }));
        if (r && linkAlive(r.entry_id)) items.push({ ...base, status: 'ja_gerado', entry_id: r.entry_id });
        else if (closed) items.push({ ...base, status: 'pendente', reason: 'Mês fechado para este CNPJ' });
        else items.push({ ...base, status: 'novo', run_id: r?.id || null, lines: lines.map((l) => ({ ...l, account_label: accLabel(cid, l.account_id) })) });
      }
    }
    // 2) provisão do mês
    const r = runOf.get(cid, m.id, period, 'provisao');
    const base = { ...head, type: 'provisao', date: monthEnd(period), history: `Provisão de ${brMonth(period)} — ${m.name}`.slice(0, 300), rate_ppm: m.rate_ppm, rate_pct: pctOf(m.rate_ppm) };
    if (r && linkAlive(r.entry_id)) { items.push({ ...base, status: 'ja_gerado', entry_id: r.entry_id, base_cents: r.base_cents, amount_cents: r.amount_cents }); continue; }
    const missing = modelMissing(m);
    let baseCents = null; let detail = null;
    if (m.kind === 'folha') {
      baseCents = parseCents(bases?.[m.id] ?? bases?.[String(m.id)], { label: `Folha de ${m.name}` });
      if (baseCents == null) missing.push('folha do mês (informe na geração)');
      detail = 'Folha informada';
    } else if (m.kind === 'recebiveis_vencidos' && m.overdue_days != null) {
      const o = overdueReceivables(cid, m.entity_id, period, m.overdue_days, m.unit_id || null);
      baseCents = o.base_cents; detail = `${o.count} recebível(is) em aberto vencido(s) antes de ${brDate(o.cutoff)}`;
    }
    if (missing.length) { items.push({ ...base, status: 'pendente', reason: `Falta no modelo: ${missing.join(', ')}`, base_cents: baseCents, base_detail: detail }); continue; }
    const amount = m.kind === 'valor_fixo' ? m.amount_cents : Math.round((baseCents * m.rate_ppm) / 1000000);
    if (!amount) { items.push({ ...base, status: 'zero', reason: 'Valor calculado é zero: nada a provisionar', base_cents: baseCents, base_detail: detail, amount_cents: 0 }); continue; }
    if (closed) { items.push({ ...base, status: 'pendente', reason: 'Mês fechado para este CNPJ', base_cents: baseCents, amount_cents: amount }); continue; }
    const lines = twoLines(m.debit_account_id, m.credit_account_id, amount, m.name.slice(0, 200));
    items.push({ ...base, status: 'novo', run_id: r?.id || null, base_cents: baseCents, base_detail: detail, amount_cents: amount, lines: lines.map((l) => ({ ...l, account_label: accLabel(cid, l.account_id) })) });
  }
  return items;
}
/**
 * GERAR PROVISÕES DO MÊS: dry=1 mostra a prévia; sem dry cria os RASCUNHOS (data: último dia do mês; reversão:
 * dia 1). Idempotente por modelo/mês: rascunho ou lançamento válido não é gerado de novo (descartado ou estornado
 * libera). bases = { [model_id]: valor da folha do mês } para os modelos sobre a folha. Nada é lançado.
 */
export function generateProvisions(cid, actor, b = {}) {
  const u = launcher(actor);
  const period = periodArg(b.period, 'Mês');
  if (period > periodOf(today())) throw fail('PERIODO_FUTURO', 'Não dá para gerar provisão de mês futuro');
  const ent = b.entity_id ? entityRow(cid, b.entity_id).id : null;
  const dry = truthy(b.dry);
  const created = [];
  const items = db.transaction(() => {
    const list = provisionProposals(cid, period, ent, b.bases || {});
    if (dry) return list;
    for (const it of list.filter((x) => x.status === 'novo')) {
      const total = it.lines.reduce((s, l) => s + l.debit_cents, 0);
      const eid = insertEntry(cid, u.id, { entity_id: it.entity_id, date: it.date, history: it.history, doc_ref: `PROV-${period}-${it.model_id}`, origin: 'provisao', lines: it.lines, total, unit_id: it.unit_id ?? null }); // 115
      const t = now();
      if (it.run_id) db.prepare('UPDATE acc_provision_runs SET base_cents = ?, rate_ppm = ?, amount_cents = ?, entry_id = ?, ref_run_id = ?, updated_at = ? WHERE id = ?').run(it.base_cents ?? null, it.rate_ppm ?? null, total, eid, it.ref_run_id ?? null, t, it.run_id);
      else db.prepare('INSERT INTO acc_provision_runs (company_id, model_id, entity_id, period, kind, ref_run_id, base_cents, rate_ppm, amount_cents, entry_id, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(cid, it.model_id, it.entity_id, period, it.type, it.ref_run_id ?? null, it.base_cents ?? null, it.rate_ppm ?? null, total, eid, u.id, t, t);
      it.status = 'criado'; it.entry_id = eid; it.entry_code = code(db.prepare('SELECT number FROM acc_entries WHERE id = ?').pluck().get(eid));
      created.push(eid);
    }
    audit(cid, who(u), 'contabil.provisoes_geradas', 'acc_entry', null, { periodo: period, entity_id: ent, criados: created.length });
    return list;
  })();
  return { period, entity_id: ent, dry, created: created.length, ids: created, items, note: `Percentuais e valores são os informados pela empresa: ${P18}.` };
}

// ---------- depreciação dos veículos da frota ----------
const tableHas = (t, col) => { try { return db.prepare(`PRAGMA table_info(${t})`).all().some((c) => c.name === col); } catch { return false; } };
/** A frota tem valor e data de compra (rentabilidade, 037)? */
const fleetReady = () => tableHas('fleet_vehicles', 'purchase_cents') && tableHas('fleet_vehicles', 'purchase_date');
function vehicleEntity(cid, v, defEnt) {
  if (v.unit_id && tableHas('units', 'entity_id')) {
    const e = db.prepare('SELECT entity_id FROM units WHERE id = ? AND company_id = ?').pluck().get(v.unit_id, cid);
    if (e) return e;
  }
  return defEnt;
}
/**
 * Quota do mês: (compra − residual) ÷ vida útil; a última ajusta o arredondamento. 0 fora da vida útil.
 * Carro VENDIDO/baixado (sale_date): a depreciação para na data da venda — no mês da venda a quota é proporcional
 * aos dias até a venda (dia da venda ÷ dias do mês, arredondado ao centavo) e depois dele é zero.
 */
export function vehicleQuota({ purchase_cents, purchase_date, life, residual_ppm, start, sale_date = null }, period) {
  if (!purchase_cents || !purchase_date || !life) return 0;
  const first = start === 'mes_seguinte' ? addMonths(periodOf(purchase_date), 1) : periodOf(purchase_date);
  const k = monthsDiff(first, period);
  if (k < 0 || k >= life) return 0;
  const depreciable = purchase_cents - Math.round((purchase_cents * (residual_ppm || 0)) / 1000000);
  if (depreciable <= 0) return 0;
  const monthly = Math.floor(depreciable / life);
  const full = k === life - 1 ? depreciable - monthly * (life - 1) : monthly;
  if (sale_date) {
    const sp = periodOf(sale_date);
    if (period > sp) return 0;
    if (period === sp) { const day = Number(String(sale_date).slice(8, 10)); const dim = Number(monthEnd(sp).slice(8, 10)); return Math.round((full * day) / dim); }
  }
  return full;
}
/** Depreciação acumulada do carro do primeiro mês até `period` (inclusive), com o corte na venda. */
export function vehicleAccumulated(params, period) {
  if (!params.purchase_cents || !params.purchase_date || !params.life) return 0;
  const first = params.start === 'mes_seguinte' ? addMonths(periodOf(params.purchase_date), 1) : periodOf(params.purchase_date);
  let total = 0;
  for (let i = 0, p = first; i < params.life && p <= period; i++, p = addMonths(p, 1)) total += vehicleQuota(params, p);
  return total;
}
function vehicleProposals(cid, period, entityFilter) {
  const st = settingsOf(cid);
  const missing = [];
  if (!st.veic_expense_account_id) missing.push('conta de despesa de depreciação');
  if (!st.veic_accum_account_id) missing.push('conta de depreciação acumulada');
  if (!st.veic_life_months) missing.push('vida útil (meses)');
  if (st.veic_residual_ppm == null) missing.push('valor residual (%; pode ser 0)');
  if (!st.veic_start) missing.push('início da depreciação');
  const out = { ready: fleetReady(), missing, groups: [], pending: [], already: 0 };
  if (!out.ready) return out;
  const defEnt = defaultEntityId(cid);
  const hasUnit = tableHas('fleet_vehicles', 'unit_id');
  const hasSale = tableHas('fleet_vehicles', 'sale_date');
  const vehicles = db.prepare(`SELECT id, plate, brand, model, status, purchase_cents, purchase_date${hasUnit ? ', unit_id' : ''}${hasSale ? ', sale_date' : ''} FROM fleet_vehicles WHERE company_id = ? ORDER BY plate`).all(cid);
  const linkOf = db.prepare('SELECT * FROM acc_vehicle_depr WHERE company_id = ? AND vehicle_id = ? AND period = ?');
  const groups = new Map();
  for (const v of vehicles) {
    const entity_id = vehicleEntity(cid, v, defEnt);
    if (entityFilter && entity_id !== entityFilter) continue;
    const base = { vehicle_id: v.id, plate: v.plate, description: [v.brand, v.model].filter(Boolean).join(' '), entity_id };
    if (!v.purchase_cents || !v.purchase_date) { out.pending.push({ ...base, reason: 'Sem valor ou data de compra na Frota (aba Rentabilidade do carro)' }); continue; }
    if (periodOf(v.purchase_date) > period) continue;
    const link = linkOf.get(cid, v.id, period);
    if (link && linkAlive(link.entry_id)) { out.already++; continue; }
    if (missing.length) continue;
    const sale = v.sale_date || null;
    const amount = vehicleQuota({ purchase_cents: v.purchase_cents, purchase_date: v.purchase_date, life: st.veic_life_months, residual_ppm: st.veic_residual_ppm, start: st.veic_start, sale_date: sale }, period);
    if (!amount) continue;
    if (v.status === 'vendido' && !sale) { out.pending.push({ ...base, amount_cents: amount, reason: 'Carro marcado como vendido sem a data da venda: registre a venda em Frota › carro › Venda/baixa (a depreciação para na data da venda)' }); continue; }
    if (sale && periodOf(sale) === period) { base.sale_date = sale; base.pro_rata = true; }
    if (!entity_id) { out.pending.push({ ...base, amount_cents: amount, reason: 'Sem empresa do grupo (CNPJ) padrão cadastrada' }); continue; }
    if (isClosed(cid, entity_id, `${period}-01`)) { out.pending.push({ ...base, amount_cents: amount, reason: 'Mês fechado para este CNPJ' }); continue; }
    // 113: um grupo por CNPJ × unidade do carro (carro sem unidade = grupo sem unidade). A soma por CNPJ não muda.
    const unit_id = v.unit_id ?? null;
    const gk = `${entity_id}:${unit_id ?? ''}`;
    const g = groups.get(gk) || { entity_id, unit_id, items: [], total_cents: 0 };
    g.items.push({ ...base, amount_cents: amount, link_id: link?.id || null });
    g.total_cents += amount;
    groups.set(gk, g);
  }
  out.groups = [...groups.values()].map((g) => {
    const e = db.prepare('SELECT razao, fantasia, cnpj FROM legal_entities WHERE id = ?').get(g.entity_id);
    const unit_name = g.unit_id ? db.prepare('SELECT name FROM units WHERE id = ? AND company_id = ?').pluck().get(g.unit_id, cid) || null : null;
    return { ...g, entity_name: e ? entityName(e) : null, unit_name, lines: twoLines(st.veic_expense_account_id, st.veic_accum_account_id, g.total_cents, 'Depreciação de veículos').map((l) => ({ ...l, account_label: accLabel(cid, l.account_id) })) };
  });
  return out;
}
/**
 * DEPRECIAÇÃO DOS VEÍCULOS DA FROTA (valor e data de compra da Frota; vida útil, residual, início e contas nos
 * ajustes do fechamento, escolhidos pela empresa). Um RASCUNHO por CNPJ, unidade do carro e mês (D despesa / C depreciação
 * acumulada; 113: com acc_entries.unit_id quando o carro tem unidade; carros sem unidade no rascunho sem unidade). Idempotente por carro e mês. Bens não veiculares: módulo Patrimônio.
 */
export function generateVehicleDepreciation(cid, actor, b = {}) {
  const u = launcher(actor);
  const period = periodArg(b.period, 'Mês');
  if (period > periodOf(today())) throw fail('PERIODO_FUTURO', 'Não dá para gerar depreciação de mês futuro');
  const ent = b.entity_id ? entityRow(cid, b.entity_id).id : null;
  const dry = truthy(b.dry);
  const created = [];
  const r = db.transaction(() => {
    const p = vehicleProposals(cid, period, ent);
    if (dry || !p.ready || p.missing.length) return p;
    for (const g of p.groups) {
      const eid = insertEntry(cid, u.id, {
        entity_id: g.entity_id, date: monthEnd(period), origin: 'depreciacao', lines: g.lines, total: g.total_cents, doc_ref: `VEIC-DEP-${period}`, unit_id: g.unit_id ?? null,
        history: `Depreciação de ${brMonth(period)} — veículos da frota${g.unit_name ? ` · ${g.unit_name}` : ''} (${g.items.length}: ${g.items.map((i) => `${i.plate}${i.pro_rata ? ` até a venda em ${brDate(i.sale_date)}` : ''}`).join(', ')})`.slice(0, 300),
      });
      const t = now();
      for (const it of g.items) {
        if (it.link_id) db.prepare('UPDATE acc_vehicle_depr SET entity_id = ?, amount_cents = ?, entry_id = ?, updated_at = ? WHERE id = ?').run(g.entity_id, it.amount_cents, eid, t, it.link_id);
        else db.prepare('INSERT INTO acc_vehicle_depr (company_id, vehicle_id, period, entity_id, amount_cents, entry_id, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(cid, it.vehicle_id, period, g.entity_id, it.amount_cents, eid, u.id, t, t);
      }
      g.entry_id = eid; created.push(eid);
    }
    audit(cid, who(u), 'contabil.depreciacao_veiculos_gerada', 'acc_entry', null, { periodo: period, entity_id: ent, criados: created.length });
    return p;
  })();
  return { period, entity_id: ent, dry, created: created.length, ids: created, ready: r.ready, missing: r.missing, groups: r.groups, pending: r.pending, already: r.already, note: `Vida útil, residual e início são os informados pela empresa: ${P18}.` };
}

// ---------- baixa do carro vendido/baixado (frente SAL ACCOUNTING, 097) ----------
/** O que falta nos ajustes para gerar a baixa contábil dos carros vendidos. */
function disposalMissing(st) {
  const m = [];
  if (!st.veic_life_months) m.push('vida útil (meses)');
  if (st.veic_residual_ppm == null) m.push('valor residual (%; pode ser 0)');
  if (!st.veic_start) m.push('início da depreciação');
  if (!st.veic_accum_account_id) m.push('conta de depreciação acumulada');
  if (!st.veic_asset_account_id) m.push('conta do imobilizado (veículos)');
  if (!st.veic_baixa_modo) m.push('modo da baixa (custo ou ganho/perda)');
  if (st.veic_baixa_modo === 'custo' && !st.veic_cost_sold_account_id) m.push('conta de custo dos veículos vendidos');
  if (st.veic_baixa_modo === 'ganho_perda') {
    if (!st.veic_sale_account_id) m.push('contrapartida do valor de venda');
    if (!st.veic_gain_account_id) m.push('conta de ganho na venda');
    if (!st.veic_loss_account_id) m.push('conta de perda na venda/baixa');
  }
  return m;
}
/** Partidas da baixa: custo − depreciação acumulada = valor contábil; venda − valor contábil = ganho (+) / perda (−). */
export function disposalLines(st, { cost, accum, book, sale, result }) {
  const L = (account_id, d, c, memo) => ({ account_id, debit_cents: d, credit_cents: c, memo });
  const out = [];
  if (accum > 0) out.push(L(st.veic_accum_account_id, accum, 0, 'Baixa da depreciação acumulada'));
  if (st.veic_baixa_modo === 'custo') {
    if (book > 0) out.push(L(st.veic_cost_sold_account_id, book, 0, 'Valor contábil do veículo baixado'));
  } else {
    if (sale > 0) out.push(L(st.veic_sale_account_id, sale, 0, 'Valor da venda'));
    if (result < 0) out.push(L(st.veic_loss_account_id, -result, 0, 'Perda na venda/baixa'));
  }
  out.push(L(st.veic_asset_account_id, 0, cost, 'Baixa do custo do veículo'));
  if (st.veic_baixa_modo === 'ganho_perda' && result > 0) out.push(L(st.veic_gain_account_id, 0, result, 'Ganho na venda'));
  return out;
}
function vehicleDisposalProposals(cid, entityFilter, { period = null } = {}) {
  const st = settingsOf(cid);
  const out = { ready: fleetReady() && tableHas('fleet_vehicles', 'sale_date'), mode: st.veic_baixa_modo, missing: disposalMissing(st), items: [], pending: [], already: 0, divergences: [] };
  if (!out.ready) return out;
  const defEnt = defaultEntityId(cid);
  const hasUnit = tableHas('fleet_vehicles', 'unit_id');
  const linkOf = db.prepare('SELECT * FROM acc_vehicle_disposals WHERE company_id = ? AND vehicle_id = ?');
  const postedOf = db.prepare(`SELECT COALESCE(SUM(v.amount_cents), 0) FROM acc_vehicle_depr v JOIN acc_entries e ON e.id = v.entry_id
    WHERE v.company_id = ? AND v.vehicle_id = ? AND (e.status = 'rascunho' OR (e.status = 'lancado' AND e.reversed_at IS NULL))`).pluck();
  const vehicles = db.prepare(`SELECT id, plate, brand, model, status, purchase_cents, purchase_date, sale_date, sale_cents${hasUnit ? ', unit_id' : ''}
    FROM fleet_vehicles WHERE company_id = ? AND sale_date IS NOT NULL ${period ? 'AND substr(sale_date, 1, 7) = ?' : ''} ORDER BY sale_date, plate`).all(cid, ...(period ? [period] : []));
  for (const v of vehicles) {
    const entity_id = vehicleEntity(cid, v, defEnt);
    if (entityFilter && entity_id !== entityFilter) continue;
    const base = { vehicle_id: v.id, plate: v.plate, description: [v.brand, v.model].filter(Boolean).join(' '), entity_id, sale_date: v.sale_date, sale_cents: v.sale_cents ?? null, status: v.status, unit_id: v.unit_id ?? null };
    const link = linkOf.get(cid, v.id);
    if (link && linkAlive(link.entry_id)) {
      out.already++;
      if (link.sale_date !== v.sale_date || link.sale_cents !== (v.sale_cents || 0)) {
        const e = entryRow(cid, link.entry_id);
        out.divergences.push({ ...base, entry_id: e.id, code: code(e.number), reason: `A venda mudou na Frota depois da baixa (${brDate(link.sale_date)} ${brl(link.sale_cents)} → ${brDate(v.sale_date)} ${brl(v.sale_cents || 0)})`, action: e.status === 'rascunho' ? 'Descarte o rascunho e gere de novo' : 'Estorne o lançamento e gere de novo' });
      }
      continue;
    }
    if (!v.purchase_cents || !v.purchase_date) { out.pending.push({ ...base, reason: 'Sem valor ou data de compra na Frota (aba Rentabilidade do carro)' }); continue; }
    if (v.sale_date < v.purchase_date) { out.pending.push({ ...base, reason: 'A data da venda é anterior à da compra: corrija na Frota' }); continue; }
    if (out.missing.length) { out.pending.push({ ...base, reason: `Falta nos ajustes: ${out.missing.join(', ')}` }); continue; }
    const params = { purchase_cents: v.purchase_cents, purchase_date: v.purchase_date, life: st.veic_life_months, residual_ppm: st.veic_residual_ppm, start: st.veic_start, sale_date: v.sale_date };
    const cost = v.purchase_cents;
    const accum = vehicleAccumulated(params, periodOf(v.sale_date));
    const posted = postedOf.get(cid, v.id);
    const book = cost - accum;
    const sale = v.sale_cents || 0;
    const result = sale - book;
    const warnings = [];
    if (posted !== accum) warnings.push(`A depreciação gerada pelo sistema para este carro (${brl(posted)}) é diferente da calculada até a venda (${brl(accum)}): confira se os meses anteriores (ou o mês da venda) foram lançados, à mão ou pelo fechamento`);
    if (v.sale_cents == null) warnings.push('Sem valor de venda na Frota (perda, furto ou sucata?): a baixa sai com venda R$ 0,00');
    const lines = disposalLines(st, { cost, accum, book, sale, result }).map((l) => ({ ...l, account_label: accLabel(cid, l.account_id) }));
    const item = { ...base, cost_cents: cost, accum_cents: accum, posted_cents: posted, book_cents: book, sale_used_cents: sale, result_cents: result, lines, warnings, link_id: link?.id || null };
    if (!entity_id) { out.pending.push({ ...item, reason: 'Sem empresa do grupo (CNPJ) padrão cadastrada' }); continue; }
    if (isClosed(cid, entity_id, v.sale_date)) { out.pending.push({ ...item, reason: 'Mês da venda fechado para este CNPJ' }); continue; }
    out.items.push(item);
  }
  // baixa ainda valendo de carro cuja venda foi desfeita na Frota
  for (const l of db.prepare('SELECT d.*, f.plate, f.sale_date AS cur_sale FROM acc_vehicle_disposals d JOIN fleet_vehicles f ON f.id = d.vehicle_id WHERE d.company_id = ?').all(cid)) {
    if (l.cur_sale || !linkAlive(l.entry_id) || (entityFilter && l.entity_id !== entityFilter)) continue;
    const e = entryRow(cid, l.entry_id);
    out.divergences.push({ vehicle_id: l.vehicle_id, plate: l.plate, entity_id: l.entity_id, entry_id: e.id, code: code(e.number), reason: 'A venda foi desfeita na Frota', action: e.status === 'rascunho' ? 'Descarte o rascunho' : 'Estorne o lançamento' });
  }
  return out;
}
/**
 * BAIXA DO CARRO VENDIDO/BAIXADO (data e valor da venda da Frota, 087). Um RASCUNHO por carro, na data da venda:
 * baixa o custo (imobilizado) e a depreciação acumulada calculada até a venda; a diferença vai para o custo dos
 * veículos vendidos (modo "custo") ou para ganho/perda de capital contra a contrapartida do valor de venda (modo
 * "ganho_perda"). Idempotente por carro (descartar/estornar libera gerar de novo). Nada é lançado sozinho.
 */
export function generateVehicleDisposals(cid, actor, b = {}) {
  const u = launcher(actor);
  const period = b.period ? periodArg(b.period, 'Mês da venda') : null;
  const ent = b.entity_id ? entityRow(cid, b.entity_id).id : null;
  const dry = truthy(b.dry);
  const created = [];
  const r = db.transaction(() => {
    const p = vehicleDisposalProposals(cid, ent, { period });
    if (dry || !p.ready || p.missing.length) return p;
    for (const it of p.items) {
      const total = it.lines.reduce((s2, l) => s2 + l.debit_cents, 0);
      const eid = insertEntry(cid, u.id, {
        entity_id: it.entity_id, date: it.sale_date, origin: 'baixa_veiculo', total, doc_ref: `VEIC-BAIXA-${it.plate}`, unit_id: it.unit_id ?? null,
        lines: it.lines.map(({ account_id, debit_cents, credit_cents, memo }) => ({ account_id, debit_cents, credit_cents, memo })),
        history: `Baixa do veículo ${it.plate}${it.description ? ` (${it.description})` : ''} em ${brDate(it.sale_date)} — custo ${brl(it.cost_cents)}, depreciação ${brl(it.accum_cents)}, venda ${brl(it.sale_used_cents)}: ${it.result_cents >= 0 ? 'ganho' : 'perda'} de ${brl(Math.abs(it.result_cents))}`.slice(0, 300),
      });
      const t = now();
      const vals = [it.entity_id, it.sale_date, it.sale_used_cents, it.cost_cents, it.accum_cents, it.book_cents, it.result_cents, p.mode, eid];
      if (it.link_id) db.prepare('UPDATE acc_vehicle_disposals SET entity_id = ?, sale_date = ?, sale_cents = ?, cost_cents = ?, accum_cents = ?, book_cents = ?, result_cents = ?, mode = ?, entry_id = ?, updated_at = ? WHERE id = ?').run(...vals, t, it.link_id);
      else db.prepare('INSERT INTO acc_vehicle_disposals (company_id, vehicle_id, entity_id, sale_date, sale_cents, cost_cents, accum_cents, book_cents, result_cents, mode, entry_id, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(cid, it.vehicle_id, ...vals, u.id, t, t);
      it.entry_id = eid; created.push(eid);
    }
    audit(cid, who(u), 'contabil.baixa_veiculos_gerada', 'acc_entry', null, { periodo: period, entity_id: ent, criados: created.length });
    return p;
  })();
  return { period, entity_id: ent, dry, created: created.length, ids: created, ready: r.ready, mode: r.mode, missing: r.missing, items: r.items, pending: r.pending, already: r.already, divergences: r.divergences,
    note: `Vida útil, residual, contas e o modo da baixa são os informados pela empresa: ${P18}. Gere antes a depreciação do mês da venda (proporcional aos dias).` };
}

// ---------- encerramento do resultado ----------
/** Saldos (D−C) das contas de resultado no intervalo, só lançados (inclui encerramentos anteriores). */
function resultBalances(cid, entityId, from, to, unit = undefined) {
  // 115: unit === undefined → CNPJ inteiro (como antes); null → só lançamentos sem unidade; número → só os dessa unidade
  const uf = unit === undefined ? '' : unit === null ? ' AND e.unit_id IS NULL' : ' AND e.unit_id = ?';
  return db.prepare(`SELECT a.id AS account_id, a.code, a.name, a.type, a.active, SUM(l.debit_cents - l.credit_cents) AS bal
    FROM acc_lines l JOIN acc_entries e ON e.id = l.entry_id JOIN acc_accounts a ON a.id = l.account_id
    WHERE e.company_id = ? AND e.entity_id = ? AND e.status = 'lancado' AND l.removed_at IS NULL AND e.date BETWEEN ? AND ? AND a.type IN ('receita','custo','despesa')${uf}
    GROUP BY a.id HAVING bal <> 0`).all(cid, entityId, from, to, ...(unit != null ? [Number(unit)] : [])).sort((x, y) => codeSort(x.code, y.code));
}
/** 115: unidades (e "sem unidade" = null) com saldo de resultado no período, cada uma com os seus saldos por conta. */
function resultBalancesByUnit(cid, entityId, from, to) {
  const units = db.prepare(`SELECT DISTINCT e.unit_id FROM acc_entries e WHERE e.company_id = ? AND e.entity_id = ? AND e.status = 'lancado' AND e.date BETWEEN ? AND ?`).pluck().all(cid, entityId, from, to);
  return units.map((unit_id) => ({ unit_id: unit_id ?? null, balances: resultBalances(cid, entityId, from, to, unit_id ?? null) }))
    .filter((g) => g.balances.length).sort((a, b) => (a.unit_id ?? 1e12) - (b.unit_id ?? 1e12));
}
/** Partidas do zeramento: cada conta de resultado contra a conta de apuração. */
function closingLinesFor(balances, apuracaoId) {
  const lines = balances.map((r) => ({ account_id: r.account_id, debit_cents: r.bal < 0 ? -r.bal : 0, credit_cents: r.bal > 0 ? r.bal : 0, memo: 'Encerramento do resultado' }));
  const net = balances.reduce((s, r) => s + r.bal, 0); // > 0: prejuízo (débitos maiores); < 0: lucro
  if (net) lines.push({ account_id: apuracaoId, debit_cents: net > 0 ? net : 0, credit_cents: net < 0 ? -net : 0, memo: net < 0 ? 'Lucro do período' : 'Prejuízo do período' });
  return { lines, result_cents: -net };
}
const lineKey = (lines) => lines.map((l) => `${l.account_id}:${l.debit_cents - l.credit_cents}`).sort().join('|');
const rangeDates = (pf, pt) => ({ from: `${pf}-01`, to: monthEnd(pt) });
function closingsOf(cid, entityId, pf, pt) {
  return db.prepare(`SELECT c.*, e.status AS entry_status, e.reversed_at, e.number FROM acc_closings c JOIN acc_entries e ON e.id = c.entry_id
    WHERE c.company_id = ? AND c.entity_id = ? AND c.period_from = ? AND c.period_to = ? ORDER BY c.id`).all(cid, entityId, pf, pt);
}
/** Confere, na hora de lançar, que o rascunho de encerramento ainda zera o resultado (nada mudou desde a geração). */
function beforePostClosing(cid, e, lines) {
  const c = db.prepare('SELECT * FROM acc_closings WHERE company_id = ? AND entry_id = ?').get(cid, e.id);
  if (!c) return null;
  const { from, to } = rangeDates(c.period_from, c.period_to);
  const fresh = closingLinesFor(resultBalances(cid, c.entity_id, from, to, c.por_unidade ? (c.unit_id ?? null) : undefined), c.apuracao_account_id); // 115
  if (lineKey(fresh.lines) !== lineKey(lines)) throw fail('RESULTADO_MUDOU', 'O resultado do período mudou depois que este rascunho de encerramento foi gerado: gere o encerramento de novo (o rascunho é recalculado) antes de lançar');
  return c;
}
/** Bloqueia (fecha) os meses do encerramento que ainda estão abertos. Mês com rascunho pendente ou futuro fica de fora. */
function lockClosingMonths(cid, u, c) {
  const done = []; const skipped = [];
  const t = now();
  for (let p = c.period_from; p <= c.period_to; p = addMonths(p, 1)) {
    if (p > periodOf(today())) { skipped.push({ period: p, reason: 'mês futuro' }); continue; }
    const cur = db.prepare('SELECT * FROM acc_periods WHERE company_id = ? AND entity_id = ? AND period = ?').get(cid, c.entity_id, p);
    if (cur?.status === 'fechado') continue;
    const drafts = db.prepare("SELECT COUNT(*) FROM acc_entries WHERE company_id = ? AND entity_id = ? AND status = 'rascunho' AND substr(date, 1, 7) = ?").pluck().get(cid, c.entity_id, p);
    if (drafts) { skipped.push({ period: p, reason: `${drafts} rascunho(s) pendente(s)` }); continue; }
    if (cur) db.prepare("UPDATE acc_periods SET status = 'fechado', closed_by = ?, closed_at = ? WHERE id = ?").run(u.id, t, cur.id);
    else db.prepare("INSERT INTO acc_periods (company_id, entity_id, period, status, closed_by, closed_at) VALUES (?, ?, ?, 'fechado', ?, ?)").run(cid, c.entity_id, p, u.id, t);
    db.prepare("INSERT INTO acc_period_log (company_id, entity_id, period, action, reason, user_id, at) VALUES (?, ?, ?, 'fechado', ?, ?, ?)").run(cid, c.entity_id, p, `Bloqueado pelo encerramento do resultado ${brMonth(c.period_from)} a ${brMonth(c.period_to)}`, u.id, t);
    done.push(p);
  }
  if (!skipped.length) db.prepare('UPDATE acc_closings SET locked_at = ?, locked_by = ?, updated_at = ? WHERE id = ?').run(t, u.id, t, c.id);
  audit(cid, who(u), 'contabil.encerramento_bloqueio', 'acc_closing', c.id, { meses: done, fora: skipped });
  return { locked: done, skipped };
}
/**
 * ENCERRAMENTO DO RESULTADO de um período (from..to em AAAA-MM; um mês ou o exercício): apura receitas, custos e
 * despesas (DRE) e gera o RASCUNHO que zera as contas de resultado contra a conta de apuração/lucros ou prejuízos
 * escolhida pela empresa. Idempotente: com o resultado já zerado, nada é gerado; com rascunho aberto, ele é
 * recalculado (nunca duplica). bloquear=1: ao LANÇAR o rascunho, os meses são fechados (precisa de "Contabilidade:
 * fechar"; reabrir continua só com o administrador, com motivo). dry=1 só mostra a prévia.
 */
export function generateClosing(cid, actor, b = {}) {
  const u = launcher(actor);
  const ent = entityRow(cid, b.entity_id);
  const pf = periodArg(b.from || b.period, 'Mês inicial');
  const pt = periodArg(b.to || b.period || b.from, 'Mês final');
  if (pt < pf) throw fail('PERIODO_INVALIDO', 'O mês final é antes do inicial');
  if (pt > periodOf(today())) throw fail('PERIODO_FUTURO', 'Não dá para encerrar um mês que ainda não começou');
  const dry = truthy(b.dry);
  const lock = truthy(b.bloquear);
  const st = settingsOf(cid);
  let apuracaoId = st.apuracao_account_id;
  if (b.account_id !== undefined && b.account_id !== '') apuracaoId = resultAccountRef(cid, b.account_id, 'Conta de apuração', { allowResult: false });
  const { from, to } = rangeDates(pf, pt);
  const dreR = dreData(cid, { from, to, entity_id: ent.id });
  const balances = resultBalances(cid, ent.id, from, to);
  const porUnidade = truthy(b.por_unidade); // 115: dividir o encerramento por unidade (opcional; vazio = como antes)
  const listAll = closingsOf(cid, ent.id, pf, pt);
  const list = listAll.filter((c) => !!c.por_unidade === porUnidade);
  const draft = list.find((c) => c.entry_status === 'rascunho');
  const posted = list.filter((c) => c.entry_status === 'lancado' && !c.reversed_at);
  const otherDrafts = db.prepare("SELECT COUNT(*) FROM acc_entries WHERE company_id = ? AND entity_id = ? AND status = 'rascunho' AND origin <> 'encerramento' AND date BETWEEN ? AND ?").pluck().get(cid, ent.id, from, to);
  const closedMonths = db.prepare("SELECT period FROM acc_periods WHERE company_id = ? AND entity_id = ? AND status = 'fechado' AND period BETWEEN ? AND ?").pluck().all(cid, ent.id, pf, pt);
  const out = {
    entity: { id: ent.id, name: entityName(ent) }, from: pf, to: pt, date: to, dry, bloquear: lock,
    dre: { receitas_cents: dreR.receitas_cents, custos_cents: dreR.custos_cents, despesas_cents: dreR.despesas_cents, resultado_cents: dreR.resultado_cents },
    apuracao_account: apuracaoId ? { id: apuracaoId, label: accLabel(cid, apuracaoId) } : null,
    already_closed: posted.map((c) => ({ id: c.id, entry_id: c.entry_id, code: code(c.number), result_cents: c.result_cents })),
    draft: draft ? { id: draft.id, entry_id: draft.entry_id, code: code(draft.number) } : null,
    status: null, lines: [], result_cents: 0, warnings: [], created: false, updated: false,
  };
  if (!balances.length) {
    out.status = otherDrafts ? 'pendente' : posted.length ? 'encerrado' : 'sem_resultado';
    if (otherDrafts) out.warnings.push(`Há ${otherDrafts} rascunho(s) no período: lance ou descarte antes de encerrar (senão o resultado fica incompleto)`);
    if (draft) out.warnings.push(`Há o rascunho ${code(draft.number)} de encerramento, mas o resultado já está zerado: descarte-o`);
    return out;
  }
  const inactive = balances.filter((r) => !r.active);
  if (!apuracaoId) { out.status = 'pendente'; out.warnings.push('Escolha a conta de apuração / lucros ou prejuízos (ajustes do fechamento)'); }
  if (inactive.length) { out.status = 'pendente'; out.warnings.push(`Conta(s) de resultado inativa(s) com saldo: ${inactive.map((r) => r.code).join(', ')} — reative para encerrar`); }
  if (otherDrafts) { out.status = 'pendente'; out.warnings.push(`Há ${otherDrafts} rascunho(s) no período: lance ou descarte antes de encerrar (senão o resultado fica incompleto)`); }
  if (isClosed(cid, ent.id, to)) { out.status = 'pendente'; out.warnings.push(`O mês ${brMonth(pt)} está fechado para este CNPJ (o encerramento tem data ${brDate(to)})`); }
  if (closedMonths.length && closedMonths.length < monthsDiff(pf, pt) + 1) out.warnings.push(`Meses já fechados no período: ${closedMonths.map(brMonth).join(', ')}`);
  if (posted.length) out.warnings.push('Já existe encerramento lançado para este período, mas houve lançamentos depois: este é um encerramento complementar');
  if (listAll.some((c) => c.entry_status === 'rascunho' && !!c.por_unidade !== porUnidade)) { // 115: não mistura os dois modos em rascunho
    out.status = 'pendente';
    out.warnings.push(porUnidade ? 'Há rascunho de encerramento do CNPJ inteiro neste período: descarte-o antes de dividir por unidade'
      : 'Há rascunho(s) de encerramento por unidade neste período: lance ou descarte antes de gerar o encerramento único');
  }
  if (porUnidade) return closingByUnit(cid, u, { ent, pf, pt, from, to, apuracaoId, lock, dry, out, list, balances });
  const calc = apuracaoId ? closingLinesFor(balances, apuracaoId) : closingLinesFor(balances, 0);
  out.result_cents = calc.result_cents;
  out.lines = calc.lines.map((l) => ({ ...l, account_label: l.account_id ? accLabel(cid, l.account_id) : '(conta de apuração a escolher)' }));
  if (out.status === 'pendente') return out;
  if (draft && lineKey(calc.lines) === lineKey(linesOf(draft.entry_id))) {
    if (!dry && lock !== !!draft.lock_on_post) db.prepare('UPDATE acc_closings SET lock_on_post = ?, updated_at = ? WHERE id = ?').run(lock ? 1 : 0, now(), draft.id);
    out.status = 'rascunho_existente'; return out;
  }
  out.status = draft ? 'recalcular' : 'novo';
  if (dry) return out;
  const total = calc.lines.reduce((s, l) => s + l.debit_cents, 0);
  const history = `Encerramento do resultado ${pf === pt ? `de ${brMonth(pf)}` : `de ${brMonth(pf)} a ${brMonth(pt)}`} — ${calc.result_cents >= 0 ? 'lucro' : 'prejuízo'} de ${brl(Math.abs(calc.result_cents))}`.slice(0, 300);
  db.transaction(() => {
    const t = now();
    if (draft) {
      db.prepare('UPDATE acc_lines SET removed_at = ? WHERE entry_id = ? AND removed_at IS NULL').run(t, draft.entry_id);
      const ins = db.prepare('INSERT INTO acc_lines (company_id, entry_id, position, account_id, debit_cents, credit_cents, memo) VALUES (?, ?, ?, ?, ?, ?, ?)');
      calc.lines.forEach((l, i) => ins.run(cid, draft.entry_id, i + 1, l.account_id, l.debit_cents, l.credit_cents, l.memo));
      db.prepare('UPDATE acc_entries SET total_cents = ?, history = ?, updated_at = ? WHERE id = ?').run(total, history, t, draft.entry_id);
      db.prepare('UPDATE acc_closings SET apuracao_account_id = ?, result_cents = ?, lock_on_post = ?, updated_at = ? WHERE id = ?').run(apuracaoId, calc.result_cents, lock ? 1 : 0, t, draft.id);
      audit(cid, who(u), 'contabil.encerramento_recalculado', 'acc_entry', draft.entry_id, { de: pf, ate: pt, resultado_cents: calc.result_cents });
      out.updated = true; out.entry_id = draft.entry_id;
    } else {
      const eid = insertEntry(cid, u.id, { entity_id: ent.id, date: to, history, doc_ref: `ENC-${pf}${pf === pt ? '' : `-${pt}`}`, origin: 'encerramento', lines: calc.lines, total });
      const id = Number(db.prepare('INSERT INTO acc_closings (company_id, entity_id, period_from, period_to, apuracao_account_id, result_cents, entry_id, lock_on_post, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(cid, ent.id, pf, pt, apuracaoId, calc.result_cents, eid, lock ? 1 : 0, u.id, t, t).lastInsertRowid);
      audit(cid, who(u), 'contabil.encerramento_gerado', 'acc_closing', id, { de: pf, ate: pt, resultado_cents: calc.result_cents, entry_id: eid, bloquear: lock });
      out.created = true; out.entry_id = eid; out.closing_id = id;
    }
  })();
  out.entry_code = code(db.prepare('SELECT number FROM acc_entries WHERE id = ?').pluck().get(out.entry_id));
  return out;
}
/**
 * 115: ENCERRAMENTO POR UNIDADE — um rascunho por unidade com resultado (e um para os lançamentos sem unidade), cada
 * um zerando as contas de resultado daquela unidade contra a mesma conta de apuração (acc_entries.unit_id). A soma das
 * partidas por conta é a do encerramento único do CNPJ (out.lines). Idempotente por unidade (rascunho igual não muda;
 * diferente é recalculado). As checagens do CNPJ (apuração, rascunhos, mês fechado) já foram feitas em generateClosing.
 */
function closingByUnit(cid, u, { ent, pf, pt, from, to, apuracaoId, lock, dry, out, list, balances }) {
  out.por_unidade = true;
  const total = closingLinesFor(balances, apuracaoId || 0);
  out.result_cents = total.result_cents;
  out.lines = total.lines.map((l) => ({ ...l, account_label: l.account_id ? accLabel(cid, l.account_id) : '(conta de apuração a escolher)' }));
  const unitName = (id) => (id ? db.prepare('SELECT name FROM units WHERE id = ? AND company_id = ?').pluck().get(id, cid) || `#${id}` : 'Sem unidade');
  out.groups = resultBalancesByUnit(cid, ent.id, from, to).map((g) => {
    const calc = closingLinesFor(g.balances, apuracaoId || 0);
    const draft = list.find((c) => c.entry_status === 'rascunho' && (c.unit_id ?? null) === g.unit_id);
    const same = draft && lineKey(calc.lines) === lineKey(linesOf(draft.entry_id));
    return { unit_id: g.unit_id, unit_name: unitName(g.unit_id), result_cents: calc.result_cents, calc, draft: draft ? { id: draft.id, entry_id: draft.entry_id, code: code(draft.number), lock_on_post: draft.lock_on_post } : null,
      status: same ? 'rascunho_existente' : draft ? 'recalcular' : 'novo',
      lines: calc.lines.map((l) => ({ ...l, account_label: l.account_id ? accLabel(cid, l.account_id) : '(conta de apuração a escolher)' })) };
  });
  const stale = list.filter((c) => c.entry_status === 'rascunho' && !out.groups.some((g) => (c.unit_id ?? null) === g.unit_id));
  for (const c of stale) out.warnings.push(`O rascunho ${code(c.number)} de encerramento (${unitName(c.unit_id)}) não tem mais resultado a zerar: descarte-o`);
  const shape = () => { out.groups = out.groups.map(({ calc, ...g }) => g); return out; };
  if (out.status === 'pendente') return shape();
  out.status = out.groups.some((g) => g.status !== 'rascunho_existente') ? (out.groups.some((g) => g.status === 'recalcular') ? 'recalcular' : 'novo') : 'rascunho_existente';
  if (dry) return shape();
  const period = pf === pt ? `de ${brMonth(pf)}` : `de ${brMonth(pf)} a ${brMonth(pt)}`;
  db.transaction(() => {
    const t = now();
    for (const g of out.groups) {
      if (g.status === 'rascunho_existente') {
        if (lock !== !!g.draft.lock_on_post) db.prepare('UPDATE acc_closings SET lock_on_post = ?, updated_at = ? WHERE id = ?').run(lock ? 1 : 0, t, g.draft.id);
        continue;
      }
      const sum = g.calc.lines.reduce((x, l) => x + l.debit_cents, 0);
      const history = `Encerramento do resultado ${period} · ${g.unit_name} — ${g.calc.result_cents >= 0 ? 'lucro' : 'prejuízo'} de ${brl(Math.abs(g.calc.result_cents))}`.slice(0, 300);
      if (g.draft) {
        db.prepare('UPDATE acc_lines SET removed_at = ? WHERE entry_id = ? AND removed_at IS NULL').run(t, g.draft.entry_id);
        const ins = db.prepare('INSERT INTO acc_lines (company_id, entry_id, position, account_id, debit_cents, credit_cents, memo) VALUES (?, ?, ?, ?, ?, ?, ?)');
        g.calc.lines.forEach((l, i) => ins.run(cid, g.draft.entry_id, i + 1, l.account_id, l.debit_cents, l.credit_cents, l.memo));
        db.prepare('UPDATE acc_entries SET total_cents = ?, history = ?, updated_at = ? WHERE id = ?').run(sum, history, t, g.draft.entry_id);
        db.prepare('UPDATE acc_closings SET apuracao_account_id = ?, result_cents = ?, lock_on_post = ?, updated_at = ? WHERE id = ?').run(apuracaoId, g.calc.result_cents, lock ? 1 : 0, t, g.draft.id);
        audit(cid, who(u), 'contabil.encerramento_recalculado', 'acc_entry', g.draft.entry_id, { de: pf, ate: pt, unit_id: g.unit_id, resultado_cents: g.calc.result_cents });
        g.entry_id = g.draft.entry_id; out.updated = true;
      } else {
        const eid = insertEntry(cid, u.id, { entity_id: ent.id, date: to, history, doc_ref: `ENC-${pf}${pf === pt ? '' : `-${pt}`}-U${g.unit_id ?? 0}`, origin: 'encerramento', lines: g.calc.lines, total: sum, unit_id: g.unit_id });
        const id = Number(db.prepare('INSERT INTO acc_closings (company_id, entity_id, period_from, period_to, apuracao_account_id, result_cents, entry_id, lock_on_post, unit_id, por_unidade, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)')
          .run(cid, ent.id, pf, pt, apuracaoId, g.calc.result_cents, eid, lock ? 1 : 0, g.unit_id, u.id, t, t).lastInsertRowid);
        audit(cid, who(u), 'contabil.encerramento_gerado', 'acc_closing', id, { de: pf, ate: pt, unit_id: g.unit_id, por_unidade: true, resultado_cents: g.calc.result_cents, entry_id: eid, bloquear: lock });
        g.entry_id = eid; g.closing_id = id; out.created = true;
      }
      g.entry_code = code(db.prepare('SELECT number FROM acc_entries WHERE id = ?').pluck().get(g.entry_id));
    }
  })();
  return shape();
}
/** Bloqueia os meses de um encerramento já LANÇADO (quem tem "Contabilidade: fechar"). */
export function lockClosing(cid, actor, id) {
  const u = closer(actor);
  const c = db.prepare('SELECT * FROM acc_closings WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!c) throw fail('NAO_ENCONTRADO', 'Encerramento não encontrado', 404);
  const e = entryStatus(c.entry_id);
  if (e?.status !== 'lancado' || e.reversed_at) throw fail('NAO_LANCADO', 'Lance o rascunho do encerramento antes de bloquear o período');
  return db.transaction(() => lockClosingMonths(cid, u, c))();
}

// ---------- visão do fechamento do mês ----------
/** Status por mês (últimos 12 até o atual) de um CNPJ + ajustes, modelos, veículos e encerramentos. */
export function closingOverview(cid, actor, { entity_id = '', months = '' } = {}) {
  const u = viewer(actor);
  const ent = entityRow(cid, entity_id, { required: false });
  const st = settingsOf(cid);
  const base = {
    settings: st, provision_kinds: PROVISION_KINDS, vehicle_start: VEHICLE_START, disposal_modes: VEHICLE_DISPOSAL_MODES, settings_labels: CLOSING_SETTINGS, note: P18,
    can_post: can(actor, 'contabil.lancar'), can_close: can(actor, 'contabil.fechar'), is_admin: isAdmin(u),
  };
  if (!ent) return { ...base, entity: null, months: [], models: [], closings: [], vehicles: { ready: fleetReady() } };
  const n = Math.min(Math.max(Number(months) || 12, 1), 36);
  const cur = periodOf(today());
  const closings = db.prepare(`SELECT c.*, e.status AS entry_status, e.reversed_at, e.number FROM acc_closings c JOIN acc_entries e ON e.id = c.entry_id
    WHERE c.company_id = ? AND c.entity_id = ? ORDER BY c.id DESC LIMIT 60`).all(cid, ent.id);
  const residualCache = new Map();
  const residual = (pf, pt) => { const k = `${pf}|${pt}`; if (!residualCache.has(k)) { const { from, to } = rangeDates(pf, pt); residualCache.set(k, resultBalances(cid, ent.id, from, to).length); } return residualCache.get(k); };
  const activeModels = db.prepare('SELECT COUNT(*) FROM acc_provision_models WHERE company_id = ? AND entity_id = ? AND active = 1').pluck().get(cid, ent.id);
  const out = [];
  for (let i = 0; i < n; i++) {
    const p = addMonths(cur, -i);
    const { from, to } = rangeDates(p, p);
    const covering = closings.filter((c) => c.period_from <= p && c.period_to >= p);
    const postedOk = covering.some((c) => c.entry_status === 'lancado' && !c.reversed_at && !residual(c.period_from, c.period_to));
    const postedStale = covering.some((c) => c.entry_status === 'lancado' && !c.reversed_at && residual(c.period_from, c.period_to));
    const hasDraft = covering.some((c) => c.entry_status === 'rascunho');
    const period = db.prepare('SELECT status FROM acc_periods WHERE company_id = ? AND entity_id = ? AND period = ?').pluck().get(cid, ent.id, p);
    const runs = db.prepare(`SELECT COUNT(*) FROM acc_provision_runs r JOIN acc_entries e ON e.id = r.entry_id WHERE r.company_id = ? AND r.entity_id = ? AND r.period = ? AND r.kind = 'provisao' AND (e.status = 'rascunho' OR (e.status = 'lancado' AND e.reversed_at IS NULL))`).pluck().get(cid, ent.id, p);
    const veic = db.prepare(`SELECT COUNT(*) FROM acc_vehicle_depr v JOIN acc_entries e ON e.id = v.entry_id WHERE v.company_id = ? AND v.entity_id = ? AND v.period = ? AND (e.status = 'rascunho' OR (e.status = 'lancado' AND e.reversed_at IS NULL))`).pluck().get(cid, ent.id, p);
    const drafts = db.prepare("SELECT COUNT(*) FROM acc_entries WHERE company_id = ? AND entity_id = ? AND status = 'rascunho' AND date BETWEEN ? AND ?").pluck().get(cid, ent.id, from, to);
    const enc = postedStale ? 'movimento_posterior' : postedOk ? 'encerrado' : hasDraft ? 'rascunho' : 'aberto';
    out.push({
      period: p, bloqueado: period === 'fechado', reaberto: period === 'reaberto', encerramento: enc,
      encerramento_label: { encerrado: 'Encerrado', movimento_posterior: 'Encerrado, com lançamento depois', rascunho: 'Encerramento em rascunho', aberto: 'Aberto' }[enc],
      provisoes_geradas: runs, provisoes_modelos: activeModels, veiculos_depreciados: veic, rascunhos: drafts,
    });
  }
  let vehicles = { ready: fleetReady() };
  if (vehicles.ready) {
    const hasSale = tableHas('fleet_vehicles', 'sale_date');
    const v = db.prepare(`SELECT COUNT(*) AS total, SUM(purchase_cents > 0 AND purchase_date IS NOT NULL) AS com_dados, SUM(status = 'vendido') AS vendidos,
      ${hasSale ? "SUM(status = 'vendido' AND sale_date IS NULL) AS sem_data, SUM(sale_date IS NOT NULL) AS com_venda" : '0 AS sem_data, 0 AS com_venda'} FROM fleet_vehicles WHERE company_id = ?`).get(cid);
    const baixas = hasSale ? db.prepare(`SELECT COUNT(*) FROM acc_vehicle_disposals d JOIN acc_entries e ON e.id = d.entry_id WHERE d.company_id = ? AND (e.status = 'rascunho' OR (e.status = 'lancado' AND e.reversed_at IS NULL))`).pluck().get(cid) : 0;
    vehicles = { ready: true, total: v.total || 0, com_dados: v.com_dados || 0, vendidos: v.vendidos || 0, vendidos_sem_data: v.sem_data || 0, com_venda: v.com_venda || 0, baixas_geradas: baixas, sale_ready: hasSale };
  }
  return {
    ...base, entity: { id: ent.id, name: entityName(ent) }, months: out, vehicles,
    models: listProvisionModels(cid, actor, { entity_id: ent.id }),
    closings: closings.slice(0, 20).map((c) => ({
      id: c.id, from: c.period_from, to: c.period_to, entry_id: c.entry_id, code: code(c.number), result_cents: c.result_cents, lock_on_post: !!c.lock_on_post, locked_at: c.locked_at,
      ...(c.por_unidade ? { por_unidade: true, unit_id: c.unit_id ?? null, unit_name: c.unit_id ? db.prepare('SELECT name FROM units WHERE id = ? AND company_id = ?').pluck().get(c.unit_id, cid) || null : 'Sem unidade' } : {}), // 115
      status: c.reversed_at ? 'estornado' : c.entry_status, status_label: c.reversed_at ? 'Estornado' : STATUS[c.entry_status],
    })),
  };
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
    units: db.prepare('SELECT id, name FROM units WHERE company_id = ? AND active = 1 ORDER BY name').all(cid), // 108: filtro por unidade nos relatórios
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
        ...(f.mime.startsWith('text/html') ? { 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'self'; script-src-attr 'none'" } : {}) });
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
  r.get('/lancamentos', auth, wrap((req) => { const list = listEntries(cid(req), actor(req), qs(req)); return { list, ...tetoDe(list) }; })); // 219: "Mostrando X de Y"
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
  // fechamento do mês: depreciação dos veículos, provisões e encerramento do resultado (tudo rascunho)
  r.get('/fechamento', auth, wrap((req) => closingOverview(cid(req), actor(req), qs(req))));
  r.put('/fechamento/ajustes', auth, wrap((req) => saveClosingSettings(cid(req), actor(req), b(req))));
  r.get('/fechamento/provisoes/modelos', auth, wrap((req) => ({ list: listProvisionModels(cid(req), actor(req), qs(req)) })));
  r.post('/fechamento/provisoes/modelos', auth, wrap((req) => createProvisionModel(cid(req), actor(req), b(req))));
  r.put('/fechamento/provisoes/modelos/:id', auth, wrap((req) => updateProvisionModel(cid(req), actor(req), req.params.id, b(req))));
  r.post('/fechamento/provisoes/gerar', auth, wrap((req) => generateProvisions(cid(req), actor(req), b(req))));
  r.post('/fechamento/depreciacao-veiculos/gerar', auth, wrap((req) => generateVehicleDepreciation(cid(req), actor(req), b(req))));
  r.post('/fechamento/baixa-veiculos/gerar', auth, wrap((req) => generateVehicleDisposals(cid(req), actor(req), b(req)))); // 097
  r.post('/fechamento/encerramento/gerar', auth, wrap((req) => generateClosing(cid(req), actor(req), b(req))));
  r.post('/fechamento/encerramento/:id/bloquear', auth, wrap((req) => lockClosing(cid(req), actor(req), req.params.id)));
  return r;
}
