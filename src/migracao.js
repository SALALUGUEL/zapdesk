// ---------------------------------------------------------------------------
// MIGRAÇÃO DE DADOS (M25, migração 118_migracao) — importador GENÉRICO de planilhas (XLSX/CSV) para trazer os
// dados de outro sistema (ex.: LOCAVIA) para a SAL. Documentação: docs/MIGRACAO.md
//
// NÃO conhece o layout do sistema antigo (ainda não recebido): o administrador sobe UM arquivo por entidade,
// o sistema lê os cabeçalhos e a pessoa liga cada coluna a um campo da SAL (mapeamento salvo e reaproveitável).
// Coluna sem par vira OBSERVAÇÃO do registro criado (nunca é descartada em silêncio).
//
// Fluxo de um LOTE (migr_batches):
//   1. carregar (arquivo + entidade)  → linhas guardadas em migr_rows, cabeçalhos e sugestão de mapeamento
//   2. mapear (coluna → campo)        → volta a exigir simulação se mudar
//   3. SIMULAR (obrigatório)          → roda a importação DE VERDADE dentro de uma transação e DESFAZ no fim
//                                       (rollback): relatório por linha importaria / recusada (por quê) /
//                                       duplicada (já existe na SAL). Nada é gravado (só o relatório).
//   4. IMPORTAR (migracao.importar, HUMAN_ONLY, com confirmação "IMPORTAR") → mesma rotina, em transação, com o
//      id do lote em cada registro criado (coluna migr_batch_id). Se o resultado divergir da simulação (a base
//      mudou), nada é gravado e pede nova simulação.
//   5. DESFAZER o lote inteiro       → só enquanto NADA foi alterado depois (updated_at igual ao da importação e
//      nenhum outro registro aponta para os criados); apaga só o que o lote criou, em transação, com motivo.
// Entidades: clientes (PF/PJ) → customers; veículos → fleet_vehicles; contas a receber/pagar → fin_entries;
// multas → fleet_fines; manutenções → fleet_services; contratos, faturas e recibos do sistema antigo → HISTÓRICO
// (migr_legacy_docs): a SAL não "reemite" documento de outro sistema (contrato/fatura da SAL tem texto congelado,
// hash e numeração própria); o histórico fica consultável e entra na conferência e na trava da numeração.
// NUMERAÇÃO: tela para informar o ÚLTIMO número de contrato (padrão base/renovação 3218/1 da SAL, por empresa)
// e de fatura/recibo POR CNPJ, reaproveitando contracts/store.js (saveNumbering) e faturamento.js (setNumbering),
// com a trava extra de não voltar para número que já aparece no histórico importado.
// CONFERÊNCIA lado a lado (arquivo × SAL): quantidades e somas por entidade e por CNPJ (fase 5).
// Quem: migracao.ver (ver lotes, relatórios e conferência) e migracao.importar (carregar, mapear, simular,
// importar, desfazer e numeração) — as duas só pessoas (HUMAN_ONLY), nunca o Lion. Funcionário restrito às
// suas unidades não usa (403). Isolamento por company_id em tudo. Auditoria em cada passo.
// Recomendação: fazer primeiro numa BASE DE TESTE (cópia), nunca direto em produção.
// 121: entidade "reservas futuras" → reservation_requests pelo createRequest de sempre: cada linha vira um PEDIDO DE
// RESERVA "Aguardando análise" (status solicitada), com a cotação da tabela ATUAL da SAL; o valor combinado no sistema
// antigo e o código antigo ficam nas observações para a equipe conferir. Nunca aprova nem confirma sozinho; não confere
// vaga (a equipe confere ao analisar). Exige também a permissão reservas.criar. Desfazer apaga o pedido, as versões e o
// histórico dele, só enquanto nada mudou (mesma trava dos outros lotes).
// 171 (LOCAVIA sem perda): (1) NENHUM CAMPO PERDIDO — cada linha importada guarda a linha INTEIRA da planilha (todas as
// colunas, mapeadas ou não) em migr_raw (entidade, chave de origem, JSON), consultável na ficha do registro e na aba
// "Dados de origem"; (2) a simulação (dry-run, obrigatória) devolve o RELATÓRIO DE CONFERÊNCIA do lote (contagens,
// somas, valores em aberto por cliente, divergências agrupadas, colunas sem par); (3) IDEMPOTENTE pela chave de origem
// (código do LOCAVIA ou chave natural: placa, CPF/CNPJ, número): a mesma chave já importada vira "duplicada";
// (6) nada gera cobrança, mensagem ou lançamento automático: conta a receber importada entra com a régua de cobrança
// PAUSADA (dunning_paused = 1) e invisível no portal, saldos como estão. Entidades novas (veículo completo, pessoas,
// condutores, contratos master/contratinhos, RAC aberto, faturas com parcelas, alienação, OS, sinistro, desmobilização,
// NF de entrada, tarifas, taxas) são registradas por src/migracao-locavia.js (registerEntity). Documentação:
// docs/MIGRACAO.md e sal/MIGRACAO-LOCAVIA.md.
// ---------------------------------------------------------------------------
import crypto from 'node:crypto';
import express from 'express';
import multer from 'multer';
import { db } from './db.js';
import { comTeto, levarTeto, comLista, tetoDe } from './core/lista-teto.js'; // 221 (P-219a): listas com teto informam o total
import { migration, hasColumn } from './core/migrate.js';
import { audit, companyOf } from './core/tenancy.js';
import { requirePerm, PermissionError, nomeDaPermissao } from './core/permissions.js';
import { isRestricted } from './core/escopo.js';
import { carteiraDe } from './crm/carteira-197.js'; // 197
import { digits, isCpf, isCnpj, isEmail, normPhone, isoDate, fmtDoc } from './core/validate.js';
import { readXlsx } from './core/xlsx.js';
import { parseCents, parseCsv, decodeText } from './caixa.js';
import { normPlate, isPlate, SERVICE_KINDS } from './frota/store.js';
import { FINE_STATUS } from './frota/multas.js';
import './crm/customers.js';
import './financeiro.js';
import './portal/store.js';
import { numberingConfig, saveNumbering } from './contracts/store.js';
import { setNumbering as setInvoiceNumbering } from './faturamento.js';
import { createRequest } from './lion/reservations.js'; // 121: reservas futuras entram como pedido aguardando análise
import { KM_PACKAGES } from './lion/pricing.js';
import { limiteDoPlano, mensagemLimiteLote, auditLimiteLote } from './licenciamento-regras.js'; // 127: limite de carros do plano do licenciado no lote de veículos

export const MAX_FILE = 25 * 1024 * 1024;
export const MAX_ROWS = 20000;
const TARGETS = ['customers', 'fleet_vehicles', 'fin_entries', 'fleet_fines', 'fleet_services', 'reservation_requests']; // 121: reservation_requests (coluna pela 121_migracao_reservas)
const BASE_TARGETS = [...TARGETS]; // 171: cópia fixa (registerEntity acrescenta alvos em TARGETS)

migration('118_migracao', (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS migr_batches (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    entity TEXT NOT NULL,
    file_name TEXT, file_sha256 TEXT,
    header_line INTEGER NOT NULL DEFAULT 1,
    headers_json TEXT NOT NULL,
    mapping_json TEXT NOT NULL DEFAULT '[]',     -- campo da SAL por coluna (índice); '' = sem par (vira observação)
    mapping_id INTEGER,
    status TEXT NOT NULL DEFAULT 'carregado',    -- carregado | simulado | importado | desfeito
    rows_total INTEGER NOT NULL DEFAULT 0,
    summary_json TEXT,                           -- contagem da última simulação/importação
    sim_hash TEXT,                               -- arquivo + mapeamento da simulação
    simulated_at INTEGER, simulated_by INTEGER,
    imported_at INTEGER, imported_by INTEGER,
    undone_at INTEGER, undone_by INTEGER, undo_reason TEXT,
    notes TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  )`);
  d.exec('CREATE INDEX IF NOT EXISTS idx_migr_batches_company ON migr_batches(company_id, created_at)');
  d.exec(`CREATE TABLE IF NOT EXISTS migr_rows (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    batch_id INTEGER NOT NULL,
    line INTEGER NOT NULL,                       -- linha na planilha (1 = primeira)
    cells_json TEXT NOT NULL,
    result TEXT,                                 -- importaria | recusada | duplicada | importada
    reason TEXT,
    target_table TEXT, target_id INTEGER, target_stamp INTEGER,
    amount_cents INTEGER, entity_id INTEGER
  )`);
  d.exec('CREATE INDEX IF NOT EXISTS idx_migr_rows_batch ON migr_rows(batch_id, line)');
  d.exec('CREATE INDEX IF NOT EXISTS idx_migr_rows_target ON migr_rows(target_table, target_id)');
  d.exec(`CREATE TABLE IF NOT EXISTS migr_mappings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    entity TEXT NOT NULL,
    name TEXT NOT NULL,
    mapping_json TEXT NOT NULL,                  -- { "cabeçalho normalizado": "campo" }
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    UNIQUE (company_id, entity, name)
  )`);
  d.exec(`CREATE TABLE IF NOT EXISTS migr_legacy_docs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    migr_batch_id INTEGER NOT NULL,
    kind TEXT NOT NULL,                          -- contrato | fatura | recibo
    number TEXT NOT NULL, base_number INTEGER,   -- base numérica (3218 de "3218/2"; 1234 de "001234")
    entity_id INTEGER,
    customer_id INTEGER, customer_doc TEXT, customer_name TEXT,
    vehicle_id INTEGER, plate TEXT,
    status TEXT,
    date1 TEXT, date2 TEXT, paid_date TEXT,      -- contrato: início/fim; fatura: emissão/vencimento; recibo: pagamento
    amount_cents INTEGER,
    ref_number TEXT,                             -- fatura: nº do contrato; recibo: nº da fatura
    method TEXT, description TEXT, notes TEXT,
    created_at INTEGER NOT NULL
  )`);
  d.exec('CREATE INDEX IF NOT EXISTS idx_migr_legacy ON migr_legacy_docs(company_id, kind, number)');
  for (const t of BASE_TARGETS) { // 171: só as tabelas originais (as entidades novas têm a migração 171_migracao_locavia)
    if (!hasColumn(t, 'migr_batch_id')) d.exec(`ALTER TABLE ${t} ADD COLUMN migr_batch_id INTEGER`);
  }
});

// 171: linha inteira da planilha de cada registro importado (nenhum campo perdido) e anexos do sistema de origem
migration('171_migracao_raw', (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS migr_raw (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    batch_id INTEGER NOT NULL,
    entity TEXT NOT NULL,
    source_key TEXT,                              -- chave de origem (código do LOCAVIA ou chave natural)
    line INTEGER,
    target_table TEXT, target_id INTEGER,         -- registro criado na SAL
    data_json TEXT NOT NULL,                      -- TODAS as colunas da linha ({"título": "valor"})
    unmapped_json TEXT NOT NULL DEFAULT '[]',     -- colunas que não tinham campo na SAL
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_migr_raw_key ON migr_raw(company_id, entity, source_key);
  CREATE INDEX IF NOT EXISTS idx_migr_raw_target ON migr_raw(target_table, target_id);
  CREATE INDEX IF NOT EXISTS idx_migr_raw_batch ON migr_raw(batch_id);
  CREATE TABLE IF NOT EXISTS migr_attachments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    entity TEXT NOT NULL, source_key TEXT NOT NULL,
    target_table TEXT, target_id INTEGER,
    file TEXT NOT NULL, file_name TEXT NOT NULL, mime TEXT, size INTEGER, sha256 TEXT NOT NULL,
    package_name TEXT, created_by INTEGER, created_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS ux_migr_att ON migr_attachments(company_id, entity, source_key, sha256);
  CREATE INDEX IF NOT EXISTS idx_migr_att_target ON migr_attachments(target_table, target_id);`);
});

// 121: reservas futuras do sistema antigo (pedido de reserva aguardando conferência). Só acrescenta a coluna.
migration('121_migracao_reservas', (d) => {
  if (!hasColumn('reservation_requests', 'migr_batch_id')) d.exec('ALTER TABLE reservation_requests ADD COLUMN migr_batch_id INTEGER');
});

// ---------------------------------------------------------------------------- utilidades
const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const notFound = () => fail('NAO_ENCONTRADO', 'Lote não encontrado', 404);
export const norm = (s) => String(s ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const who = (actor) => ({ type: 'user', id: actor.user.id });
class Refuse extends Error { constructor(msg) { super(msg); this.kind = 'recusada'; } }
class Dup extends Error { constructor(msg) { super(msg); this.kind = 'duplicada'; } }

function human(actor) {
  if (actor?.type !== 'user' || !actor.user) throw new PermissionError('Somente uma pessoa da equipe usa a migração de dados (o Lion não importa nada).');
  return actor.user;
}
function viewer(actor, cid) {
  const u = human(actor);
  requirePerm(actor, 'migracao.ver', 'Sem permissão: ver a migração de dados');
  if (isRestricted(u.id, cid)) throw new PermissionError('Funcionário restrito às suas unidades não usa a migração de dados (ela vale para a empresa inteira).');
  if (carteiraDe(cid, actor)) throw new PermissionError('Quem é restrito à própria carteira não usa a migração de dados (ela vale para a empresa inteira).'); // 197
  return u;
}
function importer(actor, cid) {
  const u = human(actor);
  requirePerm(actor, 'migracao.importar', `Sem permissão: importar dados na migração (permissão "${nomeDaPermissao('migracao.importar')}")`);
  if (isRestricted(u.id, cid)) throw new PermissionError('Funcionário restrito às suas unidades não usa a migração de dados (ela vale para a empresa inteira).');
  if (carteiraDe(cid, actor)) throw new PermissionError('Quem é restrito à própria carteira não usa a migração de dados (ela vale para a empresa inteira).'); // 197
  return u;
}

/** Data da planilha → AAAA-MM-DD. Aceita número de série do Excel, AAAA-MM-DD, DD/MM/AAAA (e DD/MM/AA), com hora opcional. */
export function parseDate(v) {
  const s = String(v ?? '').trim();
  if (!s) return null;
  if (/^\d+(\.\d+)?$/.test(s)) {
    const n = Number(s);
    if (n > 20000 && n < 80000) return new Date(Math.round((Math.floor(n) - 25569) * 86400000)).toISOString().slice(0, 10);
    return undefined;
  }
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/.exec(s);
  if (m) return isoDate(`${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`) || undefined;
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})(?:\s.*)?$/.exec(s);
  if (m) {
    const y = m[3].length === 2 ? (Number(m[3]) > 50 ? `19${m[3]}` : `20${m[3]}`) : m[3];
    return isoDate(`${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`) || undefined;
  }
  return undefined;
}
const pickWord = (v, rules) => { const s = norm(v); if (!s) return null; return rules.find(([re]) => re.test(s))?.[1] || undefined; };

// ---------------------------------------------------------------------------- campos por tipo
const T = {
  text: (max) => (v) => txt(v, max),
  doc: (v) => {
    const d = digits(v);
    if (!d) return null;
    if (d.length <= 11 && isCpf(d.padStart(11, '0'))) return d.padStart(11, '0'); // planilha que perdeu o zero da frente
    if (d.length > 11 && isCnpj(d.padStart(14, '0'))) return d.padStart(14, '0');
    throw new Refuse(`CPF/CNPJ inválido (${String(v).trim()})`);
  },
  cpf: (v) => { const d = digits(v); if (!d) return null; if (!isCpf(d.padStart(11, '0'))) throw new Refuse(`CPF inválido (${String(v).trim()})`); return d.padStart(11, '0'); },
  date: (v, label) => { const d = parseDate(v); if (d === undefined) throw new Refuse(`${label}: data inválida (${String(v).trim()})`); return d; },
  // 177: "1.500" (um ponto, três casas, sem vírgula) pode ser mil e quinhentos (planilha brasileira) ou um e meio (número
  // do Excel): antes entrava calado como R$ 1,50. Agora a linha é recusada com o motivo — dinheiro não se adivinha.
  money: (v, label) => {
    const raw = String(v ?? '').trim().replace(/[R$\s]/g, '');
    if (/^[1-9]\d{0,2}\.\d{3}$/.test(raw)) throw new Refuse(`${label}: valor ambíguo (${String(v).trim()}) — pode ser milhar ou decimal; escreva com vírgula (1.500,00) ou sem ponto (1500)`);
    try { return parseCents(v, { label }); } catch { throw new Refuse(`${label}: valor inválido (${String(v).trim()})`); }
  },
  // 177: "45300.0" / "45300.5" (número do Excel com decimal) não é milhar: antes o ponto era tirado e o km entrava 10× maior
  int: (v, label) => { const s = String(v ?? '').trim().replace(/^(\d+)\.\d{1,2}$/, '$1').replace(/\./g, '').replace(/,\d*$/, ''); if (!s) return null; const n = Number(s); if (!Number.isInteger(n) || n < 0) throw new Refuse(`${label}: número inválido (${String(v).trim()})`); return n; },
  plate: (v) => { const s = String(v ?? '').trim(); if (!s) return null; const p = normPlate(s); if (!isPlate(p)) throw new Refuse(`placa inválida (${s})`); return p; },
  email: (v) => { const s = txt(v, 120)?.toLowerCase(); if (!s) return null; if (!isEmail(s)) throw new Refuse(`e-mail inválido (${String(v).trim()})`); return s; },
  phone: (v) => { const s = String(v ?? '').trim(); if (!s) return null; const p = normPhone(s); if (!p) throw new Refuse(`telefone inválido (${s})`); return p; },
  year: (v, label) => { const s = String(v ?? '').trim(); if (!s) return null; const m = /(19|20)\d{2}(?!.*(19|20)\d{2})/.exec(s); if (!m) throw new Refuse(`${label}: ano inválido (${s})`); return Number(m[0]); },
  // 121: data com hora opcional ("20/01/2027 10:00", "2027-01-20T10:00") → { date, time|null }
  datetime: (v, label) => {
    const s = String(v ?? '').trim();
    if (!s) return null;
    const date = parseDate(s);
    if (!date) throw new Refuse(`${label}: data inválida (${s})`);
    const serial = /^\d+\.\d+$/.test(s) ? Math.round((Number(s) % 1) * 1440) : null;
    const m = /(?:^|[\sT])(\d{1,2})[:h](\d{2})/.exec(s);
    const time = m ? `${m[1].padStart(2, '0')}:${m[2]}` : serial != null ? `${String(Math.floor(serial / 60)).padStart(2, '0')}:${String(serial % 60).padStart(2, '0')}` : null;
    if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Refuse(`${label}: hora inválida (${s})`);
    return { date, time };
  },
  time: (v, label) => { const s = String(v ?? '').trim(); if (!s) return null; const m = /^(\d{1,2})[:h](\d{2})/.exec(s); const t = m ? `${m[1].padStart(2, '0')}:${m[2]}` : null; if (!t || !/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) throw new Refuse(`${label}: hora inválida (${s})`); return t; },
  uf: (v) => { const s = txt(v, 10)?.toUpperCase(); if (!s) return null; if (!/^[A-Z]{2}$/.test(s)) throw new Refuse(`UF inválida (${s})`); return s; },
};
const F = (key, label, type, { req = false, syn = [], help = '' } = {}) => ({ key, label, type, req, syn: [norm(label), ...syn.map(norm)], help });

const CONTRACT_STATUS = [[/cancel/, 'cancelado'], [/encerr|fechad|finaliz|devolv|conclu|baixad|termin/, 'encerrado'], [/abert|ativ|vigent|andamento|locad|em uso/, 'aberto']];
// 177: "A pagar", "A receber", "Não pago", "Em aberto"… são títulos EM ABERTO — antes caíam em /pag/ e viravam pagos
// (linha recusada "pago sem data" ou, com data, título aberto importado como quitado). Conferido antes das palavras de pago.
export const NOT_PAID = /\ba pagar\b|\ba receber\b|\ba vencer\b|\bnao (foi |esta |está )?(pag|quit|baixad|liquid|recebid)|\bem aberto\b|\bsem pagamento\b|\bpagamento pendente\b|\baguardando pagamento\b/;
const INVOICE_STATUS = [[/cancel/, 'cancelada'], [NOT_PAID, 'aberta'], [/pag|quit|baixad|liquid|recebid/, 'paga'], [/abert|pend|receber|vencid|emitid|a vencer/, 'aberta']];
const ENTRY_STATUS = [[/cancel/, 'cancelado'], [NOT_PAID, 'aberto'], [/pag|quit|baixad|liquid|recebid/, 'pago'], [/abert|pend|receber|pagar|vencid|a vencer/, 'aberto']];
const VEHICLE_STATUS = [[/a venda|para venda|em venda/, 'a_venda'], [/roub|furt/, 'roubado'], [/perda total/, 'perda_total'], [/prepar/, 'em_preparacao'], [/vend/, 'vendido'], [/sinistr/, 'sinistrado'], [/inativ|baixad/, 'inativo'], [/manut|oficina/, 'manutencao'], [/locad|alugad|em uso|contrato/, 'locado'], [/reserv/, 'reservado'], [/dispon|livre|patio/, 'disponivel']];
const SERVICE_WORDS = [[/revis/, 'revisao'], [/preventiv|oleo|filtro/, 'preventiva'], [/corretiv|consert|reparo/, 'corretiva'], [/pneu|alinham|balanc/, 'pneus'], [/funilar|pintur|lanterna/, 'funilaria'], [/sinistr|acident|colis/, 'sinistro']];
const FINE_WORDS = [[/cancel|anulad/, 'cancelada'], [NOT_PAID, 'recebida'], [/encerr|pag|quit|baixad/, 'encerrada'], [/recurs|defesa/, 'recurso'], [/indicad/, 'indicada'], [/condutor informado/, 'condutor_informado'], [/aguard/, 'aguardando_condutor'], [/receb|abert|pend|notific/, 'recebida']];

const DOC_FIELDS = [F('cpf_cnpj_cliente', 'CPF/CNPJ do cliente', T.doc, { syn: ['cpf cnpj', 'cpf', 'cnpj', 'documento', 'cpf cnpj cliente', 'doc cliente'] })];
const ENTITY_FIELD = F('cnpj_empresa', 'CNPJ da empresa (emitente)', T.doc, { syn: ['cnpj empresa', 'cnpj emitente', 'empresa', 'emitente', 'filial cnpj'], help: 'De qual CNPJ do grupo é o documento (cadastrado em Ajustes › Empresas). Vazio = empresa padrão.' });

export const ENTITIES = {
  clientes: {
    label: 'Clientes (PF e PJ)', target: 'customers', amount: null,
    fields: [
      F('nome', 'Nome / razão social', T.text(160), { req: true, syn: ['nome', 'razao social', 'cliente', 'nome cliente', 'nome completo'] }),
      F('cpf_cnpj', 'CPF/CNPJ', T.doc, { req: true, syn: ['cpf', 'cnpj', 'cpf cnpj', 'documento', 'doc'] }),
      F('tipo', 'Tipo (PF/PJ)', T.text(20), { syn: ['tipo', 'tipo pessoa', 'pessoa'], help: 'Vazio = pelo tamanho do documento (11 = PF, 14 = PJ).' }),
      F('nome_fantasia', 'Nome fantasia', T.text(160), { syn: ['fantasia'] }),
      F('email', 'E-mail', T.email, { syn: ['email', 'e mail'] }),
      F('telefone', 'Telefone / celular', T.phone, { syn: ['telefone', 'celular', 'fone', 'whatsapp', 'tel'] }),
      F('nascimento', 'Data de nascimento', T.date, { syn: ['nascimento', 'data nascimento', 'dt nascimento'] }),
      F('cnh_numero', 'CNH (número)', T.text(20), { syn: ['cnh', 'numero cnh', 'registro cnh'] }),
      F('cnh_categoria', 'CNH (categoria)', T.text(5), { syn: ['categoria cnh'] }),
      F('cnh_validade', 'CNH (validade)', T.date, { syn: ['validade cnh', 'vencimento cnh'] }),
      F('rep_nome', 'Representante legal (PJ)', T.text(160), { syn: ['representante', 'responsavel'] }),
      F('rep_cpf', 'CPF do representante', T.cpf, { syn: ['cpf representante', 'cpf responsavel'] }),
      F('cep', 'CEP', T.text(12), { syn: ['cep'] }),
      F('logradouro', 'Endereço (rua)', T.text(160), { syn: ['endereco', 'rua', 'logradouro'] }),
      F('numero', 'Número', T.text(20), { syn: ['numero', 'n', 'nº'] }),
      F('complemento', 'Complemento', T.text(80), { syn: ['complemento'] }),
      F('bairro', 'Bairro', T.text(80), { syn: ['bairro'] }),
      F('cidade', 'Cidade', T.text(80), { syn: ['cidade', 'municipio'] }),
      F('uf', 'UF', T.uf, { syn: ['uf', 'estado'] }),
      F('observacoes', 'Observações', T.text(2000), { syn: ['observacao', 'observacoes', 'obs'] }),
    ],
  },
  veiculos: {
    label: 'Veículos', target: 'fleet_vehicles', amount: 'valor_compra',
    fields: [
      F('placa', 'Placa', T.plate, { req: true, syn: ['placa', 'placa veiculo'] }),
      F('marca', 'Marca', T.text(60), { syn: ['marca', 'fabricante', 'montadora'] }),
      F('modelo', 'Modelo', T.text(120), { syn: ['modelo', 'veiculo', 'descricao'] }),
      F('versao', 'Versão', T.text(120), { syn: ['versao'] }),
      F('ano', 'Ano (modelo)', T.year, { syn: ['ano', 'ano modelo', 'ano mod'] }),
      F('cor', 'Cor', T.text(40), { syn: ['cor'] }),
      F('renavam', 'Renavam', T.text(20), { syn: ['renavam'] }),
      F('chassi', 'Chassi', T.text(30), { syn: ['chassi', 'chassis'] }),
      F('categoria', 'Categoria / grupo', T.text(60), { syn: ['categoria', 'grupo', 'classe'] }),
      F('unidade', 'Unidade / filial', T.text(80), { syn: ['unidade', 'filial', 'loja', 'patio'] }),
      F('km', 'Km atual', T.int, { syn: ['km', 'km atual', 'quilometragem', 'hodometro'] }),
      F('situacao', 'Situação', T.text(40), { syn: ['situacao', 'status'] }),
      F('venc_ipva', 'Vencimento do IPVA', T.date, { syn: ['ipva', 'vencimento ipva'] }),
      F('venc_licenciamento', 'Vencimento do licenciamento', T.date, { syn: ['licenciamento', 'vencimento licenciamento', 'crlv'] }),
      F('valor_compra', 'Valor de compra', T.money, { syn: ['valor compra', 'valor de compra', 'preco compra'] }),
      F('data_compra', 'Data de compra', T.date, { syn: ['data compra', 'data de compra'] }),
      F('observacoes', 'Observações', T.text(2000), { syn: ['observacao', 'observacoes', 'obs'] }),
    ],
  },
  contratos: {
    label: 'Contratos (abertos e encerrados) — histórico', target: 'migr_legacy_docs', kind: 'contrato', amount: 'valor_total',
    fields: [
      F('numero', 'Número do contrato', T.text(40), { req: true, syn: ['numero', 'contrato', 'n contrato', 'numero contrato', 'nº contrato', 'no', 'n', 'num', 'nr'] }),
      F('situacao', 'Situação (aberto/encerrado/cancelado)', T.text(40), { req: true, syn: ['situacao', 'status'] }),
      { ...DOC_FIELDS[0], req: true },
      F('placa', 'Placa', T.plate, { syn: ['placa', 'veiculo'] }),
      F('data_inicio', 'Data de início (retirada)', T.date, { req: true, syn: ['inicio', 'data inicio', 'retirada', 'data retirada', 'saida'] }),
      F('data_fim', 'Data de fim (devolução)', T.date, { syn: ['fim', 'data fim', 'devolucao', 'data devolucao', 'retorno'] }),
      F('valor_total', 'Valor total', T.money, { syn: ['valor', 'valor total', 'total'] }),
      ENTITY_FIELD,
      F('observacoes', 'Observações', T.text(2000), { syn: ['observacao', 'observacoes', 'obs'] }),
    ],
  },
  faturas: {
    label: 'Faturas — histórico', target: 'migr_legacy_docs', kind: 'fatura', amount: 'valor',
    fields: [
      F('numero', 'Número da fatura', T.text(40), { req: true, syn: ['numero', 'fatura', 'n fatura', 'numero fatura', 'no', 'n', 'num', 'nr'] }),
      ENTITY_FIELD,
      { ...DOC_FIELDS[0], req: true },
      F('data_emissao', 'Data de emissão', T.date, { req: true, syn: ['emissao', 'data emissao', 'data'] }),
      F('vencimento', 'Vencimento', T.date, { syn: ['vencimento', 'data vencimento'] }),
      F('valor', 'Valor', T.money, { req: true, syn: ['valor', 'total', 'valor total'] }),
      F('situacao', 'Situação (aberta/paga/cancelada)', T.text(40), { syn: ['situacao', 'status'] }),
      F('data_pagamento', 'Data de pagamento', T.date, { syn: ['pagamento', 'data pagamento', 'baixa', 'data baixa'] }),
      F('numero_contrato', 'Nº do contrato', T.text(40), { syn: ['contrato', 'numero contrato'] }),
      F('placa', 'Placa', T.plate, { syn: ['placa'] }),
      F('observacoes', 'Observações', T.text(2000), { syn: ['observacao', 'observacoes', 'obs'] }),
    ],
  },
  recibos: {
    label: 'Recibos — histórico', target: 'migr_legacy_docs', kind: 'recibo', amount: 'valor',
    fields: [
      F('numero', 'Número do recibo', T.text(40), { req: true, syn: ['numero', 'recibo', 'n recibo', 'numero recibo', 'no', 'n', 'num', 'nr'] }),
      ENTITY_FIELD,
      F('cpf_cnpj_cliente', 'CPF/CNPJ do pagador', T.doc, { syn: ['cpf cnpj', 'cpf', 'cnpj', 'documento', 'pagador doc'] }),
      F('nome_pagador', 'Nome do pagador', T.text(160), { syn: ['pagador', 'nome', 'cliente'] }),
      F('data_pagamento', 'Data do pagamento', T.date, { req: true, syn: ['data', 'data pagamento', 'pagamento'] }),
      F('valor', 'Valor', T.money, { req: true, syn: ['valor', 'total'] }),
      F('numero_fatura', 'Nº da fatura', T.text(40), { syn: ['fatura', 'numero fatura'] }),
      F('forma', 'Forma de pagamento', T.text(40), { syn: ['forma', 'forma pagamento', 'meio'] }),
      F('descricao', 'Descrição', T.text(300), { syn: ['descricao', 'referente', 'historico'] }),
      F('observacoes', 'Observações', T.text(2000), { syn: ['observacao', 'observacoes', 'obs'] }),
    ],
  },
  contas_receber: {
    label: 'Contas a receber', target: 'fin_entries', audience: 'cliente', amount: 'valor',
    fields: [
      { ...DOC_FIELDS[0], req: true },
      F('descricao', 'Descrição', T.text(200), { req: true, syn: ['descricao', 'historico', 'referente'] }),
      F('valor', 'Valor', T.money, { req: true, syn: ['valor', 'valor original', 'total'] }),
      F('vencimento', 'Vencimento', T.date, { req: true, syn: ['vencimento', 'data vencimento'] }),
      F('situacao', 'Situação (aberto/pago/cancelado)', T.text(40), { syn: ['situacao', 'status'] }),
      F('data_pagamento', 'Data do pagamento', T.date, { syn: ['pagamento', 'data pagamento', 'baixa', 'data baixa'] }),
      F('valor_pago', 'Valor pago', T.money, { syn: ['valor pago', 'pago', 'valor recebido'] }),
      F('forma', 'Forma de pagamento', T.text(40), { syn: ['forma', 'forma pagamento'] }),
      F('referencia', 'Referência (nº documento)', T.text(80), { syn: ['referencia', 'documento', 'n documento', 'titulo'] }),
      F('placa', 'Placa', T.plate, { syn: ['placa'] }),
      ENTITY_FIELD,
      F('observacoes', 'Observações', T.text(2000), { syn: ['observacao', 'observacoes', 'obs'] }),
    ],
  },
  contas_pagar: {
    label: 'Contas a pagar', target: 'fin_entries', audience: 'fornecedor', amount: 'valor',
    fields: [
      F('cpf_cnpj', 'CPF/CNPJ do fornecedor', T.doc, { req: true, syn: ['cpf cnpj', 'cnpj', 'cpf', 'documento', 'cnpj fornecedor'] }),
      F('nome', 'Fornecedor (nome)', T.text(160), { req: true, syn: ['fornecedor', 'nome', 'razao social', 'credor'] }),
      F('descricao', 'Descrição', T.text(200), { req: true, syn: ['descricao', 'historico', 'referente'] }),
      F('valor', 'Valor', T.money, { req: true, syn: ['valor', 'total'] }),
      F('vencimento', 'Vencimento', T.date, { req: true, syn: ['vencimento', 'data vencimento'] }),
      F('situacao', 'Situação (aberto/pago/cancelado)', T.text(40), { syn: ['situacao', 'status'] }),
      F('data_pagamento', 'Data do pagamento', T.date, { syn: ['pagamento', 'data pagamento', 'baixa'] }),
      F('valor_pago', 'Valor pago', T.money, { syn: ['valor pago', 'pago'] }),
      F('forma', 'Forma de pagamento', T.text(40), { syn: ['forma', 'forma pagamento'] }),
      F('referencia', 'Referência (nº documento)', T.text(80), { syn: ['referencia', 'documento', 'n documento', 'nota', 'nf'] }),
      ENTITY_FIELD,
      F('observacoes', 'Observações', T.text(2000), { syn: ['observacao', 'observacoes', 'obs'] }),
    ],
  },
  multas: {
    label: 'Multas', target: 'fleet_fines', amount: 'valor',
    fields: [
      F('placa', 'Placa', T.plate, { req: true, syn: ['placa', 'veiculo'] }),
      F('data_infracao', 'Data da infração', T.date, { req: true, syn: ['data', 'data infracao', 'data da infracao'] }),
      F('hora', 'Hora', T.text(8), { syn: ['hora', 'hora infracao'] }),
      F('ait', 'Auto de infração (AIT)', T.text(40), { syn: ['ait', 'auto', 'auto infracao', 'n auto'] }),
      F('orgao', 'Órgão autuador', T.text(80), { syn: ['orgao', 'orgao autuador'] }),
      F('local', 'Local', T.text(200), { syn: ['local', 'endereco'] }),
      F('descricao', 'Descrição da infração', T.text(300), { syn: ['descricao', 'infracao'] }),
      F('codigo', 'Código da infração', T.text(20), { syn: ['codigo', 'enquadramento', 'cod infracao'] }),
      F('pontos', 'Pontos', T.int, { syn: ['pontos', 'pontuacao'] }),
      F('valor', 'Valor', T.money, { syn: ['valor', 'valor multa'] }),
      F('vencimento', 'Vencimento do boleto', T.date, { syn: ['vencimento', 'data vencimento'] }),
      F('situacao', 'Situação', T.text(40), { syn: ['situacao', 'status'] }),
      { ...DOC_FIELDS[0] },
      F('nome_condutor', 'Condutor (nome)', T.text(160), { syn: ['condutor', 'nome condutor', 'motorista'] }),
      F('cpf_condutor', 'Condutor (CPF)', T.cpf, { syn: ['cpf condutor'] }),
      F('observacoes', 'Observações', T.text(2000), { syn: ['observacao', 'observacoes', 'obs'] }),
    ],
  },
  manutencoes: {
    label: 'Manutenções', target: 'fleet_services', amount: 'custo',
    fields: [
      F('placa', 'Placa', T.plate, { req: true, syn: ['placa', 'veiculo'] }),
      F('data', 'Data', T.date, { req: true, syn: ['data', 'data servico', 'data manutencao'] }),
      F('tipo', 'Tipo (revisão, corretiva, pneus…)', T.text(60), { syn: ['tipo', 'tipo servico', 'servico'] }),
      F('situacao', 'Situação (feita/agendada/cancelada)', T.text(40), { syn: ['situacao', 'status'] }),
      F('km', 'Km', T.int, { syn: ['km', 'quilometragem'] }),
      F('descricao', 'Descrição', T.text(500), { syn: ['descricao', 'historico', 'detalhe'] }),
      F('custo', 'Custo', T.money, { syn: ['valor', 'custo', 'total'] }),
      F('fornecedor', 'Fornecedor / oficina', T.text(160), { syn: ['fornecedor', 'oficina'] }),
    ],
  },
  reservas_futuras: {
    label: 'Reservas futuras (entram como pedido aguardando análise)', target: 'reservation_requests', amount: null, extraPerm: 'reservas.criar',
    fields: [
      { ...DOC_FIELDS[0], req: true },
      F('retirada', 'Data da retirada (com ou sem hora)', T.datetime, { req: true, syn: ['retirada', 'data retirada', 'inicio', 'data inicio', 'saida', 'data saida'] }),
      F('hora_retirada', 'Hora da retirada', T.time, { syn: ['hora retirada', 'hora saida', 'hora inicio'], help: 'Só se a hora vier numa coluna separada. Sem hora nenhuma, a linha é recusada (nada é inventado).' }),
      F('devolucao', 'Data da devolução (com ou sem hora)', T.datetime, { req: true, syn: ['devolucao', 'data devolucao', 'fim', 'data fim', 'retorno', 'data retorno'] }),
      F('hora_devolucao', 'Hora da devolução', T.time, { syn: ['hora devolucao', 'hora retorno', 'hora fim'] }),
      F('modelo', 'Modelo do carro (como cadastrado na SAL)', T.text(120), { syn: ['modelo', 'veiculo', 'carro'], help: 'Comparado com "marca modelo" ou "modelo" da Tabela de preços. Sem modelo, vale a categoria se ela tiver um modelo ativo só.' }),
      F('categoria', 'Categoria / grupo', T.text(60), { syn: ['categoria', 'grupo', 'classe'] }),
      F('km_pacote', 'Pacote de km (1, 100, 300, 1000 ou livre)', T.text(20), { req: true, syn: ['km', 'pacote km', 'franquia', 'km dia', 'pacote'] }),
      F('valor_combinado', 'Valor combinado no sistema antigo', T.money, { syn: ['valor', 'valor total', 'total', 'valor combinado'], help: 'Só para conferência: vai para as observações. A cotação do pedido é a da tabela atual da SAL.' }),
      F('codigo_antigo', 'Código/nº da reserva no sistema antigo', T.text(40), { syn: ['codigo', 'reserva', 'numero reserva', 'n reserva', 'nº reserva', 'id'] }),
      F('telefone', 'Telefone do cliente', T.phone, { syn: ['telefone', 'celular', 'fone', 'whatsapp'] }),
      F('observacoes', 'Observações', T.text(2000), { syn: ['observacao', 'observacoes', 'obs'] }),
    ],
  },
};
// 171: chave de origem (idempotência) e campo "código no sistema de origem" em todas as entidades
const KEY_FIELD = F('chave_origem', 'Código/chave no sistema de origem (LOCAVIA)', T.text(80), { syn: ['chave origem', 'codigo origem', 'id origem', 'cod locavia', 'codigo locavia', 'id locavia', 'chave locavia'], help: 'Identificador do registro no LOCAVIA. Vazio = chave natural (placa, CPF/CNPJ, número). A mesma chave já importada vira "duplicada".' });
for (const e of Object.values(ENTITIES)) e.fields.push(KEY_FIELD);
ENTITIES.clientes.key = (v) => v.cpf_cnpj;
ENTITIES.veiculos.key = (v) => v.placa;
ENTITIES.contratos.key = (v) => v.numero;
ENTITIES.faturas.key = (v) => `${v.cnpj_empresa || ''}:${v.numero}`;
ENTITIES.recibos.key = (v) => `${v.cnpj_empresa || ''}:${v.numero}`;
ENTITIES.multas.key = (v) => (v.ait ? `${v.placa}:${v.ait}` : null);
ENTITIES.reservas_futuras.key = (v) => v.codigo_antigo || null;

const ORDER_HINT = 'Ordem recomendada: clientes → veículos → contratos → faturas → recibos → contas a receber/pagar → multas → manutenções → reservas futuras (contratos, faturas, contas a receber, multas e reservas procuram o cliente e o carro já importados).';

// ---------------------------------------------------------------------------- leitura do arquivo
export function readSheet(buf, fileName = '') {
  if (!buf?.length) throw fail('SEM_ARQUIVO', 'Envie a planilha (XLSX ou CSV)');
  if (buf.length > MAX_FILE) throw fail('ARQUIVO_GRANDE', 'O arquivo passa de 25 MB');
  const isZip = buf[0] === 0x50 && buf[1] === 0x4b;
  const name = String(fileName).toLowerCase();
  if (!isZip && (name.endsWith('.xls') || (buf[0] === 0xd0 && buf[1] === 0xcf))) throw fail('FORMATO', 'Planilha .xls (Excel antigo) não é lida: abra no Excel/LibreOffice e salve como .xlsx ou .csv');
  const rows = isZip ? readXlsx(buf) : parseCsv(decodeText(buf));
  const clean = rows.map((r) => (r || []).map((c) => String(c ?? '').trim()));
  // 177: relatório exportado costuma trazer 1–2 linhas de cabeçalho do relatório ("Empresa: X ; Emitido em: Y") ANTES dos
  // títulos. Linha com só 2–3 células preenchidas é pulada quando, logo abaixo (15 primeiras linhas), há linha bem mais
  // larga (≥ 5 colunas e o dobro) — antes ela era lida como a linha de títulos e as colunas ficavam sem nome.
  const filled = clean.slice(0, 15).map((r) => r.filter(Boolean).length);
  const hi = clean.findIndex((r, i) => i < 15 && filled[i] >= 2 && !(filled[i] <= 3 && filled.slice(i + 1).some((n) => n >= 5 && n >= filled[i] * 2)));
  if (hi < 0) throw fail('SEM_CABECALHO', 'Não achei a linha de títulos das colunas (precisa de pelo menos 2 colunas nas primeiras 15 linhas)');
  const headers = clean[hi].map((h, i) => h || `Coluna ${i + 1}`);
  const data = [];
  clean.slice(hi + 1).forEach((r, i) => { if (r.some(Boolean)) data.push({ line: hi + 2 + i, cells: r }); });
  if (!data.length) throw fail('SEM_LINHAS', 'A planilha não tem linhas de dados abaixo dos títulos');
  if (data.length > MAX_ROWS) throw fail('LINHAS_DEMAIS', `A planilha tem ${data.length} linhas; o limite por lote é ${MAX_ROWS}. Divida em arquivos menores.`);
  return { header_line: hi + 1, headers, rows: data };
}

/** Sugestão de mapeamento: primeiro um mapeamento salvo com os mesmos títulos; senão, pelos nomes comuns. */
function suggestMapping(cid, entity, headers) {
  const spec = ENTITIES[entity];
  const nh = headers.map(norm);
  const saved = db.prepare('SELECT * FROM migr_mappings WHERE company_id = ? AND entity = ? ORDER BY updated_at DESC').all(cid, entity);
  for (const m of saved) {
    const map = JSON.parse(m.mapping_json);
    const hits = nh.filter((h) => map[h] !== undefined).length;
    if (hits && hits >= Math.ceil(nh.length * 0.8)) return { mapping: nh.map((h) => (spec.fields.some((f) => f.key === map[h]) ? map[h] : '')), mapping_id: m.id, from: m.name };
  }
  const used = new Set();
  const mapping = nh.map((h) => {
    const f = spec.fields.find((x) => !used.has(x.key) && (x.key === h.replace(/ /g, '_') || x.syn.includes(h)));
    if (!f) return '';
    used.add(f.key);
    return f.key;
  });
  // 2ª passada: título que CONTÉM um nome comum ("Nome do cliente" → nome). Só sugestão: a pessoa confere.
  nh.forEach((h, i) => {
    if (mapping[i]) return;
    const f = spec.fields.find((x) => !used.has(x.key) && x.syn.some((s) => s.length >= 5 && ` ${h} `.includes(` ${s} `)));
    if (f) { used.add(f.key); mapping[i] = f.key; }
  });
  return { mapping, mapping_id: null, from: null };
}

// ---------------------------------------------------------------------------- consultas
const batchRow = (cid, id) => {
  const b = db.prepare('SELECT * FROM migr_batches WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!b) throw notFound();
  return b;
};
function batchView(b) {
  return {
    ...b, entity_label: ENTITIES[b.entity]?.label || b.entity,
    headers: JSON.parse(b.headers_json), mapping: JSON.parse(b.mapping_json || '[]'),
    summary: b.summary_json ? JSON.parse(b.summary_json) : null,
    headers_json: undefined, mapping_json: undefined, summary_json: undefined,
  };
}
export function meta(cid, actor) {
  viewer(actor, cid);
  return {
    entities: Object.fromEntries(Object.entries(ENTITIES).map(([k, e]) => [k, { label: e.label, fields: e.fields.map((f) => ({ key: f.key, label: f.label, required: f.req, help: f.help })) }])),
    order_hint: ORDER_HINT,
    can_import: (() => { try { importer(actor, cid); return true; } catch { return false; } })(),
    max_rows: MAX_ROWS,
    perm_importar: nomeDaPermissao('migracao.importar'), // 220 (P-218b): nome da permissão como em Compliance › Perfis e acessos
  };
}
export function listBatches(cid, actor) {
  viewer(actor, cid);
  return ((brutas) => levarTeto(brutas, brutas.map(batchView)))(comTeto('SELECT b.*, u.name AS created_by_name FROM migr_batches b LEFT JOIN users u ON u.id = b.created_by WHERE b.company_id = ? ORDER BY b.id DESC', [cid], 300));
}
export function getBatch(cid, actor, id) {
  viewer(actor, cid);
  const b = batchView(batchRow(cid, id));
  b.sample = db.prepare('SELECT line, cells_json FROM migr_rows WHERE batch_id = ? ORDER BY line LIMIT 5').all(b.id).map((r) => ({ line: r.line, cells: JSON.parse(r.cells_json) }));
  b.fields = ENTITIES[b.entity].fields.map((f) => ({ key: f.key, label: f.label, required: f.req, help: f.help }));
  b.mappings = db.prepare('SELECT id, name, updated_at FROM migr_mappings WHERE company_id = ? AND entity = ? ORDER BY name').all(cid, b.entity);
  return b;
}
export function batchLines(cid, actor, id, { result = '', limit = 200, offset = 0 } = {}) {
  viewer(actor, cid);
  const b = batchRow(cid, id);
  const where = result ? 'AND result = ?' : '';
  const args = result ? [b.id, String(result)] : [b.id];
  const lim = Math.min(Math.max(Number(limit) || 200, 1), 1000);
  const total = db.prepare(`SELECT COUNT(*) AS n FROM migr_rows WHERE batch_id = ? ${where}`).get(...args).n;
  const list = db.prepare(`SELECT line, cells_json, result, reason, target_table, target_id, amount_cents FROM migr_rows WHERE batch_id = ? ${where} ORDER BY line LIMIT ? OFFSET ?`)
    .all(...args, lim, Math.max(Number(offset) || 0, 0)).map((r) => ({ ...r, cells: JSON.parse(r.cells_json), cells_json: undefined }));
  return { total, list, headers: JSON.parse(b.headers_json) };
}
/** Relatório por linha em CSV (;) para abrir no Excel. */
export function batchReportCsv(cid, actor, id) {
  viewer(actor, cid);
  const b = batchRow(cid, id);
  const headers = JSON.parse(b.headers_json);
  const q = (v) => { const s = String(v ?? ''); return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const lines = [['Linha', 'Resultado', 'Motivo', ...headers].map(q).join(';')];
  for (const r of db.prepare('SELECT line, cells_json, result, reason FROM migr_rows WHERE batch_id = ? ORDER BY line').iterate(b.id)) {
    lines.push([r.line, r.result || 'não simulada', r.reason || '', ...JSON.parse(r.cells_json)].map(q).join(';'));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

// ---------------------------------------------------------------------------- carregar e mapear
export function createBatch(cid, actor, { entity, buf, fileName = '', notes = '' }) {
  const u = importer(actor, cid);
  if (!ENTITIES[entity]) throw fail('ENTIDADE_INVALIDA', 'Escolha o que o arquivo contém (clientes, veículos, contratos…)');
  const sheet = readSheet(buf, fileName);
  const sug = suggestMapping(cid, entity, sheet.headers);
  const t = now();
  const sha = crypto.createHash('sha256').update(buf).digest('hex');
  const id = db.transaction(() => {
    const bid = Number(db.prepare(`INSERT INTO migr_batches (company_id, entity, file_name, file_sha256, header_line, headers_json, mapping_json, mapping_id, rows_total, notes, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(cid, entity, txt(fileName, 200), sha, sheet.header_line, JSON.stringify(sheet.headers), JSON.stringify(sug.mapping), sug.mapping_id,
      sheet.rows.length, txt(notes, 500), u.id, t, t).lastInsertRowid);
    const ins = db.prepare('INSERT INTO migr_rows (company_id, batch_id, line, cells_json) VALUES (?, ?, ?, ?)');
    for (const r of sheet.rows) ins.run(cid, bid, r.line, JSON.stringify(r.cells));
    audit(cid, who(actor), 'migracao.lote_carregado', 'migr_batch', bid, { entidade: entity, arquivo: txt(fileName, 200), linhas: sheet.rows.length, sha256: sha, mapeamento_salvo: sug.from });
    return bid;
  })();
  const same = db.prepare("SELECT id FROM migr_batches WHERE company_id = ? AND file_sha256 = ? AND id <> ? AND status = 'importado'").get(cid, sha, id);
  return { ...getBatch(cid, actor, id), warning: same ? `Este mesmo arquivo já foi importado no lote #${same.id}. A simulação vai apontar as linhas duplicadas.` : null };
}

export function setMapping(cid, actor, id, body = {}) {
  importer(actor, cid);
  const b = batchRow(cid, id);
  if (b.status === 'importado' || b.status === 'desfeito') throw fail('LOTE_FECHADO', 'Lote já importado (ou desfeito): o mapeamento não muda mais. Carregue o arquivo de novo num lote novo.');
  const spec = ENTITIES[b.entity];
  const headers = JSON.parse(b.headers_json);
  const raw = Array.isArray(body.mapping) ? body.mapping : [];
  const mapping = headers.map((_, i) => String(raw[i] ?? ''));
  const seen = new Set();
  for (const k of mapping) {
    if (!k) continue;
    if (!spec.fields.some((f) => f.key === k)) throw fail('CAMPO_INVALIDO', `Campo desconhecido: ${k}`);
    if (seen.has(k)) throw fail('CAMPO_REPETIDO', `O campo "${spec.fields.find((f) => f.key === k).label}" está ligado a mais de uma coluna`);
    seen.add(k);
  }
  const t = now();
  let mappingId = b.mapping_id;
  const saveAs = txt(body.save_as, 80);
  db.transaction(() => {
    if (saveAs) {
      const map = {};
      headers.forEach((h, i) => { map[norm(h)] = mapping[i]; });
      db.prepare(`INSERT INTO migr_mappings (company_id, entity, name, mapping_json, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(company_id, entity, name) DO UPDATE SET mapping_json = excluded.mapping_json, updated_at = excluded.updated_at`).run(cid, b.entity, saveAs, JSON.stringify(map), actor.user.id, t, t);
      mappingId = db.prepare('SELECT id FROM migr_mappings WHERE company_id = ? AND entity = ? AND name = ?').get(cid, b.entity, saveAs).id;
      audit(cid, who(actor), 'migracao.mapeamento_salvo', 'migr_mapping', mappingId, { nome: saveAs, entidade: b.entity });
    }
    // mudou o mapeamento → a simulação anterior não vale mais
    db.prepare("UPDATE migr_batches SET mapping_json = ?, mapping_id = ?, status = 'carregado', sim_hash = NULL, summary_json = NULL, updated_at = ? WHERE id = ?").run(JSON.stringify(mapping), mappingId, t, b.id);
    db.prepare('UPDATE migr_rows SET result = NULL, reason = NULL, amount_cents = NULL, entity_id = NULL WHERE batch_id = ?').run(b.id);
    audit(cid, who(actor), 'migracao.mapeamento', 'migr_batch', b.id, { campos: mapping.filter(Boolean).length, sem_par: mapping.filter((x) => !x).length });
  })();
  return getBatch(cid, actor, b.id);
}

export function applySavedMapping(cid, actor, id, mappingId) {
  importer(actor, cid);
  const b = batchRow(cid, id);
  const m = db.prepare('SELECT * FROM migr_mappings WHERE id = ? AND company_id = ? AND entity = ?').get(Number(mappingId), cid, b.entity);
  if (!m) throw fail('NAO_ENCONTRADO', 'Mapeamento salvo não encontrado', 404);
  const map = JSON.parse(m.mapping_json);
  const mapping = JSON.parse(b.headers_json).map((h) => map[norm(h)] || '');
  const out = setMapping(cid, actor, b.id, { mapping });
  db.prepare('UPDATE migr_batches SET mapping_id = ? WHERE id = ?').run(m.id, b.id);
  return { ...out, mapping_id: m.id };
}

export function listMappings(cid, actor, entity = '') {
  viewer(actor, cid);
  return db.prepare(`SELECT id, entity, name, mapping_json, updated_at FROM migr_mappings WHERE company_id = ? ${entity ? 'AND entity = ?' : ''} ORDER BY entity, name`)
    .all(...(entity ? [cid, entity] : [cid])).map((m) => ({ ...m, mapping: JSON.parse(m.mapping_json), mapping_json: undefined }));
}

// ---------------------------------------------------------------------------- processamento de uma linha
function parseRow(spec, mapping, headers, cells) {
  const v = {}; const errors = []; const extra = [];
  mapping.forEach((key, i) => {
    const raw = cells[i] ?? '';
    if (!key) { if (String(raw).trim()) extra.push(`${headers[i]}: ${String(raw).trim()}`); return; }
    const f = spec.fields.find((x) => x.key === key);
    try { v[key] = f.type(raw, f.label); } catch (err) { errors.push(err.message); }
  });
  for (const f of spec.fields) if (f.req && (v[f.key] == null || v[f.key] === '') && !errors.some((e) => e.startsWith(f.label))) errors.push(`${f.label}: obrigatório e vazio`);
  if (errors.length) throw new Refuse(errors.join('; '));
  return { v, extra };
}
const obsText = (batchId, line, extra, own) => [own, `Migração lote #${batchId}, linha ${line}.`, extra.length ? `Colunas sem campo na SAL — ${extra.join(' | ')}` : null].filter(Boolean).join('\n').slice(0, 4000);

function entityFor(cid, v) {
  if (v.cnpj_empresa) {
    const e = db.prepare('SELECT id FROM legal_entities WHERE company_id = ? AND cnpj = ?').get(cid, v.cnpj_empresa)
      || db.prepare('SELECT id, cnpj FROM legal_entities WHERE company_id = ?').all(cid).find((x) => digits(x.cnpj) === v.cnpj_empresa);
    if (!e) throw new Refuse(`CNPJ da empresa ${fmtDoc(v.cnpj_empresa)} não está cadastrado em Ajustes › Empresas`);
    return e.id;
  }
  return db.prepare('SELECT id FROM legal_entities WHERE company_id = ? AND is_default = 1').get(cid)?.id || null;
}
function customerByDoc(cid, doc, label = 'cliente') {
  const c = db.prepare('SELECT id, name, doc FROM customers WHERE company_id = ? AND doc = ?').get(cid, doc);
  if (!c) throw new Refuse(`${label} ${fmtDoc(doc)} não existe na SAL (importe os clientes antes)`);
  return c;
}
function vehicleByPlate(cid, plate) {
  const v = db.prepare('SELECT id, plate FROM fleet_vehicles WHERE company_id = ? AND plate = ?').get(cid, plate);
  if (!v) throw new Refuse(`carro ${plate} não existe na SAL (importe os veículos antes)`);
  return v;
}
/** Achou registro igual: se foi criado nesta mesma rodada é linha repetida no arquivo; senão já existia. */
function seen(ctx, table, id, what) {
  const line = ctx.created.get(`${table}:${id}`);
  if (line) throw new Refuse(`repetida no arquivo (mesmo ${what} da linha ${line})`);
  throw new Dup(`já existe na SAL (${what})`);
}
const baseOf = (number) => { const m = /^\D*0*(\d{1,12})/.exec(String(number)); return m ? Number(m[1]) : null; };

const RUN = {
  clientes(ctx, v, obs) {
    const doc = v.cpf_cnpj;
    let type = /juridic|empresa|\bpj\b|\bj\b/.test(norm(v.tipo)) ? 'pj' : norm(v.tipo) ? 'pf' : (doc.length === 14 ? 'pj' : 'pf');
    if (type === 'pf' && doc.length === 14) type = 'pj';
    if (type === 'pj' && doc.length === 11) throw new Refuse('tipo PJ com CPF');
    const cur = db.prepare('SELECT id, name FROM customers WHERE company_id = ? AND doc = ?').get(ctx.cid, doc);
    if (cur) seen(ctx, 'customers', cur.id, `${doc.length === 14 ? 'CNPJ' : 'CPF'} ${fmtDoc(doc)} — ${cur.name}`);
    const notes = [];
    const t = ctx.t;
    const id = Number(db.prepare(`INSERT INTO customers (company_id, type, name, trade_name, doc, email, phone, birth_date, cnh_number, cnh_category, cnh_expires, legal_rep_name, legal_rep_doc,
      cep, street, number, complement, district, city, state, stage, source, notes, created_at, updated_at, migr_batch_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'cliente', 'migracao', ?, ?, ?, ?)`).run(ctx.cid, type, v.nome, v.nome_fantasia || null, doc, v.email || null, v.telefone || null,
      v.nascimento || null, digits(v.cnh_numero) || null, v.cnh_categoria?.toUpperCase() || null, v.cnh_validade || null, v.rep_nome || null, v.rep_cpf || null,
      digits(v.cep).slice(0, 8) || null, v.logradouro || null, v.numero || null, v.complemento || null, v.bairro || null, v.cidade || null, v.uf || null, 'pendente', t, t, ctx.batch.id).lastInsertRowid);
    for (const [channel, value] of [['whatsapp', v.telefone], ['email', v.email]]) {
      if (!value) continue;
      const other = db.prepare('SELECT c.id, c.name FROM customer_identities i JOIN customers c ON c.id = i.customer_id WHERE i.company_id = ? AND i.channel = ? AND i.value = ?').get(ctx.cid, channel, value);
      if (other) notes.push(`${channel === 'email' ? 'E-mail' : 'Telefone'} já ligado ao cadastro #${other.id} (${other.name}): confira e use "Unir cadastros" no CRM se for a mesma pessoa.`);
      else db.prepare('INSERT INTO customer_identities (company_id, channel, value, customer_id, created_at) VALUES (?, ?, ?, ?, ?)').run(ctx.cid, channel, value, id, t);
    }
    db.prepare('UPDATE customers SET notes = ? WHERE id = ?').run(obs([v.observacoes, ...notes].filter(Boolean).join('\n')), id);
    return { table: 'customers', id, stamp: t, warn: notes.length ? notes.join(' ') : null };
  },
  veiculos(ctx, v, obs) {
    const cur = db.prepare('SELECT id FROM fleet_vehicles WHERE company_id = ? AND plate = ?').get(ctx.cid, v.placa);
    if (cur) seen(ctx, 'fleet_vehicles', cur.id, `placa ${v.placa}`);
    const chassis = v.chassi ? v.chassi.toUpperCase().replace(/\s/g, '') : null;
    if (chassis) {
      const c = db.prepare('SELECT id, plate FROM fleet_vehicles WHERE company_id = ? AND chassis = ?').get(ctx.cid, chassis);
      if (c) throw new Refuse(`chassi ${chassis} já está na placa ${c.plate}`);
    }
    let status = 'disponivel';
    if (v.situacao) { const s = pickWord(v.situacao, VEHICLE_STATUS); if (!s) throw new Refuse(`situação do carro não reconhecida (${v.situacao})`); status = s; }
    const unitId = v.unidade ? db.prepare('SELECT id, name FROM units WHERE company_id = ?').all(ctx.cid).find((u) => norm(u.name) === norm(v.unidade))?.id || null : null;
    // 127: limite de carros do plano do licenciado (ctx.lic = null na empresa 1, nas não licenciadas e sem limite: nada muda)
    const conta = ctx.lic && !['vendido', 'inativo'].includes(status);
    const cabe = conta && ctx.lic.livres > ctx.licUsados;
    if (conta && !cabe && ctx.lic.mode === 'bloquear') { ctx.licRecusados += 1; throw new Refuse(`limite do plano: ${ctx.lic.max} carros (peça à SAL a troca de plano ou uma exceção)`); }
    const t = ctx.t;
    const id = Number(db.prepare(`INSERT INTO fleet_vehicles (company_id, plate, brand, model, version, year, color, renavam, chassis, category, unit, unit_id, km, km_at, status, ipva_due, licensing_due,
      purchase_cents, purchase_date, notes, created_at, updated_at, migr_batch_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(ctx.cid, v.placa, v.marca || null, v.modelo || null, v.versao || null, v.ano || null, v.cor || null, digits(v.renavam) || null, chassis, v.categoria || null, v.unidade || null, unitId,
        v.km ?? null, v.km != null ? t : null, status, v.venc_ipva || null, v.venc_licenciamento || null, v.valor_compra ?? null, v.data_compra || null, obs(v.observacoes), t, t, ctx.batch.id).lastInsertRowid);
    if (conta) { if (cabe) ctx.licUsados += 1; else ctx.licAcima += 1; }
    return { table: 'fleet_vehicles', id, stamp: t, amount: v.valor_compra ?? null, warn: conta && !cabe ? `passa do limite do plano (${ctx.lic.max} carros): aceito no modo "só avisar"` : null };
  },
  legacy(ctx, v, obs, kind) {
    const entityId = entityFor(ctx.cid, v);
    const number = String(v.numero).trim();
    const dupQ = kind === 'contrato'
      ? db.prepare('SELECT id FROM migr_legacy_docs WHERE company_id = ? AND kind = ? AND number = ?').get(ctx.cid, kind, number)
      : db.prepare('SELECT id FROM migr_legacy_docs WHERE company_id = ? AND kind = ? AND number = ? AND COALESCE(entity_id, 0) = ?').get(ctx.cid, kind, number, entityId || 0);
    if (dupQ) seen(ctx, 'migr_legacy_docs', dupQ.id, `${kind} nº ${number}`);
    if (kind === 'contrato' && db.prepare('SELECT 1 FROM contracts WHERE company_id = ? AND number = ?').get(ctx.cid, number)) throw new Dup(`já existe contrato da SAL com o nº ${number}`);
    let customer = null;
    if (v.cpf_cnpj_cliente) customer = kind === 'recibo' ? db.prepare('SELECT id, name, doc FROM customers WHERE company_id = ? AND doc = ?').get(ctx.cid, v.cpf_cnpj_cliente) : customerByDoc(ctx.cid, v.cpf_cnpj_cliente);
    if (kind === 'recibo' && !customer && !v.nome_pagador) throw new Refuse('recibo sem pagador (informe o CPF/CNPJ de um cliente importado ou o nome do pagador)');
    const vehicle = v.placa ? vehicleByPlate(ctx.cid, v.placa) : null;
    let status = null; let d1 = null; let d2 = null; let paid = null; let amount = null; let ref = null;
    if (kind === 'contrato') {
      status = pickWord(v.situacao, CONTRACT_STATUS);
      if (!status) throw new Refuse(`situação do contrato não reconhecida (${v.situacao}): use aberto, encerrado ou cancelado`);
      d1 = v.data_inicio; d2 = v.data_fim || null; amount = v.valor_total ?? null;
      if (d2 && d2 < d1) throw new Refuse('data de fim antes da data de início');
    } else if (kind === 'fatura') {
      status = v.situacao ? pickWord(v.situacao, INVOICE_STATUS) : (v.data_pagamento ? 'paga' : 'aberta');
      if (!status) throw new Refuse(`situação da fatura não reconhecida (${v.situacao}): use aberta, paga ou cancelada`);
      d1 = v.data_emissao; d2 = v.vencimento || null; paid = v.data_pagamento || null; amount = v.valor; ref = v.numero_contrato || null;
      if (status === 'paga' && !paid) throw new Refuse('fatura paga sem data de pagamento');
    } else {
      status = 'emitido'; paid = v.data_pagamento; amount = v.valor; ref = v.numero_fatura || null;
    }
    const id = Number(db.prepare(`INSERT INTO migr_legacy_docs (company_id, migr_batch_id, kind, number, base_number, entity_id, customer_id, customer_doc, customer_name, vehicle_id, plate, status, date1, date2, paid_date,
      amount_cents, ref_number, method, description, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(ctx.cid, ctx.batch.id, kind, number, baseOf(number), entityId, customer?.id || null, customer?.doc || v.cpf_cnpj_cliente || null, customer?.name || v.nome_pagador || null,
        vehicle?.id || null, v.placa || null, status, d1, d2, paid, amount, ref, v.forma || null, v.descricao || null, obs(v.observacoes), ctx.t).lastInsertRowid);
    return { table: 'migr_legacy_docs', id, stamp: null, amount, entity_id: entityId };
  },
  entry(ctx, v, obs, audience) {
    const entityId = v.cnpj_empresa ? entityFor(ctx.cid, v) : null;
    const doc = audience === 'cliente' ? v.cpf_cnpj_cliente : v.cpf_cnpj;
    let customer = null; let supplier = null; let name = v.nome || null;
    if (audience === 'cliente') { customer = customerByDoc(ctx.cid, doc); name = customer.name; } else {
      supplier = db.prepare('SELECT id FROM suppliers WHERE company_id = ? AND cnpj = ?').get(ctx.cid, doc) || null;
    }
    let status = 'aberto';
    if (v.situacao) { status = pickWord(v.situacao, ENTRY_STATUS); if (!status) throw new Refuse(`situação não reconhecida (${v.situacao}): use aberto, pago ou cancelado`); } else if (v.data_pagamento) status = 'pago';
    if (status === 'pago' && !v.data_pagamento) throw new Refuse('título pago sem data de pagamento');
    const same = v.referencia
      ? db.prepare('SELECT id FROM fin_entries WHERE company_id = ? AND audience = ? AND doc = ? AND ref = ? AND amount_cents = ? AND COALESCE(due_date, \'\') = ?').get(ctx.cid, audience, doc, v.referencia, v.valor, v.vencimento)
      : db.prepare('SELECT id FROM fin_entries WHERE company_id = ? AND audience = ? AND doc = ? AND amount_cents = ? AND COALESCE(due_date, \'\') = ? AND description = ?').get(ctx.cid, audience, doc, v.valor, v.vencimento, v.descricao);
    if (same) seen(ctx, 'fin_entries', same.id, `${fmtDoc(doc)}, valor e vencimento ${v.vencimento.split('-').reverse().join('/')}`);
    const t = ctx.t;
    const id = Number(db.prepare(`INSERT INTO fin_entries (company_id, audience, doc, name, customer_id, supplier_id, description, ref, amount_cents, due_date, status, paid_at, paid_cents, method, visible, notes, source, source_ref,
      plate, created_by, created_at, updated_at, migr_batch_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'migracao', ?, ?, ?, ?, ?, ?)`)
      .run(ctx.cid, audience, doc, name, customer?.id || null, supplier?.id || null, v.descricao, v.referencia || null, v.valor, v.vencimento, status,
        status === 'pago' ? v.data_pagamento : null, status === 'pago' ? (v.valor_pago ?? v.valor) : null, v.forma || null, obs(v.observacoes), `${ctx.batch.id}:${ctx.line}`, v.placa || null,
        ctx.actor.user.id, t, t, ctx.batch.id).lastInsertRowid);
    if (audience === 'cliente' && hasColumn('fin_entries', 'dunning_paused')) db.prepare('UPDATE fin_entries SET dunning_paused = 1 WHERE id = ?').run(id); // 171: régua de cobrança pausada (nada é enviado ao cliente pela importação)
    return { table: 'fin_entries', id, stamp: t, amount: v.valor, entity_id: entityId, open: status === 'aberto' ? { doc, name, cents: v.valor } : null };
  },
  multas(ctx, v, obs) {
    const veh = vehicleByPlate(ctx.cid, v.placa);
    const same = v.ait
      ? db.prepare('SELECT id FROM fleet_fines WHERE company_id = ? AND plate = ? AND ait = ?').get(ctx.cid, v.placa, v.ait)
      : db.prepare("SELECT id FROM fleet_fines WHERE company_id = ? AND plate = ? AND infraction_date = ? AND COALESCE(infraction_time, '') = ? AND COALESCE(code, '') = ?").get(ctx.cid, v.placa, v.data_infracao, v.hora || '', v.codigo || '');
    if (same) seen(ctx, 'fleet_fines', same.id, v.ait ? `AIT ${v.ait} da placa ${v.placa}` : `placa ${v.placa}, data/hora e código`);
    let status = 'recebida'; const extraObs = [];
    if (v.situacao) { const s = FINE_STATUS[v.situacao] ? v.situacao : pickWord(v.situacao, FINE_WORDS); if (s) status = s; else extraObs.push(`Situação no sistema antigo: ${v.situacao}`); }
    const customer = v.cpf_cnpj_cliente ? customerByDoc(ctx.cid, v.cpf_cnpj_cliente) : null;
    const t = ctx.t;
    const id = Number(db.prepare(`INSERT INTO fleet_fines (company_id, plate, vehicle_id, ait, organ, infraction_date, infraction_time, place, description, code, points, amount_cents, payment_due, status,
      customer_id, customer_name, doc, driver_name, driver_cpf, notes, created_by, created_at, updated_at, migr_batch_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(ctx.cid, v.placa, veh.id, v.ait || null, v.orgao || null, v.data_infracao, v.hora || null, v.local || null, v.descricao || null, v.codigo || null, v.pontos ?? null, v.valor ?? null,
        v.vencimento || null, status, customer?.id || null, customer?.name || null, customer?.doc || null, v.nome_condutor || null, v.cpf_condutor || null,
        obs([v.observacoes, ...extraObs].filter(Boolean).join('\n')), ctx.actor.user.id, t, t, ctx.batch.id).lastInsertRowid);
    return { table: 'fleet_fines', id, stamp: t, amount: v.valor ?? null };
  },
  manutencoes(ctx, v, obs) {
    const veh = vehicleByPlate(ctx.cid, v.placa);
    let kind = 'outro'; const extraObs = [];
    if (v.tipo) { const k = SERVICE_KINDS[norm(v.tipo)] ? norm(v.tipo) : pickWord(v.tipo, SERVICE_WORDS); if (k) kind = k; else extraObs.push(`Tipo: ${v.tipo}`); }
    let status = 'feita';
    if (v.situacao) { status = pickWord(v.situacao, [[/cancel/, 'cancelada'], [/agend|previst|program/, 'agendada'], [/feit|realiz|conclu|ok|finaliz/, 'feita']]); if (!status) throw new Refuse(`situação não reconhecida (${v.situacao}): use feita, agendada ou cancelada`); }
    const description = obs([v.descricao, ...extraObs].filter(Boolean).join(' · ')).slice(0, 2000);
    const same = db.prepare("SELECT id FROM fleet_services WHERE company_id = ? AND vehicle_id = ? AND date = ? AND kind = ? AND COALESCE(cost_cents, -1) = ? AND COALESCE(km, -1) = ?")
      .get(ctx.cid, veh.id, v.data, kind, v.custo ?? -1, v.km ?? -1);
    if (same) seen(ctx, 'fleet_services', same.id, `placa ${v.placa}, data, tipo, km e custo`);
    const t = ctx.t;
    const id = Number(db.prepare(`INSERT INTO fleet_services (company_id, vehicle_id, kind, status, date, km, description, cost_cents, supplier_name, created_by, created_at, updated_at, migr_batch_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(ctx.cid, veh.id, kind, status, v.data, v.km ?? null, description, v.custo ?? null, v.fornecedor || null, ctx.actor.user.id, t, t, ctx.batch.id).lastInsertRowid);
    return { table: 'fleet_services', id, stamp: t, amount: v.custo ?? null };
  },
  /** 121: reserva futura → pedido de reserva "Aguardando análise" (createRequest de sempre, cotação da tabela atual). */
  reservas_futuras(ctx, v, obs) {
    const c = customerByDoc(ctx.cid, v.cpf_cnpj_cliente);
    const ts = (dt, hour, label) => {
      const time = dt.time || hour;
      if (!time) throw new Refuse(`${label}: hora não informada (ligue a coluna da hora ou use data com hora)`);
      return Math.floor(Date.parse(`${dt.date}T${time}:00-04:00`) / 1000); // horário de Cuiabá
    };
    const startAt = ts(v.retirada, v.hora_retirada, 'Retirada');
    const endAt = ts(v.devolucao, v.hora_devolucao, 'Devolução');
    if (endAt <= startAt) throw new Refuse('devolução antes (ou na mesma hora) da retirada');
    if (startAt <= now()) throw new Refuse('a retirada já passou: não é reserva futura (contratos antigos entram como histórico)');
    const pkg = String(v.km_pacote).toLowerCase().replace(/\s*km.*$/, '').replace(/\./g, '').trim();
    if (!Object.hasOwn(KM_PACKAGES, pkg)) throw new Refuse(`pacote de km não reconhecido (${v.km_pacote}): use 1, 100, 300, 1000 ou livre`);
    const models = db.prepare('SELECT m.id, m.brand, m.model, m.category_id, c.name AS cat_name, c.code AS cat_code FROM vehicle_models m LEFT JOIN vehicle_categories c ON c.id = m.category_id WHERE m.company_id = ? AND m.active = 1').all(ctx.cid);
    let model = null;
    if (v.modelo) {
      const n = norm(v.modelo);
      const hits = models.filter((m) => norm(`${m.brand} ${m.model}`) === n || norm(m.model) === n);
      if (hits.length > 1) throw new Refuse(`modelo "${v.modelo}" bate com mais de um modelo ativo na SAL: use "marca modelo"`);
      model = hits[0] || null;
      if (!model) throw new Refuse(`modelo "${v.modelo}" não está ativo na Tabela de preços da SAL`);
    } else if (v.categoria) {
      const n = norm(v.categoria);
      const hits = models.filter((m) => norm(m.cat_name) === n || norm(m.cat_code) === n);
      if (!hits.length) throw new Refuse(`categoria "${v.categoria}" sem modelo ativo na SAL`);
      if (hits.length > 1) throw new Refuse(`a categoria "${v.categoria}" tem ${hits.length} modelos ativos: informe o modelo`);
      model = hits[0];
    } else throw new Refuse('informe o modelo ou a categoria do carro');
    const same = db.prepare("SELECT id, code FROM reservation_requests WHERE company_id = ? AND customer_doc = ? AND start_at = ? AND end_at = ? AND status NOT IN ('cancelada','recusada','expirada')").get(ctx.cid, c.doc, startAt, endAt);
    if (same) seen(ctx, 'reservation_requests', same.id, `pedido ${same.code} do mesmo cliente e período`);
    const own = [
      'IMPORTADO DO SISTEMA ANTIGO — conferir vaga, preço e condições antes de aprovar.',
      v.codigo_antigo ? `Código no sistema antigo: ${v.codigo_antigo}.` : null,
      v.valor_combinado != null ? `Valor combinado no sistema antigo: ${(v.valor_combinado / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} (a cotação abaixo é a da tabela atual da SAL).` : null,
      v.observacoes,
    ].filter(Boolean).join('\n');
    let r;
    try {
      r = createRequest(ctx.cid, ctx.actor, { customer_name: c.name, customer_doc: c.doc, customer_phone: v.telefone || db.prepare('SELECT phone FROM customers WHERE id = ?').pluck().get(c.id) || null,
        model_id: model.id, start_at: startAt, end_at: endAt, km_package: pkg, notes: obs(own) });
    } catch (err) {
      if (err instanceof PermissionError) throw err;
      throw new Refuse(`cotação não montada: ${err.message}`);
    }
    db.prepare('UPDATE reservation_requests SET customer_id = ?, migr_batch_id = ? WHERE id = ?').run(c.id, ctx.batch.id, r.id);
    db.prepare(`INSERT INTO reservation_events (request_id, company_id, actor_type, actor_id, actor_name, action, from_status, to_status, version, justification, at)
      VALUES (?, ?, 'user', ?, ?, 'importado_migracao', 'solicitada', 'solicitada', 1, ?, ?)`).run(r.id, ctx.cid, String(ctx.actor.user.id), ctx.actor.user.name || null, `Migração lote #${ctx.batch.id}, linha ${ctx.line}`, now());
    const stamp = db.prepare('SELECT updated_at FROM reservation_requests WHERE id = ?').pluck().get(r.id);
    return { table: 'reservation_requests', id: r.id, stamp, amount: null }; // valor antigo só nas observações (a conferência compara quantidades)
  },
};
// 171: entidades registradas por outros arquivos (src/migracao-locavia.js)
const EXTRA_RUN = {};
const CHILD_TABLES = []; // tabelas filhas gravadas junto (com migr_batch_id) — apagadas no desfazer
const UNDO_HOOKS = {}; // 179: por entidade — { blockers(cid, lote) → [motivos], before(cid, lote) } (travas e limpeza próprias do desfazer)
/**
 * Registra uma entidade nova no importador. spec = { label, target, amount, fields, key?(v), open?(v,out) };
 * runner(ctx, v, obs) grava e devolve { table, id, stamp, amount, warn, open: { doc, name, cents } }.
 * opts: refCols (colunas que apontam para o alvo, para a trava do desfazer), amountCol (soma na conferência),
 * children (tabelas filhas com migr_batch_id), undo (179: travas e limpeza próprias do desfazer — ver UNDO_HOOKS).
 */
export function registerEntity(key, spec, runner, { refCols = [], amountCol = null, children = [], undo = null } = {}) {
  if (undo) UNDO_HOOKS[key] = undo; // 179
  if (!spec.fields.some((f) => f.key === KEY_FIELD.key)) spec.fields.push(KEY_FIELD);
  ENTITIES[key] = spec;
  EXTRA_RUN[key] = runner;
  if (spec.target && !TARGETS.includes(spec.target)) TARGETS.push(spec.target);
  if (spec.target && !(spec.target in REF_COLS)) REF_COLS[spec.target] = refCols;
  if (spec.target && !(spec.target in AMOUNT_COL)) AMOUNT_COL[spec.target] = amountCol;
  for (const c of children) if (!CHILD_TABLES.includes(c)) CHILD_TABLES.push(c);
}
/** Acrescenta campos a uma entidade existente (ex.: veículo e cliente completos do LOCAVIA). Campo com `col` é gravado
 *  depois do registro criado (UPDATE da coluna); com `resolve(ctx, valor)` o valor é traduzido antes (ex.: nome → id). */
export function extendEntity(key, fields) {
  const have = new Set(ENTITIES[key].fields.map((f) => f.key));
  for (const f of fields) if (!have.has(f.key)) ENTITIES[key].fields.push(f);
}
export { F as fieldDef, T as fieldTypes, Refuse as RefuseRow, Dup as DupRow, pickWord, customerByDoc, vehicleByPlate, entityFor, seen as seenBefore, txt as cleanText };

function runOne(entity, ctx, v, obs) {
  if (EXTRA_RUN[entity]) return EXTRA_RUN[entity](ctx, v, obs);
  if (entity === 'contratos') return RUN.legacy(ctx, v, obs, 'contrato');
  if (entity === 'faturas') return RUN.legacy(ctx, v, obs, 'fatura');
  if (entity === 'recibos') return RUN.legacy(ctx, v, obs, 'recibo');
  if (entity === 'contas_receber') return RUN.entry(ctx, v, obs, 'cliente');
  if (entity === 'contas_pagar') return RUN.entry(ctx, v, obs, 'fornecedor');
  return RUN[entity](ctx, v, obs);
}

// ---------------------------------------------------------------------------- 171: chave de origem, dados brutos, colunas extras, relatório
const sourceKey = (spec, v) => { const k = v.chave_origem || spec.key?.(v) || null; return k == null || k === '' ? null : String(k).trim().slice(0, 120); };
function checkSourceKey(ctx, entity, key) {
  const line = ctx.keys.get(key);
  if (line) throw new Refuse(`repetida no arquivo (mesma chave de origem "${key}" da linha ${line})`);
  const prior = db.prepare(`SELECT r.batch_id, r.target_table, r.target_id FROM migr_raw r JOIN migr_batches b ON b.id = r.batch_id
    WHERE r.company_id = ? AND r.entity = ? AND r.source_key = ? AND b.status = 'importado' LIMIT 1`).get(ctx.cid, entity, key);
  if (prior) throw new Dup(`já importado no lote #${prior.batch_id} (chave de origem "${key}")`);
}
/** Campos com `col`: gravados no registro criado (UPDATE). Valor não traduzível vira aviso (o dado fica em migr_raw). */
function applyCols(ctx, spec, v, out) {
  const warns = []; const set = {};
  if (!out?.table || !out.id) return warns;
  for (const f of spec.fields) {
    if (!f.col || v[f.key] == null || v[f.key] === '') continue;
    // 203 (P-182e): campo com conferência própria (`allow(ctx)` devolve o motivo quando quem importa não pode gravá-lo) —
    // a linha entra, o campo fica com o padrão e o lote registra o que deixou de aplicar.
    const negado = f.allow ? f.allow(ctx) : null;
    if (negado) { warns.push(`${f.label}: não aplicado — ${negado}`); ctx.naoAplicados = ctx.naoAplicados || {}; ctx.naoAplicados[f.key] = (ctx.naoAplicados[f.key] || 0) + 1; continue; }
    let val = v[f.key];
    if (f.resolve) { try { val = f.resolve(ctx, val, v); } catch (err) { if (err instanceof Refuse) throw err; val = undefined; } }
    if (val === undefined) { warns.push(`${f.label}: "${String(v[f.key]).slice(0, 60)}" não reconhecido (guardado nos dados de origem)`); continue; }
    set[f.col] = val;
  }
  const cols = Object.keys(set).filter((c) => hasColumn(out.table, c));
  if (cols.length) db.prepare(`UPDATE ${out.table} SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...cols.map((c) => set[c]), out.id);
  // 203 (P-182e): campos conferidos gravados → registro próprio (auditoria com motivo), um por linha
  const conferidos = spec.fields.filter((f) => f.allow && f.col && cols.includes(f.col) && f.col in set);
  const depois = [...new Set(conferidos.map((f) => f.after).filter(Boolean))];
  for (const fn of depois) fn(ctx, out, Object.fromEntries(conferidos.filter((f) => f.after === fn).map((f) => [f.col, set[f.col]])));
  return warns;
}
/** A linha INTEIRA da planilha (todas as colunas) fica guardada, ligada ao registro criado. */
function saveRaw(ctx, entity, key, line, headers, cells, mapping, out) {
  const data = {}; const unmapped = [];
  headers.forEach((h, i) => { const val = String(cells[i] ?? '').trim(); if (!val) return; let k = h; let n = 2; while (k in data) k = `${h} (${n++})`; data[k] = val; if (!mapping[i]) unmapped.push(k); });
  db.prepare(`INSERT INTO migr_raw (company_id, batch_id, entity, source_key, line, target_table, target_id, data_json, unmapped_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(ctx.cid, ctx.batch.id, entity, key, line, out?.table || null, out?.id || null, JSON.stringify(data), JSON.stringify(unmapped), ctx.t);
}
/** Relatório de conferência do lote (vai no resumo da simulação e da importação). */
function buildReport(spec, headers, mapping, results, opens) {
  const filled = headers.map(() => 0);
  const ids = results.map((x) => x.id);
  if (ids.length) for (const r of db.prepare(`SELECT cells_json FROM migr_rows WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids)) JSON.parse(r.cells_json).forEach((c, i) => { if (String(c ?? '').trim()) filled[i] += 1; });
  const groups = new Map();
  for (const x of results) {
    if (x.result === 'importaria') continue;
    const k = `${x.result}|${String(x.reason || '').replace(/\(linha \d+\)|linha \d+|"[^"]*"|\d{3,}/g, '…').slice(0, 140)}`;
    groups.set(k, (groups.get(k) || 0) + 1);
  }
  const list = [...opens.values()].sort((a, b) => b.soma_cents - a.soma_cents);
  return {
    contagens: { linhas: results.length, importaria: results.filter((x) => x.result === 'importaria').length, recusada: results.filter((x) => x.result === 'recusada').length, duplicada: results.filter((x) => x.result === 'duplicada').length },
    soma_cents: results.reduce((s, x) => s + (x.out?.amount || 0), 0),
    abertos_por_cliente: list.slice(0, 300), abertos_total_cents: list.reduce((s, x) => s + x.soma_cents, 0), abertos_clientes: list.length,
    divergencias: [...groups.entries()].map(([k, n]) => ({ tipo: k.split('|')[0], motivo: k.split('|').slice(1).join('|'), linhas: n })).sort((a, b) => b.linhas - a.linhas).slice(0, 50),
    colunas_sem_par: headers.map((h, i) => ({ coluna: h, preenchidas: filled[i] })).filter((c, i) => !mapping[i] && c.preenchidas > 0),
    campos_obrigatorios: spec.fields.filter((f) => f.req).map((f) => f.label),
    nota: 'Colunas sem par NÃO se perdem: a linha inteira fica nos "Dados de origem" do registro (migr_raw), além da observação.',
  };
}

const ROLLBACK = Symbol('simulacao');
/**
 * Roda o lote inteiro. commit=false: simulação (tudo é desfeito no fim). commit=true: grava.
 * Cada linha numa sub-transação (savepoint): linha recusada não derruba as outras.
 */
function runBatch(cid, actor, b, { commit }) {
  const spec = ENTITIES[b.entity];
  const headers = JSON.parse(b.headers_json);
  const mapping = JSON.parse(b.mapping_json || '[]');
  if (!mapping.some(Boolean)) throw fail('SEM_MAPEAMENTO', 'Ligue as colunas da planilha aos campos da SAL antes de simular');
  const missing = spec.fields.filter((f) => f.req && !mapping.includes(f.key)).map((f) => f.label);
  if (missing.length) throw fail('CAMPO_OBRIGATORIO', `Falta ligar uma coluna a: ${missing.join(', ')}`);
  if (spec.extraPerm) requirePerm(actor, spec.extraPerm, `Para importar "${spec.label}" você precisa também da permissão "${spec.extraPerm}"`); // 121
  const rows = db.prepare('SELECT id, line, cells_json FROM migr_rows WHERE batch_id = ? ORDER BY line').all(b.id);
  const ctx = { cid, actor, batch: b, t: now(), created: new Map(), keys: new Map(), line: 0, lic: b.entity === 'veiculos' ? limiteDoPlano(cid, 'vehicles') : null, licUsados: 0, licAcima: 0, licRecusados: 0 }; // 127
  const results = [];
  const summary = { linhas: rows.length, importaria: 0, recusada: 0, duplicada: 0, avisos: 0, soma_cents: 0 };
  const opens = new Map(); // 171: valores em aberto por cliente (relatório de conferência)
  const run = db.transaction(() => {
    for (const r of rows) {
      ctx.line = r.line;
      const cells = JSON.parse(r.cells_json);
      try {
        const { v, extra } = parseRow(spec, mapping, headers, cells);
        const obs = (own) => obsText(b.id, r.line, extra, own);
        const key = sourceKey(spec, v);
        if (key) checkSourceKey(ctx, b.entity, key);
        const out = db.transaction(() => {
          const o = runOne(b.entity, ctx, v, obs);
          const warn = applyCols(ctx, spec, v, o);
          saveRaw(ctx, b.entity, key, r.line, headers, cells, mapping, o);
          if (warn.length) o.warn = [o.warn, ...warn].filter(Boolean).join(' · ');
          return o;
        })();
        ctx.created.set(`${out.table}:${out.id}`, r.line);
        if (key) ctx.keys.set(key, r.line);
        const op = out.open || spec.open?.(v, out);
        if (op?.doc && op.cents) { const k = String(op.doc); const cur = opens.get(k) || { doc: k, nome: op.name || null, abertos: 0, soma_cents: 0 }; cur.abertos += 1; cur.soma_cents += op.cents; if (!cur.nome && op.name) cur.nome = op.name; opens.set(k, cur); }
        summary.importaria += 1;
        if (out.warn) summary.avisos += 1;
        if (out.amount) summary.soma_cents += out.amount;
        results.push({ id: r.id, result: 'importaria', reason: out.warn || (extra.length ? `${extra.length} coluna(s) sem par vão para a observação` : null), out });
      } catch (err) {
        if (!(err instanceof Refuse) && !(err instanceof Dup)) {
          if (err.code === 'SQLITE_CONSTRAINT_UNIQUE' || /UNIQUE/.test(err.message)) err = new Dup('já existe na SAL');
          else { console.error('Migração (linha', r.line, '):', err); err = new Refuse(`erro ao gravar: ${err.message}`); }
        }
        summary[err.kind] += 1;
        results.push({ id: r.id, result: err.kind, reason: err.message.slice(0, 500), out: null });
      }
    }
    summary.relatorio = buildReport(spec, headers, mapping, results, opens); // 171: relatório de conferência do dry-run
    const limMsg = mensagemLimiteLote(ctx.lic, { acima: ctx.licAcima, recusados: ctx.licRecusados }); // 127
    if (limMsg) Object.assign(summary, { limite_plano: limMsg, limite_acima: ctx.licAcima, limite_recusados: ctx.licRecusados });
    if (ctx.naoAplicados) { // 203 (P-182e): o lote registra o que deixou de aplicar (vai no resumo e na auditoria da importação)
      summary.campos_nao_aplicados = Object.entries(ctx.naoAplicados).map(([k, n]) => ({ campo: spec.fields.find((f) => f.key === k)?.label || k, linhas: n }));
      summary.campos_nao_aplicados_nota = 'Estes campos ficaram com o padrão da empresa: só quem pode desbloquear cliente (o administrador) grava "dias de débito" e "débito automático". Um administrador pode importar o lote, ou ajustar cliente a cliente no cadastro, com motivo.';
    }
    if (commit) {
      const upd = db.prepare('UPDATE migr_rows SET result = ?, reason = ?, target_table = ?, target_id = ?, target_stamp = ?, amount_cents = ?, entity_id = ? WHERE id = ?');
      for (const x of results) upd.run(x.result === 'importaria' ? 'importada' : x.result, x.reason, x.out?.table || null, x.out?.id || null, x.out?.stamp || null, x.out?.amount ?? null, x.out?.entity_id ?? null, x.id);
      return;
    }
    throw ROLLBACK;
  });
  try { run(); } catch (err) { if (err !== ROLLBACK) throw err; }
  return { summary, results, lic: ctx.lic };
}
const simHash = (b) => crypto.createHash('sha256').update(`${b.file_sha256}|${b.mapping_json}|${b.entity}`).digest('hex');

export function simulate(cid, actor, id) {
  const u = importer(actor, cid);
  const b = batchRow(cid, id);
  if (b.status === 'importado' || b.status === 'desfeito') throw fail('LOTE_FECHADO', 'Lote já importado (ou desfeito)');
  const { summary, results } = runBatch(cid, actor, b, { commit: false });
  const t = now();
  db.transaction(() => {
    const upd = db.prepare('UPDATE migr_rows SET result = ?, reason = ?, amount_cents = ?, entity_id = ?, target_table = NULL, target_id = NULL, target_stamp = NULL WHERE id = ?');
    for (const x of results) upd.run(x.result, x.reason, x.out?.amount ?? null, x.out?.entity_id ?? null, x.id);
    db.prepare("UPDATE migr_batches SET status = 'simulado', summary_json = ?, sim_hash = ?, simulated_at = ?, simulated_by = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(summary), simHash(b), t, u.id, t, b.id);
    audit(cid, who(actor), 'migracao.simulacao', 'migr_batch', b.id, summary);
  })();
  return { ...getBatch(cid, actor, b.id), summary };
}

/**
 * 209 (P-179c): a trava do "desfazer lote" reconhece o registro alterado depois da importação comparando o horário da
 * última alteração (updated_at, em SEGUNDOS) com o carimbo gravado na importação. Quem editava o registro no MESMO segundo
 * em que a importação terminou deixava o horário igual ao carimbo: a trava não via a edição e o desfazer apagava o
 * registro com o que a pessoa tinha acabado de digitar. Aqui, ainda dentro da transação da importação, o que foi
 * carimbado no segundo em que ela termina recua 1 segundo (o horário do registro e o carimbo, juntos). Ninguém altera o
 * registro antes de a importação terminar, então dali em diante QUALQUER alteração cai num segundo diferente do carimbo
 * e a trava enxerga. Sem coluna nova, sem mudar o que a trava compara e sem segurar o servidor.
 */
function recuarCarimbosDoSegundoFinal(batchId) {
  const agora = now();
  const linhas = db.prepare("SELECT id, target_table, target_id, target_stamp FROM migr_rows WHERE batch_id = ? AND result = 'importada' AND target_stamp >= ?").all(batchId, agora);
  if (!linhas.length) return;
  const marcar = db.prepare('UPDATE migr_rows SET target_stamp = ? WHERE id = ?');
  const porTabela = new Map();
  for (const l of linhas) {
    if (!/^[a-z0-9_]+$/.test(l.target_table) || !hasColumn(l.target_table, 'updated_at')) continue;
    let upd = porTabela.get(l.target_table);
    if (!upd) {
      const criado = hasColumn(l.target_table, 'created_at') ? ', created_at = CASE WHEN created_at = updated_at THEN @novo ELSE created_at END' : '';
      upd = db.prepare(`UPDATE ${l.target_table} SET updated_at = @novo${criado} WHERE id = @id AND updated_at = @carimbo`);
      porTabela.set(l.target_table, upd);
    }
    if (upd.run({ novo: agora - 1, id: l.target_id, carimbo: l.target_stamp }).changes) marcar.run(agora - 1, l.id);
  }
}

export function importBatch(cid, actor, id, body = {}) {
  const u = importer(actor, cid);
  const b = batchRow(cid, id);
  if (b.status === 'importado') throw fail('JA_IMPORTADO', 'Este lote já foi importado');
  if (b.status !== 'simulado' || !b.sim_hash) throw fail('SIMULE_ANTES', 'Rode a simulação antes de importar (é obrigatória)');
  if (b.sim_hash !== simHash(b)) throw fail('SIMULE_ANTES', 'O mapeamento mudou depois da simulação: simule de novo');
  if (String(body.confirmacao || '').trim().toUpperCase() !== 'IMPORTAR') throw fail('CONFIRMACAO', 'Para gravar, digite IMPORTAR na confirmação');
  const before = JSON.parse(b.summary_json || '{}');
  if (!before.importaria) throw fail('NADA_A_IMPORTAR', 'A simulação não tem nenhuma linha para importar');
  let summary, lic;
  const t = now();
  const go = db.transaction(() => {
    const r = runBatch(cid, actor, b, { commit: true });
    summary = r.summary; lic = r.lic;
    for (const k of ['importaria', 'recusada', 'duplicada']) {
      if (summary[k] !== before[k]) throw fail('BASE_MUDOU', `A base mudou desde a simulação (${k}: ${before[k]} na simulação, ${summary[k]} agora). Nada foi gravado: simule de novo.`, 409);
    }
    recuarCarimbosDoSegundoFinal(b.id); // 209 (P-179c)
    db.prepare("UPDATE migr_batches SET status = 'importado', summary_json = ?, imported_at = ?, imported_by = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(summary), t, u.id, t, b.id);
    audit(cid, who(actor), 'migracao.importacao', 'migr_batch', b.id, { entidade: b.entity, ...summary });
  });
  go();
  if (summary.limite_plano) auditLimiteLote(lic, actor?.user, { rota: `POST /api/migracao/lotes/${b.id}/importar`, acima: summary.limite_acima, recusados: summary.limite_recusados }); // 127
  return { ...getBatch(cid, actor, b.id), summary };
}

// ---------------------------------------------------------------------------- desfazer
const REF_COLS = { customers: ['customer_id', 'owner_customer_id'], fleet_vehicles: ['vehicle_id'], fin_entries: ['fin_entry_id'], fleet_fines: ['fine_id'], fleet_services: ['service_id'], migr_legacy_docs: [], reservation_requests: ['request_id', 'reservation_id'] };
const REF_SKIP = { customers: ['customer_identities'], reservation_requests: ['reservation_versions', 'reservation_events'] }; // 121: versões/histórico do próprio pedido
function allTables() { return db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map((r) => r.name); }
const colsOf = (t) => db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);

/** O que impede desfazer o lote: registro alterado depois ou algo apontando para ele. */
export function undoBlockers(cid, b) {
  const out = [];
  const rows = db.prepare("SELECT target_table, COUNT(*) AS n FROM migr_rows WHERE batch_id = ? AND result = 'importada' GROUP BY target_table").all(b.id);
  for (const { target_table: table } of rows) {
    const sub = `SELECT target_id FROM migr_rows WHERE batch_id = ${Number(b.id)} AND target_table = '${table}'`;
    if (table !== 'migr_legacy_docs' && hasColumn(table, 'updated_at')) { // 171: tabela sem updated_at (itens) não tem esta trava
      const changed = db.prepare(`SELECT r.line, x.id FROM migr_rows r JOIN ${table} x ON x.id = r.target_id WHERE r.batch_id = ? AND r.target_table = ? AND x.updated_at <> r.target_stamp LIMIT 20`).all(b.id, table);
      for (const c of changed) out.push(`linha ${c.line}: o registro #${c.id} foi alterado depois da importação`);
    }
    for (const t of allTables()) {
      if (t === table || t.startsWith('migr_rows') || (REF_SKIP[table] || []).includes(t)) continue;
      const cols = colsOf(t);
      for (const col of REF_COLS[table] || []) {
        if (!cols.includes(col)) continue;
        const sameBatch = cols.includes('migr_batch_id') ? ` AND COALESCE(migr_batch_id, 0) <> ${Number(b.id)}` : '';
        const n = db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE ${col} IN (${sub})${sameBatch}`).get().n;
        if (n) out.push(`${n} registro(s) em ${t} apontam para o que este lote criou`);
      }
      if (table === 'fleet_vehicles' && cols.includes('plate') && cols.includes('company_id')) {
        const sameBatch = cols.includes('migr_batch_id') ? ` AND COALESCE(migr_batch_id, 0) <> ${Number(b.id)}` : '';
        const n = db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE company_id = ? AND plate IN (SELECT plate FROM fleet_vehicles WHERE id IN (${sub}))${sameBatch}`).get(cid).n;
        if (n) out.push(`${n} registro(s) em ${t} usam as placas que este lote criou`);
      }
    }
    const gone = db.prepare(`SELECT COUNT(*) AS n FROM migr_rows r WHERE r.batch_id = ? AND r.target_table = ? AND NOT EXISTS (SELECT 1 FROM ${table} x WHERE x.id = r.target_id)`).get(b.id, table).n;
    if (gone) out.push(`${gone} registro(s) do lote já não existem (apagados ou unidos depois)`);
  }
  out.push(...(UNDO_HOOKS[b.entity]?.blockers?.(cid, b) || [])); // 179
  return [...new Set(out)];
}

export function undoPreview(cid, actor, id) {
  viewer(actor, cid);
  const b = batchRow(cid, id);
  if (b.status !== 'importado') return { can_undo: false, blockers: ['Só um lote importado pode ser desfeito'] };
  const blockers = undoBlockers(cid, b);
  return { can_undo: !blockers.length, blockers };
}

export function undoBatch(cid, actor, id, body = {}) {
  const u = importer(actor, cid);
  const b = batchRow(cid, id);
  if (b.status !== 'importado') throw fail('NAO_IMPORTADO', 'Só um lote importado pode ser desfeito');
  const reason = txt(body.motivo, 500);
  if (!reason || reason.length < 5) throw fail('MOTIVO', 'Informe o motivo para desfazer o lote');
  let removed = 0;
  db.transaction(() => {
    const blockers = undoBlockers(cid, b);
    if (blockers.length) throw Object.assign(fail('NAO_DESFAZ', `Não dá para desfazer: ${blockers.slice(0, 5).join('; ')}`, 409), { blockers });
    UNDO_HOOKS[b.entity]?.before?.(cid, b); // 179: desfaz o que o lote mudou em registros de outros lotes (ex.: ligação contratinho → item)
    db.pragma('defer_foreign_keys = ON'); // 171: alvo e filhas se apontam nos dois sentidos (ex.: taxa → cabeçalho, contratinho → uso); confere no fim da transação
    for (const t of CHILD_TABLES) { // 171: filhas antes do principal
      if (!hasColumn(t, 'migr_batch_id')) continue;
      removed += hasColumn(t, 'company_id') ? db.prepare(`DELETE FROM ${t} WHERE company_id = ? AND migr_batch_id = ?`).run(cid, b.id).changes : db.prepare(`DELETE FROM ${t} WHERE migr_batch_id = ?`).run(b.id).changes;
    }
    const rows = db.prepare("SELECT target_table, target_id FROM migr_rows WHERE batch_id = ? AND result = 'importada'").all(b.id);
    for (const r of rows) {
      if (!TARGETS.includes(r.target_table) && r.target_table !== 'migr_legacy_docs') continue;
      if (r.target_table === 'customers') db.prepare('DELETE FROM customer_identities WHERE company_id = ? AND customer_id = ?').run(cid, r.target_id);
      if (r.target_table === 'reservation_requests' && db.prepare('SELECT 1 FROM reservation_requests WHERE id = ? AND company_id = ? AND migr_batch_id = ?').get(r.target_id, cid, b.id)) { // 121
        db.prepare('DELETE FROM reservation_events WHERE request_id = ? AND company_id = ?').run(r.target_id, cid);
        db.prepare('DELETE FROM reservation_versions WHERE request_id = ?').run(r.target_id);
      }
      removed += hasColumn(r.target_table, 'company_id')
        ? db.prepare(`DELETE FROM ${r.target_table} WHERE id = ? AND company_id = ? AND migr_batch_id = ?`).run(r.target_id, cid, b.id).changes
        : db.prepare(`DELETE FROM ${r.target_table} WHERE id = ? AND migr_batch_id = ?`).run(r.target_id, b.id).changes; // 171: itens sem company_id (o lote já é da empresa)
    }
    db.prepare(`DELETE FROM migr_attachments WHERE company_id = ? AND (target_table, target_id) IN (SELECT target_table, target_id FROM migr_raw WHERE company_id = ? AND batch_id = ?)`).run(cid, cid, b.id); // 171: anexos ligados (o arquivo cifrado fica no disco)
    db.prepare('DELETE FROM migr_raw WHERE company_id = ? AND batch_id = ?').run(cid, b.id); // 171: dados de origem do lote
    db.prepare("UPDATE migr_rows SET result = 'desfeita' WHERE batch_id = ? AND result = 'importada'").run(b.id);
    db.prepare("UPDATE migr_batches SET status = 'desfeito', undone_at = ?, undone_by = ?, undo_reason = ?, updated_at = ? WHERE id = ?").run(now(), u.id, reason, now(), b.id);
    audit(cid, who(actor), 'migracao.desfeito', 'migr_batch', b.id, { entidade: b.entity, removidos: removed, motivo: reason });
  })();
  return { ...getBatch(cid, actor, b.id), removed };
}

// ---------------------------------------------------------------------------- numeração (continuação)
function legacyMax(cid, kind, entityId) {
  if (kind === 'contrato') return db.prepare("SELECT MAX(base_number) AS n FROM migr_legacy_docs d JOIN migr_batches b ON b.id = d.migr_batch_id WHERE d.company_id = ? AND d.kind = 'contrato' AND b.status = 'importado'").get(cid).n || null;
  return db.prepare('SELECT MAX(d.base_number) AS n FROM migr_legacy_docs d JOIN migr_batches b ON b.id = d.migr_batch_id WHERE d.company_id = ? AND d.kind = ? AND d.entity_id = ? AND b.status = \'importado\'').get(cid, kind, entityId).n || null;
}
export function numberingView(cid, actor) {
  viewer(actor, cid);
  const c = numberingConfig(cid);
  const maxUsed = (table, entityId) => db.prepare(`SELECT COALESCE(MAX(number), 0) AS n FROM ${table} WHERE entity_id = ?`).get(entityId).n;
  const cnpjs = db.prepare('SELECT * FROM legal_entities WHERE company_id = ? ORDER BY is_default DESC, active DESC, razao').all(cid).map((e) => {
    const r = db.prepare('SELECT * FROM entity_numbering WHERE entity_id = ?').get(e.id);
    const li = maxUsed('invoices', e.id); const lr = maxUsed('receipts', e.id);
    return {
      entity_id: e.id, razao: e.razao, fantasia: e.fantasia, cnpj: e.cnpj, active: e.active, is_default: e.is_default,
      // 177: o "próximo" mostrado é o que a emissão vai usar de verdade — nunca abaixo do histórico importado deste CNPJ
      last_invoice: li || null, next_invoice: Math.max(r?.next_invoice || 1, li + 1, (legacyMax(cid, 'fatura', e.id) || 0) + 1), ultima_fatura_legado: legacyMax(cid, 'fatura', e.id),
      last_receipt: lr || null, next_receipt: Math.max(r?.next_receipt || 1, lr + 1, (legacyMax(cid, 'recibo', e.id) || 0) + 1), ultimo_recibo_legado: legacyMax(cid, 'recibo', e.id),
    };
  });
  return {
    can_edit: actor.user?.role === 'admin' || !!actor.user?.is_superadmin,
    contrato: { ...c, ultimo_sal: c.suggested_next ? c.suggested_next - 1 : null, ultimo_legado: legacyMax(cid, 'contrato'), exemplo: c.mode === 'base' && c.next_base ? `${c.next_base}/1` : null },
    cnpjs,
  };
}
const parseLast = (v, label) => {
  const n = Number(String(v ?? '').replace(/\D/g, ''));
  if (!Number.isInteger(n) || n < 1 || n > 99999998) throw fail('NUMERO_INVALIDO', `Informe o último número de ${label} usado no sistema antigo (só a parte numérica, ex.: 3218)`);
  return n;
};
/** Último número de contrato do sistema antigo → próximo contrato novo da SAL = último + 1, no padrão base/renovação. */
export function setContractNumbering(cid, actor, body = {}) {
  importer(actor, cid);
  const last = parseLast(body.ultimo, 'contrato');
  const leg = legacyMax(cid, 'contrato');
  if (leg && last < leg) throw fail('NUMERO_JA_USADO', `O histórico importado já tem o contrato nº ${leg}: o último número não pode ser menor que ele`);
  const before = numberingConfig(cid);
  const out = saveNumbering(cid, actor, { mode: 'base', next_base: last + 1 });
  audit(cid, who(actor), 'migracao.numeracao_contrato', 'company', cid, { ultimo_informado: last, de: before.next_base, para: out.next_base, modo: 'base' });
  return numberingView(cid, actor);
}
/** Última fatura/recibo do sistema antigo num CNPJ → próximo = último + 1 (nunca volta para número já usado). */
export function setEntityNumbering(cid, actor, entityId, body = {}) {
  importer(actor, cid);
  const payload = {}; const detail = {};
  for (const [k, key, kind, label] of [['ultima_fatura', 'next_invoice', 'fatura', 'fatura'], ['ultimo_recibo', 'next_receipt', 'recibo', 'recibo']]) {
    if (body[k] === undefined || body[k] === null || body[k] === '') continue;
    const last = parseLast(body[k], label);
    const leg = legacyMax(cid, kind, Number(entityId));
    if (leg && last < leg) throw fail('NUMERO_JA_USADO', `O histórico importado deste CNPJ já tem a ${label} nº ${leg}: o último número não pode ser menor que ele`);
    payload[key] = last + 1; detail[k] = last;
  }
  if (!Object.keys(payload).length) throw fail('NUMERO_INVALIDO', 'Informe a última fatura e/ou o último recibo');
  setInvoiceNumbering(cid, actor, entityId, payload);
  audit(cid, who(actor), 'migracao.numeracao_cnpj', 'legal_entity', Number(entityId), { ...detail, proximos: payload });
  return numberingView(cid, actor);
}

// ---------------------------------------------------------------------------- conferência lado a lado
const AMOUNT_COL = { customers: null, fleet_vehicles: 'purchase_cents', fin_entries: 'amount_cents', fleet_fines: 'amount_cents', fleet_services: 'cost_cents', migr_legacy_docs: 'amount_cents', reservation_requests: null };
export function reconciliation(cid, actor) {
  viewer(actor, cid);
  const batches = db.prepare("SELECT * FROM migr_batches WHERE company_id = ? AND status IN ('simulado', 'importado') ORDER BY id").all(cid);
  const ents = db.prepare('SELECT id, razao, fantasia, cnpj FROM legal_entities WHERE company_id = ?').all(cid);
  const entName = (id) => { const e = ents.find((x) => x.id === id); return e ? `${e.fantasia || e.razao} (${fmtDoc(e.cnpj)})` : 'Sem CNPJ / empresa padrão não cadastrada'; };
  const byEntity = {}; const byCnpj = {};
  const add = (bag, key, label, field, n) => { bag[key] ??= { chave: key, nome: label, arquivo_linhas: 0, arquivo_validas: 0, arquivo_soma_cents: 0, recusadas: 0, duplicadas: 0, sal_registros: 0, sal_soma_cents: 0 }; bag[key][field] += n; return bag[key]; };
  for (const b of batches) {
    const spec = ENTITIES[b.entity];
    const label = spec?.label || b.entity;
    const e = add(byEntity, b.entity, label, 'arquivo_linhas', b.rows_total);
    const counts = db.prepare('SELECT result, COUNT(*) AS n, COALESCE(SUM(amount_cents), 0) AS s FROM migr_rows WHERE batch_id = ? GROUP BY result').all(b.id);
    for (const c of counts) {
      if (c.result === 'importaria' || c.result === 'importada') { e.arquivo_validas += c.n; e.arquivo_soma_cents += c.s; }
      if (c.result === 'recusada') e.recusadas += c.n;
      if (c.result === 'duplicada') e.duplicadas += c.n;
    }
    // lado SAL: o que existe de fato hoje nas tabelas, com o id do lote
    if (b.status === 'importado') {
      const table = spec.target;
      const col = AMOUNT_COL[table];
      const s = hasColumn(table, 'company_id')
        ? db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(${col || 0}), 0) AS s FROM ${table} WHERE company_id = ? AND migr_batch_id = ?`).get(cid, b.id)
        : db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(${col || 0}), 0) AS s FROM ${table} WHERE migr_batch_id = ?`).get(b.id); // 171
      e.sal_registros += s.n; e.sal_soma_cents += s.s;
      if (['contratos', 'faturas', 'recibos', 'contas_receber', 'contas_pagar'].includes(b.entity)) {
        const per = table === 'migr_legacy_docs'
          ? db.prepare(`SELECT entity_id AS e, COUNT(*) AS n, COALESCE(SUM(amount_cents), 0) AS s FROM migr_legacy_docs WHERE company_id = ? AND migr_batch_id = ? GROUP BY entity_id`).all(cid, b.id)
          : db.prepare(`SELECT r.entity_id AS e, COUNT(*) AS n, COALESCE(SUM(x.amount_cents), 0) AS s FROM migr_rows r JOIN fin_entries x ON x.id = r.target_id WHERE r.batch_id = ? AND r.target_table = 'fin_entries' AND x.migr_batch_id = ? GROUP BY r.entity_id`).all(b.id, b.id);
        for (const p of per) { const k = `${b.entity}:${p.e || 0}`; const row = add(byCnpj, k, `${label} — ${entName(p.e)}`, 'sal_registros', p.n); row.sal_soma_cents += p.s; }
      }
    }
    if (['contratos', 'faturas', 'recibos', 'contas_receber', 'contas_pagar'].includes(b.entity)) {
      for (const p of db.prepare("SELECT entity_id AS e, COUNT(*) AS n, COALESCE(SUM(amount_cents), 0) AS s FROM migr_rows WHERE batch_id = ? AND result IN ('importaria', 'importada') GROUP BY entity_id").all(b.id)) {
        const k = `${b.entity}:${p.e || 0}`; const row = add(byCnpj, k, `${label} — ${entName(p.e)}`, 'arquivo_validas', p.n); row.arquivo_soma_cents += p.s;
      }
    }
  }
  const finish = (r) => ({ ...r, diferenca_registros: r.sal_registros - r.arquivo_validas, diferenca_cents: r.sal_soma_cents - r.arquivo_soma_cents, confere: r.sal_registros === r.arquivo_validas && r.sal_soma_cents === r.arquivo_soma_cents });
  const totals = {
    clientes: db.prepare('SELECT COUNT(*) AS n FROM customers WHERE company_id = ?').get(cid).n,
    veiculos: db.prepare("SELECT COUNT(*) AS n FROM fleet_vehicles WHERE company_id = ? AND status NOT IN ('vendido')").get(cid).n,
    receber_aberto_cents: db.prepare("SELECT COALESCE(SUM(amount_cents), 0) AS s FROM fin_entries WHERE company_id = ? AND audience = 'cliente' AND status = 'aberto'").get(cid).s,
    pagar_aberto_cents: db.prepare("SELECT COALESCE(SUM(amount_cents), 0) AS s FROM fin_entries WHERE company_id = ? AND audience = 'fornecedor' AND status = 'aberto'").get(cid).s,
    contratos_abertos_legado: db.prepare("SELECT COUNT(*) AS n FROM migr_legacy_docs d JOIN migr_batches b ON b.id = d.migr_batch_id WHERE d.company_id = ? AND d.kind = 'contrato' AND d.status = 'aberto' AND b.status = 'importado'").get(cid).n,
  };
  return {
    nota: 'Arquivo = linhas válidas da planilha (importaria/importada) e soma dos valores delas. SAL = registros que existem hoje com o id do lote. Simulado ainda não tem lado SAL. Compare também com os totais do sistema antigo.',
    por_entidade: Object.values(byEntity).map(finish),
    por_cnpj: Object.values(byCnpj).map(finish),
    totais_sal: totals,
  };
}

/** Histórico importado (contratos/faturas/recibos do sistema antigo), para consulta. */
export function listLegacy(cid, actor, { kind = '', q = '', limit = 100 } = {}) {
  viewer(actor, cid);
  const args = [cid]; let where = "d.company_id = ? AND b.status = 'importado'";
  if (kind) { where += ' AND d.kind = ?'; args.push(String(kind)); }
  if (q) { where += ' AND (d.number LIKE ? OR d.customer_name LIKE ? OR d.customer_doc LIKE ? OR d.plate LIKE ?)'; const s = `%${String(q).trim()}%`; args.push(s, s, `%${digits(q) || '\u0000'}%`, s.toUpperCase()); }
  return db.prepare(`SELECT d.* FROM migr_legacy_docs d JOIN migr_batches b ON b.id = d.migr_batch_id WHERE ${where} ORDER BY d.id DESC LIMIT ?`).all(...args, Math.min(Number(limit) || 100, 500));
}

// ---------------------------------------------------------------------------- rotas /api/migracao
/** 171: rotas acrescentadas por outros arquivos (src/migracao-locavia.js): fn(router, { auth, wrap, actor, cid }). */
export const routeHooks = [];
export function migracaoRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Migração:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null, blockers: err.blockers || undefined });
    }
  };
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE, files: 1 } });
  const up = (req, res, next) => upload.single('file')(req, res, (err) => (err ? res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'O arquivo passa de 25 MB' : 'Falha no envio do arquivo', code: 'UPLOAD' }) : next()));
  const b = (req) => req.body || {};
  r.get('/meta', auth, wrap((req) => meta(cid(req), actor(req))));
  r.get('/lotes', auth, wrap((req) => comLista(listBatches(cid(req), actor(req)))));
  r.post('/lotes', auth, up, wrap((req) => createBatch(cid(req), actor(req), { entity: String(b(req).entity || ''), buf: req.file?.buffer, fileName: req.file?.originalname || '', notes: b(req).notes })));
  r.get('/lotes/:id', auth, wrap((req) => getBatch(cid(req), actor(req), req.params.id)));
  r.get('/lotes/:id/linhas', auth, wrap((req) => batchLines(cid(req), actor(req), req.params.id, { result: String(req.query.resultado || ''), limit: req.query.limite, offset: req.query.inicio })));
  r.get('/lotes/:id/relatorio.csv', auth, async (req, res) => {
    try {
      const csv = batchReportCsv(cid(req), actor(req), req.params.id);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="migracao-lote-${Number(req.params.id)}.csv"`);
      res.send(csv);
    } catch (err) { res.status(err.status || 400).json({ error: err.message, code: err.code || null }); }
  });
  r.put('/lotes/:id/mapeamento', auth, wrap((req) => setMapping(cid(req), actor(req), req.params.id, b(req))));
  r.post('/lotes/:id/mapeamento/:mid', auth, wrap((req) => applySavedMapping(cid(req), actor(req), req.params.id, req.params.mid)));
  r.post('/lotes/:id/simular', auth, wrap((req) => simulate(cid(req), actor(req), req.params.id)));
  r.post('/lotes/:id/importar', auth, wrap((req, res) => { const out = importBatch(cid(req), actor(req), req.params.id, b(req)); if (out.summary?.limite_plano) res.set('X-Licenciamento-Aviso', encodeURIComponent(out.summary.limite_plano)); return out; })); // 127: aviso do limite do plano
  r.get('/lotes/:id/desfazer', auth, wrap((req) => undoPreview(cid(req), actor(req), req.params.id)));
  r.post('/lotes/:id/desfazer', auth, wrap((req) => undoBatch(cid(req), actor(req), req.params.id, b(req))));
  r.get('/mapeamentos', auth, wrap((req) => ({ list: listMappings(cid(req), actor(req), String(req.query.entidade || '')) })));
  r.get('/numeracao', auth, wrap((req) => numberingView(cid(req), actor(req))));
  r.put('/numeracao/contrato', auth, wrap((req) => setContractNumbering(cid(req), actor(req), b(req))));
  r.put('/numeracao/cnpj/:entityId', auth, wrap((req) => setEntityNumbering(cid(req), actor(req), req.params.entityId, b(req))));
  r.get('/conferencia', auth, wrap((req) => reconciliation(cid(req), actor(req))));
  for (const h of routeHooks) h(r, { auth, wrap, actor, cid }); // 171
  r.get('/historico', auth, wrap((req) => ({ list: listLegacy(cid(req), actor(req), { kind: String(req.query.tipo || ''), q: String(req.query.q || ''), limit: req.query.limite }) })));
  return r;
}
