// ---------------------------------------------------------------------------
// Patrimônio: bens não veiculares, depreciação, baixa/venda, transferências e inventário.
//  BENS (pat_assets): equipamentos, móveis, informática, imóveis/benfeitorias, ferramentas. Código patrimonial
//    sequencial por empresa do sistema (PAT-00001), descrição, categoria, CNPJ dono (legal_entities, M07), unidade,
//    responsável (usuário ou nome), localização, data e valor de aquisição, fornecedor/nota (texto), número de série,
//    vínculo opcional (só leitura) com um pedido de compra (purchases, M10), situação (em uso, em manutenção,
//    ocioso, baixado, vendido). Foto, nota fiscal e outros anexos CIFRADOS em DATA_DIR/patrimonio (pat_files).
//  DEPRECIAÇÃO LINEAR MENSAL: vida útil (meses) e valor residual por bem, com padrão por categoria (editável).
//    As categorias SUGERIDAS trazem as taxas do Anexo III da IN RFB 1.700/2017 só como REFERÊNCIA ("conferir com
//    o contador (P-18)") e só entram quando uma pessoa clica. Começa no mês seguinte ao início de uso (editável) e
//    vai até o mês anterior ao da baixa. Valor contábil em uma data = custo − depreciação dos meses completos antes
//    do mês da data. A última parcela ajusta o arredondamento (a soma fecha exatamente custo − residual).
//    LANÇAMENTO CONTÁBIL só por ação humana ("Gerar lançamentos do mês"): cria RASCUNHOS na Contabilidade (M15)
//    pela função pública createEntry de src/contabilidade.js (exige também "Contabilidade: lançar"), um por CNPJ
//    e mês, D despesa de depreciação / C depreciação acumulada (contas da categoria). Idempotente por bem e mês
//    (pat_depr_postings); rascunho descartado ou lançamento estornado na Contabilidade libera gerar de novo.
//  BAIXA E VENDA: motivo (venda, perda, furto, doação, sucata), data, valor de venda, ganho/perda de capital
//    (valor de venda − valor contábil na data), comprador, observação e anexo. Nunca apaga: o bem fica "baixado"
//    ou "vendido" com o histórico. TRANSFERÊNCIA entre unidades/responsáveis/locais com histórico (pat_movements)
//    e TERMO DE RESPONSABILIDADE imprimível.
//  INVENTÁRIO: lista conferível por unidade (conferido / não encontrado, com data e quem marcou) e etiqueta
//    imprimível com o código em texto grande e QR Code (pacote qrcode, já usado no projeto).
//  PERMISSÕES: patrimonio.ver (ver tudo) e patrimonio.gerenciar (cadastrar, transferir, inventário, baixa/venda e
//    gerar lançamentos; só pessoas — HUMAN_ONLY). audit() em toda mudança; tudo isolado por company_id.
//    O Lion só CONSULTA (lista de bens e contadores); nunca cadastra, baixa nem gera lançamento.
//  LANÇAMENTO DA BAIXA/VENDA (migração 073, registrada em src/frota/assistencia.js): botão humano (patrimonio.gerenciar
//    + contabil.lancar) que cria UM RASCUNHO na Contabilidade com createEntry: C custo do bem, D depreciação acumulada,
//    D valor recebido (conta escolhida na hora) e D perda ou C ganho (contas da categoria, vazias por padrão —
//    "conferir com o contador (P-18)"). Idempotente por bem (pat_disposal_postings); descartado/estornado libera de novo.
//  ESCOPO POR UNIDADE (M07, src/core/escopo.js): funcionário restrito às suas unidades só vê e altera os bens
//    das suas unidades (bem sem unidade não aparece para ele); cadastra e transfere só para uma delas. Inventário
//    "todas as unidades" fica fora do alcance dele. Para quem não é restrito (e para o Lion) nada muda.
// Documentação: docs/PATRIMONIO.md
// ---------------------------------------------------------------------------
import express from 'express';
import { botaoImprimir } from './core/csp.js'; // 147: botão Imprimir sem handler inline (CSP rígida)
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import QRCode from 'qrcode';
import { db, DATA_DIR } from './db.js';
import { preparada as pq } from './core/preparada.js'; // 225: consulta preparada uma vez
import { comTeto, levarTeto, comLista } from './core/lista-teto.js'; // 219 (P-215a): listas com teto informam o total
import { migration } from './core/migrate.js';
import { audit, companyOf } from './core/tenancy.js';
import { isoDate, fmtDoc, ValidationError } from './core/validate.js';
import { PermissionError, can } from './core/permissions.js';
import { encrypt, decrypt, sniffMime } from './crm/documents.js';
import { parseCents } from './caixa.js';
import { createEntry, isClosed, toCsv } from './contabilidade.js';   // acc_* (052)
import './empresas.js';                                                // legal_entities, units (042)
import './compras.js';                                                 // purchases (049), só leitura
import { scopeOf, outOfScope } from './core/escopo.js';                // M07: restrito às suas unidades
import { contemSemAcento } from './core/sem-acento.js'; // 220 (P-219d): procura sem acento (função crm_norm)

migration('064_patrimonio', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS pat_categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'equipamento',   -- equipamento | movel | informatica | imovel | ferramenta | outro
    useful_life_months INTEGER NOT NULL,        -- vida útil padrão (meses)
    residual_pct REAL NOT NULL DEFAULT 0,       -- valor residual padrão (% do custo)
    reference_rate TEXT,                        -- referência da taxa (ex.: IN RFB 1.700/2017, anexo III: 10% a.a.)
    expense_account_id INTEGER,                 -- conta contábil de despesa de depreciação (acc_accounts)
    accum_account_id INTEGER,                   -- conta contábil de depreciação acumulada (acc_accounts)
    suggested INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_pat_cat ON pat_categories(company_id, active);
  CREATE TABLE IF NOT EXISTS pat_assets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    number INTEGER NOT NULL,                    -- código patrimonial PAT-00001 (sequência por empresa)
    description TEXT NOT NULL,
    category_id INTEGER REFERENCES pat_categories(id),
    entity_id INTEGER,                          -- CNPJ dono (legal_entities)
    unit_id INTEGER,                            -- unidade (units)
    responsible_user_id INTEGER,                -- responsável (usuário do sistema) ...
    responsible_name TEXT,                      -- ... ou nome digitado
    location TEXT,
    acquired_at TEXT NOT NULL,                  -- data de aquisição (AAAA-MM-DD)
    acquisition_cents INTEGER NOT NULL,
    supplier TEXT, invoice_ref TEXT,            -- fornecedor e nota fiscal (texto)
    serial_number TEXT,
    purchase_id INTEGER,                        -- pedido de compra (purchases), opcional
    useful_life_months INTEGER NOT NULL,
    residual_cents INTEGER NOT NULL DEFAULT 0,
    depr_start TEXT NOT NULL,                   -- primeiro mês de depreciação (AAAA-MM)
    status TEXT NOT NULL DEFAULT 'em_uso',      -- em_uso | manutencao | ocioso | baixado | vendido
    notes TEXT,
    disposed_at TEXT, disposal_reason TEXT,     -- baixa: data e motivo (venda | perda | furto | doacao | sucata)
    sale_cents INTEGER, book_value_cents INTEGER, gain_cents INTEGER,
    buyer TEXT, disposal_note TEXT, disposed_by INTEGER, disposed_ts INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    UNIQUE (company_id, number)
  );
  CREATE INDEX IF NOT EXISTS idx_pat_assets ON pat_assets(company_id, status);
  CREATE INDEX IF NOT EXISTS idx_pat_assets_unit ON pat_assets(company_id, unit_id);
  CREATE TABLE IF NOT EXISTS pat_files (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    asset_id INTEGER NOT NULL REFERENCES pat_assets(id),
    kind TEXT NOT NULL,                         -- foto | nota | baixa | termo | outro
    file TEXT NOT NULL, file_name TEXT, mime TEXT, size INTEGER,
    archived_at INTEGER, archived_by INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_pat_files ON pat_files(company_id, asset_id);
  CREATE TABLE IF NOT EXISTS pat_movements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    asset_id INTEGER NOT NULL REFERENCES pat_assets(id),
    kind TEXT NOT NULL,                         -- cadastro | transferencia | situacao | edicao | baixa | inventario
    date TEXT NOT NULL,
    from_unit_id INTEGER, to_unit_id INTEGER,
    from_responsible TEXT, to_responsible TEXT, -- nome do responsável (antes / depois)
    to_responsible_user_id INTEGER,
    from_location TEXT, to_location TEXT,
    from_status TEXT, to_status TEXT,
    note TEXT,
    user_id INTEGER, at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_pat_mov ON pat_movements(company_id, asset_id);
  CREATE TABLE IF NOT EXISTS pat_depr_postings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    asset_id INTEGER NOT NULL REFERENCES pat_assets(id),
    period TEXT NOT NULL,                       -- AAAA-MM
    amount_cents INTEGER NOT NULL,
    acc_entry_id INTEGER NOT NULL,              -- rascunho/lançamento na Contabilidade (acc_entries)
    created_by INTEGER, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_pat_depr ON pat_depr_postings(company_id, asset_id, period);
  CREATE TABLE IF NOT EXISTS pat_inventories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    unit_id INTEGER,                            -- NULL = todas as unidades
    title TEXT NOT NULL,
    started_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'aberto',      -- aberto | encerrado
    closed_at INTEGER, closed_by INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_pat_inv ON pat_inventories(company_id, status);
  CREATE TABLE IF NOT EXISTS pat_inventory_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    inventory_id INTEGER NOT NULL REFERENCES pat_inventories(id),
    asset_id INTEGER NOT NULL REFERENCES pat_assets(id),
    result TEXT NOT NULL DEFAULT 'pendente',    -- pendente | conferido | nao_encontrado
    checked_at TEXT, checked_by INTEGER, note TEXT,
    UNIQUE (inventory_id, asset_id)
  );`);
});

// ========================================================================== CONSTANTES
export const KINDS = { equipamento: 'Máquinas e equipamentos', movel: 'Móveis e utensílios', informatica: 'Informática', imovel: 'Imóveis e benfeitorias', ferramenta: 'Ferramentas', outro: 'Outros' };
export const STATUS = { em_uso: 'Em uso', manutencao: 'Em manutenção', ocioso: 'Ocioso', baixado: 'Baixado', vendido: 'Vendido' };
export const ACTIVE_STATUS = ['em_uso', 'manutencao', 'ocioso'];
export const REASONS = { venda: 'Venda', perda: 'Perda', furto: 'Furto/roubo', doacao: 'Doação', sucata: 'Sucata' };
export const FILE_KINDS = { foto: 'Foto', nota: 'Nota fiscal', baixa: 'Comprovante da baixa/venda', termo: 'Termo assinado', outro: 'Outro' };
export const MOV_KINDS = { cadastro: 'Cadastro', transferencia: 'Transferência', situacao: 'Situação', edicao: 'Edição', baixa: 'Baixa/venda', inventario: 'Inventário' };
export const INV_RESULTS = { pendente: 'Pendente', conferido: 'Conferido', nao_encontrado: 'Não encontrado' };
export const P18 = 'referência — conferir com o contador'; // pendência P-18 do dono
/**
 * Categorias SUGERIDAS (só entram quando uma pessoa clica). Vida útil pelas taxas do Anexo III da IN RFB 1.700/2017,
 * apenas como REFERÊNCIA: o contador confirma (P-18). Benfeitoria em imóvel alugado costuma seguir o prazo do contrato.
 */
export const SUGGESTED_CATEGORIES = [
  { name: 'Móveis e utensílios', kind: 'movel', useful_life_months: 120, reference_rate: 'IN RFB 1.700/2017, anexo III: 10% a.a. (10 anos)' },
  { name: 'Máquinas e equipamentos', kind: 'equipamento', useful_life_months: 120, reference_rate: 'IN RFB 1.700/2017, anexo III: 10% a.a. (10 anos)' },
  { name: 'Equipamentos de informática', kind: 'informatica', useful_life_months: 60, reference_rate: 'IN RFB 1.700/2017, anexo III: 20% a.a. (5 anos)' },
  { name: 'Aparelhos de telefonia e celulares', kind: 'informatica', useful_life_months: 60, reference_rate: 'IN RFB 1.700/2017, anexo III: 20% a.a. (5 anos)' },
  { name: 'Ferramentas', kind: 'ferramenta', useful_life_months: 60, reference_rate: 'IN RFB 1.700/2017, anexo III: 20% a.a. (5 anos)' },
  { name: 'Instalações', kind: 'imovel', useful_life_months: 120, reference_rate: 'IN RFB 1.700/2017, anexo III: 10% a.a. (10 anos)' },
  { name: 'Edificações', kind: 'imovel', useful_life_months: 300, reference_rate: 'IN RFB 1.700/2017, anexo III: 4% a.a. (25 anos)' },
  { name: 'Benfeitorias em imóvel de terceiros', kind: 'imovel', useful_life_months: 60, reference_rate: 'Prazo do contrato de locação (ajuste conforme o contrato) — conferir com o contador' },
];
const DIR = path.join(DATA_DIR, 'patrimonio');
const MAX_FILE = 10 * 1024 * 1024;
const MIMES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];

const now = () => Math.floor(Date.now() / 1000);
/** Data de hoje em Cuiabá (UTC−4), AAAA-MM-DD. */
export const today = (ts = Date.now()) => new Date(ts - 4 * 3600 * 1000).toISOString().slice(0, 10);
const fail = (code, msg, status = 400) => Object.assign(new ValidationError(code, msg), { status });
const notFound = (msg) => fail('NAO_ENCONTRADO', msg, 404);
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const longTxt = (v, max = 3000) => { const s = String(v ?? '').trim(); return s ? s.slice(0, max) : null; };
const truthy = (v) => v === true || v === 1 || v === '1' || v === 'true' || v === 'on' || v === 'sim';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const brDate = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
const brMonth = (p) => (p ? p.split('-').reverse().join('/') : '');
export const brl = (c) => (Number(c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dec = (c) => (c == null ? '' : (Number(c) / 100).toFixed(2).replace('.', ','));
export const assetCode = (n) => `PAT-${String(n).padStart(5, '0')}`;
const validPeriod = (p) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(p || ''));
const dateOr = (v, label, fallback = null) => { if (v === '' || v == null) return fallback; const x = isoDate(v); if (!x) throw fail('DATA_INVALIDA', `${label}: data inválida`); return x; };
/** Soma n meses a AAAA-MM. */
export const addMonths = (p, n) => { const [y, m] = p.split('-').map(Number); const t = y * 12 + (m - 1) + n; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`; };
const monthEnd = (p) => { const [y, m] = p.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
const monthsBetween = (a, b) => { const [y1, m1] = a.split('-').map(Number); const [y2, m2] = b.split('-').map(Number); return (y2 - y1) * 12 + (m2 - m1); };
const who = (u) => ({ type: 'user', id: u.id });
const userName = (id) => (id ? db.prepare('SELECT name FROM users WHERE id = ?').pluck().get(id) || null : null);

// ========================================================================== QUEM PODE
function human(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só pessoas da equipe fazem isto. O Lion apenas consulta a lista de bens e os contadores do Patrimônio; nunca cadastra, baixa, vende nem gera lançamento.');
  return actor.user;
}
const isViewer = (actor) => actor?.type === 'user' && (can(actor, 'patrimonio.ver') || can(actor, 'patrimonio.gerenciar'));
const isManager = (actor) => actor?.type === 'user' && can(actor, 'patrimonio.gerenciar');
function viewer(actor) {
  const u = human(actor);
  if (!isViewer(actor)) throw new PermissionError('Sem permissão: ver o Patrimônio (precisa de "Patrimônio: ver")');
  return u;
}
function manager(actor) {
  const u = human(actor);
  if (!isManager(actor)) throw new PermissionError('Sem permissão: cadastrar, transferir, inventariar, dar baixa/vender bens e gerar lançamentos (precisa de "Patrimônio: gerenciar")');
  return u;
}
/** Consulta que o Lion também pode fazer (só leitura). */
function reader(actor) {
  if (actor?.type === 'lion') return null;
  return viewer(actor);
}

// ========================================================================== ESCOPO POR UNIDADE (M07)
/** null = vê tudo (não restrito, administrador, Lion); lista de unidades = só bens dessas unidades. */
export const assetScope = (cid, actor) => scopeOf(actor, cid);
const inScope = (scope, unitId) => !scope || (unitId != null && scope.includes(Number(unitId)));
/** Trecho SQL "AND coluna IN (...)" do escopo (vazio quando vê tudo; lista vazia = nada). */
function scopeSql(scope, col = 'unit_id') {
  if (!scope) return { sql: '', args: [] };
  if (!scope.length) return { sql: ' AND 0', args: [] };
  return { sql: ` AND ${col} IN (${scope.map(() => '?').join(',')})`, args: scope };
}
/** Bem pelo id respeitando o escopo: fora das unidades do restrito = "não encontrado" (não revela que existe). */
function assetFor(cid, actor, id) {
  const a = assetRow(cid, id);
  if (!inScope(assetScope(cid, actor), a.unit_id)) throw notFound('Bem não encontrado (ou fora das suas unidades)');
  return a;
}
/** Unidade escolhida pelo restrito: obrigatória e uma das suas (com uma só, ela é usada no cadastro). */
function scopedUnit(scope, unitId, { creating = false } = {}) {
  if (!scope) return unitId;
  if (unitId == null) {
    if (creating && scope.length === 1) return scope[0];
    throw fail('UNIDADE_OBRIGATORIA', scope.length ? 'Escolha uma das suas unidades para o bem' : 'Você ainda não está em nenhuma unidade: peça ao gestor');
  }
  if (!scope.includes(Number(unitId))) throw outOfScope('Escolha uma das suas unidades');
  return unitId;
}

// ========================================================================== ARQUIVOS (cifrados)
function storeFile(file, prefix) {
  if (!file?.buffer?.length) return null;
  const mime = sniffMime(file.buffer);
  if (!MIMES.includes(mime)) throw fail('ARQUIVO_INVALIDO', 'Envie PDF ou imagem (JPG, PNG ou WEBP)');
  if (file.buffer.length > MAX_FILE) throw fail('ARQUIVO_GRANDE', `O arquivo passa de ${MAX_FILE / 1024 / 1024} MB`);
  fs.mkdirSync(DIR, { recursive: true });
  const name = `${prefix}-${crypto.randomBytes(12).toString('hex')}.bin`;
  fs.writeFileSync(path.join(DIR, name), encrypt(file.buffer, `patrimonio:${name}`));
  return { file: name, file_name: txt(file.originalname, 120) || (mime === 'application/pdf' ? 'documento.pdf' : 'imagem'), mime, size: file.buffer.length };
}
function readStored(name) {
  const full = path.join(DIR, path.basename(name));
  if (!fs.existsSync(full)) throw notFound('Arquivo não encontrado');
  return decrypt(fs.readFileSync(full), `patrimonio:${path.basename(name)}`);
}

// ========================================================================== REFERÊNCIAS (sempre da mesma empresa)
function entityRef(cid, v, { fallbackDefault = false } = {}) {
  if (v === '' || v == null) return fallbackDefault ? db.prepare('SELECT id FROM legal_entities WHERE company_id = ? AND is_default = 1').pluck().get(cid) || null : null;
  const id = db.prepare('SELECT id FROM legal_entities WHERE id = ? AND company_id = ?').pluck().get(Number(v), cid);
  if (!id) throw fail('EMPRESA_INVALIDA', 'Empresa do grupo (CNPJ) não encontrada');
  return id;
}
function unitRef(cid, v) {
  if (v === '' || v == null) return null;
  const id = db.prepare('SELECT id FROM units WHERE id = ? AND company_id = ?').pluck().get(Number(v), cid);
  if (!id) throw fail('UNIDADE_INVALIDA', 'Unidade não encontrada');
  return id;
}
function userRef(cid, v) {
  if (v === '' || v == null) return null;
  const id = db.prepare('SELECT id FROM users WHERE id = ? AND company_id = ?').pluck().get(Number(v), cid);
  if (!id) throw fail('RESPONSAVEL_INVALIDO', 'Responsável não encontrado nesta empresa');
  return id;
}
function purchaseRef(cid, v) {
  if (v === '' || v == null) return null;
  const id = db.prepare('SELECT id FROM purchases WHERE id = ? AND company_id = ?').pluck().get(Number(v), cid);
  if (!id) throw fail('PEDIDO_INVALIDO', 'Pedido de compra não encontrado nesta empresa');
  return id;
}
function accountRef(cid, v, label) {
  if (v === '' || v == null) return null;
  const a = db.prepare('SELECT id, analytic, active FROM acc_accounts WHERE id = ? AND company_id = ?').get(Number(v), cid);
  if (!a) throw fail('CONTA_INVALIDA', `${label}: conta contábil não encontrada`);
  if (!a.analytic) throw fail('CONTA_SINTETICA', `${label}: escolha uma conta analítica`);
  if (!a.active) throw fail('CONTA_INATIVA', `${label}: a conta está inativa`);
  return a.id;
}
const unitName = (id) => (id ? db.prepare('SELECT name FROM units WHERE id = ?').pluck().get(id) || null : null);
const entityLabel = (id) => {
  if (!id) return null;
  const e = pq('SELECT razao, fantasia, cnpj FROM legal_entities WHERE id = ?').get(id); // 225: preparada uma vez (era uma por bem da lista)
  return e ? `${e.fantasia || e.razao} · ${fmtDoc(e.cnpj)}` : null;
};
const responsibleOf = (a) => (a.responsible_user_id ? userName(a.responsible_user_id) : null) || a.responsible_name || null;

// ========================================================================== CATEGORIAS
function catRow(cid, id) {
  const c = pq('SELECT * FROM pat_categories WHERE id = ? AND company_id = ?').get(Number(id), cid); // 225
  if (!c) throw notFound('Categoria não encontrada');
  return c;
}
const accLabel = (id) => { if (!id) return null; const a = db.prepare('SELECT code, name FROM acc_accounts WHERE id = ?').get(id); return a ? `${a.code} ${a.name}` : null; };
const catShape = (c) => ({
  ...c, kind_label: KINDS[c.kind] || c.kind, expense_account_label: accLabel(c.expense_account_id), accum_account_label: accLabel(c.accum_account_id), reference_note: c.reference_rate ? P18 : null,
  asset_account_label: accLabel(c.asset_account_id), gain_account_label: accLabel(c.gain_account_id), loss_account_label: accLabel(c.loss_account_id),
});
function cleanLife(v, label = 'Vida útil') {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 1200) throw fail('VIDA_UTIL', `${label}: informe em meses (1 a 1200)`);
  return n;
}
function cleanPct(v) {
  if (v === '' || v == null) return 0;
  const n = Number(String(v).replace(',', '.'));
  if (!Number.isFinite(n) || n < 0 || n >= 100) throw fail('RESIDUAL', 'Valor residual: % de 0 a 99');
  return Math.round(n * 100) / 100;
}
function cleanCategory(cid, b, cur = null) {
  const v = {};
  if (!cur || b.name !== undefined) { v.name = txt(b.name, 120); if (!v.name || v.name.length < 2) throw fail('NOME', 'Dê um nome à categoria'); }
  if (!cur || b.kind !== undefined) { v.kind = b.kind || 'equipamento'; if (!KINDS[v.kind]) throw fail('TIPO', 'Tipo de bem inválido'); }
  if (!cur || b.useful_life_months !== undefined) v.useful_life_months = cleanLife(b.useful_life_months, 'Vida útil padrão');
  if (!cur || b.residual_pct !== undefined) v.residual_pct = cleanPct(b.residual_pct);
  if (b.reference_rate !== undefined) v.reference_rate = txt(b.reference_rate, 200);
  if (b.expense_account_id !== undefined) v.expense_account_id = accountRef(cid, b.expense_account_id, 'Despesa de depreciação');
  if (b.accum_account_id !== undefined) v.accum_account_id = accountRef(cid, b.accum_account_id, 'Depreciação acumulada');
  // 073: contas da baixa/venda (vazias por padrão; conferir com o contador, P-18)
  if (b.asset_account_id !== undefined) v.asset_account_id = accountRef(cid, b.asset_account_id, 'Conta do bem (custo)');
  if (b.gain_account_id !== undefined) v.gain_account_id = accountRef(cid, b.gain_account_id, 'Ganho na baixa/venda');
  if (b.loss_account_id !== undefined) v.loss_account_id = accountRef(cid, b.loss_account_id, 'Perda na baixa/venda');
  if (b.active !== undefined) v.active = truthy(b.active) ? 1 : 0;
  return v;
}
export function listCategories(cid, actor, { all = '' } = {}) {
  // 228 (P-227a): as categorias trazem taxas e as contas contábeis — só PESSOA com "Patrimônio: ver". O Lion consulta a lista
  // resumida de bens e os contadores (docs/PATRIMONIO.md), não as categorias; antes ele passava aqui e só a rota o barrava.
  viewer(actor);
  return db.prepare(`SELECT * FROM pat_categories WHERE company_id = ? ${truthy(all) ? '' : 'AND active = 1'} ORDER BY active DESC, name`).all(cid).map(catShape);
}
export function createCategory(cid, actor, b = {}) {
  const u = manager(actor);
  const v = cleanCategory(cid, b);
  if (db.prepare('SELECT 1 FROM pat_categories WHERE company_id = ? AND name = ? AND active = 1').get(cid, v.name)) throw fail('CATEGORIA_EXISTE', 'Já existe uma categoria ativa com esse nome', 409);
  const t = now();
  const cols = { company_id: cid, ...v, created_by: u.id, created_at: t, updated_at: t };
  const id = Number(db.prepare(`INSERT INTO pat_categories (${Object.keys(cols).join(', ')}) VALUES (${Object.keys(cols).map(() => '?').join(', ')})`).run(...Object.values(cols)).lastInsertRowid);
  audit(cid, who(u), 'patrimonio.categoria_criada', 'pat_category', id, { nome: v.name, vida_util: v.useful_life_months });
  return catShape(catRow(cid, id));
}
export function updateCategory(cid, actor, id, b = {}) {
  const u = manager(actor);
  const c = catRow(cid, id);
  const v = cleanCategory(cid, b, c);
  const changed = Object.keys(v).filter((k) => (c[k] ?? null) !== (v[k] ?? null));
  if (changed.length) {
    db.prepare(`UPDATE pat_categories SET ${changed.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...changed.map((k) => v[k] ?? null), now(), c.id);
    audit(cid, who(u), 'patrimonio.categoria_alterada', 'pat_category', c.id, { campos: changed });
  }
  return catShape(catRow(cid, c.id));
}
/** Cria as categorias sugeridas que ainda não existem (só por clique de uma pessoa). */
export function seedSuggestedCategories(cid, actor) {
  const u = manager(actor);
  let created = 0;
  const t = now();
  db.transaction(() => {
    for (const s of SUGGESTED_CATEGORIES) {
      if (db.prepare('SELECT 1 FROM pat_categories WHERE company_id = ? AND name = ?').get(cid, s.name)) continue;
      db.prepare('INSERT INTO pat_categories (company_id, name, kind, useful_life_months, residual_pct, reference_rate, suggested, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, 1, ?, ?, ?)')
        .run(cid, s.name, s.kind, s.useful_life_months, s.reference_rate, u.id, t, t);
      created++;
    }
    audit(cid, who(u), 'patrimonio.categorias_sugeridas', 'pat_category', null, { criadas: created });
  })();
  return { created, list: listCategories(cid, actor) };
}

// ========================================================================== DEPRECIAÇÃO (cálculo)
/** Parcela de cada mês: depreciável ÷ vida útil, a última ajusta o arredondamento. */
export function monthlyAmounts(a) {
  const base = Math.max(0, (a.acquisition_cents || 0) - (a.residual_cents || 0));
  const n = a.useful_life_months;
  const each = Math.round(base / n);
  return { base, each, last: base - each * (n - 1) };
}
/** Último mês que deprecia (inclusive): fim da vida útil ou mês anterior ao da baixa. */
function lastMonthOf(a) {
  const end = addMonths(a.depr_start, a.useful_life_months - 1);
  if (a.disposed_at) { const before = addMonths(a.disposed_at.slice(0, 7), -1); return before < end ? before : end; }
  return end;
}
/** Depreciação do mês p (0 fora do período). */
export function amountFor(a, p) {
  if (p < a.depr_start || p > lastMonthOf(a)) return 0;
  const { each, last } = monthlyAmounts(a);
  const i = monthsBetween(a.depr_start, p);
  return i === a.useful_life_months - 1 ? last : each;
}
/** Depreciação acumulada até o mês p (inclusive). */
export function accumulatedThrough(a, p) {
  const lastM = lastMonthOf(a);
  const upTo = p < lastM ? p : lastM;
  if (upTo < a.depr_start) return 0;
  const { each, last } = monthlyAmounts(a);
  const months = monthsBetween(a.depr_start, upTo) + 1;
  return months >= a.useful_life_months ? each * (a.useful_life_months - 1) + last : each * months;
}
/** Valor contábil em uma data: custo − depreciação dos meses completos antes do mês da data. */
export function bookValueAt(a, iso = today()) {
  return (a.acquisition_cents || 0) - accumulatedThrough(a, addMonths(iso.slice(0, 7), -1));
}
/** Tabela mês a mês (do início ao fim da vida útil ou até a baixa). */
export function schedule(a) {
  const rows = [];
  const lastM = lastMonthOf(a);
  let acc = 0;
  for (let p = a.depr_start, i = 0; p <= lastM && i < 1200; p = addMonths(p, 1), i++) {
    const v = amountFor(a, p);
    acc += v;
    rows.push({ period: p, amount_cents: v, accumulated_cents: acc, book_value_cents: a.acquisition_cents - acc });
  }
  return rows;
}

// ========================================================================== BENS
function assetRow(cid, id) {
  const a = db.prepare('SELECT * FROM pat_assets WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!a) throw notFound('Bem não encontrado');
  return a;
}
function assetShape(a, { lion = false } = {}) {
  const cat = a.category_id ? db.prepare('SELECT name, kind FROM pat_categories WHERE id = ?').get(a.category_id) : null;
  const day = today();
  const accNow = accumulatedThrough(a, addMonths(day.slice(0, 7), -1));
  const out = {
    id: a.id, code: assetCode(a.number), number: a.number, description: a.description,
    category_id: a.category_id, category_name: cat?.name || null, kind: cat?.kind || null, kind_label: cat ? KINDS[cat.kind] : null,
    unit_id: a.unit_id, unit_name: unitName(a.unit_id), location: a.location,
    status: a.status, status_label: STATUS[a.status] || a.status, active: ACTIVE_STATUS.includes(a.status),
    acquired_at: a.acquired_at, acquisition_cents: a.acquisition_cents,
    book_value_cents: a.disposed_at ? a.book_value_cents : a.acquisition_cents - accNow,
    accumulated_cents: a.disposed_at ? a.acquisition_cents - a.book_value_cents : accNow,
  };
  if (lion) return out;
  return {
    ...out,
    entity_id: a.entity_id, entity_name: entityLabel(a.entity_id),
    responsible_user_id: a.responsible_user_id, responsible_name: a.responsible_name, responsible: responsibleOf(a),
    supplier: a.supplier, invoice_ref: a.invoice_ref, serial_number: a.serial_number,
    purchase_id: a.purchase_id, purchase_label: purchaseLabel(a.purchase_id),
    useful_life_months: a.useful_life_months, residual_cents: a.residual_cents, depr_start: a.depr_start,
    monthly_cents: monthlyAmounts(a).each, depr_end: addMonths(a.depr_start, a.useful_life_months - 1),
    notes: a.notes,
    disposed_at: a.disposed_at, disposal_reason: a.disposal_reason, disposal_reason_label: REASONS[a.disposal_reason] || null,
    sale_cents: a.sale_cents, gain_cents: a.gain_cents, buyer: a.buyer, disposal_note: a.disposal_note,
    created_at: a.created_at, updated_at: a.updated_at,
  };
}
function purchaseLabel(id) {
  if (!id) return null;
  const p = db.prepare('SELECT number, po_number, title FROM purchases WHERE id = ?').get(id);
  if (!p) return null;
  return `${p.po_number ? `PC-${String(p.po_number).padStart(5, '0')}` : `RQ-${String(p.number).padStart(5, '0')}`} · ${p.title}`;
}
/** Há lançamento contábil válido (rascunho ou lançado, não estornado) para o bem e o mês? */
function postingOf(cid, assetId, period) {
  // 225 (P-219e): preparada uma vez — o relatório de depreciação e o resumo chamam isto para cada bem (20 mil preparos em 20 mil bens)
  return pq(`SELECT p.*, e.status AS entry_status, e.number AS entry_number FROM pat_depr_postings p JOIN acc_entries e ON e.id = p.acc_entry_id
    WHERE p.company_id = ? AND p.asset_id = ? AND p.period = ? AND e.status IN ('rascunho','lancado') AND e.reversed_by_entry IS NULL ORDER BY p.id DESC LIMIT 1`).get(cid, assetId, period) || null;
}
/**
 * 225 (P-219e): os lançamentos válidos de UM mês, de uma vez — bem → o mesmo registro que `postingOf` devolve (o de maior
 * número). O relatório de depreciação e o resumo perguntavam bem a bem (uma consulta por bem: 20 mil consultas em 20 mil bens).
 */
function postingsOfPeriod(cid, period) {
  const m = new Map();
  for (const p of db.prepare(`SELECT p.*, e.status AS entry_status, e.number AS entry_number FROM pat_depr_postings p JOIN acc_entries e ON e.id = p.acc_entry_id
    WHERE p.company_id = ? AND p.period = ? AND e.status IN ('rascunho','lancado') AND e.reversed_by_entry IS NULL ORDER BY p.id`).all(cid, period)) m.set(p.asset_id, p);
  return m;
}
const hasValidPostings = (cid, assetId) => !!db.prepare(`SELECT 1 FROM pat_depr_postings p JOIN acc_entries e ON e.id = p.acc_entry_id
  WHERE p.company_id = ? AND p.asset_id = ? AND e.status IN ('rascunho','lancado') AND e.reversed_by_entry IS NULL LIMIT 1`).get(cid, assetId);
const FINANCIAL = ['acquired_at', 'acquisition_cents', 'useful_life_months', 'residual_cents', 'depr_start'];

function cleanAsset(cid, b, cur = null) {
  const v = {};
  if (!cur || b.description !== undefined) { v.description = txt(b.description, 300); if (!v.description || v.description.length < 3) throw fail('DESCRICAO', 'Descreva o bem (3 letras ou mais)'); }
  let cat = null;
  if (b.category_id !== undefined && b.category_id !== '' && b.category_id != null) { cat = catRow(cid, b.category_id); v.category_id = cat.id; } else if (b.category_id !== undefined) v.category_id = null;
  if (!cur || b.entity_id !== undefined) v.entity_id = entityRef(cid, b.entity_id, { fallbackDefault: !cur });
  if (b.unit_id !== undefined && !cur) v.unit_id = unitRef(cid, b.unit_id);
  if (b.responsible_user_id !== undefined && !cur) v.responsible_user_id = userRef(cid, b.responsible_user_id);
  if (b.responsible_name !== undefined && !cur) v.responsible_name = txt(b.responsible_name, 120);
  if (b.location !== undefined && !cur) v.location = txt(b.location, 200);
  if (!cur || b.acquired_at !== undefined) { v.acquired_at = dateOr(b.acquired_at, 'Data de aquisição'); if (!v.acquired_at) throw fail('DATA_AQUISICAO', 'Informe a data de aquisição'); if (v.acquired_at > today()) throw fail('DATA_AQUISICAO', 'A data de aquisição não pode ser no futuro'); }
  if (!cur || b.acquisition_value !== undefined || b.acquisition_cents !== undefined) {
    v.acquisition_cents = Number.isInteger(b.acquisition_cents) ? b.acquisition_cents : parseCents(b.acquisition_value, { label: 'Valor de aquisição' });
    if (!v.acquisition_cents || v.acquisition_cents <= 0) throw fail('VALOR', 'Informe o valor de aquisição (maior que zero)');
  }
  if (b.supplier !== undefined) v.supplier = txt(b.supplier, 200);
  if (b.invoice_ref !== undefined) v.invoice_ref = txt(b.invoice_ref, 80);
  if (b.serial_number !== undefined) v.serial_number = txt(b.serial_number, 120);
  if (b.purchase_id !== undefined) v.purchase_id = purchaseRef(cid, b.purchase_id);
  if (b.notes !== undefined) v.notes = longTxt(b.notes, 2000);
  // vida útil e residual: do formulário ou o padrão da categoria
  const acq = v.acquisition_cents ?? cur?.acquisition_cents;
  if (b.useful_life_months !== undefined && b.useful_life_months !== '' && b.useful_life_months != null) v.useful_life_months = cleanLife(b.useful_life_months);
  else if (!cur) { if (!cat) throw fail('VIDA_UTIL', 'Informe a vida útil (meses) ou escolha uma categoria com vida útil padrão'); v.useful_life_months = cat.useful_life_months; }
  if (b.residual_value !== undefined && b.residual_value !== '' && b.residual_value != null) v.residual_cents = parseCents(b.residual_value, { label: 'Valor residual' }) ?? 0;
  else if (Number.isInteger(b.residual_cents)) v.residual_cents = b.residual_cents;
  else if (!cur) v.residual_cents = cat ? Math.round((acq * (cat.residual_pct || 0)) / 100) : 0;
  const residual = v.residual_cents ?? cur?.residual_cents ?? 0;
  if (residual < 0 || residual >= acq) throw fail('RESIDUAL', 'O valor residual precisa ser menor que o valor de aquisição');
  if (b.depr_start !== undefined && b.depr_start !== '' && b.depr_start != null) {
    if (!validPeriod(b.depr_start)) throw fail('INICIO_DEPRECIACAO', 'Início da depreciação: use AAAA-MM');
    v.depr_start = b.depr_start;
  } else if (!cur || v.acquired_at) v.depr_start = addMonths((v.acquired_at || cur.acquired_at).slice(0, 7), 1);
  const acquired = v.acquired_at || cur?.acquired_at;
  if ((v.depr_start || cur?.depr_start) < acquired.slice(0, 7)) throw fail('INICIO_DEPRECIACAO', 'A depreciação não pode começar antes do mês de aquisição');
  return v;
}
export function listAssets(cid, actor, { q = '', status = 'ativos', category_id = '', unit_id = '', entity_id = '' } = {}) {
  reader(actor);
  const where = ['company_id = ?']; const args = [cid];
  if (status === 'ativos' || !status) { where.push(`status IN (${ACTIVE_STATUS.map(() => '?').join(',')})`); args.push(...ACTIVE_STATUS); } else if (status === 'baixados') where.push("status IN ('baixado','vendido')");
  else if (STATUS[status]) { where.push('status = ?'); args.push(status); }
  if (category_id) { where.push('category_id = ?'); args.push(Number(category_id)); }
  if (unit_id) { where.push('unit_id = ?'); args.push(Number(unit_id)); }
  if (entity_id) { where.push('entity_id = ?'); args.push(Number(entity_id)); }
  const sc = scopeSql(assetScope(cid, actor));
  if (sc.sql) { where.push(sc.sql.replace(/^ AND /, '')); args.push(...sc.args); }
  const s = txt(q, 80);
  if (s) {
    const n = Number(s.replace(/\D/g, ''));
    const sa = contemSemAcento(['description', 'location', 'supplier'], s); // 220 (P-219d): sem acento
    where.push(`(description LIKE ? OR serial_number LIKE ? OR location LIKE ? OR supplier LIKE ? OR number = ? OR ${sa.sql})`);
    args.push(`%${s}%`, `%${s}%`, `%${s}%`, `%${s}%`, Number.isInteger(n) && n > 0 ? n : -1, ...sa.args);
  }
  const lion = actor?.type === 'lion';
  const rows = comTeto(`SELECT * FROM pat_assets WHERE ${where.join(' AND ')} ORDER BY number DESC`, args, 1000); // 219 (P-215a)
  return levarTeto(rows, rows.map((a) => assetShape(a, { lion })));
}
export function assetDetail(cid, actor, id) {
  viewer(actor);
  const a = assetFor(cid, actor, id);
  const out = assetShape(a);
  out.schedule = schedule(a).map((r) => { const p = postingOf(cid, a.id, r.period); return { ...r, entry_id: p?.acc_entry_id || null, entry_status: p?.entry_status || null, entry_code: p ? `LC-${String(p.entry_number).padStart(6, '0')}` : null }; });
  out.movements = db.prepare(`SELECT m.*, u.name AS user_name FROM pat_movements m LEFT JOIN users u ON u.id = m.user_id WHERE m.company_id = ? AND m.asset_id = ? ORDER BY m.date DESC, m.id DESC`).all(cid, a.id)
    .map((m) => ({ ...m, kind_label: MOV_KINDS[m.kind] || m.kind, from_unit_name: unitName(m.from_unit_id), to_unit_name: unitName(m.to_unit_id), from_status_label: STATUS[m.from_status] || null, to_status_label: STATUS[m.to_status] || null }));
  out.files = db.prepare('SELECT f.id, f.kind, f.file_name, f.mime, f.size, f.archived_at, f.created_at, u.name AS user_name FROM pat_files f LEFT JOIN users u ON u.id = f.created_by WHERE f.company_id = ? AND f.asset_id = ? ORDER BY f.archived_at IS NOT NULL, f.id DESC').all(cid, a.id)
    .map((f) => ({ ...f, kind_label: FILE_KINDS[f.kind] || f.kind }));
  out.financial_locked = hasValidPostings(cid, a.id);
  out.can_manage = isManager(actor);
  out.disposal_entry = disposalEntryOf(cid, a.id);
  out.can_post_disposal = !!a.disposed_at && isManager(actor) && can(actor, 'contabil.lancar');
  return out;
}
function logMove(cid, assetId, userId, m) {
  db.prepare(`INSERT INTO pat_movements (company_id, asset_id, kind, date, from_unit_id, to_unit_id, from_responsible, to_responsible, to_responsible_user_id, from_location, to_location, from_status, to_status, note, user_id, at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(cid, assetId, m.kind, m.date || today(), m.from_unit_id ?? null, m.to_unit_id ?? null, m.from_responsible ?? null, m.to_responsible ?? null,
    m.to_responsible_user_id ?? null, m.from_location ?? null, m.to_location ?? null, m.from_status ?? null, m.to_status ?? null, m.note ?? null, userId, now());
}
export function createAsset(cid, actor, b = {}) {
  const u = manager(actor);
  const v = cleanAsset(cid, b);
  const scope = assetScope(cid, actor);
  if (scope) v.unit_id = scopedUnit(scope, v.unit_id ?? null, { creating: true });
  const t = now();
  let id;
  db.transaction(() => {
    const number = (db.prepare('SELECT MAX(number) FROM pat_assets WHERE company_id = ?').pluck().get(cid) || 0) + 1;
    const cols = { company_id: cid, number, ...v, status: 'em_uso', created_by: u.id, created_at: t, updated_at: t };
    id = Number(db.prepare(`INSERT INTO pat_assets (${Object.keys(cols).join(', ')}) VALUES (${Object.keys(cols).map(() => '?').join(', ')})`).run(...Object.values(cols)).lastInsertRowid);
    const a = assetRow(cid, id);
    logMove(cid, id, u.id, { kind: 'cadastro', date: v.acquired_at, to_unit_id: a.unit_id, to_responsible: responsibleOf(a), to_responsible_user_id: a.responsible_user_id, to_location: a.location, to_status: 'em_uso', note: 'Bem cadastrado' });
    audit(cid, who(u), 'patrimonio.bem_criado', 'pat_asset', id, { codigo: assetCode(number), valor_cents: v.acquisition_cents, vida_util: v.useful_life_months, entity_id: v.entity_id ?? null });
  })();
  return assetDetail(cid, actor, id);
}
/** Edita dados do bem. Unidade/responsável/local mudam pela transferência; situação pela rota própria. */
export function updateAsset(cid, actor, id, b = {}) {
  const u = manager(actor);
  const a = assetFor(cid, actor, id);
  if (!ACTIVE_STATUS.includes(a.status)) throw fail('BAIXADO', 'Bem baixado ou vendido não se altera (o registro fica como estava)', 409);
  const v = cleanAsset(cid, b, a);
  const changed = Object.keys(v).filter((k) => (a[k] ?? null) !== (v[k] ?? null));
  if (!changed.length) return assetDetail(cid, actor, a.id);
  if (changed.some((k) => FINANCIAL.includes(k)) && hasValidPostings(cid, a.id)) throw fail('TEM_LANCAMENTO', 'Este bem já tem lançamento de depreciação na Contabilidade: valor, data, vida útil, residual e início não mudam. Descarte o rascunho ou estorne o lançamento lá antes.', 409);
  db.transaction(() => {
    db.prepare(`UPDATE pat_assets SET ${changed.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...changed.map((k) => v[k] ?? null), now(), a.id);
    logMove(cid, a.id, u.id, { kind: 'edicao', note: `Alterado: ${changed.join(', ')}` });
    audit(cid, who(u), 'patrimonio.bem_alterado', 'pat_asset', a.id, { campos: changed });
  })();
  return assetDetail(cid, actor, a.id);
}
/** Situação: em uso, em manutenção ou ocioso (baixa e venda têm rota própria). */
export function setStatus(cid, actor, id, b = {}) {
  const u = manager(actor);
  const a = assetFor(cid, actor, id);
  if (!ACTIVE_STATUS.includes(a.status)) throw fail('BAIXADO', 'Bem baixado ou vendido não muda de situação', 409);
  if (!ACTIVE_STATUS.includes(b.status)) throw fail('SITUACAO', 'Situação inválida (em uso, em manutenção ou ocioso; para baixa/venda use "Dar baixa")');
  if (b.status === a.status) return assetDetail(cid, actor, a.id);
  db.transaction(() => {
    db.prepare('UPDATE pat_assets SET status = ?, updated_at = ? WHERE id = ?').run(b.status, now(), a.id);
    logMove(cid, a.id, u.id, { kind: 'situacao', date: dateOr(b.date, 'Data', today()), from_status: a.status, to_status: b.status, note: txt(b.note, 500) });
    audit(cid, who(u), 'patrimonio.situacao', 'pat_asset', a.id, { de: a.status, para: b.status });
  })();
  return assetDetail(cid, actor, a.id);
}
/** Transferência entre unidades, responsáveis ou locais (fica no histórico; gera o termo de responsabilidade). */
export function transferAsset(cid, actor, id, b = {}) {
  const u = manager(actor);
  const a = assetFor(cid, actor, id);
  if (!ACTIVE_STATUS.includes(a.status)) throw fail('BAIXADO', 'Bem baixado ou vendido não se transfere', 409);
  const to = {
    unit_id: b.unit_id !== undefined ? unitRef(cid, b.unit_id) : a.unit_id,
    responsible_user_id: b.responsible_user_id !== undefined ? userRef(cid, b.responsible_user_id) : a.responsible_user_id,
    responsible_name: b.responsible_name !== undefined ? txt(b.responsible_name, 120) : a.responsible_name,
    location: b.location !== undefined ? txt(b.location, 200) : a.location,
  };
  if (to.responsible_user_id) to.responsible_name = null;
  const scope = assetScope(cid, actor);
  if (scope && b.unit_id !== undefined) to.unit_id = scopedUnit(scope, to.unit_id);
  const date = dateOr(b.date, 'Data', today());
  if (date > today()) throw fail('DATA', 'A data da transferência não pode ser no futuro');
  const changed = Object.keys(to).filter((k) => (a[k] ?? null) !== (to[k] ?? null));
  if (!changed.length) throw fail('SEM_MUDANCA', 'Nada mudou: escolha outra unidade, responsável ou local');
  let movId;
  db.transaction(() => {
    db.prepare('UPDATE pat_assets SET unit_id = ?, responsible_user_id = ?, responsible_name = ?, location = ?, updated_at = ? WHERE id = ?').run(to.unit_id, to.responsible_user_id, to.responsible_name, to.location, now(), a.id);
    const after = assetRow(cid, a.id);
    logMove(cid, a.id, u.id, { kind: 'transferencia', date, from_unit_id: a.unit_id, to_unit_id: to.unit_id, from_responsible: responsibleOf(a), to_responsible: responsibleOf(after), to_responsible_user_id: to.responsible_user_id, from_location: a.location, to_location: to.location, note: txt(b.note, 500) });
    movId = db.prepare('SELECT MAX(id) FROM pat_movements WHERE asset_id = ?').pluck().get(a.id);
    audit(cid, who(u), 'patrimonio.transferido', 'pat_asset', a.id, { campos: changed, movimento: movId });
  })();
  return { ...assetDetail(cid, actor, a.id), movement_id: movId };
}
/**
 * Baixa ou venda: grava data, motivo, valor de venda, valor contábil na data e o ganho/perda de capital
 * (valor de venda − valor contábil). Nunca apaga. Só pessoas com "Patrimônio: gerenciar".
 */
export function disposeAsset(cid, actor, id, b = {}, file = null) {
  const u = manager(actor);
  const a = assetFor(cid, actor, id);
  if (!ACTIVE_STATUS.includes(a.status)) throw fail('JA_BAIXADO', 'Este bem já foi baixado ou vendido', 409);
  if (!REASONS[b.reason]) throw fail('MOTIVO', 'Escolha o motivo: venda, perda, furto, doação ou sucata');
  const date = dateOr(b.date, 'Data da baixa');
  if (!date) throw fail('DATA', 'Informe a data da baixa');
  if (date > today()) throw fail('DATA', 'A data da baixa não pode ser no futuro');
  if (date < a.acquired_at) throw fail('DATA', 'A data da baixa é anterior à aquisição');
  let sale = 0;
  if (['venda', 'sucata'].includes(b.reason)) sale = parseCents(b.sale_value, { label: 'Valor de venda' }) ?? 0;
  if (b.reason === 'venda' && sale <= 0) throw fail('VALOR_VENDA', 'Informe o valor de venda');
  const note = longTxt(b.note, 2000);
  if (['perda', 'furto'].includes(b.reason) && !note) throw fail('OBSERVACAO', 'Descreva o ocorrido (e o nº do B.O., se houver)');
  const book = bookValueAt(a, date);
  const gain = sale - book;
  const f = storeFile(file, 'baixa');
  const status = b.reason === 'venda' ? 'vendido' : 'baixado';
  db.transaction(() => {
    db.prepare(`UPDATE pat_assets SET status = ?, disposed_at = ?, disposal_reason = ?, sale_cents = ?, book_value_cents = ?, gain_cents = ?, buyer = ?, disposal_note = ?, disposed_by = ?, disposed_ts = ?, updated_at = ? WHERE id = ?`)
      .run(status, date, b.reason, sale, book, gain, txt(b.buyer, 200), note, u.id, now(), now(), a.id);
    if (f) db.prepare('INSERT INTO pat_files (company_id, asset_id, kind, file, file_name, mime, size, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(cid, a.id, 'baixa', f.file, f.file_name, f.mime, f.size, u.id, now());
    logMove(cid, a.id, u.id, { kind: 'baixa', date, from_status: a.status, to_status: status, note: `${REASONS[b.reason]} · valor contábil ${brl(book)}${sale ? ` · venda ${brl(sale)}` : ''} · ${gain >= 0 ? 'ganho' : 'perda'} de ${brl(Math.abs(gain))}${note ? ` · ${note}` : ''}` });
    audit(cid, who(u), status === 'vendido' ? 'patrimonio.vendido' : 'patrimonio.baixado', 'pat_asset', a.id, { motivo: b.reason, data: date, venda_cents: sale, contabil_cents: book, ganho_cents: gain });
  })();
  return assetDetail(cid, actor, a.id);
}
// -------------------------------------------------------------------------- LANÇAMENTO CONTÁBIL DA BAIXA (073)
let disposalTable = false;
const hasDisposalTable = () => disposalTable || (disposalTable = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'pat_disposal_postings'").get());
/** Rascunho/lançamento válido (não descartado nem estornado) da baixa do bem, ou null. */
export function disposalEntryOf(cid, assetId) {
  if (!hasDisposalTable()) return null;
  const p = db.prepare(`SELECT p.*, e.status AS entry_status, e.number AS entry_number FROM pat_disposal_postings p JOIN acc_entries e ON e.id = p.acc_entry_id
    WHERE p.company_id = ? AND p.asset_id = ? AND e.status IN ('rascunho','lancado') AND e.reversed_by_entry IS NULL ORDER BY p.id DESC LIMIT 1`).get(cid, assetId);
  return p ? { entry_id: p.acc_entry_id, entry_code: `LC-${String(p.entry_number).padStart(6, '0')}`, entry_status: p.entry_status, created_at: p.created_at } : null;
}
/**
 * "Gerar lançamento da baixa" (ação humana: patrimonio.gerenciar + contabil.lancar). Monta as partidas a partir do que
 * a baixa gravou (custo, valor contábil na data, valor de venda, ganho/perda) e das contas da CATEGORIA (conta do bem,
 * depreciação acumulada, ganho e perda — vazias por padrão: o contador escolhe, P-18) e da conta do valor recebido
 * escolhida na hora. b.dry = só a prévia. Cria UM RASCUNHO pelo createEntry; uma pessoa lança na Contabilidade.
 * Idempotente por bem: com rascunho ou lançamento válido não cria outro (descartar/estornar lá libera).
 */
export function disposalEntry(cid, actor, id, b = {}) {
  const u = manager(actor);
  if (!can(actor, 'contabil.lancar')) throw new PermissionError('Sem permissão: gerar o lançamento contábil da baixa (precisa também de "Contabilidade: lançar")');
  const a = assetFor(cid, actor, id);
  if (!a.disposed_at) throw fail('NAO_BAIXADO', 'Dê baixa no bem antes de gerar o lançamento da baixa', 409);
  if (!hasDisposalTable()) throw fail('MIGRACAO_PENDENTE', 'Atualização do banco pendente (073): reinicie o sistema', 503);
  const existing = disposalEntryOf(cid, a.id);
  const cat = a.category_id ? catRow(cid, a.category_id) : null;
  const cost = a.acquisition_cents;
  const book = a.book_value_cents ?? cost;
  const accum = cost - book;
  const sale = a.sale_cents || 0;
  const gainC = sale - book;
  const received = b.received_account_id ? accountRef(cid, b.received_account_id, 'Conta do valor recebido') : null;
  const pending = [];
  if (!a.entity_id) pending.push('Bem sem CNPJ dono');
  if (!cat) pending.push('Bem sem categoria (as contas da baixa ficam na categoria)');
  else {
    if (!cat.asset_account_id) pending.push('Categoria sem a conta do bem (custo)');
    if (accum > 0 && !cat.accum_account_id) pending.push('Categoria sem a conta de depreciação acumulada');
    if (gainC > 0 && !cat.gain_account_id) pending.push('Categoria sem a conta de ganho na baixa/venda');
    if (gainC < 0 && !cat.loss_account_id) pending.push('Categoria sem a conta de perda na baixa/venda');
  }
  if (sale > 0 && !received) pending.push('Escolha a conta do valor recebido (caixa, banco ou cliente a receber)');
  if (a.entity_id && isClosed(cid, a.entity_id, a.disposed_at)) pending.push('Mês da baixa fechado na Contabilidade para este CNPJ');
  const lines = [
    { account_id: cat?.accum_account_id, debit_cents: accum, credit_cents: 0, memo: 'Baixa da depreciação acumulada' },
    { account_id: received, debit_cents: sale, credit_cents: 0, memo: 'Valor recebido na venda' },
    { account_id: cat?.loss_account_id, debit_cents: gainC < 0 ? -gainC : 0, credit_cents: 0, memo: 'Perda na baixa/venda' },
    { account_id: cat?.asset_account_id, debit_cents: 0, credit_cents: cost, memo: 'Baixa do custo do bem' },
    { account_id: cat?.gain_account_id, debit_cents: 0, credit_cents: gainC > 0 ? gainC : 0, memo: 'Ganho na baixa/venda' },
  ].filter((l) => l.debit_cents > 0 || l.credit_cents > 0);
  const preview = {
    asset_id: a.id, code: assetCode(a.number), date: a.disposed_at, reason: a.disposal_reason, reason_label: REASONS[a.disposal_reason] || null,
    cost_cents: cost, accumulated_cents: accum, book_value_cents: book, sale_cents: sale, gain_cents: gainC,
    lines: lines.map((l) => ({ ...l, account_label: accLabel(l.account_id) })), pending, existing, p18: P18,
  };
  if (truthy(b.dry)) return preview;
  if (existing) throw fail('JA_GERADO', `A baixa deste bem já tem lançamento na Contabilidade (${existing.entry_code}). Para gerar de novo, descarte o rascunho ou estorne o lançamento lá.`, 409);
  if (pending.length) throw fail('PENDENTE', `Falta: ${pending.join('; ')}`);
  let entry;
  db.transaction(() => {
    entry = createEntry(cid, actor, {
      entity_id: a.entity_id, date: a.disposed_at, lines,
      history: `${REASONS[a.disposal_reason] || 'Baixa'} de ${assetCode(a.number)} ${a.description} — Patrimônio (ganho/perda ${brl(gainC)}; conferir com o contador)`.slice(0, 300),
      doc_ref: `PAT-BX-${assetCode(a.number)}`,
    });
    db.prepare('INSERT INTO pat_disposal_postings (company_id, asset_id, acc_entry_id, amount_cents, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(cid, a.id, entry.id, entry.total_cents ?? lines.reduce((s, l) => s + l.debit_cents, 0), u.id, now());
    logMove(cid, a.id, u.id, { kind: 'baixa', date: a.disposed_at, note: `Lançamento contábil da baixa gerado como rascunho: ${entry.code}` });
    audit(cid, who(u), 'patrimonio.baixa_lancamento', 'pat_asset', a.id, { lancamento: entry.id, ganho_cents: gainC });
  })();
  return { ...assetDetail(cid, actor, a.id), created_entry: { id: entry.id, code: entry.code } };
}

export function addFile(cid, actor, id, b = {}, file = null) {
  const u = manager(actor);
  const a = assetFor(cid, actor, id);
  const kind = FILE_KINDS[b.kind] ? b.kind : 'outro';
  const f = storeFile(file, kind);
  if (!f) throw fail('ARQUIVO', 'Anexe o arquivo (PDF ou imagem)');
  const fid = Number(db.prepare('INSERT INTO pat_files (company_id, asset_id, kind, file, file_name, mime, size, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(cid, a.id, kind, f.file, f.file_name, f.mime, f.size, u.id, now()).lastInsertRowid);
  audit(cid, who(u), 'patrimonio.anexo', 'pat_asset', a.id, { tipo: kind, arquivo: fid });
  return assetDetail(cid, actor, a.id);
}
export function archiveFile(cid, actor, fileId) {
  const u = manager(actor);
  const f = db.prepare('SELECT * FROM pat_files WHERE id = ? AND company_id = ?').get(Number(fileId), cid);
  if (!f) throw notFound('Arquivo não encontrado');
  assetFor(cid, actor, f.asset_id);
  if (!f.archived_at) {
    db.prepare('UPDATE pat_files SET archived_at = ?, archived_by = ? WHERE id = ?').run(now(), u.id, f.id);
    audit(cid, who(u), 'patrimonio.anexo_arquivado', 'pat_asset', f.asset_id, { arquivo: f.id });
  }
  return assetDetail(cid, actor, f.asset_id);
}
export function readFile(cid, actor, fileId) {
  const u = viewer(actor);
  const f = db.prepare('SELECT * FROM pat_files WHERE id = ? AND company_id = ?').get(Number(fileId), cid);
  if (!f) throw notFound('Arquivo não encontrado');
  assetFor(cid, actor, f.asset_id);
  audit(cid, who(u), 'patrimonio.anexo_aberto', 'pat_asset', f.asset_id, { arquivo: f.id });
  return { buffer: readStored(f.file), name: f.file_name, mime: f.mime };
}

/** Movimentações de todos os bens (as mais recentes primeiro). */
export function listMovements(cid, actor, { kind = '', unit_id = '', q = '' } = {}) {
  viewer(actor);
  const where = ['m.company_id = ?']; const args = [cid];
  if (MOV_KINDS[kind]) { where.push('m.kind = ?'); args.push(kind); }
  if (unit_id) { where.push('(m.from_unit_id = ? OR m.to_unit_id = ?)'); args.push(Number(unit_id), Number(unit_id)); }
  const s = txt(q, 80);
  if (s) { const sa = contemSemAcento(['a.description', 'm.to_responsible', 'm.from_responsible', 'm.note'], s); where.push(`(a.description LIKE ? OR m.to_responsible LIKE ? OR m.from_responsible LIKE ? OR m.note LIKE ? OR ${sa.sql})`); args.push(`%${s}%`, `%${s}%`, `%${s}%`, `%${s}%`, ...sa.args); } // 220 (P-219d): sem acento
  const sc = scopeSql(assetScope(cid, actor), 'a.unit_id');
  if (sc.sql) { where.push(sc.sql.replace(/^ AND /, '')); args.push(...sc.args); }
  const rows219 = comTeto(`SELECT m.*, a.number, a.description, us.name AS user_name FROM pat_movements m JOIN pat_assets a ON a.id = m.asset_id AND a.company_id = m.company_id LEFT JOIN users us ON us.id = m.user_id
    WHERE ${where.join(' AND ')} ORDER BY m.date DESC, m.id DESC`, args, 500); // 219 (P-215a)
  return levarTeto(rows219, rows219.map((m) => ({ ...m, code: assetCode(m.number), kind_label: MOV_KINDS[m.kind] || m.kind, from_unit_name: unitName(m.from_unit_id), to_unit_name: unitName(m.to_unit_id), from_status_label: STATUS[m.from_status] || null, to_status_label: STATUS[m.to_status] || null })));
}

// ========================================================================== DEPRECIAÇÃO DO MÊS e LANÇAMENTOS
/** Relatório do mês: parcela de cada bem, acumulado, valor contábil no fim do mês e se já foi para a Contabilidade. */
export function depreciationReport(cid, actor, { period = '', entity_id = '' } = {}) {
  viewer(actor);
  const p = validPeriod(period) ? period : addMonths(today().slice(0, 7), -1);
  const args = [cid]; let extra = '';
  if (entity_id) { extra = ' AND entity_id = ?'; args.push(Number(entity_id)); }
  const sc = scopeSql(assetScope(cid, actor));
  extra += sc.sql; args.push(...sc.args);
  const rows = [];
  // 225 (P-219e): categoria, empresa e lançamento do mês lidos uma vez por relatório (antes: três consultas por bem)
  const posts = postingsOfPeriod(cid, p); const cats = new Map(); const ents = new Map();
  const catDe = (id) => { if (!cats.has(id)) cats.set(id, catRow(cid, id)); return cats.get(id); };
  const entDe = (id) => { if (!ents.has(id)) ents.set(id, entityLabel(id)); return ents.get(id); };
  for (const a of db.prepare(`SELECT * FROM pat_assets WHERE company_id = ?${extra} ORDER BY number`).all(...args)) {
    const amount = amountFor(a, p);
    if (!amount) continue;
    const cat = a.category_id ? catDe(a.category_id) : null;
    const post = posts.get(a.id) || null;
    const acc = accumulatedThrough(a, p);
    rows.push({
      asset_id: a.id, code: assetCode(a.number), description: a.description, category_name: cat?.name || null, entity_id: a.entity_id, entity_name: entDe(a.entity_id),
      amount_cents: amount, accumulated_cents: acc, book_value_cents: a.acquisition_cents - acc,
      accounts_ok: !!(cat?.expense_account_id && cat?.accum_account_id),
      entry_id: post?.acc_entry_id || null, entry_status: post?.entry_status || null, entry_code: post ? `LC-${String(post.entry_number).padStart(6, '0')}` : null,
    });
  }
  return { period, period_used: p, rows, total_cents: rows.reduce((s, r) => s + r.amount_cents, 0), pending: rows.filter((r) => !r.entry_id).length };
}
/**
 * "Gerar lançamentos do mês" (ação humana): cria RASCUNHOS na Contabilidade com createEntry (src/contabilidade.js),
 * um por CNPJ, D despesa / C depreciação acumulada (contas da categoria do bem, somadas por conta). Idempotente:
 * bem/mês que já tem rascunho ou lançamento válido não entra de novo. A pessoa precisa de "Patrimônio: gerenciar"
 * E de "Contabilidade: lançar". Quem lança (posta) o rascunho é uma pessoa, na Contabilidade.
 */
export function generateEntries(cid, actor, b = {}) {
  const u = manager(actor);
  if (!can(actor, 'contabil.lancar')) throw new PermissionError('Sem permissão: gerar lançamentos contábeis (precisa também de "Contabilidade: lançar")');
  const p = String(b.period || '');
  if (!validPeriod(p)) throw fail('PERIODO', 'Escolha o mês (AAAA-MM)');
  if (p > today().slice(0, 7)) throw fail('PERIODO', 'Não dá para gerar lançamento de mês futuro');
  const dry = truthy(b.dry);
  const entFilter = b.entity_id ? entityRef(cid, b.entity_id) : null;
  const groups = new Map(); const pending = []; let already = 0;
  const sc = scopeSql(assetScope(cid, actor)); // restrito: só os bens das suas unidades
  for (const a of db.prepare(`SELECT * FROM pat_assets WHERE company_id = ?${sc.sql} ORDER BY number`).all(cid, ...sc.args)) {
    if (entFilter && a.entity_id !== entFilter) continue;
    const amount = amountFor(a, p);
    if (!amount) continue;
    const base = { asset_id: a.id, code: assetCode(a.number), description: a.description, amount_cents: amount };
    if (postingOf(cid, a.id, p)) { already++; continue; }
    const cat = a.category_id ? catRow(cid, a.category_id) : null;
    if (!a.entity_id) { pending.push({ ...base, reason: 'Bem sem CNPJ dono' }); continue; }
    if (!cat?.expense_account_id || !cat?.accum_account_id) { pending.push({ ...base, reason: 'Categoria sem as contas contábeis (despesa e depreciação acumulada)' }); continue; }
    if (isClosed(cid, a.entity_id, monthEnd(p))) { pending.push({ ...base, reason: 'Mês fechado na Contabilidade para este CNPJ' }); continue; }
    const g = groups.get(a.entity_id) || { entity_id: a.entity_id, entity_name: entityLabel(a.entity_id), items: [], total_cents: 0 };
    g.items.push({ ...base, debit: cat.expense_account_id, credit: cat.accum_account_id });
    g.total_cents += amount;
    groups.set(a.entity_id, g);
  }
  const created = [];
  if (!dry && groups.size) {
    db.transaction(() => {
      for (const g of groups.values()) {
        const deb = new Map(); const cre = new Map();
        for (const it of g.items) { deb.set(it.debit, (deb.get(it.debit) || 0) + it.amount_cents); cre.set(it.credit, (cre.get(it.credit) || 0) + it.amount_cents); }
        const lines = [
          ...[...deb].map(([account_id, c]) => ({ account_id, debit_cents: c, credit_cents: 0, memo: 'Despesa de depreciação' })),
          ...[...cre].map(([account_id, c]) => ({ account_id, debit_cents: 0, credit_cents: c, memo: 'Depreciação acumulada' })),
        ];
        const e = createEntry(cid, actor, {
          entity_id: g.entity_id, date: monthEnd(p), lines,
          history: `Depreciação de ${brMonth(p)} — Patrimônio (${g.items.length} bem(ns): ${g.items.map((i) => i.code).join(', ')})`.slice(0, 300),
          doc_ref: `PAT-DEP-${p}`,
        });
        const ins = db.prepare('INSERT INTO pat_depr_postings (company_id, asset_id, period, amount_cents, acc_entry_id, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
        for (const it of g.items) ins.run(cid, it.asset_id, p, it.amount_cents, e.id, u.id, now());
        created.push({ entry_id: e.id, entry_code: e.code, entity_id: g.entity_id, entity_name: g.entity_name, total_cents: g.total_cents, assets: g.items.length });
      }
      audit(cid, who(u), 'patrimonio.lancamentos_gerados', 'pat_depr', null, { periodo: p, lancamentos: created.map((c) => c.entry_id), pendentes: pending.length });
    })();
  }
  return {
    period: p, dry, created, already_posted: already, pending,
    proposals: [...groups.values()].map((g) => ({ entity_id: g.entity_id, entity_name: g.entity_name, total_cents: g.total_cents, assets: g.items.map(({ debit, credit, ...x }) => x) })),
  };
}

// ========================================================================== INVENTÁRIO
function invRow(cid, id) {
  const i = db.prepare('SELECT * FROM pat_inventories WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!i) throw notFound('Inventário não encontrado');
  return i;
}
/** Inventário respeitando o escopo: o restrito só abre os das suas unidades ("todas as unidades" fica fora). */
function invFor(cid, actor, id) {
  const i = invRow(cid, id);
  if (!inScope(assetScope(cid, actor), i.unit_id)) throw notFound('Inventário não encontrado (ou fora das suas unidades)');
  return i;
}
const invCounts = (id) => db.prepare("SELECT COUNT(*) AS total, SUM(result = 'conferido') AS conferidos, SUM(result = 'nao_encontrado') AS nao_encontrados, SUM(result = 'pendente') AS pendentes FROM pat_inventory_items WHERE inventory_id = ?").get(id);
const invShape = (i) => { const c = invCounts(i.id); return { ...i, unit_name: i.unit_id ? unitName(i.unit_id) : 'Todas as unidades', total: c.total || 0, conferidos: c.conferidos || 0, nao_encontrados: c.nao_encontrados || 0, pendentes: c.pendentes || 0, created_by_name: userName(i.created_by) }; };
export function listInventories(cid, actor) {
  viewer(actor);
  const sc = scopeSql(assetScope(cid, actor));
  const rows = comTeto(`SELECT * FROM pat_inventories WHERE company_id = ?${sc.sql} ORDER BY id DESC`, [cid, ...sc.args], 200); // 221 (P-219a)
  return levarTeto(rows, rows.map(invShape));
}
/** Abre um inventário: a lista conferível são os bens ativos da unidade (ou de todas) neste momento. */
export function createInventory(cid, actor, b = {}) {
  const u = manager(actor);
  const unit = scopedUnit(assetScope(cid, actor), unitRef(cid, b.unit_id));
  const title = txt(b.title, 200) || `Inventário ${unit ? unitName(unit) : 'geral'} — ${brDate(today())}`;
  const assets = db.prepare(`SELECT id FROM pat_assets WHERE company_id = ? AND status IN (${ACTIVE_STATUS.map(() => '?').join(',')})${unit ? ' AND unit_id = ?' : ''}`).pluck().all(cid, ...ACTIVE_STATUS, ...(unit ? [unit] : []));
  if (!assets.length) throw fail('SEM_BENS', 'Não há bens ativos nesta unidade para inventariar');
  let id;
  db.transaction(() => {
    id = Number(db.prepare('INSERT INTO pat_inventories (company_id, unit_id, title, started_at, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(cid, unit, title, today(), u.id, now()).lastInsertRowid);
    const ins = db.prepare('INSERT INTO pat_inventory_items (company_id, inventory_id, asset_id) VALUES (?, ?, ?)');
    for (const a of assets) ins.run(cid, id, a);
    audit(cid, who(u), 'patrimonio.inventario_aberto', 'pat_inventory', id, { unidade: unit, bens: assets.length });
  })();
  return inventoryDetail(cid, actor, id);
}
export function inventoryDetail(cid, actor, id) {
  viewer(actor);
  const i = invFor(cid, actor, id);
  const items = db.prepare(`SELECT it.*, a.number, a.description, a.location, a.unit_id, a.serial_number, a.status AS asset_status, us.name AS checked_by_name
    FROM pat_inventory_items it JOIN pat_assets a ON a.id = it.asset_id LEFT JOIN users us ON us.id = it.checked_by WHERE it.inventory_id = ? AND it.company_id = ? ORDER BY a.number`).all(i.id, cid)
    .map((x) => ({ ...x, code: assetCode(x.number), unit_name: unitName(x.unit_id), result_label: INV_RESULTS[x.result] }));
  return { ...invShape(i), items };
}
export function checkItem(cid, actor, invId, assetId, b = {}) {
  const u = manager(actor);
  const i = invFor(cid, actor, invId);
  if (i.status !== 'aberto') throw fail('ENCERRADO', 'Inventário encerrado', 409);
  const it = db.prepare('SELECT * FROM pat_inventory_items WHERE inventory_id = ? AND asset_id = ? AND company_id = ?').get(i.id, Number(assetId), cid);
  if (!it) throw notFound('Bem fora deste inventário');
  if (!INV_RESULTS[b.result]) throw fail('RESULTADO', 'Marque conferido, não encontrado ou pendente');
  const date = b.result === 'pendente' ? null : dateOr(b.date, 'Data', today());
  db.prepare('UPDATE pat_inventory_items SET result = ?, checked_at = ?, checked_by = ?, note = ? WHERE id = ?').run(b.result, date, b.result === 'pendente' ? null : u.id, txt(b.note, 300), it.id);
  audit(cid, who(u), 'patrimonio.inventario_item', 'pat_inventory', i.id, { bem: it.asset_id, resultado: b.result });
  return inventoryDetail(cid, actor, i.id);
}
export function closeInventory(cid, actor, invId) {
  const u = manager(actor);
  const i = invFor(cid, actor, invId);
  if (i.status !== 'aberto') return inventoryDetail(cid, actor, i.id);
  db.transaction(() => {
    db.prepare("UPDATE pat_inventories SET status = 'encerrado', closed_at = ?, closed_by = ? WHERE id = ?").run(now(), u.id, i.id);
    for (const it of db.prepare("SELECT asset_id, result, checked_at FROM pat_inventory_items WHERE inventory_id = ? AND result <> 'pendente'").all(i.id)) {
      logMove(cid, it.asset_id, u.id, { kind: 'inventario', date: it.checked_at || today(), note: `${i.title}: ${INV_RESULTS[it.result]}` });
    }
    const c = invCounts(i.id);
    audit(cid, who(u), 'patrimonio.inventario_encerrado', 'pat_inventory', i.id, { conferidos: c.conferidos || 0, nao_encontrados: c.nao_encontrados || 0, pendentes: c.pendentes || 0 });
  })();
  return inventoryDetail(cid, actor, i.id);
}

// ========================================================================== IMPRESSÃO (termo e etiquetas)
const PRINT_CSS = `body{font:13px/1.45 system-ui,Arial,sans-serif;margin:24px;color:#111}h1{font-size:18px;margin:0 0 6px}p{margin:4px 0}
table{border-collapse:collapse;width:100%;margin:8px 0}th,td{border:1px solid #ccc;padding:4px 6px;text-align:left}th{background:#f3f3f3;width:32%}
.sig{display:flex;gap:40px;margin-top:56px}.sig div{flex:1;border-top:1px solid #333;padding-top:4px;text-align:center}
.labels{display:flex;flex-wrap:wrap;gap:8px}.label{border:1px dashed #555;border-radius:6px;padding:8px 10px;width:300px;display:flex;gap:10px;align-items:center;page-break-inside:avoid}
.label svg{width:96px;height:96px;flex:none}.label .code{font:700 26px/1.1 ui-monospace,Consolas,monospace;letter-spacing:1px}.label small{display:block;color:#333}
@media print{button{display:none}body{margin:8mm}}`;
const page = (title, body) => `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${PRINT_CSS}</style></head><body>
${botaoImprimir('🖨️ Imprimir / salvar em PDF')}${body}</body></html>`;
/** Termo de responsabilidade (do responsável atual, ou de uma transferência do histórico). */
export function responsibilityTerm(cid, actor, id, movId = '') {
  const u = viewer(actor);
  const a = assetFor(cid, actor, id);
  let resp = responsibleOf(a); let unit = unitName(a.unit_id); let loc = a.location; let date = today(); let fromResp = null;
  if (movId) {
    const m = db.prepare("SELECT * FROM pat_movements WHERE id = ? AND asset_id = ? AND company_id = ? AND kind IN ('transferencia','cadastro')").get(Number(movId), a.id, cid);
    if (!m) throw notFound('Movimentação não encontrada');
    resp = m.to_responsible; unit = unitName(m.to_unit_id); loc = m.to_location; date = m.date; fromResp = m.from_responsible;
  }
  if (!resp) throw fail('SEM_RESPONSAVEL', 'Este bem não tem responsável definido: faça uma transferência informando o responsável');
  const ent = entityLabel(a.entity_id);
  audit(cid, who(u), 'patrimonio.termo_emitido', 'pat_asset', a.id, { movimento: movId || null });
  const body = `<h1>Termo de responsabilidade por bem patrimonial</h1>
<p>${esc(ent || 'Empresa do grupo não informada')}</p>
<table>
<tr><th>Código patrimonial</th><td><b>${esc(assetCode(a.number))}</b></td></tr>
<tr><th>Descrição</th><td>${esc(a.description)}</td></tr>
<tr><th>Número de série</th><td>${esc(a.serial_number || '—')}</td></tr>
<tr><th>Unidade</th><td>${esc(unit || '—')}</td></tr>
<tr><th>Localização</th><td>${esc(loc || '—')}</td></tr>
<tr><th>Responsável</th><td>${esc(resp)}</td></tr>
${fromResp ? `<tr><th>Responsável anterior</th><td>${esc(fromResp)}</td></tr>` : ''}
<tr><th>Data</th><td>${esc(brDate(date))}</td></tr>
</table>
<p>Declaro que recebi o bem acima descrito, em perfeito estado de conservação e funcionamento, e assumo a responsabilidade por sua guarda e uso adequado, comprometendo-me a comunicar imediatamente qualquer dano, perda, furto ou necessidade de manutenção, e a devolvê-lo quando solicitado ou no desligamento.</p>
<div class="sig"><div>${esc(resp)}<br><small>Responsável</small></div><div>${esc(u.name || '')}<br><small>Pela empresa</small></div></div>
<p style="margin-top:24px;color:#555">Emitido em ${esc(new Date().toLocaleString('pt-BR', { timeZone: 'America/Cuiaba', dateStyle: 'short', timeStyle: 'short' }))}. Depois de assinado, anexe o termo ao bem (tipo "Termo assinado").</p>`;
  return { mime: 'text/html; charset=utf-8', name: `termo-${assetCode(a.number)}.html`, body: page(`Termo ${assetCode(a.number)}`, body) };
}
/** Etiquetas com o código em texto grande e QR Code (conteúdo do QR: o código patrimonial). */
export async function labels(cid, actor, { id = '', unit_id = '' } = {}) {
  const u = viewer(actor);
  let rows;
  const scope = assetScope(cid, actor);
  if (id) rows = [assetFor(cid, actor, id)];
  else {
    if (unit_id && !inScope(scope, unit_id)) throw outOfScope('Esta unidade não é sua');
    const sc = scopeSql(scope);
    rows = db.prepare(`SELECT * FROM pat_assets WHERE company_id = ? AND status IN (${ACTIVE_STATUS.map(() => '?').join(',')})${unit_id ? ' AND unit_id = ?' : ''}${sc.sql} ORDER BY number`).all(cid, ...ACTIVE_STATUS, ...(unit_id ? [Number(unit_id)] : []), ...sc.args);
  }
  if (!rows.length) throw fail('SEM_BENS', 'Nenhum bem para etiquetar');
  const parts = [];
  for (const a of rows.slice(0, 500)) {
    const code = assetCode(a.number);
    let svg = '';
    try { svg = await QRCode.toString(code, { type: 'svg', margin: 0, errorCorrectionLevel: 'M' }); } catch { svg = ''; }
    const ent = db.prepare('SELECT fantasia, razao FROM legal_entities WHERE id = ?').get(a.entity_id || 0);
    parts.push(`<div class="label">${svg}<div><div class="code">${esc(code)}</div><small>${esc(a.description.slice(0, 60))}</small><small>${esc(ent ? ent.fantasia || ent.razao : '')}${a.unit_id ? ` · ${esc(unitName(a.unit_id) || '')}` : ''}</small></div></div>`);
  }
  audit(cid, who(u), 'patrimonio.etiquetas', 'pat_asset', id || null, { quantidade: parts.length });
  return { mime: 'text/html; charset=utf-8', name: 'etiquetas.html', body: page('Etiquetas do patrimônio', `<h1>Etiquetas do patrimônio</h1><div class="labels">${parts.join('')}</div>`) };
}

// ========================================================================== RELATÓRIOS (CSV)
export const REPORTS = { bens: 'Bens (cadastro e valor contábil)', depreciacao: 'Depreciação do mês', movimentacoes: 'Movimentações', baixas: 'Baixas e vendas (ganho/perda)', inventario: 'Inventário' };
export function reportCsv(cid, actor, kind, b = {}) {
  const u = viewer(actor);
  let rows;
  const sca = scopeSql(assetScope(cid, actor), 'a.unit_id');
  const scb = scopeSql(assetScope(cid, actor));
  if (kind === 'bens') {
    rows = [['codigo', 'descricao', 'categoria', 'cnpj_dono', 'unidade', 'responsavel', 'localizacao', 'situacao', 'data_aquisicao', 'valor_aquisicao', 'vida_util_meses', 'valor_residual', 'inicio_depreciacao', 'depreciacao_mensal', 'depreciacao_acumulada', 'valor_contabil', 'fornecedor', 'nota_fiscal', 'numero_serie']];
    for (const a of listAssets(cid, actor, { status: b.status || 'todos', unit_id: b.unit_id || '', entity_id: b.entity_id || '' })) {
      rows.push([a.code, a.description, a.category_name || '', a.entity_name || '', a.unit_name || '', a.responsible || '', a.location || '', a.status_label, brDate(a.acquired_at), dec(a.acquisition_cents), a.useful_life_months, dec(a.residual_cents), brMonth(a.depr_start), dec(a.monthly_cents), dec(a.accumulated_cents), dec(a.book_value_cents), a.supplier || '', a.invoice_ref || '', a.serial_number || '']);
    }
  } else if (kind === 'depreciacao') {
    const r = depreciationReport(cid, actor, b);
    rows = [['mes', 'codigo', 'descricao', 'categoria', 'cnpj_dono', 'depreciacao_do_mes', 'acumulada', 'valor_contabil_fim_do_mes', 'lancamento_contabil', 'situacao_lancamento']];
    for (const x of r.rows) rows.push([brMonth(r.period_used), x.code, x.description, x.category_name || '', x.entity_name || '', dec(x.amount_cents), dec(x.accumulated_cents), dec(x.book_value_cents), x.entry_code || '', x.entry_status || 'não gerado']);
    rows.push(['TOTAL', '', '', '', '', dec(r.total_cents), '', '', '', '']);
  } else if (kind === 'movimentacoes') {
    rows = [['data', 'codigo', 'descricao', 'tipo', 'unidade_de', 'unidade_para', 'responsavel_de', 'responsavel_para', 'local_de', 'local_para', 'situacao_de', 'situacao_para', 'observacao', 'usuario']];
    for (const m of db.prepare(`SELECT m.*, a.number, a.description, us.name AS user_name FROM pat_movements m JOIN pat_assets a ON a.id = m.asset_id LEFT JOIN users us ON us.id = m.user_id WHERE m.company_id = ?${sca.sql} ORDER BY m.date DESC, m.id DESC LIMIT 5000`).all(cid, ...sca.args)) {
      rows.push([brDate(m.date), assetCode(m.number), m.description, MOV_KINDS[m.kind] || m.kind, unitName(m.from_unit_id) || '', unitName(m.to_unit_id) || '', m.from_responsible || '', m.to_responsible || '', m.from_location || '', m.to_location || '', STATUS[m.from_status] || '', STATUS[m.to_status] || '', m.note || '', m.user_name || '']);
    }
  } else if (kind === 'baixas') {
    rows = [['data', 'codigo', 'descricao', 'motivo', 'valor_aquisicao', 'valor_contabil', 'valor_venda', 'ganho_perda', 'comprador', 'observacao']];
    for (const a of db.prepare(`SELECT * FROM pat_assets WHERE company_id = ? AND status IN ('baixado','vendido')${scb.sql} ORDER BY disposed_at DESC`).all(cid, ...scb.args)) {
      rows.push([brDate(a.disposed_at), assetCode(a.number), a.description, REASONS[a.disposal_reason] || '', dec(a.acquisition_cents), dec(a.book_value_cents), dec(a.sale_cents), dec(a.gain_cents), a.buyer || '', a.disposal_note || '']);
    }
  } else if (kind === 'inventario') {
    const inv = inventoryDetail(cid, actor, b.id);
    rows = [['inventario', 'codigo', 'descricao', 'unidade', 'localizacao', 'numero_serie', 'resultado', 'data_conferencia', 'conferido_por', 'observacao']];
    for (const x of inv.items) rows.push([inv.title, x.code, x.description, x.unit_name || '', x.location || '', x.serial_number || '', x.result_label, brDate(x.checked_at), x.checked_by_name || '', x.note || '']);
  } else throw fail('RELATORIO', 'Relatório inválido');
  audit(cid, who(u), 'patrimonio.relatorio', 'pat_report', null, { relatorio: kind });
  return { mime: 'text/csv; charset=utf-8', name: `patrimonio-${kind}-${today()}.csv`, body: toCsv(rows) };
}

// ========================================================================== RESUMO / PAINEL
/** Contadores (sem checar permissão: uso interno do Painel). scope = unidades do restrito (null = todas). */
export function companySummary(cid, scope = null) {
  const day = today();
  const sc = scopeSql(scope);
  const sci = scopeSql(scope, 'i.unit_id');
  const list = db.prepare(`SELECT * FROM pat_assets WHERE company_id = ? AND status IN (${ACTIVE_STATUS.map(() => '?').join(',')})${sc.sql}`).all(cid, ...ACTIVE_STATUS, ...sc.args);
  const prev = addMonths(day.slice(0, 7), -1);
  let pendingPrev = 0;
  const postsPrev = postingsOfPeriod(cid, prev); // 225 (P-219e): os lançamentos do mês numa consulta (antes: uma por bem ativo)
  for (const a of list) if (amountFor(a, prev) && !postsPrev.get(a.id)) pendingPrev++;
  return {
    bens_ativos: list.length,
    em_manutencao: list.filter((a) => a.status === 'manutencao').length,
    ociosos: list.filter((a) => a.status === 'ocioso').length,
    valor_aquisicao_cents: list.reduce((s, a) => s + a.acquisition_cents, 0),
    valor_contabil_cents: list.reduce((s, a) => s + bookValueAt(a, day), 0),
    baixados: db.prepare(`SELECT COUNT(*) FROM pat_assets WHERE company_id = ? AND status IN ('baixado','vendido')${sc.sql}`).pluck().get(cid, ...sc.args),
    inventarios_abertos: db.prepare(`SELECT COUNT(*) FROM pat_inventories WHERE company_id = ? AND status = 'aberto'${sc.sql}`).pluck().get(cid, ...sc.args),
    nao_encontrados: db.prepare(`SELECT COUNT(*) FROM pat_inventory_items it JOIN pat_inventories i ON i.id = it.inventory_id WHERE it.company_id = ? AND i.status = 'aberto' AND it.result = 'nao_encontrado'${sci.sql}`).pluck().get(cid, ...sci.args),
    mes_anterior: prev, sem_lancamento_mes_anterior: pendingPrev,
  };
}
export const hasData = (cid) => !!db.prepare('SELECT 1 FROM pat_assets WHERE company_id = ? LIMIT 1').get(cid);
/** Resumo: o Lion pode consultar os contadores (só leitura). */
export function summary(cid, actor) {
  reader(actor);
  return companySummary(cid, assetScope(cid, actor));
}
export function meta(cid, actor) {
  viewer(actor);
  const scope = assetScope(cid, actor);
  const accounts = db.prepare("SELECT id, code, name, type FROM acc_accounts WHERE company_id = ? AND analytic = 1 AND active = 1 ORDER BY code").all(cid);
  return {
    kinds: KINDS, status: STATUS, mov_kinds: MOV_KINDS, reasons: REASONS, file_kinds: FILE_KINDS, inv_results: INV_RESULTS, reports: REPORTS, p18: P18, today: today(),
    can_manage: isManager(actor), can_post: isManager(actor) && can(actor, 'contabil.lancar'),
    categories: listCategories(cid, actor, { all: '1' }),
    entities: db.prepare('SELECT id, razao, fantasia, cnpj, is_default FROM legal_entities WHERE company_id = ? AND active = 1 ORDER BY is_default DESC, razao').all(cid).map((e) => ({ id: e.id, label: `${e.fantasia || e.razao} · ${fmtDoc(e.cnpj)}`, is_default: !!e.is_default })),
    units: db.prepare('SELECT id, name FROM units WHERE company_id = ? AND active = 1 ORDER BY name').all(cid).filter((x) => inScope(scope, x.id)),
    restricted: !!scope, // M07: funcionário restrito às suas unidades (só vê os bens delas)
    users: db.prepare('SELECT id, name FROM users WHERE company_id = ? AND active = 1 ORDER BY name').all(cid),
    purchases: db.prepare("SELECT id FROM purchases WHERE company_id = ? AND po_number IS NOT NULL ORDER BY id DESC LIMIT 200").pluck().all(cid).map((id) => ({ id, label: purchaseLabel(id) })),
    accounts: accounts.map((a) => ({ id: a.id, label: `${a.code} ${a.name}`, type: a.type })),
  };
}

// ========================================================================== ROTAS
export function patrimonioRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || (err.code === 'LIMIT_FILE_SIZE' ? 413 : 400);
      if (status >= 500 || !err.code) console.error('Patrimônio:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const b = (req) => ({ ...(req.body || {}) });
  const qs = (req) => Object.fromEntries(Object.entries(req.query || {}).map(([k, v]) => [k, String(v ?? '')]));
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE, files: 1 } });
  const up = (req, res, next) => upload.single('file')(req, res, (err) => {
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
  const doc = (fn) => async (req, res) => {
    try {
      const f = await fn(req);
      const html = f.mime.startsWith('text/html');
      res.set({ 'Content-Type': f.mime, 'Content-Disposition': `${html ? 'inline' : 'attachment'}; filename="${encodeURIComponent(f.name)}"`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
        ...(html ? { 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'self'; script-src-attr 'none'" } : {}) });
      res.send(f.body);
    } catch (err) { res.status(err.status || 400).json({ error: err.message, code: err.code || null }); }
  };
  r.get('/meta', auth, wrap((req) => meta(cid(req), actor(req))));
  r.get('/resumo', auth, wrap((req) => summary(cid(req), actor(req))));
  // categorias
  r.get('/categorias', auth, wrap((req) => ({ list: listCategories(cid(req), actor(req), qs(req)) })));
  r.post('/categorias', auth, wrap((req) => createCategory(cid(req), actor(req), b(req))));
  r.post('/categorias/sugeridas', auth, wrap((req) => seedSuggestedCategories(cid(req), actor(req))));
  r.put('/categorias/:id', auth, wrap((req) => updateCategory(cid(req), actor(req), req.params.id, b(req))));
  // bens
  r.get('/bens', auth, wrap((req) => comLista(listAssets(cid(req), actor(req), qs(req))))); // 219: { list, total, limite, cortada }
  r.post('/bens', auth, wrap((req) => createAsset(cid(req), actor(req), b(req))));
  r.get('/bens/:id', auth, wrap((req) => assetDetail(cid(req), actor(req), req.params.id)));
  r.put('/bens/:id', auth, wrap((req) => updateAsset(cid(req), actor(req), req.params.id, b(req))));
  r.post('/bens/:id/situacao', auth, wrap((req) => setStatus(cid(req), actor(req), req.params.id, b(req))));
  r.post('/bens/:id/transferir', auth, wrap((req) => transferAsset(cid(req), actor(req), req.params.id, b(req))));
  r.post('/bens/:id/baixa', auth, up, wrap((req) => disposeAsset(cid(req), actor(req), req.params.id, b(req), req.file)));
  r.post('/bens/:id/baixa/lancamento', auth, wrap((req) => disposalEntry(cid(req), actor(req), req.params.id, b(req)))); // 073 (dry = prévia)
  r.post('/bens/:id/arquivos', auth, up, wrap((req) => addFile(cid(req), actor(req), req.params.id, b(req), req.file)));
  r.get('/bens/:id/termo', auth, doc((req) => responsibilityTerm(cid(req), actor(req), req.params.id, req.query.mov || '')));
  r.get('/bens/:id/etiqueta', auth, doc((req) => labels(cid(req), actor(req), { id: req.params.id })));
  r.get('/etiquetas', auth, doc((req) => labels(cid(req), actor(req), { unit_id: String(req.query.unit_id || '') })));
  r.get('/arquivos/:id', auth, send((req) => readFile(cid(req), actor(req), req.params.id)));
  r.post('/arquivos/:id/arquivar', auth, wrap((req) => archiveFile(cid(req), actor(req), req.params.id)));
  r.get('/movimentacoes', auth, wrap((req) => comLista(listMovements(cid(req), actor(req), qs(req))))); // 219
  // depreciação
  r.get('/depreciacao', auth, wrap((req) => depreciationReport(cid(req), actor(req), qs(req))));
  r.post('/depreciacao/gerar', auth, wrap((req) => generateEntries(cid(req), actor(req), b(req))));
  // inventário
  r.get('/inventarios', auth, wrap((req) => comLista(listInventories(cid(req), actor(req)))));
  r.post('/inventarios', auth, wrap((req) => createInventory(cid(req), actor(req), b(req))));
  r.get('/inventarios/:id', auth, wrap((req) => inventoryDetail(cid(req), actor(req), req.params.id)));
  r.post('/inventarios/:id/itens/:assetId', auth, wrap((req) => checkItem(cid(req), actor(req), req.params.id, req.params.assetId, b(req))));
  r.post('/inventarios/:id/encerrar', auth, wrap((req) => closeInventory(cid(req), actor(req), req.params.id)));
  // relatórios
  r.get('/relatorios/:kind.csv', auth, doc((req) => reportCsv(cid(req), actor(req), req.params.kind, qs(req))));
  return r;
}
