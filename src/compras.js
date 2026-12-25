// ---------------------------------------------------------------------------
// Compras e estoque (Missão M11).
//  ESTOQUE
//  - Itens (peças, pneus, óleo, acessórios, material de limpeza/escritório): código, descrição, unidade de
//    medida, categoria, estoque mínimo, local padrão e custo médio ponderado.
//  - Locais de estoque (almoxarifados), opcionalmente ligados a uma unidade (src/empresas.js › units).
//  - Saldo por item e local. Movimentações: entrada (compra), saída (consumo; pode ser numa OS de manutenção
//    M09 e/ou num veículo), devolução de uma saída, ajuste de inventário (motivo, só pessoa com estoque.ajustar)
//    e transferência entre locais. Nada se apaga: o erro se corrige com devolução ou ajuste.
//  - Saldo NUNCA fica negativo, a não ser que uma pessoa com estoque.ajustar autorize, com motivo (registrado).
//  - Custo médio ponderado: cada entrada recalcula (saldo × custo atual + qtd × custo da entrada) ÷ novo saldo.
//    Saídas, ajustes e transferências usam o custo médio do momento.
//  - Alerta de estoque mínimo (lista + contador no Painel).
//  COMPRAS
//  - Requisição (compras.solicitar) → cotações com fornecedores (até quantas quiser; 3 é o recomendado, não
//    obrigatório; anexos) → escolha da cotação → envio para aprovação → APROVAÇÃO só por pessoa com
//    compras.aprovar (HUMAN_ONLY: o Lion e automações nunca aprovam), com quem/quando/valor e recusa se a
//    requisição mudou depois de aberta na tela (rev + total) → pedido de compra (PC-00001 por empresa) →
//    recebimento total ou parcial (gera entrada no estoque pelo preço do pedido) → conta a pagar OPCIONAL
//    no 💰 Financeiro (source='compras', exige financeiro.editar, sempre em aberto, nunca paga sozinha).
//  CUSTO NO VEÍCULO (um caminho só, sem contar duas vezes)
//  - Peça do estoque usada num carro entra na 📈 Rentabilidade SÓ pela saída do estoque (stock_movements com
//    vehicle_id; devolução desconta). A conta a pagar da compra (source='compras') não tem placa e, mesmo que
//    tenha, a rentabilidade ignora source='compras'. O custo final da OS (M09) é só a conta da oficina.
//  AVALIAÇÃO DE FORNECEDORES (063)
//  - Nota de 1 a 5 em prazo, qualidade, preço e atendimento, dada por uma pessoa ao receber o pedido de compra
//    (recebimento parcial ou total) ou ao concluir a OS de manutenção (oficina). Uma avaliação válida por
//    pedido/OS; errou, ANULA com motivo (fica guardada) e avalia de novo. Média e histórico por fornecedor.
//  UNIDADE (072): funcionário "restrito às suas unidades" só vê e movimenta os LOCAIS de estoque das suas
//    unidades (stock_locations.unit_id; local sem unidade não aparece), o saldo e as movimentações desses locais
//    e as REQUISIÇÕES/PEDIDOS das suas unidades (purchases.unit_id; sem ela, vale a unidade do local de entrega).
//    O cadastro de itens é da empresa toda (o restrito vê o item, com o saldo só dos locais dele); o estoque
//    mínimo e o alerta de mínimo continuam somando todos os locais. Regra em src/core/escopo.js.
// Documentação: docs/COMPRAS-ESTOQUE.md
// ---------------------------------------------------------------------------
import express from 'express';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, DATA_DIR } from './db.js';
import { preparada as pq } from './core/preparada.js'; // 225: consulta preparada uma vez
import { comTeto, levarTeto, comLista } from './core/lista-teto.js'; // 219 (P-215a): listas com teto informam o total
import { migration } from './core/migrate.js';
import { audit, companyOf, companySetting, setCompanySetting } from './core/tenancy.js';
import { isoDate, ValidationError } from './core/validate.js';
import { PermissionError, requirePerm, can } from './core/permissions.js';
import { encrypt, decrypt, sniffMime } from './crm/documents.js';
import './portal/store.js';                 // fornecedores (022)
import { createEntry, docOf } from './financeiro.js'; // contas a pagar (035)
import './empresas.js';                     // unidades (042)
import './frota/ordens.js';                 // ordens de serviço (047)
import { checkAlcada, registrarReprovacao } from './alcadas.js'; // 067: alçadas de aprovação (sem regra = como antes)
import { scopeOf, unitInScope, unitClause, recordUnitFor, selectableUnits, vehicleInScope, keepInScope } from './core/escopo.js'; // 072
import * as RT from './estoque-rastreio.js'; // 110: lote/validade/série e custo médio por local (opção desligada por padrão)
import { contemSemAcento, semAcento } from './core/sem-acento.js'; // 220 (P-219d): procura sem acento (função crm_norm)

migration('049_compras_estoque', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS stock_locations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    unit_id INTEGER,                            -- unidade da empresa (units), opcional
    notes TEXT,
    archived_at INTEGER, archived_by INTEGER,   -- desativado (não se apaga)
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_stock_loc_company ON stock_locations(company_id);
  CREATE TABLE IF NOT EXISTS stock_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    code TEXT NOT NULL,
    description TEXT NOT NULL,
    unit TEXT NOT NULL DEFAULT 'un',            -- un | par | jogo | L | kg | m | cx | pct
    category TEXT NOT NULL DEFAULT 'peca',      -- peca | pneu | oleo | acessorio | limpeza | escritorio | outro
    min_milli INTEGER NOT NULL DEFAULT 0,       -- estoque mínimo × 1000 (soma de todos os locais)
    location_id INTEGER,                        -- local padrão
    avg_cost_cents INTEGER NOT NULL DEFAULT 0,  -- custo médio ponderado por unidade
    notes TEXT,
    archived_at INTEGER, archived_by INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    UNIQUE (company_id, code)
  );
  CREATE INDEX IF NOT EXISTS idx_stock_items_company ON stock_items(company_id, archived_at);
  CREATE TABLE IF NOT EXISTS stock_balances (
    item_id INTEGER NOT NULL REFERENCES stock_items(id),
    location_id INTEGER NOT NULL REFERENCES stock_locations(id),
    qty_milli INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (item_id, location_id)
  );
  CREATE TABLE IF NOT EXISTS stock_movements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    item_id INTEGER NOT NULL REFERENCES stock_items(id),
    location_id INTEGER NOT NULL REFERENCES stock_locations(id),
    kind TEXT NOT NULL,                         -- entrada | saida | devolucao | ajuste | transferencia
    qty_milli INTEGER NOT NULL,                 -- com sinal: + entra no local, − sai do local
    unit_cost_cents INTEGER NOT NULL DEFAULT 0,
    total_cents INTEGER NOT NULL DEFAULT 0,     -- com sinal (qty × custo)
    balance_after_milli INTEGER NOT NULL,       -- saldo do local depois
    avg_after_cents INTEGER NOT NULL,           -- custo médio do item depois
    date TEXT NOT NULL,
    reason TEXT,                                -- motivo / destino / observação
    doc_ref TEXT,                               -- nota fiscal / documento
    supplier_id INTEGER, supplier_name TEXT,
    purchase_id INTEGER, receipt_id INTEGER,
    work_order_id INTEGER,                      -- OS de manutenção (M09)
    vehicle_id INTEGER, plate TEXT,             -- carro onde a peça foi usada (custo na rentabilidade)
    transfer_group TEXT,                        -- par saída/entrada de uma transferência
    reverses_id INTEGER,                        -- devolução: saída original
    negative_ok_by INTEGER, negative_reason TEXT, -- autorização de saldo negativo
    user_id INTEGER NOT NULL, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_stock_mov_item ON stock_movements(item_id, id);
  CREATE INDEX IF NOT EXISTS idx_stock_mov_company ON stock_movements(company_id, date);
  CREATE INDEX IF NOT EXISTS idx_stock_mov_wo ON stock_movements(work_order_id);
  CREATE INDEX IF NOT EXISTS idx_stock_mov_vehicle ON stock_movements(vehicle_id, date);
  CREATE TABLE IF NOT EXISTS purchases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    number INTEGER NOT NULL,                    -- requisição RQ-00001 (por empresa)
    po_number INTEGER,                          -- pedido de compra PC-00001 (por empresa), ao emitir
    status TEXT NOT NULL DEFAULT 'aberta',      -- aberta | aguardando_aprovacao | aprovada | pedido | parcial | recebida | encerrada | cancelada
    title TEXT NOT NULL,                        -- o que é / justificativa
    needed_by TEXT,
    location_id INTEGER,                        -- onde receber
    supplier_id INTEGER, supplier_name TEXT, supplier_doc TEXT,
    quote_id INTEGER,                           -- cotação escolhida
    total_cents INTEGER NOT NULL DEFAULT 0,
    rev INTEGER NOT NULL DEFAULT 1,             -- muda a cada alteração (a aprovação confere)
    submitted_by INTEGER, submitted_at INTEGER,
    approved_by INTEGER, approved_at INTEGER, approved_total_cents INTEGER,
    rejected_by INTEGER, rejected_at INTEGER, reject_reason TEXT,
    po_issued_by INTEGER, po_issued_at INTEGER, po_date TEXT, expected_date TEXT,
    cancel_reason TEXT, canceled_by INTEGER, canceled_at INTEGER,
    notes TEXT,
    created_by INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    UNIQUE (company_id, number)
  );
  CREATE INDEX IF NOT EXISTS idx_purchases_company ON purchases(company_id, status);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_purchases_po ON purchases(company_id, po_number) WHERE po_number IS NOT NULL;
  CREATE TABLE IF NOT EXISTS purchase_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    purchase_id INTEGER NOT NULL REFERENCES purchases(id),
    item_id INTEGER,                            -- item do estoque (sem item: compra que não entra no estoque)
    description TEXT NOT NULL, unit TEXT NOT NULL DEFAULT 'un',
    qty_milli INTEGER NOT NULL,
    unit_cents INTEGER NOT NULL DEFAULT 0, total_cents INTEGER NOT NULL DEFAULT 0,
    received_milli INTEGER NOT NULL DEFAULT 0,
    position INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    removed_at INTEGER, removed_by INTEGER      -- retirado (não se apaga)
  );
  CREATE INDEX IF NOT EXISTS idx_purchase_items ON purchase_items(purchase_id);
  CREATE TABLE IF NOT EXISTS purchase_quotes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    purchase_id INTEGER NOT NULL REFERENCES purchases(id),
    supplier_id INTEGER, supplier_name TEXT NOT NULL, supplier_doc TEXT,
    prices TEXT NOT NULL DEFAULT '{}',          -- {purchase_item_id: unit_cents}
    total_cents INTEGER NOT NULL DEFAULT 0,
    delivery_days INTEGER, payment_terms TEXT, valid_until TEXT, notes TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL,
    removed_at INTEGER, removed_by INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_purchase_quotes ON purchase_quotes(purchase_id);
  CREATE TABLE IF NOT EXISTS purchase_receipts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    purchase_id INTEGER NOT NULL REFERENCES purchases(id),
    company_id INTEGER NOT NULL,
    date TEXT NOT NULL, location_id INTEGER,
    invoice_number TEXT, notes TEXT,
    total_cents INTEGER NOT NULL DEFAULT 0,
    fin_entry_id INTEGER,                       -- conta a pagar (opcional, em aberto)
    user_id INTEGER NOT NULL, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_purchase_receipts ON purchase_receipts(purchase_id);
  CREATE TABLE IF NOT EXISTS purchase_receipt_lines (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    receipt_id INTEGER NOT NULL REFERENCES purchase_receipts(id),
    purchase_item_id INTEGER NOT NULL REFERENCES purchase_items(id),
    qty_milli INTEGER NOT NULL, unit_cents INTEGER NOT NULL, total_cents INTEGER NOT NULL,
    movement_id INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_purchase_receipt_lines ON purchase_receipt_lines(receipt_id);
  CREATE TABLE IF NOT EXISTS purchase_files (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    purchase_id INTEGER NOT NULL REFERENCES purchases(id),
    quote_id INTEGER, receipt_id INTEGER,
    kind TEXT NOT NULL DEFAULT 'outro',         -- cotacao | nota | xml | outro
    file TEXT NOT NULL, name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL,
    user_id INTEGER, at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_purchase_files ON purchase_files(purchase_id);
  CREATE TABLE IF NOT EXISTS purchase_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    purchase_id INTEGER NOT NULL REFERENCES purchases(id),
    user_id INTEGER, body TEXT NOT NULL, at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_purchase_events ON purchase_events(purchase_id);`);
});
// Avaliação de fornecedores (063): nota por critério ao receber o pedido de compra ou ao concluir a OS.
migration('063_compras_avaliacao_fornecedores', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS supplier_ratings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    supplier_id INTEGER,                        -- fornecedor do cadastro (suppliers); sem cadastro, nome + CNPJ
    supplier_name TEXT, supplier_doc TEXT,
    source_type TEXT NOT NULL,                  -- compra | os
    source_id INTEGER NOT NULL,                 -- purchases.id | fleet_work_orders.id
    prazo INTEGER NOT NULL, qualidade INTEGER NOT NULL, preco INTEGER NOT NULL, atendimento INTEGER NOT NULL,  -- 1 a 5
    score_x100 INTEGER NOT NULL,                -- média dos 4 critérios × 100
    comment TEXT,
    user_id INTEGER NOT NULL, created_at INTEGER NOT NULL,
    voided_at INTEGER, voided_by INTEGER, void_reason TEXT   -- anulada (não apaga)
  );
  CREATE INDEX IF NOT EXISTS idx_supplier_ratings_company ON supplier_ratings(company_id, supplier_id);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_supplier_ratings_source ON supplier_ratings(company_id, source_type, source_id) WHERE voided_at IS NULL;`);
});

// SAL SUPPLY/STOCK (094): inventário com aprovação, divergências no recebimento, prazo de reposição do item e
// justificativa da escolha da cotação. Lógica em src/suprimentos.js (a migração fica aqui para rodar junto com a 049).
migration('094_suprimentos', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS stock_counts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    number INTEGER NOT NULL,                    -- INV-00001 (por empresa)
    location_id INTEGER NOT NULL REFERENCES stock_locations(id),
    category TEXT,                              -- só itens desta categoria (opcional)
    blind INTEGER NOT NULL DEFAULT 0,           -- contagem às cegas: quem conta não vê o saldo do sistema
    status TEXT NOT NULL DEFAULT 'contando',    -- contando | aguardando_aprovacao | aprovado | cancelado
    notes TEXT,
    rev INTEGER NOT NULL DEFAULT 1,             -- muda a cada alteração (a aprovação confere)
    gain_cents INTEGER NOT NULL DEFAULT 0, loss_cents INTEGER NOT NULL DEFAULT 0, -- sobras / faltas (custo médio)
    submitted_by INTEGER, submitted_at INTEGER,
    approved_by INTEGER, approved_at INTEGER,
    rejected_by INTEGER, rejected_at INTEGER, reject_reason TEXT,
    canceled_by INTEGER, canceled_at INTEGER, cancel_reason TEXT,
    created_by INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    UNIQUE (company_id, number)
  );
  CREATE INDEX IF NOT EXISTS idx_stock_counts_company ON stock_counts(company_id, status);
  CREATE TABLE IF NOT EXISTS stock_count_lines (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    count_id INTEGER NOT NULL REFERENCES stock_counts(id),
    item_id INTEGER NOT NULL REFERENCES stock_items(id),
    system_milli INTEGER NOT NULL DEFAULT 0,    -- saldo do sistema no local (na abertura; refeito ao enviar)
    counted_milli INTEGER,                      -- contagem física (NULL = não contado)
    avg_cost_cents INTEGER NOT NULL DEFAULT 0,  -- custo médio ao enviar
    note TEXT,
    counted_by INTEGER, counted_at INTEGER,
    movement_id INTEGER,                        -- ajuste lançado na aprovação
    UNIQUE (count_id, item_id)
  );
  CREATE INDEX IF NOT EXISTS idx_stock_count_lines ON stock_count_lines(count_id);
  CREATE TABLE IF NOT EXISTS purchase_divergences (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    purchase_id INTEGER NOT NULL REFERENCES purchases(id),
    receipt_id INTEGER,                         -- recebimento em que apareceu (opcional)
    purchase_item_id INTEGER,                   -- item do pedido (opcional)
    kind TEXT NOT NULL,                         -- falta | avaria | item_errado | preco | qualidade | atraso | outro
    qty_milli INTEGER, amount_cents INTEGER,
    description TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'aberta',      -- aberta | resolvida
    resolution TEXT, resolution_note TEXT, resolved_by INTEGER, resolved_at INTEGER,
    created_by INTEGER NOT NULL, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_purchase_div ON purchase_divergences(company_id, status);
  CREATE INDEX IF NOT EXISTS idx_purchase_div_p ON purchase_divergences(purchase_id);`);
  const has = (t, c) => d.prepare(`PRAGMA table_info(${t})`).all().some((x) => x.name === c);
  if (!has('stock_movements', 'count_id')) d.exec('ALTER TABLE stock_movements ADD COLUMN count_id INTEGER');
  if (!has('stock_items', 'lead_days')) d.exec('ALTER TABLE stock_items ADD COLUMN lead_days INTEGER'); // prazo de reposição (dias)
  if (!has('purchases', 'choice_reason')) d.exec('ALTER TABLE purchases ADD COLUMN choice_reason TEXT'); // por que esta cotação
});


export const CATEGORIES = { peca: 'Peça', pneu: 'Pneu', oleo: 'Óleo / fluido', acessorio: 'Acessório', limpeza: 'Material de limpeza', escritorio: 'Material de escritório', outro: 'Outro' };
export const UNITS = { un: 'unidade', par: 'par', jogo: 'jogo', L: 'litro', kg: 'quilo', m: 'metro', cx: 'caixa', pct: 'pacote' };
export const MOV_KINDS = { entrada: 'Entrada', saida: 'Saída', devolucao: 'Devolução ao estoque', ajuste: 'Ajuste de inventário', transferencia: 'Transferência' };
export const STATUS = {
  aberta: 'Requisição (em cotação)', aguardando_aprovacao: 'Aguardando aprovação', aprovada: 'Aprovada (emitir pedido)', pedido: 'Pedido de compra emitido',
  parcial: 'Recebido em parte', recebida: 'Recebida', encerrada: 'Encerrada com saldo', cancelada: 'Cancelada',
};
export const FILE_KINDS = { cotacao: 'Cotação / proposta', nota: 'Nota fiscal / recibo', xml: 'XML da NF-e', outro: 'Outro' };
const OPEN = ['aberta', 'aguardando_aprovacao', 'aprovada', 'pedido', 'parcial'];
const EDITABLE = ['aberta', 'aguardando_aprovacao'];
export const MAX_ITEMS = 100;
export const MAX_QUOTES = 10;
export const MAX_FILES = 40;
const MAX_FILE = 10 * 1024 * 1024;
const FILE_MIMES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'application/xml'];
const DIR = path.join(DATA_DIR, 'compras');

const now = () => Math.floor(Date.now() / 1000);
export const today = (t = now()) => new Date((t - 4 * 3600) * 1000).toISOString().slice(0, 10);
const fail = (code, msg, status = 400) => Object.assign(new ValidationError(code, msg), { status });
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const longTxt = (v, max = 3000) => { const s = String(v ?? '').trim(); return s ? s.slice(0, max) : null; };
const truthy = (v) => v === true || v === 1 || v === '1' || v === 'true' || v === 'on' || v === 'sim';
export const rqNumber = (n) => `RQ-${String(n).padStart(5, '0')}`;
export const pcNumber = (n) => (n ? `PC-${String(n).padStart(5, '0')}` : null);
const brl = (c) => (Number(c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const brDate = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
const qtyTxt = (m) => String(m / 1000).replace('.', ',');
const lineTotal = (qtyMilli, unitCents) => Math.round(qtyMilli * unitCents / 1000);

/** Valor em reais (1.234,56 / 1234.56 / número) → centavos. */
export function parseCents(v, label = 'Valor') {
  if (v === '' || v == null) return null;
  if (typeof v === 'number') { if (!Number.isFinite(v) || v < 0 || v >= 1e8) throw fail('VALOR_INVALIDO', `${label} inválido`); return Math.round(v * 100); }
  const s = String(v).replace(/[R$\s]/g, '');
  const n = s.includes(',') ? Number(s.replace(/\./g, '').replace(',', '.')) : /^\d{1,3}(\.\d{3})+$/.test(s) ? Number(s.replace(/\./g, '')) : Number(s);
  if (!Number.isFinite(n) || n < 0 || n >= 1e8) throw fail('VALOR_INVALIDO', `${label} inválido`);
  return Math.round(n * 100);
}
/** Quantidade (1 / 1,5 / 2.25) → milésimos. allowZero: estoque mínimo e contagem de inventário. */
export function parseQty(v, label = 'Quantidade', { allowZero = false, fallback = null } = {}) {
  if (v === '' || v == null) { if (fallback != null) return fallback; throw fail('QTD_INVALIDA', `${label}: informe a quantidade`); }
  const n = typeof v === 'number' ? v : Number(String(v).replace(/\s/g, '').replace(',', '.'));
  if (!Number.isFinite(n) || n < 0 || (!allowZero && n === 0) || n > 1_000_000) throw fail('QTD_INVALIDA', `${label} inválida`);
  return Math.round(n * 1000);
}
const dateOr = (v, label, fallback = null) => { if (v === '' || v == null) return fallback; const d = isoDate(v); if (!d) throw fail('DATA_INVALIDA', `${label}: data inválida`); return d; };

// ---------- quem pode ----------
function human(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Somente funcionários mexem em compras e estoque. O Lion não movimenta estoque nem aprova compras.');
  return actor.user;
}
const need = (actor, perm, msg) => { const u = human(actor); requirePerm(actor, perm, msg); return u; };
const stockViewer = (a) => need(a, 'estoque.ver', 'Sem permissão: ver o estoque');
const stockMover = (a) => need(a, 'estoque.movimentar', 'Sem permissão: cadastrar itens e movimentar o estoque');
const stockAdjuster = (a) => need(a, 'estoque.ajustar', 'Sem permissão: ajustar o inventário (só quem tem "Ajusta estoque")');
const requester = (a) => need(a, 'compras.solicitar', 'Sem permissão: abrir requisições de compra');
const buyer = (a) => need(a, 'compras.gerenciar', 'Sem permissão: cotar e emitir pedidos de compra');
const approver = (a) => need(a, 'compras.aprovar', 'Sem permissão: aprovar compras');
function purchaseViewer(a) {
  const u = human(a);
  if (!['compras.solicitar', 'compras.gerenciar', 'compras.aprovar', 'estoque.ver'].some((p) => can(a, p))) throw new PermissionError('Sem permissão: ver as compras');
  return u;
}
function receiver(a) {
  const u = human(a);
  if (!can(a, 'estoque.movimentar') && !can(a, 'compras.gerenciar')) throw new PermissionError('Sem permissão: receber compras (precisa de "Estoque" ou "Compras")');
  return u;
}
const who = (u) => ({ type: 'user', id: u.id });

// ========================================================================== ESTOQUE
const sc = (actor, cid) => scopeOf(actor, cid);
function locationOf(cid, id, { active = true, scope = null } = {}) {
  const l = db.prepare('SELECT * FROM stock_locations WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!l || !unitInScope(scope, l.unit_id)) throw fail('LOCAL_INVALIDO', 'Escolha um local de estoque', 404);
  if (active && l.archived_at) throw fail('LOCAL_INVALIDO', `O local "${l.name}" está desativado`);
  return l;
}
function itemOf(cid, id) {
  const i = db.prepare('SELECT * FROM stock_items WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!i) throw fail('ITEM_INVALIDO', 'Item de estoque não encontrado', 404);
  return i;
}
const balanceOf = (itemId, locId) => db.prepare('SELECT qty_milli FROM stock_balances WHERE item_id = ? AND location_id = ?').pluck().get(itemId, locId) ?? 0;
const totalOf = (itemId) => db.prepare('SELECT COALESCE(SUM(qty_milli), 0) FROM stock_balances WHERE item_id = ?').pluck().get(itemId);

// ---------- locais ----------
export function listLocations(cid, actor, { all = false } = {}) {
  stockViewer(actor);
  const uc = unitClause(sc(actor, cid), 'l.unit_id');
  return db.prepare(`SELECT l.*, un.name AS unit_name, (SELECT COUNT(*) FROM stock_balances b WHERE b.location_id = l.id AND b.qty_milli <> 0) AS items
    FROM stock_locations l LEFT JOIN units un ON un.id = l.unit_id AND un.company_id = l.company_id
    WHERE l.company_id = ? ${all ? '' : 'AND l.archived_at IS NULL'}${uc.sql} ORDER BY l.archived_at IS NOT NULL, l.name`).all(cid, ...uc.args);
}
function unitOrNull(cid, v) {
  if (v === '' || v == null) return null;
  const un = db.prepare('SELECT id FROM units WHERE id = ? AND company_id = ?').get(Number(v), cid);
  if (!un) throw fail('UNIDADE_INVALIDA', 'Unidade não encontrada');
  return un.id;
}
export function createLocation(cid, actor, b = {}) {
  const u = stockMover(actor);
  const name = txt(b.name, 100);
  if (!name) throw fail('SEM_NOME', 'Dê um nome ao local (ex.: Almoxarifado da matriz)');
  if (db.prepare('SELECT 1 FROM stock_locations WHERE company_id = ? AND name = ? AND archived_at IS NULL').get(cid, name)) throw fail('LOCAL_REPETIDO', 'Já existe um local com esse nome');
  const t = now();
  const unit = sc(actor, cid) ? recordUnitFor(cid, actor, b.unit_id, { creating: true, label: 'o local' }) : unitOrNull(cid, b.unit_id); // 072
  const id = Number(db.prepare('INSERT INTO stock_locations (company_id, name, unit_id, notes, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(cid, name, unit, longTxt(b.notes, 500), u.id, t, t).lastInsertRowid);
  audit(cid, who(u), 'estoque.local_criado', 'stock_location', id, { name });
  return locationOf(cid, id);
}
export function updateLocation(cid, actor, id, b = {}) {
  const u = stockMover(actor);
  const l = locationOf(cid, id, { active: false, scope: sc(actor, cid) });
  const set = {};
  if (b.name !== undefined) {
    const name = txt(b.name, 100); if (!name) throw fail('SEM_NOME', 'Dê um nome ao local');
    if (db.prepare('SELECT 1 FROM stock_locations WHERE company_id = ? AND name = ? AND archived_at IS NULL AND id <> ?').get(cid, name, l.id)) throw fail('LOCAL_REPETIDO', 'Já existe um local com esse nome');
    set.name = name;
  }
  if (b.unit_id !== undefined) set.unit_id = sc(actor, cid) ? recordUnitFor(cid, actor, b.unit_id, { label: 'o local' }) : unitOrNull(cid, b.unit_id);
  if (b.notes !== undefined) set.notes = longTxt(b.notes, 500);
  const keys = Object.keys(set);
  if (keys.length) db.prepare(`UPDATE stock_locations SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...Object.values(set), now(), l.id);
  audit(cid, who(u), 'estoque.local_editado', 'stock_location', l.id, { campos: keys });
  return locationOf(cid, l.id, { active: false });
}
/** Desativar (não apaga). Só sem saldo no local. Reativar: archived=false. */
export function archiveLocation(cid, actor, id, archived = true) {
  const u = stockMover(actor);
  const l = locationOf(cid, id, { active: false, scope: sc(actor, cid) });
  if (archived && db.prepare('SELECT 1 FROM stock_balances WHERE location_id = ? AND qty_milli <> 0').get(l.id)) throw fail('LOCAL_COM_SALDO', 'Este local ainda tem itens com saldo: transfira antes de desativar', 409);
  db.prepare('UPDATE stock_locations SET archived_at = ?, archived_by = ?, updated_at = ? WHERE id = ?').run(archived ? now() : null, archived ? u.id : null, now(), l.id);
  audit(cid, who(u), archived ? 'estoque.local_desativado' : 'estoque.local_reativado', 'stock_location', l.id, null);
  return locationOf(cid, l.id, { active: false });
}

// ---------- itens ----------
const ITEM_SELECT = `SELECT i.*, l.name AS location_name, COALESCE((SELECT SUM(b.qty_milli) FROM stock_balances b WHERE b.item_id = i.id), 0) AS qty_milli
  FROM stock_items i LEFT JOIN stock_locations l ON l.id = i.location_id`;
/** Restrito (072): qty_milli = saldo só dos locais das unidades dele; total_milli = de todos (o mínimo é da empresa). */
const visibleLocSql = (scope) => (scope.length ? `AND b.location_id IN (SELECT id FROM stock_locations WHERE unit_id IN (${scope.map((x) => Number(x)).join(',')}))` : 'AND 0');
const itemSelect = (scope) => (!scope ? ITEM_SELECT
  : `SELECT i.*, l.name AS location_name, COALESCE((SELECT SUM(b.qty_milli) FROM stock_balances b WHERE b.item_id = i.id ${visibleLocSql(scope)}), 0) AS qty_milli,
    COALESCE((SELECT SUM(b.qty_milli) FROM stock_balances b WHERE b.item_id = i.id), 0) AS total_milli
  FROM stock_items i LEFT JOIN stock_locations l ON l.id = i.location_id`);
const decorateItem = (i) => ({
  ...i, qty: i.qty_milli / 1000, min: i.min_milli / 1000, category_label: CATEGORIES[i.category] || i.category, unit_label: UNITS[i.unit] || i.unit,
  value_cents: lineTotal(Math.max(0, i.qty_milli), i.avg_cost_cents), below_min: !i.archived_at && i.min_milli > 0 && (i.total_milli ?? i.qty_milli) < i.min_milli,
});

export function listItems(cid, actor, { q = '', category = '', location_id = '', alerta = '', arquivados = '' } = {}) {
  stockViewer(actor);
  const scope = sc(actor, cid);
  const where = ['i.company_id = ?']; const args = [cid];
  if (!truthy(arquivados)) where.push('i.archived_at IS NULL');
  if (CATEGORIES[category]) { where.push('i.category = ?'); args.push(category); }
  if (location_id && scope) locationOf(cid, location_id, { active: false, scope });
  if (location_id) { where.push('EXISTS (SELECT 1 FROM stock_balances b WHERE b.item_id = i.id AND b.location_id = ? AND b.qty_milli <> 0)'); args.push(Number(location_id)); }
  const s = txt(q, 80);
  if (s) { const sa = contemSemAcento(['i.description'], s); where.push(`(i.code LIKE ? OR i.description LIKE ? OR ${sa.sql})`); args.push(`%${s}%`, `%${s}%`, ...sa.args); } // 220 (P-219d): sem acento
  const rows = comTeto(`${itemSelect(scope)} WHERE ${where.join(' AND ')} ORDER BY i.description`, args, 2000); // 219 (P-215a)
  let list = rows.map(decorateItem);
  if (truthy(alerta)) list = list.filter((i) => i.below_min);
  return levarTeto(rows, list);
}

function itemData(cid, b, cur = {}, scope = null) {
  const v = {};
  if (b.code !== undefined || !cur.id) { const c = txt(b.code, 40); if (!c) throw fail('SEM_CODIGO', 'Informe o código do item'); v.code = c.toUpperCase(); }
  if (b.description !== undefined || !cur.id) { const d = txt(b.description, 200); if (!d) throw fail('SEM_DESCRICAO', 'Descreva o item'); v.description = d; }
  if (b.unit !== undefined || !cur.id) v.unit = UNITS[b.unit] ? b.unit : (cur.unit || 'un');
  if (b.category !== undefined || !cur.id) { if (b.category && !CATEGORIES[b.category]) throw fail('CATEGORIA_INVALIDA', 'Categoria inválida'); v.category = b.category || cur.category || 'peca'; }
  if (b.min !== undefined || b.min_qty !== undefined) v.min_milli = parseQty(b.min ?? b.min_qty, 'Estoque mínimo', { allowZero: true, fallback: 0 });
  if (b.location_id !== undefined) v.location_id = b.location_id === '' || b.location_id == null ? null : locationOf(cid, b.location_id, { scope }).id;
  if (b.notes !== undefined) v.notes = longTxt(b.notes, 1000);
  if (b.lead_days !== undefined) { // 094: prazo de reposição (dias) para a sugestão de compra
    const n = b.lead_days === '' || b.lead_days == null ? null : Number(b.lead_days);
    if (n != null && (!Number.isInteger(n) || n < 0 || n > 365)) throw fail('PRAZO_INVALIDO', 'Prazo de reposição: de 0 a 365 dias');
    v.lead_days = n;
  }
  // 110: lote/validade/série opcionais por item (desligados = como sempre) e código de barras próprio (vazio = o código)
  for (const k of ['track_lot', 'track_expiry', 'track_serial']) if (b[k] !== undefined) v[k] = truthy(b[k]) ? 1 : 0;
  if ((v.track_serial ?? cur.track_serial) && !['un', 'par', 'jogo', 'cx', 'pct'].includes(v.unit || cur.unit)) throw fail('SERIE_UNIDADE', 'Número de série só para itens contados por unidade (un, par, jogo, caixa, pacote)');
  if (b.barcode !== undefined) {
    const bc = txt(b.barcode, 48);
    if (bc && !/^[\x20-\x7e]+$/.test(bc)) throw fail('CODIGO_BARRAS_INVALIDO', 'Código de barras: só letras sem acento, números e símbolos simples');
    if (bc && db.prepare('SELECT 1 FROM stock_items WHERE company_id = ? AND (barcode = ? OR (barcode IS NULL AND code = ?)) AND id <> ?').get(cid, bc, bc, cur.id || 0)) throw fail('CODIGO_BARRAS_REPETIDO', `Outro item já usa o código de barras ${bc}`);
    v.barcode = bc;
  }
  if (v.code && db.prepare('SELECT 1 FROM stock_items WHERE company_id = ? AND code = ? AND id <> ?').get(cid, v.code, cur.id || 0)) throw fail('CODIGO_REPETIDO', `Já existe um item com o código ${v.code}`);
  return v;
}
export function createItem(cid, actor, b = {}) {
  const u = stockMover(actor);
  const v = itemData(cid, b, {}, sc(actor, cid));
  const t = now();
  const id = Number(db.prepare(`INSERT INTO stock_items (company_id, code, description, unit, category, min_milli, location_id, notes, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(cid, v.code, v.description, v.unit, v.category, v.min_milli ?? 0, v.location_id ?? null, v.notes ?? null, u.id, t, t).lastInsertRowid);
  if (v.lead_days != null) db.prepare('UPDATE stock_items SET lead_days = ? WHERE id = ?').run(v.lead_days, id); // 094
  for (const k of ['track_lot', 'track_expiry', 'track_serial', 'barcode']) if (v[k] != null) db.prepare(`UPDATE stock_items SET ${k} = ? WHERE id = ?`).run(v[k], id); // 110
  audit(cid, who(u), 'estoque.item_criado', 'stock_item', id, { code: v.code });
  return itemDetail(cid, actor, id);
}
export function updateItem(cid, actor, id, b = {}) {
  const u = stockMover(actor);
  const cur = itemOf(cid, id);
  const v = itemData(cid, b, cur, sc(actor, cid));
  const keys = Object.keys(v);
  if (keys.length) db.prepare(`UPDATE stock_items SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...Object.values(v), now(), cur.id);
  audit(cid, who(u), 'estoque.item_editado', 'stock_item', cur.id, { campos: keys });
  return itemDetail(cid, actor, cur.id);
}
/** Arquivar (não apaga; o histórico continua). Só com saldo zero. */
export function archiveItem(cid, actor, id, archived = true) {
  const u = stockMover(actor);
  const cur = itemOf(cid, id);
  if (archived && db.prepare('SELECT 1 FROM stock_balances WHERE item_id = ? AND qty_milli <> 0').get(cur.id)) throw fail('ITEM_COM_SALDO', 'O item ainda tem saldo: dê saída ou ajuste o inventário antes de arquivar', 409);
  db.prepare('UPDATE stock_items SET archived_at = ?, archived_by = ?, updated_at = ? WHERE id = ?').run(archived ? now() : null, archived ? u.id : null, now(), cur.id);
  audit(cid, who(u), archived ? 'estoque.item_arquivado' : 'estoque.item_reativado', 'stock_item', cur.id, null);
  return itemDetail(cid, actor, cur.id);
}
export function itemDetail(cid, actor, id) {
  stockViewer(actor);
  const scope = sc(actor, cid);
  const cur = itemOf(cid, id);
  const i = decorateItem(db.prepare(`${itemSelect(scope)} WHERE i.id = ?`).get(cur.id));
  const ub = unitClause(scope, 'l.unit_id');
  const balances = db.prepare(`SELECT b.location_id, b.qty_milli, l.name AS location_name, l.archived_at FROM stock_balances b JOIN stock_locations l ON l.id = b.location_id
    WHERE b.item_id = ? AND (b.qty_milli <> 0 OR l.archived_at IS NULL)${ub.sql} ORDER BY l.name`).all(cur.id, ...ub.args).map((x) => ({ ...x, qty: x.qty_milli / 1000 }));
  const movements = listMovements(cid, actor, { item_id: cur.id, limit: 100 });
  return { ...i, balances, movements, can_move: can(actor, 'estoque.movimentar'), can_adjust: can(actor, 'estoque.ajustar') };
}

// ---------- movimentações ----------
function setBalance(itemId, locId, qty, t) {
  db.prepare(`INSERT INTO stock_balances (item_id, location_id, qty_milli, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(item_id, location_id) DO UPDATE SET qty_milli = excluded.qty_milli, updated_at = excluded.updated_at`).run(itemId, locId, qty, t);
}
/**
 * Núcleo: grava UMA movimentação de um item num local, atualiza saldo e custo médio.
 * qty com sinal. cost: custo unitário (só usado em entradas/devoluções que mudam o custo médio).
 * negative: { by, reason } quando uma pessoa autorizada permitiu saldo negativo.
 */
function move(cid, u, item, loc, kind, qty, { cost = null, affectsAvg = false, date, negative = null, locCostIn = null, ...extra } = {}) {
  const t = now();
  const before = balanceOf(item.id, loc.id);
  const after = before + qty;
  if (after < 0 && qty < 0 && !negative) {
    throw fail('SALDO_INSUFICIENTE', `Saldo insuficiente de ${item.code} em ${loc.name}: há ${qtyTxt(before)} ${item.unit}, saída de ${qtyTxt(-qty)}. Só quem tem "Ajusta estoque" pode autorizar saldo negativo, com motivo.`, 409);
  }
  const fresh = db.prepare('SELECT avg_cost_cents FROM stock_items WHERE id = ?').get(item.id);
  let avg = fresh.avg_cost_cents;
  // 110: custo médio por local (opção desligada por padrão; desligada = exatamente o cálculo de sempre)
  const lc = RT.locCostOn(cid) ? RT.locAvg(item.id, loc.id, avg) : null;
  let unit = lc ?? avg;
  if (affectsAvg && qty > 0) {
    unit = cost ?? unit;
    const totalBefore = totalOf(item.id);
    avg = totalBefore <= 0 ? unit : Math.round((totalBefore * avg + qty * unit) / (totalBefore + qty));
  }
  if (lc != null) {
    if (locCostIn != null && qty > 0) unit = locCostIn; // transferência: chega pelo custo da origem
    const weigh = qty > 0 && (affectsAvg || locCostIn != null);
    RT.setLocAvg(item.id, loc.id, weigh ? (before <= 0 ? unit : Math.round((before * lc + qty * unit) / (before + qty))) : lc, t);
  }
  setBalance(item.id, loc.id, after, t);
  db.prepare('UPDATE stock_items SET avg_cost_cents = ?, updated_at = ? WHERE id = ?').run(avg, t, item.id);
  const cols = {
    company_id: cid, item_id: item.id, location_id: loc.id, kind, qty_milli: qty, unit_cost_cents: unit, total_cents: lineTotal(qty, unit),
    balance_after_milli: after, avg_after_cents: avg, date: date || today(), user_id: u.id, created_at: t,
    negative_ok_by: after < 0 && negative ? negative.by : null, negative_reason: after < 0 && negative ? negative.reason : null,
    ...extra,
  };
  const keys = Object.keys(cols);
  return Number(db.prepare(`INSERT INTO stock_movements (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...Object.values(cols)).lastInsertRowid);
}
/** Autorização de saldo negativo: só quem tem estoque.ajustar e com motivo. */
function negativeAuth(actor, b) {
  if (!truthy(b.allow_negative)) return null;
  const u = stockAdjuster(actor);
  const reason = txt(b.negative_reason, 300);
  if (!reason) throw fail('SEM_MOTIVO', 'Diga por que o saldo pode ficar negativo (ex.: nota ainda não lançada)');
  return { by: u.id, reason };
}
function supplierOf(cid, b) {
  if (b.supplier_id != null && b.supplier_id !== '') {
    const s = db.prepare('SELECT id, name, cnpj FROM suppliers WHERE id = ? AND company_id = ?').get(Number(b.supplier_id), cid);
    if (!s) throw fail('FORNECEDOR_INVALIDO', 'Fornecedor não encontrado no cadastro');
    return { supplier_id: s.id, supplier_name: s.name, supplier_doc: s.cnpj };
  }
  const name = txt(b.supplier_name, 160);
  const raw = String(b.supplier_doc ?? '').replace(/\D/g, '');
  if (raw && !docOf(raw)) throw fail('DOC_INVALIDO', 'CNPJ/CPF do fornecedor inválido');
  return { supplier_id: null, supplier_name: name, supplier_doc: raw || null };
}
const movLocation = (cid, item, v, scope = null) => locationOf(cid, v || item.location_id || (() => { throw fail('LOCAL_INVALIDO', 'Escolha o local de estoque'); })(), { scope });

/** Entrada avulsa (compra sem pedido, doação, sobra). Recalcula o custo médio. */
export function entry(cid, actor, b = {}) {
  const u = stockMover(actor);
  const item = itemOf(cid, b.item_id);
  if (item.archived_at) throw fail('ITEM_ARQUIVADO', 'Item arquivado: reative antes de movimentar');
  const loc = movLocation(cid, item, b.location_id, sc(actor, cid));
  const qty = parseQty(b.qty);
  const cost = parseCents(b.unit_cost, 'Custo unitário');
  if (cost == null) throw fail('VALOR_INVALIDO', 'Informe o custo unitário da entrada');
  const sup = supplierOf(cid, b);
  const tr = RT.prepareIn(cid, item, qty, b, { required: true }); // 110: lote/validade/série (só item rastreado)
  const id = db.transaction(() => {
    const mid = move(cid, u, item, loc, 'entrada', qty, {
      cost, affectsAvg: true, date: dateOr(b.date, 'Data', today()), reason: longTxt(b.reason, 500), doc_ref: txt(b.doc_ref, 60), supplier_id: sup.supplier_id, supplier_name: sup.supplier_name, ...tr.extra,
    });
    if (tr.serials.length) RT.serialsIn(cid, item, loc.id, tr.serials, mid, now());
    return mid;
  })();
  audit(cid, who(u), 'estoque.entrada', 'stock_movement', id, { item_id: item.id, qty_milli: qty, unit_cost_cents: cost, ...(tr.extra.lot ? { lote: tr.extra.lot } : {}), ...(tr.serials.length ? { series: tr.serials.length } : {}) });
  return movementOf(cid, id);
}

function workOrderOf(cid, id, scope = null) {
  const w = db.prepare('SELECT id, number, status, vehicle_id, plate FROM fleet_work_orders WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!w || !vehicleInScope(cid, scope, w.vehicle_id)) throw fail('OS_INVALIDA', 'Ordem de serviço não encontrada', 404);
  return w;
}
const osCode = (n) => `OS-${String(n).padStart(5, '0')}`;

/**
 * Saída (consumo). Pode ir para uma OS de manutenção (o carro vem da OS; exige manutencao.editar e OS em
 * aberto) ou direto para um carro. A peça usada num carro entra na rentabilidade SÓ por aqui.
 */
export function exit(cid, actor, b = {}) {
  const u = stockMover(actor);
  const item = itemOf(cid, b.item_id);
  if (item.archived_at) throw fail('ITEM_ARQUIVADO', 'Item arquivado: reative antes de movimentar');
  const scope = sc(actor, cid);
  const loc = movLocation(cid, item, b.location_id, scope);
  const qty = parseQty(b.qty);
  const negative = negativeAuth(actor, b);
  let wo = null; let vehicle = null;
  if (b.work_order_id) {
    requirePerm(actor, 'manutencao.editar', 'Sem permissão: lançar peça numa ordem de serviço (precisa de "Manutenção (OS)")');
    wo = workOrderOf(cid, b.work_order_id, scope);
    if (!['aberta', 'orcamento', 'aprovada', 'em_execucao'].includes(wo.status)) throw fail('SITUACAO_INVALIDA', 'A OS já foi concluída ou cancelada: não recebe mais peças', 409);
    vehicle = { id: wo.vehicle_id, plate: wo.plate };
  } else if (b.vehicle_id) {
    const v = db.prepare('SELECT id, plate FROM fleet_vehicles WHERE id = ? AND company_id = ?').get(Number(b.vehicle_id), cid);
    if (!v || !vehicleInScope(cid, scope, v.id)) throw fail('VEICULO_INVALIDO', 'Veículo não encontrado na frota', 404);
    vehicle = v;
  }
  const reason = longTxt(b.reason, 500);
  if (!reason && !wo && !vehicle) throw fail('SEM_MOTIVO', 'Diga para onde vai (ex.: limpeza da loja, uso no escritório) ou escolha o veículo/OS');
  const date = dateOr(b.date, 'Data', today());
  const allowExpired = truthy(b.allow_expired) ? !!stockAdjuster(actor) : false; // 110: lote vencido só com "Ajusta estoque"
  const tr = RT.prepareOut(cid, item, loc, qty, b, { allowExpired });
  const id = db.transaction(() => {
    const mid = move(cid, u, item, loc, 'saida', -qty, { date, negative, reason, work_order_id: wo?.id ?? null, vehicle_id: vehicle?.id ?? null, plate: vehicle?.plate ?? null, ...tr.extra });
    if (tr.serials.length) RT.serialsOut(cid, item, tr.serials, mid, now(), { vehicle_id: vehicle?.id ?? null, plate: vehicle?.plate ?? null, work_order_id: wo?.id ?? null });
    if (wo) {
      const m = db.prepare('SELECT total_cents FROM stock_movements WHERE id = ?').get(mid);
      db.prepare('INSERT INTO fleet_work_order_events (work_order_id, user_id, body, at) VALUES (?, ?, ?, ?)')
        .run(wo.id, u.id, `📦 Peça do estoque: ${qtyTxt(qty)} ${item.unit} de ${item.code} — ${item.description} (custo médio ${brl(-m.total_cents)}; entra na rentabilidade do carro pela saída do estoque, fora do custo da oficina)`, now());
    }
    return mid;
  })();
  audit(cid, who(u), 'estoque.saida', 'stock_movement', id, { item_id: item.id, qty_milli: qty, work_order_id: wo?.id ?? null, vehicle_id: vehicle?.id ?? null, negativo: !!negative,
    ...(tr.extra.lot ? { lote: tr.extra.lot } : {}), ...(tr.serials.length ? { series: tr.serials } : {}), ...(tr.expired ? { lote_vencido_autorizado: true } : {}) });
  return movementOf(cid, id);
}

/** Devolução ao estoque de uma saída (peça não usada / lançada errado), ao mesmo custo; desconta do carro. */
export function giveBack(cid, actor, b = {}) {
  const u = stockMover(actor);
  const scope = sc(actor, cid);
  const orig = db.prepare("SELECT * FROM stock_movements WHERE id = ? AND company_id = ? AND kind = 'saida'").get(Number(b.movement_id), cid);
  if (!orig || (scope && !unitInScope(scope, db.prepare('SELECT unit_id FROM stock_locations WHERE id = ?').pluck().get(orig.location_id)))) throw fail('MOVIMENTO_INVALIDO', 'Escolha a saída que está sendo devolvida', 404);
  const returned = db.prepare("SELECT COALESCE(SUM(qty_milli), 0) FROM stock_movements WHERE reverses_id = ? AND kind = 'devolucao'").pluck().get(orig.id);
  const left = -orig.qty_milli - returned;
  const qty = b.qty === undefined || b.qty === '' ? left : parseQty(b.qty);
  if (qty <= 0 || qty > left) throw fail('QTD_INVALIDA', `Dá para devolver no máximo ${qtyTxt(left)}`);
  const reason = txt(b.reason, 300);
  if (!reason) throw fail('SEM_MOTIVO', 'Diga o motivo da devolução');
  const item = itemOf(cid, orig.item_id);
  const loc = locationOf(cid, b.location_id || orig.location_id, { scope });
  const tr = RT.prepareGiveBack(cid, item, orig, qty, b); // 110: o lote da saída; as séries que voltam
  const id = db.transaction(() => {
    const mid = move(cid, u, item, loc, 'devolucao', qty, { cost: orig.unit_cost_cents, affectsAvg: true, date: dateOr(b.date, 'Data', today()), reason, reverses_id: orig.id,
      work_order_id: orig.work_order_id, vehicle_id: orig.vehicle_id, plate: orig.plate, ...tr.extra });
    if (tr.serials.length) RT.serialsIn(cid, item, loc.id, tr.serials, mid, now());
    if (orig.work_order_id) {
      db.prepare('INSERT INTO fleet_work_order_events (work_order_id, user_id, body, at) VALUES (?, ?, ?, ?)')
        .run(orig.work_order_id, u.id, `📦 Peça devolvida ao estoque: ${qtyTxt(qty)} ${item.unit} de ${item.code} · ${reason}`, now());
    }
    return mid;
  })();
  audit(cid, who(u), 'estoque.devolucao', 'stock_movement', id, { reverses_id: orig.id, qty_milli: qty });
  return movementOf(cid, id);
}

/**
 * Ajuste de inventário (só pessoa com estoque.ajustar, com motivo). Informe a contagem (counted) ou a diferença
 * (delta, com sinal). Usa o custo médio; se o item ainda não tem custo, pode informar unit_cost para a sobra.
 */
export function adjust(cid, actor, b = {}) {
  const u = stockAdjuster(actor);
  const item = itemOf(cid, b.item_id);
  const loc = movLocation(cid, item, b.location_id, sc(actor, cid));
  const reason = txt(b.reason, 300);
  if (!reason) throw fail('SEM_MOTIVO', 'Diga o motivo do ajuste (ex.: contagem de inventário, avaria, perda)');
  const before = balanceOf(item.id, loc.id);
  let delta;
  if (b.counted !== undefined && b.counted !== '') delta = parseQty(b.counted, 'Contagem', { allowZero: true }) - before;
  else {
    const n = Number(String(b.delta ?? '').replace(/\s/g, '').replace(',', '.'));
    if (!Number.isFinite(n) || n === 0 || Math.abs(n) > 1_000_000) throw fail('QTD_INVALIDA', 'Informe a contagem ou a diferença do ajuste');
    delta = Math.round(n * 1000);
  }
  if (delta === 0) throw fail('SEM_DIFERENCA', 'A contagem é igual ao saldo: nada a ajustar');
  if (before + delta < 0) throw fail('SALDO_INSUFICIENTE', 'O ajuste deixaria o saldo negativo: informe a contagem real (zero ou mais)', 409);
  const cost = parseCents(b.unit_cost, 'Custo unitário');
  const affectsAvg = delta > 0 && item.avg_cost_cents === 0 && cost != null;
  // 110: item rastreado — lote/séries opcionais no ajuste (sem informar, mexe no saldo "sem lote"/"sem série")
  const tr = !RT.isTracked(item) ? { extra: {}, serials: [] } : delta > 0 ? RT.prepareIn(cid, item, delta, b)
    : (b.lot || (b.serials && String(b.serials).trim()) ? RT.prepareOut(cid, item, loc, -delta, b, { allowExpired: true }) : { extra: {}, serials: [] });
  const id = db.transaction(() => {
    const mid = move(cid, u, item, loc, 'ajuste', delta, { cost, affectsAvg, date: dateOr(b.date, 'Data', today()), reason, ...tr.extra });
    if (tr.serials.length && delta > 0) RT.serialsIn(cid, item, loc.id, tr.serials, mid, now());
    if (tr.serials.length && delta < 0) RT.serialsOut(cid, item, tr.serials, mid, now(), { status: 'baixado' });
    return mid;
  })();
  audit(cid, who(u), 'estoque.ajuste', 'stock_movement', id, { item_id: item.id, antes_milli: before, delta_milli: delta, reason });
  return movementOf(cid, id);
}

/** Transferência entre locais: sai de um e entra no outro, ao custo médio (não muda o custo). */
export function transfer(cid, actor, b = {}) {
  const u = stockMover(actor);
  const item = itemOf(cid, b.item_id);
  if (item.archived_at) throw fail('ITEM_ARQUIVADO', 'Item arquivado: reative antes de movimentar');
  const from = locationOf(cid, b.from_location_id, { scope: sc(actor, cid) });
  const to = locationOf(cid, b.to_location_id, { scope: sc(actor, cid) });
  if (from.id === to.id) throw fail('LOCAL_INVALIDO', 'Escolha locais diferentes');
  const qty = parseQty(b.qty);
  const negative = negativeAuth(actor, b);
  const group = crypto.randomBytes(8).toString('hex');
  const date = dateOr(b.date, 'Data', today());
  const reason = longTxt(b.reason, 500);
  const allowExpired = truthy(b.allow_expired) ? !!stockAdjuster(actor) : false; // 110
  const tr = RT.prepareOut(cid, item, from, qty, b, { allowExpired });
  const ids = db.transaction(() => {
    const out = move(cid, u, item, from, 'transferencia', -qty, { date, negative, reason: reason || `Para ${to.name}`, transfer_group: group, ...tr.extra });
    const outUnit = db.prepare('SELECT unit_cost_cents FROM stock_movements WHERE id = ?').pluck().get(out);
    const inn = move(cid, u, item, to, 'transferencia', qty, { date, reason: reason || `De ${from.name}`, transfer_group: group, locCostIn: outUnit, ...tr.extra });
    if (tr.serials.length) RT.serialsOut(cid, item, tr.serials, inn, now(), { toLocationId: to.id });
    return [out, inn];
  })();
  audit(cid, who(u), 'estoque.transferencia', 'stock_movement', ids[0], { item_id: item.id, qty_milli: qty, de: from.id, para: to.id });
  return { out: movementOf(cid, ids[0]), in: movementOf(cid, ids[1]) };
}

const MOV_SELECT = `SELECT m.*, i.code, i.description, i.unit, l.name AS location_name, us.name AS user_name, un.name AS negative_ok_name,
    w.number AS wo_number, p.po_number
  FROM stock_movements m JOIN stock_items i ON i.id = m.item_id JOIN stock_locations l ON l.id = m.location_id
  LEFT JOIN users us ON us.id = m.user_id LEFT JOIN users un ON un.id = m.negative_ok_by
  LEFT JOIN fleet_work_orders w ON w.id = m.work_order_id LEFT JOIN purchases p ON p.id = m.purchase_id`;
const decorateMov = (m) => ({
  ...m, qty: m.qty_milli / 1000, kind_label: MOV_KINDS[m.kind] || m.kind, wo_code: m.wo_number ? osCode(m.wo_number) : null, po_code: pcNumber(m.po_number),
  returned_milli: m.kind === 'saida' ? pq("SELECT COALESCE(SUM(qty_milli), 0) FROM stock_movements WHERE reverses_id = ? AND kind = 'devolucao'", true).get(m.id) : 0, // 225 (P-219e): preparada uma vez; entra pelo índice idx225_stock_mov_reverses
});
function movementOf(cid, id) { return decorateMov(db.prepare(`${MOV_SELECT} WHERE m.id = ? AND m.company_id = ?`).get(id, cid)); }

export function listMovements(cid, actor, { item_id = '', kind = '', from = '', to = '', work_order_id = '', vehicle_id = '', location_id = '', limit = 500 } = {}) {
  stockViewer(actor);
  const where = ['m.company_id = ?']; const args = [cid];
  const uc = unitClause(sc(actor, cid), 'l.unit_id');
  if (uc.sql) { where.push(uc.sql.replace(/^ AND /, '')); args.push(...uc.args); }
  if (item_id) { where.push('m.item_id = ?'); args.push(Number(item_id)); }
  if (MOV_KINDS[kind]) { where.push('m.kind = ?'); args.push(kind); }
  if (location_id) { where.push('m.location_id = ?'); args.push(Number(location_id)); }
  if (work_order_id) { where.push('m.work_order_id = ?'); args.push(Number(work_order_id)); }
  if (vehicle_id) { where.push('m.vehicle_id = ?'); args.push(Number(vehicle_id)); }
  const f = isoDate(from); const t = isoDate(to);
  if (f) { where.push('m.date >= ?'); args.push(f); }
  if (t) { where.push('m.date <= ?'); args.push(t); }
  const rows = comTeto(`${MOV_SELECT} WHERE ${where.join(' AND ')} ORDER BY m.id DESC`, args, Math.min(2000, Math.max(1, Math.floor(Number(limit)) || 500))); // 219 (P-215a)
  return levarTeto(rows, rows.map(decorateMov));
}

/** Itens abaixo do mínimo (sem checar permissão: uso interno do painel e do resumo). */
export function lowStock(cid) {
  // 225 (P-219e): a consulta "tem compra em aberto?" é preparada uma vez (antes: uma por item abaixo do mínimo) e entra pelo
  // índice idx225_purchase_items_item — sem ele o banco lia todos os itens de compra da empresa para cada item do estoque.
  const emCompra = db.prepare(`SELECT 1 FROM purchase_items pi JOIN purchases p ON p.id = pi.purchase_id WHERE pi.item_id = ? AND pi.removed_at IS NULL
      AND p.company_id = ? AND p.status IN (${OPEN.map(() => '?').join(',')})`);
  return db.prepare(`${ITEM_SELECT} WHERE i.company_id = ? AND i.archived_at IS NULL AND i.min_milli > 0`).all(cid).map(decorateItem).filter((i) => i.below_min)
    .map((i) => ({ ...i, open_purchase: !!emCompra.get(i.id, cid, ...OPEN) }));
}
export function alerts(cid, actor) { stockViewer(actor); return lowStock(cid); }

// ---------- peças do estoque numa OS (M09) ----------
export function workOrderParts(cid, actor, woId) {
  human(actor);
  if (!can(actor, 'manutencao.ver') && !can(actor, 'estoque.ver')) throw new PermissionError('Sem permissão: ver as peças da OS');
  const w = workOrderOf(cid, woId, sc(actor, cid));
  const list = db.prepare(`${MOV_SELECT} WHERE m.company_id = ? AND m.work_order_id = ? AND m.kind IN ('saida','devolucao') ORDER BY m.id`).all(cid, w.id).map(decorateMov);
  const total = -list.reduce((s, m) => s + m.total_cents, 0);
  return {
    work_order_id: w.id, status: w.status, list, total_cents: total,
    can_use: ['aberta', 'orcamento', 'aprovada', 'em_execucao'].includes(w.status) && can(actor, 'estoque.movimentar') && can(actor, 'manutencao.editar'),
    items: can(actor, 'estoque.ver') ? listItems(cid, actor, {}).filter((i) => i.qty_milli > 0).map((i) => ({ id: i.id, code: i.code, description: i.description, unit: i.unit, qty: i.qty, avg_cost_cents: i.avg_cost_cents, location_id: i.location_id })) : [],
    locations: can(actor, 'estoque.ver') ? listLocations(cid, actor) : [],
  };
}

// ========================================================================== COMPRAS
function log(pid, userId, body) { db.prepare('INSERT INTO purchase_events (purchase_id, user_id, body, at) VALUES (?, ?, ?, ?)').run(pid, userId || null, body, now()); }
/** Unidade da requisição: a dela ou a do local de entrega (072). */
const PURCHASE_UNIT_SQL = 'COALESCE(p.unit_id, l.unit_id)';
const purchaseUnitId = (p) => p?.unit_id ?? (p?.location_id ? db.prepare('SELECT unit_id FROM stock_locations WHERE id = ?').pluck().get(p.location_id) ?? null : null);
function purchaseOf(cid, id, scope = null) {
  const p = db.prepare('SELECT * FROM purchases WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!p || (scope && !unitInScope(scope, purchaseUnitId(p)))) throw fail('NAO_ENCONTRADO', 'Requisição de compra não encontrada', 404);
  return p;
}
function needStatus(p, list, msg) { if (!list.includes(p.status)) throw fail('SITUACAO_INVALIDA', msg || `Não é possível nesta situação (${STATUS[p.status]})`, 409); }
const activeLines = (pid) => db.prepare('SELECT * FROM purchase_items WHERE purchase_id = ? AND removed_at IS NULL ORDER BY position, id').all(pid);
const bump = (pid, extra = {}) => {
  const total = db.prepare('SELECT COALESCE(SUM(total_cents), 0) FROM purchase_items WHERE purchase_id = ? AND removed_at IS NULL').pluck().get(pid);
  const keys = Object.keys(extra);
  db.prepare(`UPDATE purchases SET total_cents = ?, rev = rev + 1, updated_at = ?${keys.map((k) => `, ${k} = ?`).join('')} WHERE id = ?`).run(total, now(), ...Object.values(extra), pid);
  return total;
};

const P_SELECT = `SELECT p.*, uc.name AS created_by_name, ua.name AS approved_by_name, l.name AS location_name,
    (SELECT COUNT(*) FROM purchase_quotes q WHERE q.purchase_id = p.id AND q.removed_at IS NULL) AS quotes,
    (SELECT COUNT(*) FROM purchase_files f WHERE f.purchase_id = p.id) AS files
  FROM purchases p LEFT JOIN users uc ON uc.id = p.created_by LEFT JOIN users ua ON ua.id = p.approved_by LEFT JOIN stock_locations l ON l.id = p.location_id`;
const decorateP = (p) => ({ ...p, code: rqNumber(p.number), po_code: pcNumber(p.po_number), status_label: STATUS[p.status] || p.status, open: OPEN.includes(p.status) });

export function listPurchases(cid, actor, { status = 'abertas', q = '' } = {}) {
  purchaseViewer(actor);
  const where = ['p.company_id = ?']; const args = [cid];
  const uc = unitClause(sc(actor, cid), PURCHASE_UNIT_SQL);
  if (uc.sql) { where.push(uc.sql.replace(/^ AND /, '')); args.push(...uc.args); }
  if (status === 'abertas') { where.push(`p.status IN (${OPEN.map(() => '?').join(',')})`); args.push(...OPEN); }
  else if (STATUS[status]) { where.push('p.status = ?'); args.push(status); }
  const s = txt(q, 80);
  if (s) {
    const n = Number(String(s).replace(/\D/g, ''));
    const sa = contemSemAcento(['p.title', 'p.supplier_name'], s); // 220 (P-219d): sem acento
    where.push(`(p.title LIKE ? OR p.supplier_name LIKE ? OR p.number = ? OR p.po_number = ? OR ${sa.sql})`);
    args.push(`%${s}%`, `%${s}%`, n || -1, n || -1, ...sa.args);
  }
  const rows219 = comTeto(`${P_SELECT} WHERE ${where.join(' AND ')}
    ORDER BY CASE p.status WHEN 'aguardando_aprovacao' THEN 0 WHEN 'aprovada' THEN 1 WHEN 'pedido' THEN 2 WHEN 'parcial' THEN 3 WHEN 'aberta' THEN 4 ELSE 5 END, p.number DESC`, args, 500); // 219 (P-215a)
  return levarTeto(rows219, rows219.map(decorateP));
}

export function purchaseDetail(cid, actor, id) {
  purchaseViewer(actor);
  const p0 = purchaseOf(cid, id, sc(actor, cid));
  const p = decorateP(db.prepare(`${P_SELECT} WHERE p.id = ?`).get(p0.id));
  // 115: o item do estoque diz se controla lote/validade/série (a tela de recebimento pede esses campos)
  const trackOf = (itemId) => (itemId ? db.prepare('SELECT track_lot, track_expiry, track_serial FROM stock_items WHERE id = ? AND company_id = ?').get(itemId, cid) : null);
  const items = activeLines(p.id).map((i) => {
    const t = RT.tracking(trackOf(i.item_id));
    return { ...i, qty: i.qty_milli / 1000, received: i.received_milli / 1000, pending: (i.qty_milli - i.received_milli) / 1000, track_lot: t.lot, track_expiry: t.expiry, track_serial: t.serial };
  });
  const quotes = db.prepare('SELECT q.*, u.name AS created_by_name FROM purchase_quotes q LEFT JOIN users u ON u.id = q.created_by WHERE q.purchase_id = ? AND q.removed_at IS NULL ORDER BY q.total_cents, q.id')
    .all(p.id).map((q) => ({ ...q, prices: JSON.parse(q.prices || '{}'), chosen: q.id === p.quote_id }));
  const receipts = db.prepare(`SELECT r.*, u.name AS user_name, l.name AS location_name, f.status AS fin_status, f.amount_cents AS fin_amount_cents, f.due_date AS fin_due_date
    FROM purchase_receipts r LEFT JOIN users u ON u.id = r.user_id LEFT JOIN stock_locations l ON l.id = r.location_id LEFT JOIN fin_entries f ON f.id = r.fin_entry_id AND f.company_id = r.company_id
    WHERE r.purchase_id = ? ORDER BY r.id`).all(p.id).map((r) => ({ ...r, lines: db.prepare(`SELECT rl.*, pi.description, m.lot, m.expiry FROM purchase_receipt_lines rl JOIN purchase_items pi ON pi.id = rl.purchase_item_id
      LEFT JOIN stock_movements m ON m.id = rl.movement_id WHERE rl.receipt_id = ?`).all(r.id) })); // 115: lote/validade que entrou
  const files = db.prepare(`SELECT f.id, f.kind, f.name, f.mime, f.size, f.at, f.quote_id, f.receipt_id, u.name AS user_name FROM purchase_files f
    LEFT JOIN users u ON u.id = f.user_id WHERE f.purchase_id = ? ORDER BY f.at, f.id`).all(p.id).map((f) => ({ ...f, kind_label: FILE_KINDS[f.kind] || f.kind }));
  const history = db.prepare(`SELECT e.body, e.at, u.name AS user_name FROM purchase_events e LEFT JOIN users u ON u.id = e.user_id WHERE e.purchase_id = ? ORDER BY e.at, e.id`).all(p.id);
  const unitId = purchaseUnitId(p);
  return {
    ...p, items, quotes, receipts, files, history,
    unit_effective_id: unitId, unit_name: unitId ? db.prepare('SELECT name FROM units WHERE id = ?').pluck().get(unitId) ?? null : null,
    can_edit: can(actor, 'compras.gerenciar') || (can(actor, 'compras.solicitar') && p.created_by === actor.user.id && p.status === 'aberta'),
    can_buy: can(actor, 'compras.gerenciar'), can_approve: can(actor, 'compras.aprovar'), can_receive: can(actor, 'estoque.movimentar') || can(actor, 'compras.gerenciar'),
    can_fin: can(actor, 'financeiro.editar'),
    rating: activeRating(cid, 'compra', p.id), ratings: ratingsOf(cid, 'compra', p.id),
    can_rate: RATABLE_PURCHASE.includes(p.status) && receipts.length > 0 && !!(p.supplier_id || p.supplier_name) && (can(actor, 'estoque.movimentar') || can(actor, 'compras.gerenciar')),
    supplier_rating: p.supplier_id ? supplierSummary(cid, p.supplier_id) : null,
  };
}

/** Quem pode mexer na requisição: comprador sempre (enquanto editável); quem pediu, só a própria e só aberta. */
function editorOf(cid, actor, p) {
  const u = human(actor);
  if (can(actor, 'compras.gerenciar')) return u;
  if (can(actor, 'compras.solicitar') && p.created_by === u.id && p.status === 'aberta') return u;
  throw new PermissionError('Sem permissão: só quem abriu a requisição (enquanto aberta) ou o comprador alteram');
}

function cleanLines(cid, items) {
  if (!Array.isArray(items) || !items.length) throw fail('SEM_ITENS', 'Inclua ao menos um item na requisição');
  if (items.length > MAX_ITEMS) throw fail('MUITOS_ITENS', `Limite de ${MAX_ITEMS} itens por requisição`);
  return items.map((it, i) => {
    let item = null;
    if (it.item_id) { item = itemOf(cid, it.item_id); if (item.archived_at) throw fail('ITEM_ARQUIVADO', `Item ${i + 1}: ${item.code} está arquivado`); }
    const description = txt(it.description, 200) || (item ? `${item.code} — ${item.description}` : null);
    if (!description) throw fail('ITEM_INVALIDO', `Item ${i + 1}: escolha o item do estoque ou descreva o que comprar`);
    const qty = parseQty(it.qty, `Item ${i + 1}: quantidade`);
    const unit = parseCents(it.unit ?? it.unit_value, `Item ${i + 1}: valor unitário`) ?? 0;
    return { item_id: item?.id ?? null, description, unit: item?.unit || (UNITS[it.unit_measure] ? it.unit_measure : 'un'), qty_milli: qty, unit_cents: unit, total_cents: lineTotal(qty, unit), position: i };
  });
}
function insertLines(pid, lines, u, t) {
  const ins = db.prepare('INSERT INTO purchase_items (purchase_id, item_id, description, unit, qty_milli, unit_cents, total_cents, position, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  for (const l of lines) ins.run(pid, l.item_id, l.description, l.unit, l.qty_milli, l.unit_cents, l.total_cents, l.position, t);
}

/** Abrir requisição (compras.solicitar). Itens do estoque ou livres; valor estimado opcional. */
export function createPurchase(cid, actor, b = {}) {
  const u = requester(actor);
  const title = txt(b.title, 200);
  if (!title) throw fail('SEM_DESCRICAO', 'Diga o que precisa comprar e por quê');
  const lines = cleanLines(cid, b.items);
  const scope = sc(actor, cid);
  const locRow = b.location_id ? locationOf(cid, b.location_id, { scope }) : null;
  const loc = locRow ? locRow.id : null;
  const needed = dateOr(b.needed_by, 'Preciso até');
  // unidade (072): a escolhida; sem ela, a do local de entrega. Restrito: só as suas (com uma só, ela é usada).
  const unit = recordUnitFor(cid, actor, b.unit_id, { creating: true, inherit: locRow?.unit_id ?? null, label: 'a requisição' });
  const t = now();
  const id = db.transaction(() => {
    const number = (db.prepare('SELECT MAX(number) FROM purchases WHERE company_id = ?').pluck().get(cid) || 0) + 1;
    const pid = Number(db.prepare(`INSERT INTO purchases (company_id, number, status, title, needed_by, location_id, notes, created_by, created_at, updated_at)
      VALUES (?, ?, 'aberta', ?, ?, ?, ?, ?, ?, ?)`).run(cid, number, title, needed, loc, longTxt(b.notes, 2000), u.id, t, t).lastInsertRowid);
    insertLines(pid, lines, u, t);
    if (unit != null) db.prepare('UPDATE purchases SET unit_id = ? WHERE id = ?').run(unit, pid);
    bump(pid);
    log(pid, u.id, `${rqNumber(number)} aberta: ${title} (${lines.length} item(ns))`);
    audit(cid, who(u), 'compras.requisicao', 'purchase', pid, { itens: lines.length });
    return pid;
  })();
  return purchaseDetail(cid, actor, id);
}

export function updatePurchase(cid, actor, id, b = {}) {
  const p = purchaseOf(cid, id, sc(actor, cid));
  const u = editorOf(cid, actor, p);
  needStatus(p, EDITABLE, 'Depois de aprovada, a requisição não muda (cancele e abra outra)');
  const set = {};
  if (b.title !== undefined) { const v = txt(b.title, 200); if (!v) throw fail('SEM_DESCRICAO', 'Diga o que precisa comprar'); set.title = v; }
  if (b.needed_by !== undefined) set.needed_by = dateOr(b.needed_by, 'Preciso até');
  if (b.location_id !== undefined) set.location_id = b.location_id ? locationOf(cid, b.location_id, { scope: sc(actor, cid) }).id : null;
  if (b.unit_id !== undefined) { const unit = recordUnitFor(cid, actor, b.unit_id, { label: 'a requisição' }); if (unit !== undefined && unit !== (p.unit_id ?? null)) set.unit_id = unit; }
  if (b.notes !== undefined) set.notes = longTxt(b.notes, 2000);
  if (b.supplier_id !== undefined || b.supplier_name !== undefined || b.supplier_doc !== undefined) {
    if (!can(actor, 'compras.gerenciar')) throw new PermissionError('Só o comprador escolhe o fornecedor');
    Object.assign(set, supplierOf(cid, b), { quote_id: null });
  }
  if (!Object.keys(set).length) return purchaseDetail(cid, actor, p.id);
  bump(p.id, set);
  log(p.id, u.id, `Requisição alterada (${Object.keys(set).filter((k) => k !== 'quote_id').join(', ')})`);
  audit(cid, who(u), 'compras.requisicao_editada', 'purchase', p.id, { campos: Object.keys(set) });
  return purchaseDetail(cid, actor, p.id);
}

/** Itens: a lista enviada passa a valer (os que saíram ficam marcados como retirados). Desfaz a escolha da cotação. */
export function setLines(cid, actor, id, items) {
  const p = purchaseOf(cid, id, sc(actor, cid));
  const u = editorOf(cid, actor, p);
  needStatus(p, EDITABLE, 'Depois de aprovada, a requisição não muda (cancele e abra outra)');
  const lines = cleanLines(cid, items);
  const t = now();
  const total = db.transaction(() => {
    db.prepare('UPDATE purchase_items SET removed_at = ?, removed_by = ? WHERE purchase_id = ? AND removed_at IS NULL').run(t, u.id, p.id);
    insertLines(p.id, lines, u, t);
    const tot = bump(p.id, { quote_id: null });
    log(p.id, u.id, `Itens atualizados: ${lines.length} item(ns), total ${brl(tot)}${p.quote_id ? ' · a cotação escolhida foi desmarcada (os itens mudaram)' : ''}`);
    return tot;
  })();
  audit(cid, who(u), 'compras.itens', 'purchase', p.id, { itens: lines.length, total_cents: total });
  return purchaseDetail(cid, actor, p.id);
}

/** Cotação de um fornecedor: preço unitário por item da requisição (prices: {purchase_item_id: valor}). */
export function addQuote(cid, actor, id, b = {}) {
  const u = buyer(actor);
  const p = purchaseOf(cid, id, sc(actor, cid));
  needStatus(p, EDITABLE, 'Só se cota enquanto a requisição não foi aprovada');
  if (db.prepare('SELECT COUNT(*) FROM purchase_quotes WHERE purchase_id = ? AND removed_at IS NULL').pluck().get(p.id) >= MAX_QUOTES) throw fail('MUITAS_COTACOES', `Limite de ${MAX_QUOTES} cotações`);
  const sup = supplierOf(cid, b);
  if (!sup.supplier_name) throw fail('SEM_FORNECEDOR', 'Escolha o fornecedor ou informe o nome');
  const lines = activeLines(p.id);
  const raw = b.prices && typeof b.prices === 'object' ? b.prices : {};
  const prices = {};
  let total = 0;
  for (const l of lines) {
    const v = parseCents(raw[l.id] ?? raw[String(l.id)], `Preço de "${l.description}"`);
    if (v == null) throw fail('SEM_PRECO', `Informe o preço unitário de "${l.description}"`);
    prices[l.id] = v; total += lineTotal(l.qty_milli, v);
  }
  if (b.total !== undefined && b.total !== '' && !lines.length) total = parseCents(b.total, 'Total') || 0;
  const days = b.delivery_days === '' || b.delivery_days == null ? null : Math.max(0, Math.min(365, Math.round(Number(b.delivery_days)) || 0));
  const t = now();
  const qid = Number(db.prepare(`INSERT INTO purchase_quotes (purchase_id, supplier_id, supplier_name, supplier_doc, prices, total_cents, delivery_days, payment_terms, valid_until, notes, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(p.id, sup.supplier_id, sup.supplier_name, sup.supplier_doc, JSON.stringify(prices), total, days, txt(b.payment_terms, 120),
    dateOr(b.valid_until, 'Validade'), longTxt(b.notes, 1000), u.id, t).lastInsertRowid);
  bump(p.id);
  log(p.id, u.id, `Cotação de ${sup.supplier_name}: ${brl(total)}${days != null ? ` · entrega em ${days} dia(s)` : ''}`);
  audit(cid, who(u), 'compras.cotacao', 'purchase', p.id, { quote_id: qid, total_cents: total });
  return purchaseDetail(cid, actor, p.id);
}
export function removeQuote(cid, actor, id, qid, b = {}) {
  const u = buyer(actor);
  const p = purchaseOf(cid, id, sc(actor, cid));
  needStatus(p, EDITABLE, 'Depois de aprovada, as cotações ficam como estão');
  const q = db.prepare('SELECT * FROM purchase_quotes WHERE id = ? AND purchase_id = ? AND removed_at IS NULL').get(Number(qid), p.id);
  if (!q) throw fail('NAO_ENCONTRADO', 'Cotação não encontrada', 404);
  db.prepare('UPDATE purchase_quotes SET removed_at = ?, removed_by = ? WHERE id = ?').run(now(), u.id, q.id);
  bump(p.id, p.quote_id === q.id ? { quote_id: null } : {});
  log(p.id, u.id, `Cotação de ${q.supplier_name} retirada${txt(b.reason, 200) ? `: ${txt(b.reason, 200)}` : ''}`);
  audit(cid, who(u), 'compras.cotacao_retirada', 'purchase', p.id, { quote_id: q.id });
  return purchaseDetail(cid, actor, p.id);
}
// ---------- 125: justificativa obrigatória ao escolher cotação que não é a mais barata ----------
// OPÇÃO da empresa (company_settings 'compras_justificativa_cotacao'), DESLIGADA por padrão: desligada, a
// justificativa continua opcional (como antes). Ligada, escolher uma cotação de total maior que a mais barata
// (entre as cotações com preço para todos os itens) exige justificativa com pelo menos 10 letras; ela fica no
// pedido (choice_reason), no histórico e na auditoria. Quem liga/desliga: compras.aprovar (pessoa; o Lion não).
export const MIN_JUSTIFICATIVA = 10;
export const COMPRAS_OPCOES = {
  compras_justificativa_cotacao: { label: `Exigir justificativa (mín. ${MIN_JUSTIFICATIVA} letras) ao escolher cotação que não seja a mais barata`, perm: 'compras.aprovar' },
};
const optOn = (cid, k) => companySetting(cid, k, '0') === '1';
export const justificativaObrigatoria = (cid) => optOn(cid, 'compras_justificativa_cotacao');
const letters = (s) => (String(s || '').match(/\p{L}/gu) || []).length;
const quoteTotal = (lines, prices) => lines.reduce((t, l) => t + lineTotal(l.qty_milli, prices[l.id]), 0);
/** A cotação mais barata (completa) se for MAIS barata que a escolhida; senão null. */
function cheaperQuote(pid, lines, chosen, chosenPrices) {
  const mine = quoteTotal(lines, chosenPrices);
  let best = null;
  for (const o of db.prepare('SELECT id, supplier_name, prices FROM purchase_quotes WHERE purchase_id = ? AND removed_at IS NULL AND id <> ?').all(pid, chosen.id)) {
    const pr = JSON.parse(o.prices || '{}');
    if (lines.some((l) => pr[l.id] == null)) continue;
    const t = quoteTotal(lines, pr);
    if (t < mine && (!best || t < best.total)) best = { id: o.id, supplier_name: o.supplier_name, total: t };
  }
  return best;
}
export function comprasOpcoes(cid, actor) {
  purchaseViewer(actor);
  return { opcoes: Object.fromEntries(Object.entries(COMPRAS_OPCOES).map(([k, o]) => [k, { on: optOn(cid, k), label: o.label, perm: o.perm, can_change: can(actor, o.perm) }])), min_justificativa: MIN_JUSTIFICATIVA };
}
/** Liga/desliga uma opção de Compras (pessoa com a permissão da opção; o Lion nunca). */
export function setComprasOpcao(cid, actor, key, value) {
  const u = human(actor);
  const o = Object.hasOwn(COMPRAS_OPCOES, key) ? COMPRAS_OPCOES[key] : null;
  if (!o) throw fail('OPCAO_INVALIDA', 'Opção inválida');
  requirePerm(actor, o.perm, 'Você não tem permissão para mudar esta opção de Compras.');
  const v = value === true || value === 1 || value === '1' || value === 'true';
  const before = optOn(cid, key);
  setCompanySetting(cid, key, v ? '1' : '0');
  if (before !== v) audit(cid, who(u), 'compras.opcao', 'company_setting', null, { opcao: key, de: before, para: v });
  return comprasOpcoes(cid, actor);
}

/** Escolher a cotação: os preços dela vão para os itens e o fornecedor passa a ser o da cotação. */
export function chooseQuote(cid, actor, id, qid, b = {}) {
  const u = buyer(actor);
  const p = purchaseOf(cid, id, sc(actor, cid));
  needStatus(p, EDITABLE, 'Depois de aprovada, a cotação escolhida não muda');
  const q = db.prepare('SELECT * FROM purchase_quotes WHERE id = ? AND purchase_id = ? AND removed_at IS NULL').get(Number(qid), p.id);
  if (!q) throw fail('NAO_ENCONTRADO', 'Cotação não encontrada', 404);
  const prices = JSON.parse(q.prices || '{}');
  const lines = activeLines(p.id);
  const missing = lines.filter((l) => prices[l.id] == null);
  if (missing.length) throw fail('COTACAO_DESATUALIZADA', `A cotação não tem preço para: ${missing.map((l) => l.description).join(', ')} (os itens mudaram depois dela; lance de novo)`, 409);
  const why0 = longTxt(b.reason, 1000);
  const cheaper = cheaperQuote(p.id, lines, q, prices); // 125
  if (cheaper && justificativaObrigatoria(cid) && letters(why0) < MIN_JUSTIFICATIVA) {
    throw fail('JUSTIFICATIVA_OBRIGATORIA', `Esta cotação (${brl(quoteTotal(lines, prices))}) não é a mais barata (${cheaper.supplier_name}, ${brl(cheaper.total)}). Justifique a escolha com pelo menos ${MIN_JUSTIFICATIVA} letras (prazo, qualidade, garantia…).`);
  }
  const total = db.transaction(() => {
    const upd = db.prepare('UPDATE purchase_items SET unit_cents = ?, total_cents = ? WHERE id = ?');
    for (const l of lines) upd.run(prices[l.id], lineTotal(l.qty_milli, prices[l.id]), l.id);
    return bump(p.id, { quote_id: q.id, supplier_id: q.supplier_id, supplier_name: q.supplier_name, supplier_doc: q.supplier_doc, choice_reason: longTxt(b.reason, 1000) });
  })();
  const n = db.prepare('SELECT COUNT(*) FROM purchase_quotes WHERE purchase_id = ? AND removed_at IS NULL').pluck().get(p.id);
  const why = longTxt(b.reason, 1000);
  log(p.id, u.id, `Cotação escolhida: ${q.supplier_name} · ${brl(total)} (${n} cotação(ões) no total)${why ? ` · justificativa: ${why}` : ''}`);
  audit(cid, who(u), 'compras.cotacao_escolhida', 'purchase', p.id, { quote_id: q.id, total_cents: total, cotacoes: n, ...(cheaper ? { mais_barata: false, menor_total_cents: cheaper.total, menor_quote_id: cheaper.id, justificativa: why } : {}) });
  return purchaseDetail(cid, actor, p.id);
}

/** Enviar para aprovação: precisa de fornecedor e de valor em todos os itens. */
export function submit(cid, actor, id) {
  const p = purchaseOf(cid, id, sc(actor, cid));
  const u = editorOf(cid, actor, p);
  needStatus(p, ['aberta'], 'Só uma requisição aberta vai para aprovação');
  if (!p.supplier_name) throw fail('SEM_FORNECEDOR', 'Escolha uma cotação (ou o fornecedor) antes de pedir a aprovação');
  const lines = activeLines(p.id);
  if (!lines.length || lines.some((l) => l.unit_cents <= 0)) throw fail('SEM_PRECO', 'Todos os itens precisam de preço (escolha uma cotação ou informe os valores)');
  // 172 (decisão delegada de 21/12/2026, P-35): com a opção ligada (padrão da 172), a requisição cuja cotação escolhida não é a
  // mais barata NÃO vai para aprovação sem justificativa — inclusive a escolhida antes de a opção ser ligada.
  if (p.quote_id && justificativaObrigatoria(cid) && letters(p.choice_reason) < MIN_JUSTIFICATIVA) {
    const q = db.prepare('SELECT * FROM purchase_quotes WHERE id = ? AND purchase_id = ? AND removed_at IS NULL').get(p.quote_id, p.id);
    const cheaper = q ? cheaperQuote(p.id, lines, q, JSON.parse(q.prices || '{}')) : null;
    if (cheaper) throw fail('JUSTIFICATIVA_OBRIGATORIA', `A cotação escolhida não é a mais barata (${cheaper.supplier_name}, ${brl(cheaper.total)}). Escolha de novo a cotação com a justificativa (pelo menos ${MIN_JUSTIFICATIVA} letras) antes de enviar para aprovação.`, 409);
  }
  const t = now();
  db.prepare("UPDATE purchases SET status = 'aguardando_aprovacao', submitted_by = ?, submitted_at = ?, rev = rev + 1, updated_at = ? WHERE id = ?").run(u.id, t, t, p.id);
  log(p.id, u.id, `Enviada para aprovação: ${brl(p.total_cents)} com ${p.supplier_name}`);
  audit(cid, who(u), 'compras.enviada', 'purchase', p.id, { total_cents: p.total_cents });
  return purchaseDetail(cid, actor, p.id);
}

/**
 * Aprovação: só pessoa com compras.aprovar (nunca o Lion). Confere a versão (rev) e o total que a pessoa viu
 * na tela; se mudou, recusa. Guarda quem, quando e o valor aprovado.
 */
export function approve(cid, actor, id, b = {}) {
  const u = approver(actor);
  const p = purchaseOf(cid, id, sc(actor, cid));
  needStatus(p, ['aguardando_aprovacao'], 'Só uma requisição aguardando aprovação pode ser aprovada');
  if (b.rev === undefined || b.rev === null || b.rev === '') throw fail('CONFIRMACAO', 'Abra a requisição e confira antes de aprovar (versão não informada)');
  const total = db.prepare('SELECT COALESCE(SUM(total_cents), 0) FROM purchase_items WHERE purchase_id = ? AND removed_at IS NULL').pluck().get(p.id);
  if (Number(b.rev) !== p.rev || (b.total_cents !== undefined && b.total_cents !== null && Number(b.total_cents) !== total)) {
    throw fail('REQUISICAO_MUDOU', `A requisição mudou depois que você abriu (agora ${brl(total)} com ${p.supplier_name || '—'}). Confira e aprove de novo.`, 409);
  }
  if (total <= 0) throw fail('SEM_PRECO', 'Requisição sem valor');
  // Governança (067): alçada de aprovação. Sem regra cadastrada, passa direto (como antes). A versão (rev) não
  // muda numa aprovação parcial; qualquer alteração da requisição muda a rev e as aprovações anteriores deixam de contar.
  const alc = checkAlcada(cid, 'compra', total, actor, { requesterId: [p.created_by, p.submitted_by], refId: p.id, versao: String(p.rev), comentario: b.note });
  if (!alc.concluida) {
    log(p.id, u.id, `✍️ ${alc.mensagem} — etapa ${alc.etapa} aprovada por ${u.name || `usuário ${u.id}`}: ${brl(total)}`);
    return { ...purchaseDetail(cid, actor, p.id), alcada: alc };
  }
  const t = now();
  db.prepare("UPDATE purchases SET status = 'aprovada', approved_by = ?, approved_at = ?, approved_total_cents = ?, total_cents = ?, rev = rev + 1, updated_at = ? WHERE id = ?").run(u.id, t, total, total, t, p.id);
  const note = txt(b.note, 300);
  log(p.id, u.id, `✅ Compra aprovada por ${u.name || `usuário ${u.id}`}: ${brl(total)} com ${p.supplier_name}${note ? ` · ${note}` : ''}`);
  audit(cid, who(u), 'compras.aprovada', 'purchase', p.id, { total_cents: total, supplier: p.supplier_name });
  return alc.regra ? { ...purchaseDetail(cid, actor, p.id), alcada: alc } : purchaseDetail(cid, actor, p.id);
}
export function reject(cid, actor, id, b = {}) {
  const u = approver(actor);
  const p = purchaseOf(cid, id, sc(actor, cid));
  needStatus(p, ['aguardando_aprovacao'], 'Só uma requisição aguardando aprovação pode ser reprovada');
  const reason = txt(b.reason, 500);
  if (!reason) throw fail('SEM_MOTIVO', 'Diga o motivo da reprovação');
  const t = now();
  db.prepare("UPDATE purchases SET status = 'aberta', rejected_by = ?, rejected_at = ?, reject_reason = ?, rev = rev + 1, updated_at = ? WHERE id = ?").run(u.id, t, reason, t, p.id);
  registrarReprovacao(cid, 'compra', p.id, actor, { valorCents: p.total_cents, comentario: reason });
  log(p.id, u.id, `❌ Reprovada: ${reason}`);
  audit(cid, who(u), 'compras.reprovada', 'purchase', p.id, { reason });
  return purchaseDetail(cid, actor, p.id);
}

/** Emitir o pedido de compra (PC-00001 por empresa) depois da aprovação. */
export function issueOrder(cid, actor, id, b = {}) {
  const u = buyer(actor);
  const p = purchaseOf(cid, id, sc(actor, cid));
  needStatus(p, ['aprovada'], 'O pedido de compra só sai depois da aprovação');
  const day = dateOr(b.po_date, 'Data do pedido', today());
  const expected = dateOr(b.expected_date, 'Previsão de entrega');
  const t = now();
  const po = db.transaction(() => {
    const n = (db.prepare('SELECT MAX(po_number) FROM purchases WHERE company_id = ?').pluck().get(cid) || 0) + 1;
    db.prepare("UPDATE purchases SET status = 'pedido', po_number = ?, po_issued_by = ?, po_issued_at = ?, po_date = ?, expected_date = ?, rev = rev + 1, updated_at = ? WHERE id = ?").run(n, u.id, t, day, expected, t, p.id);
    log(p.id, u.id, `📄 Pedido de compra ${pcNumber(n)} emitido para ${p.supplier_name}${expected ? ` · entrega prevista ${brDate(expected)}` : ''}`);
    return n;
  })();
  audit(cid, who(u), 'compras.pedido', 'purchase', p.id, { po_number: po });
  return purchaseDetail(cid, actor, p.id);
}

/**
 * Recebimento (total ou parcial): lines [{purchase_item_id, qty}] (sem lines = tudo o que falta). Itens do
 * estoque viram ENTRADA no local escolhido, ao preço do pedido (recalcula o custo médio). Conta a pagar opcional
 * (financeiro.editar), sempre EM ABERTO, sem placa e com source='compras' (não entra na rentabilidade).
 */
export function receive(cid, actor, id, b = {}) {
  const u = receiver(actor);
  const p = purchaseOf(cid, id, sc(actor, cid));
  needStatus(p, ['pedido', 'parcial'], 'Só se recebe um pedido de compra emitido');
  const lines = activeLines(p.id);
  const wanted = Array.isArray(b.lines) && b.lines.length
    ? b.lines.map((x) => ({ line: lines.find((l) => l.id === Number(x.purchase_item_id)), qty: x.qty === '' || x.qty == null || Number(String(x.qty).replace(',', '.')) === 0 ? 0 : parseQty(x.qty, 'Quantidade recebida'), raw: x }))
    : lines.map((l) => ({ line: l, qty: l.qty_milli - l.received_milli }));
  if (wanted.some((w) => !w.line)) throw fail('ITEM_INVALIDO', 'Item que não é deste pedido');
  const real = wanted.filter((w) => w.qty > 0);
  if (!real.length) throw fail('SEM_ITENS', 'Informe a quantidade recebida de ao menos um item');
  for (const w of real) if (w.qty > w.line.qty_milli - w.line.received_milli) throw fail('QTD_INVALIDA', `"${w.line.description}": recebendo mais do que falta (${qtyTxt(w.line.qty_milli - w.line.received_milli)})`);
  const needsLoc = real.some((w) => w.line.item_id);
  const loc = needsLoc ? locationOf(cid, b.location_id || p.location_id || (() => { throw fail('LOCAL_INVALIDO', 'Escolha o local de estoque onde a mercadoria entrou'); })(), { scope: sc(actor, cid) }) : null;
  const day = dateOr(b.date, 'Data do recebimento', today());
  const invoice = txt(b.invoice_number, 60);
  const payable = truthy(b.conta_pagar);
  let doc = null;
  if (payable) {
    requirePerm(actor, 'financeiro.editar', 'Sem permissão para lançar a conta a pagar no Financeiro (precisa de financeiro.editar). Receba sem a conta a pagar e peça ao financeiro.');
    doc = docOf(p.supplier_doc);
    if (!doc) throw fail('SEM_CNPJ', 'Para gerar a conta a pagar, o fornecedor precisa de CNPJ (escolha um fornecedor cadastrado ou informe o CNPJ na cotação)');
    // 180: pagamentos do pedido (ou da NF de entrada dele) já gerados em rascunho (170, src/compras-170.js) — outra conta aqui pagaria o fornecedor em dobro
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'p170_fin_drafts'").get() && (db.prepare("SELECT 1 FROM p170_fin_drafts WHERE company_id = ? AND origin = 'ordem_compra' AND origin_id = ? AND status <> 'descartado'").get(cid, p.id)
      || db.prepare("SELECT 1 FROM p170_fin_drafts d JOIN p170_nf_entries n ON n.id = d.origin_id WHERE d.company_id = ? AND d.origin = 'nf_entrada' AND n.purchase_id = ? AND d.status <> 'descartado'").get(cid, p.id))) {
      throw fail('JA_GERADO', 'Os pagamentos deste pedido já foram gerados em rascunho (formas de pagamento do pedido ou NF de entrada): receba sem marcar a conta a pagar, ou estorne os rascunhos antes', 409);
    }
  }
  const due = payable ? dateOr(b.due_date, 'Vencimento') : null;
  const t = now();
  const rid = db.transaction(() => {
    const total = real.reduce((s, w) => s + lineTotal(w.qty, w.line.unit_cents), 0);
    const r = Number(db.prepare('INSERT INTO purchase_receipts (purchase_id, company_id, date, location_id, invoice_number, notes, total_cents, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(p.id, cid, day, loc?.id ?? null, invoice, longTxt(b.notes, 1000), total, u.id, t).lastInsertRowid);
    const insLine = db.prepare('INSERT INTO purchase_receipt_lines (receipt_id, purchase_item_id, qty_milli, unit_cents, total_cents, movement_id) VALUES (?, ?, ?, ?, ?, ?)');
    for (const w of real) {
      let mid = null;
      if (w.line.item_id) {
        const item = itemOf(cid, w.line.item_id);
        const tr = RT.prepareIn(cid, item, w.qty, w.raw || {}); // 110: lote/validade/série opcionais no recebimento
        mid = move(cid, u, item, loc, 'entrada', w.qty, { cost: w.line.unit_cents, affectsAvg: true, date: day, reason: `Recebimento ${pcNumber(p.po_number)}`, doc_ref: invoice,
          supplier_id: p.supplier_id, supplier_name: p.supplier_name, purchase_id: p.id, receipt_id: r, ...tr.extra });
        if (tr.serials.length) RT.serialsIn(cid, item, loc.id, tr.serials, mid, now());
      }
      insLine.run(r, w.line.id, w.qty, w.line.unit_cents, lineTotal(w.qty, w.line.unit_cents), mid);
      db.prepare('UPDATE purchase_items SET received_milli = received_milli + ? WHERE id = ?').run(w.qty, w.line.id);
    }
    const left = db.prepare('SELECT COUNT(*) FROM purchase_items WHERE purchase_id = ? AND removed_at IS NULL AND received_milli < qty_milli').pluck().get(p.id);
    let finId = null;
    if (payable) {
      finId = createEntry(cid, actor, {
        audience: 'fornecedor', doc, name: p.supplier_name || '', description: `Compra ${pcNumber(p.po_number)}${invoice ? ` · NF ${invoice}` : ''}`.slice(0, 200), ref: invoice || pcNumber(p.po_number),
        amount: (total / 100).toFixed(2), due_date: due || '', visible: 0, source: 'compras', source_ref: `rc:${r}`,
        ...(purchaseUnitId(p) != null ? { unit_id: purchaseUnitId(p) } : {}),
        notes: `Gerada no recebimento da ${pcNumber(p.po_number)} (${rqNumber(p.number)}). Dar baixa só depois de pagar.`,
      }).id;
      db.prepare('UPDATE purchase_receipts SET fin_entry_id = ? WHERE id = ?').run(finId, r);
    }
    db.prepare('UPDATE purchases SET status = ?, rev = rev + 1, updated_at = ? WHERE id = ?').run(left ? 'parcial' : 'recebida', t, p.id);
    log(p.id, u.id, `📦 Recebimento ${left ? 'parcial' : 'final'} em ${brDate(day)}: ${real.length} item(ns), ${brl(total)}${invoice ? ` · NF ${invoice}` : ''}${loc ? ` · entrou em ${loc.name}` : ''}${finId ? ' · conta a pagar lançada no Financeiro (em aberto)' : ''}`);
    return r;
  })();
  audit(cid, who(u), 'compras.recebimento', 'purchase', p.id, { receipt_id: rid, conta_pagar: payable });
  return purchaseDetail(cid, actor, p.id);
}

/** Cancelar (antes de receber) ou encerrar com saldo (recebido em parte). Nada é apagado. */
export function cancel(cid, actor, id, b = {}) {
  const p = purchaseOf(cid, id, sc(actor, cid));
  const u = p.status === 'aberta' && !can(actor, 'compras.gerenciar') ? editorOf(cid, actor, p) : buyer(actor);
  needStatus(p, OPEN, 'Esta requisição já foi encerrada');
  const reason = txt(b.reason, 500);
  if (!reason) throw fail('SEM_MOTIVO', 'Diga o motivo');
  const st = p.status === 'parcial' ? 'encerrada' : 'cancelada';
  const t = now();
  db.prepare('UPDATE purchases SET status = ?, cancel_reason = ?, canceled_by = ?, canceled_at = ?, rev = rev + 1, updated_at = ? WHERE id = ?').run(st, reason, u.id, t, t, p.id);
  log(p.id, u.id, `${st === 'encerrada' ? '⏹️ Encerrada com saldo a receber' : '🚫 Cancelada'}: ${reason}`);
  audit(cid, who(u), st === 'encerrada' ? 'compras.encerrada' : 'compras.cancelada', 'purchase', p.id, { reason, de: p.status });
  return purchaseDetail(cid, actor, p.id);
}

// ---------- anexos (cotações, notas, XML) ----------
function sniffFile(buf) {
  const m = sniffMime(buf);
  if (m) return m;
  let s = buf.subarray(0, 64).toString('utf8');
  if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
  s = s.trimStart();
  return s.startsWith('<?xml') || s.startsWith('<nfeProc') || s.startsWith('<NFe') ? 'application/xml' : null;
}
export function addFile(cid, actor, id, file, b = {}) {
  const p = purchaseOf(cid, id, sc(actor, cid));
  const u = human(actor);
  if (!can(actor, 'compras.gerenciar') && !can(actor, 'estoque.movimentar') && !(can(actor, 'compras.solicitar') && p.created_by === u.id)) throw new PermissionError('Sem permissão: anexar arquivos nesta compra');
  if (!file?.buffer?.length) throw fail('SEM_ARQUIVO', 'Escolha o arquivo');
  if (file.buffer.length > MAX_FILE) throw fail('ARQUIVO_GRANDE', 'O arquivo passa de 10 MB');
  const mime = sniffFile(file.buffer);
  if (!FILE_MIMES.includes(mime)) throw fail('ARQUIVO_INVALIDO', 'Envie PDF, imagem (JPG, PNG ou WEBP) ou o XML da nota');
  if (db.prepare('SELECT COUNT(*) FROM purchase_files WHERE purchase_id = ?').pluck().get(p.id) >= MAX_FILES) throw fail('MUITOS_ARQUIVOS', `Limite de ${MAX_FILES} anexos por compra`);
  const quoteId = b.quote_id ? db.prepare('SELECT id FROM purchase_quotes WHERE id = ? AND purchase_id = ?').pluck().get(Number(b.quote_id), p.id) : null;
  if (b.quote_id && !quoteId) throw fail('NAO_ENCONTRADO', 'Cotação não encontrada', 404);
  const receiptId = b.receipt_id ? db.prepare('SELECT id FROM purchase_receipts WHERE id = ? AND purchase_id = ?').pluck().get(Number(b.receipt_id), p.id) : null;
  if (b.receipt_id && !receiptId) throw fail('NAO_ENCONTRADO', 'Recebimento não encontrado', 404);
  const k = mime === 'application/xml' ? 'xml' : FILE_KINDS[b.kind] ? b.kind : quoteId ? 'cotacao' : 'outro';
  fs.mkdirSync(DIR, { recursive: true });
  const name = `${crypto.randomBytes(12).toString('hex')}.bin`;
  fs.writeFileSync(path.join(DIR, name), encrypt(file.buffer, `compras:${name}`));
  const label = txt(file.originalname, 120) || (mime === 'application/pdf' ? 'documento.pdf' : mime === 'application/xml' ? 'nota.xml' : 'imagem');
  db.prepare('INSERT INTO purchase_files (purchase_id, quote_id, receipt_id, kind, file, name, mime, size, user_id, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(p.id, quoteId, receiptId, k, name, label, mime, file.buffer.length, u.id, now());
  db.prepare('UPDATE purchases SET updated_at = ? WHERE id = ?').run(now(), p.id);
  log(p.id, u.id, `📎 Anexo (${FILE_KINDS[k]}): ${label}`);
  audit(cid, who(u), 'compras.anexo', 'purchase', p.id, { name: label, kind: k });
  return purchaseDetail(cid, actor, p.id);
}
export function readFile(cid, actor, id, fileId) {
  purchaseViewer(actor);
  const p = purchaseOf(cid, id, sc(actor, cid));
  const f = db.prepare('SELECT * FROM purchase_files WHERE id = ? AND purchase_id = ?').get(Number(fileId), p.id);
  if (!f) throw fail('NAO_ENCONTRADO', 'Anexo não encontrado', 404);
  const full = path.join(DIR, path.basename(f.file));
  if (!fs.existsSync(full)) throw fail('NAO_ENCONTRADO', 'Arquivo não encontrado', 404);
  return { buffer: decrypt(fs.readFileSync(full), `compras:${f.file}`), name: f.name, mime: f.mime };
}

/**
 * Leitura simples do XML de uma NF-e enviado pela pessoa (não consulta a SEFAZ, que exige certificado — P-11).
 * Só devolve os dados para conferir/preencher o recebimento; nada é gravado.
 */
export function parseNfeXml(buf) {
  const s = Buffer.isBuffer(buf) ? buf.toString('utf8') : String(buf || '');
  if (!/<infNFe[\s>]/.test(s)) throw fail('XML_INVALIDO', 'Este arquivo não parece o XML de uma NF-e');
  const tag = (src, name) => { const m = src.match(new RegExp(`<${name}>([^<]*)</${name}>`)); return m ? m[1].trim() : null; };
  const block = (src, name) => { const m = src.match(new RegExp(`<${name}[\\s>][\\s\\S]*?</${name}>`)); return m ? m[0] : ''; };
  const cents = (v) => (v == null ? null : Math.round(Number(v) * 100));
  const emit = block(s, 'emit'); const ide = block(s, 'ide'); const tot = block(s, 'ICMSTot');
  const items = [...s.matchAll(/<det\s[^>]*>([\s\S]*?)<\/det>/g)].slice(0, MAX_ITEMS).map((m) => {
    const prod = block(m[1], 'prod');
    return { code: tag(prod, 'cProd'), description: tag(prod, 'xProd'), unit: tag(prod, 'uCom'), qty: Number(tag(prod, 'qCom') || 0), unit_cents: cents(tag(prod, 'vUnCom')), total_cents: cents(tag(prod, 'vProd')) };
  });
  return {
    numero: tag(ide, 'nNF'), serie: tag(ide, 'serie'), data: (tag(ide, 'dhEmi') || tag(ide, 'dEmi') || '').slice(0, 10) || null,
    emitente_cnpj: tag(emit, 'CNPJ'), emitente_nome: tag(emit, 'xNome'), total_cents: cents(tag(tot, 'vNF')), itens: items,
  };
}

// ---------- resumo e painel ----------
/** Contadores (sem checar permissão: uso interno do painel). */
export function companySummary(cid, scope = null) {
  const up = unitClause(scope, 'COALESCE(purchases.unit_id, (SELECT l.unit_id FROM stock_locations l WHERE l.id = purchases.location_id))');
  const p = db.prepare(`SELECT
      SUM(status = 'aberta') AS requisicoes_abertas,
      SUM(status = 'aguardando_aprovacao') AS aguardando_aprovacao,
      COALESCE(SUM(CASE WHEN status = 'aguardando_aprovacao' THEN total_cents END), 0) AS aguardando_aprovacao_cents,
      SUM(status = 'aprovada') AS aprovadas,
      SUM(status IN ('pedido','parcial')) AS pedidos_a_receber,
      COALESCE(SUM(CASE WHEN status IN ('pedido','parcial') THEN approved_total_cents END), 0) AS pedidos_a_receber_cents
    FROM purchases WHERE company_id = ?${up.sql}`).get(cid, ...up.args);
  const s = db.prepare(`SELECT COUNT(*) AS itens, COALESCE(SUM(CASE WHEN q > 0 THEN q * avg_cost_cents / 1000 END), 0) AS valor
    FROM (SELECT i.id, i.avg_cost_cents, COALESCE((SELECT SUM(b.qty_milli) FROM stock_balances b WHERE b.item_id = i.id ${scope ? visibleLocSql(scope) : ''}), 0) AS q FROM stock_items i WHERE i.company_id = ? AND i.archived_at IS NULL)`).get(cid);
  const out = Object.fromEntries(Object.entries(p).map(([k, v]) => [k, v ?? 0]));
  return { ...out, itens: s.itens || 0, valor_estoque_cents: Math.round(s.valor || 0), abaixo_minimo: lowStock(cid).length };
}
export const hasData = (cid) => !!(db.prepare('SELECT 1 FROM stock_items WHERE company_id = ? LIMIT 1').get(cid) || db.prepare('SELECT 1 FROM purchases WHERE company_id = ? LIMIT 1').get(cid));

export function summary(cid, actor) {
  human(actor);
  if (!['estoque.ver', 'compras.solicitar', 'compras.gerenciar', 'compras.aprovar'].some((p) => can(actor, p))) throw new PermissionError('Sem permissão: compras e estoque');
  return companySummary(cid, sc(actor, cid));
}

export function meta(cid, actor) {
  summary(cid, actor);
  const sv = can(actor, 'estoque.ver');
  const scope = sc(actor, cid);
  return {
    categories: CATEGORIES, units: UNITS, mov_kinds: MOV_KINDS, status: STATUS, file_kinds: FILE_KINDS, today: today(),
    can_view_stock: sv, can_move: can(actor, 'estoque.movimentar'), can_adjust: can(actor, 'estoque.ajustar'),
    can_request: can(actor, 'compras.solicitar'), can_buy: can(actor, 'compras.gerenciar'), can_approve: can(actor, 'compras.aprovar'), can_fin: can(actor, 'financeiro.editar'),
    can_os: can(actor, 'manutencao.editar'), rating_criteria: RATING_CRITERIA,
    justificativa_obrigatoria: justificativaObrigatoria(cid), min_justificativa: MIN_JUSTIFICATIVA, can_options: can(actor, 'compras.aprovar'), // 125
    locations: sv || can(actor, 'compras.solicitar') || can(actor, 'compras.gerenciar') ? db.prepare('SELECT id, name, unit_id FROM stock_locations WHERE company_id = ? AND archived_at IS NULL ORDER BY name').all(cid).filter((l) => unitInScope(scope, l.unit_id)) : [],
    items: db.prepare('SELECT id, code, description, unit, category, location_id, avg_cost_cents FROM stock_items WHERE company_id = ? AND archived_at IS NULL ORDER BY description LIMIT 3000').all(cid),
    units_company: scope ? selectableUnits(cid, actor) : db.prepare('SELECT id, name, code FROM units WHERE company_id = ? AND active = 1 ORDER BY name').all(cid),
    restricted: !!scope,
    suppliers: db.prepare("SELECT id, name, cnpj, status FROM suppliers WHERE company_id = ? AND status <> 'bloqueado' ORDER BY name LIMIT 2000").all(cid),
    vehicles: keepInScope(cid, scope, db.prepare("SELECT id, plate, brand, model FROM fleet_vehicles WHERE company_id = ? AND status <> 'vendido' ORDER BY plate").all(cid), (v) => v.id),
    work_orders: can(actor, 'manutencao.ver') ? keepInScope(cid, scope, db.prepare("SELECT id, number, plate, status, vehicle_id FROM fleet_work_orders WHERE company_id = ? AND status IN ('aberta','orcamento','aprovada','em_execucao') ORDER BY number DESC LIMIT 500").all(cid)).map((w) => ({ ...w, code: osCode(w.number) })) : [],
  };
}

// ========================================================================== AVALIAÇÃO DE FORNECEDORES
export const RATING_CRITERIA = { prazo: 'Prazo', qualidade: 'Qualidade', preco: 'Preço', atendimento: 'Atendimento' };
const RATABLE_PURCHASE = ['parcial', 'recebida', 'encerrada'];
function ratingViewer(a) {
  const u = human(a);
  if (!['compras.solicitar', 'compras.gerenciar', 'compras.aprovar', 'estoque.ver', 'manutencao.ver'].some((p) => can(a, p))) throw new PermissionError('Sem permissão: ver as avaliações de fornecedores');
  return u;
}
function osRater(a) {
  const u = human(a);
  if (!can(a, 'manutencao.editar') && !can(a, 'compras.gerenciar')) throw new PermissionError('Sem permissão: avaliar a oficina (precisa de "Manutenção: editar" ou "Compras")');
  return u;
}
/** Nota inteira de 1 a 5 (aceita "4", 4, "4,0"). */
function grade(v, label) {
  const n = Number(String(v ?? '').replace(',', '.'));
  if (!Number.isInteger(n) || n < 1 || n > 5) throw fail('NOTA_INVALIDA', `${label}: dê uma nota de 1 a 5`);
  return n;
}
const ratingKey = (r) => (r.supplier_id ? `s:${r.supplier_id}` : r.supplier_doc ? `d:${r.supplier_doc}` : `n:${String(r.supplier_name || '').toLowerCase()}`);
const avg2 = (x100) => (x100 == null ? null : Math.round(x100) / 100);
const RATING_SELECT = `SELECT r.*, u.name AS user_name, uv.name AS voided_by_name,
    CASE r.source_type WHEN 'compra' THEN (SELECT p.po_number FROM purchases p WHERE p.id = r.source_id) END AS po_number,
    CASE r.source_type WHEN 'compra' THEN (SELECT p.number FROM purchases p WHERE p.id = r.source_id) END AS rq_number,
    CASE r.source_type WHEN 'os' THEN (SELECT w.number FROM fleet_work_orders w WHERE w.id = r.source_id) END AS os_number,
    CASE r.source_type WHEN 'os' THEN (SELECT w.plate FROM fleet_work_orders w WHERE w.id = r.source_id) END AS os_plate
  FROM supplier_ratings r LEFT JOIN users u ON u.id = r.user_id LEFT JOIN users uv ON uv.id = r.voided_by`;
const ratingShape = (r) => ({
  ...r, media: avg2(r.score_x100), voided: !!r.voided_at,
  source_code: r.source_type === 'compra' ? (r.po_number ? pcNumber(r.po_number) : rqNumber(r.rq_number)) : osCode(r.os_number),
  source_label: r.source_type === 'compra' ? 'Pedido de compra' : `OS de manutenção${r.os_plate ? ` · ${r.os_plate}` : ''}`,
});
const activeRating = (cid, type, id) => {
  const r = db.prepare(`${RATING_SELECT} WHERE r.company_id = ? AND r.source_type = ? AND r.source_id = ? AND r.voided_at IS NULL`).get(cid, type, id);
  return r ? ratingShape(r) : null;
};
const ratingsOf = (cid, type, id) => db.prepare(`${RATING_SELECT} WHERE r.company_id = ? AND r.source_type = ? AND r.source_id = ? ORDER BY r.id DESC`).all(cid, type, id).map(ratingShape);

function insertRating(cid, u, src, b) {
  const g = Object.fromEntries(Object.entries(RATING_CRITERIA).map(([k, label]) => [k, grade(b[k], label)]));
  if (activeRating(cid, src.type, src.id)) throw fail('JA_AVALIADO', 'Este fornecedor já foi avaliado aqui. Para corrigir, anule a avaliação (com motivo) e avalie de novo.', 409);
  if (!src.supplier_id && !src.supplier_name) throw fail('SEM_FORNECEDOR', 'Informe o fornecedor antes de avaliar');
  const score = Math.round(((g.prazo + g.qualidade + g.preco + g.atendimento) / 4) * 100);
  const id = Number(db.prepare(`INSERT INTO supplier_ratings (company_id, supplier_id, supplier_name, supplier_doc, source_type, source_id, prazo, qualidade, preco, atendimento, score_x100, comment, user_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(cid, src.supplier_id || null, src.supplier_name || null, src.supplier_doc || null, src.type, src.id, g.prazo, g.qualidade, g.preco, g.atendimento, score, longTxt(b.comment, 1000), u.id, now()).lastInsertRowid);
  audit(cid, who(u), 'compras.fornecedor_avaliado', 'supplier_rating', id, { origem: src.type, origem_id: src.id, fornecedor: src.supplier_id || null, ...g });
  return { id, score };
}

/** Avalia o fornecedor do pedido de compra (depois de receber, total ou em parte). Quem recebe ou o comprador. */
export function ratePurchase(cid, actor, id, b = {}) {
  const u = receiver(actor);
  const p = purchaseOf(cid, id, sc(actor, cid));
  if (!RATABLE_PURCHASE.includes(p.status) || !db.prepare('SELECT 1 FROM purchase_receipts WHERE purchase_id = ?').get(p.id)) throw fail('SITUACAO_INVALIDA', 'Avalie o fornecedor depois de receber o pedido (total ou em parte)', 409);
  db.transaction(() => {
    const r = insertRating(cid, u, { type: 'compra', id: p.id, supplier_id: p.supplier_id, supplier_name: p.supplier_name, supplier_doc: p.supplier_doc }, b);
    log(p.id, u.id, `⭐ Fornecedor avaliado: média ${(r.score / 100).toFixed(2).replace('.', ',')} (prazo ${b.prazo}, qualidade ${b.qualidade}, preço ${b.preco}, atendimento ${b.atendimento})`);
  })();
  return purchaseDetail(cid, actor, p.id);
}

/** Avalia a oficina (fornecedor) da OS concluída. Quem edita a manutenção ou o comprador. */
export function rateWorkOrder(cid, actor, id, b = {}) {
  const u = osRater(actor);
  const w = db.prepare('SELECT * FROM fleet_work_orders WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!w || !vehicleInScope(cid, sc(actor, cid), w.vehicle_id)) throw fail('OS_INVALIDA', 'Ordem de serviço não encontrada', 404); // 138: OS de carro fora das unidades do restrito
  if (w.status !== 'concluida') throw fail('SITUACAO_INVALIDA', 'Avalie a oficina depois de concluir a OS', 409);
  db.transaction(() => {
    const r = insertRating(cid, u, { type: 'os', id: w.id, supplier_id: w.supplier_id, supplier_name: w.supplier_name, supplier_doc: w.supplier_doc }, b);
    db.prepare('INSERT INTO fleet_work_order_events (work_order_id, user_id, body, at) VALUES (?, ?, ?, ?)').run(w.id, u.id, `⭐ Oficina avaliada: média ${(r.score / 100).toFixed(2).replace('.', ',')}`, now());
  })();
  return workOrderRating(cid, actor, w.id);
}
/** Avaliação da OS (para a ficha da OS na Manutenção). */
export function workOrderRating(cid, actor, id) {
  ratingViewer(actor);
  const w = db.prepare('SELECT id, number, status, supplier_id, supplier_name, vehicle_id FROM fleet_work_orders WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!w || !vehicleInScope(cid, sc(actor, cid), w.vehicle_id)) throw fail('OS_INVALIDA', 'Ordem de serviço não encontrada', 404); // 138: escopo por unidade
  return {
    work_order_id: w.id, code: osCode(w.number), status: w.status, supplier_name: w.supplier_name, rating: activeRating(cid, 'os', w.id), history: ratingsOf(cid, 'os', w.id),
    can_rate: w.status === 'concluida' && !!(w.supplier_id || w.supplier_name) && (can(actor, 'manutencao.editar') || can(actor, 'compras.gerenciar')),
    summary: w.supplier_id ? supplierSummary(cid, w.supplier_id) : null,
  };
}

/** Anula uma avaliação (não apaga): o autor ou o comprador, com motivo. Deixa de contar na média. */
export function voidRating(cid, actor, id, b = {}) {
  const u = human(actor);
  const r = db.prepare('SELECT * FROM supplier_ratings WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!r) throw fail('NAO_ENCONTRADO', 'Avaliação não encontrada', 404);
  if (r.user_id !== u.id && !can(actor, 'compras.gerenciar')) throw new PermissionError('Só quem avaliou ou o comprador anula a avaliação');
  if (r.voided_at) throw fail('JA_ANULADA', 'Esta avaliação já foi anulada', 409);
  const reason = txt(b.reason, 300); if (!reason || reason.length < 4) throw fail('SEM_MOTIVO', 'Diga o motivo de anular a avaliação');
  db.transaction(() => {
    db.prepare('UPDATE supplier_ratings SET voided_at = ?, voided_by = ?, void_reason = ? WHERE id = ?').run(now(), u.id, reason, r.id);
    if (r.source_type === 'compra') log(r.source_id, u.id, `⭐ Avaliação do fornecedor anulada: ${reason}`);
    else db.prepare('INSERT INTO fleet_work_order_events (work_order_id, user_id, body, at) VALUES (?, ?, ?, ?)').run(r.source_id, u.id, `⭐ Avaliação da oficina anulada: ${reason}`, now());
    audit(cid, who(u), 'compras.avaliacao_anulada', 'supplier_rating', r.id, { motivo: reason });
  })();
  return ratingShape(db.prepare(`${RATING_SELECT} WHERE r.id = ?`).get(r.id));
}

const AGG = `COUNT(*) AS n, AVG(prazo) * 100 AS prazo_x100, AVG(qualidade) * 100 AS qualidade_x100, AVG(preco) * 100 AS preco_x100, AVG(atendimento) * 100 AS atendimento_x100,
  AVG(score_x100) AS media_x100, MAX(created_at) AS last_at`;
const aggShape = (a) => (a && a.n ? { avaliacoes: a.n, media: avg2(a.media_x100), prazo: avg2(a.prazo_x100), qualidade: avg2(a.qualidade_x100), preco: avg2(a.preco_x100), atendimento: avg2(a.atendimento_x100), last_at: a.last_at } : { avaliacoes: 0, media: null });
/** Média por critério de um fornecedor do cadastro (só avaliações válidas). */
export function supplierSummary(cid, supplierId) {
  return aggShape(db.prepare(`SELECT ${AGG} FROM supplier_ratings WHERE company_id = ? AND supplier_id = ? AND voided_at IS NULL`).get(cid, Number(supplierId)));
}

/** Lista de fornecedores com a média (cadastrados, com ou sem avaliação, e os sem cadastro que já foram avaliados). */
export function listSupplierRatings(cid, actor, { q = '' } = {}) {
  ratingViewer(actor);
  const rows = db.prepare(`SELECT supplier_id, supplier_doc, MAX(supplier_name) AS supplier_name, ${AGG},
      CASE WHEN supplier_id IS NOT NULL THEN 's:' || supplier_id WHEN supplier_doc IS NOT NULL THEN 'd:' || supplier_doc ELSE 'n:' || lower(supplier_name) END AS k
    FROM supplier_ratings WHERE company_id = ? AND voided_at IS NULL GROUP BY k`).all(cid);
  const byKey = new Map(rows.map((r) => [r.k, r]));
  // 222 (P-221a): a procura entra na consulta (antes do corte de 3.000 — antes, fornecedor atrás dos 3.000 primeiros nomes não era
  // achado) e ignora acento; a lista diz quando cortou
  const s = semAcento(String(q || '').trim());
  const digitsQ = s.replace(/\D/g, '');
  const sups = comTeto(`SELECT id, name, cnpj, status FROM suppliers WHERE company_id = ?${s ? " AND (instr(crm_norm(name), ?) > 0 OR (? >= 3 AND instr(IFNULL(cnpj, ''), ?) > 0))" : ''} ORDER BY name`, s ? [cid, s, digitsQ.length, digitsQ] : [cid], 3000);
  const out = sups.map((s) => {
    const a = byKey.get(`s:${s.id}`); byKey.delete(`s:${s.id}`);
    return { key: `s:${s.id}`, supplier_id: s.id, name: s.name, doc: s.cnpj, status: s.status, registered: true, ...aggShape(a) };
  });
  for (const a of byKey.values()) out.push({ key: a.k, supplier_id: a.supplier_id || null, name: a.supplier_name || '(sem nome)', doc: a.supplier_doc, status: null, registered: false, ...aggShape(a) });
  const todos = out.filter((x) => !s || semAcento(x.name).includes(s) || (digitsQ.length >= 3 && String(x.doc || '').includes(digitsQ)))
    .sort((x, y) => (y.media ?? -1) - (x.media ?? -1) || String(x.name).localeCompare(String(y.name), 'pt-BR'));
  return levarTeto(sups, todos); // cortou e a lista ganhou os avaliados sem cadastro: "existem mais" (sem total)
}

/** Ficha de avaliações de um fornecedor: médias por critério e histórico (inclusive as anuladas, marcadas). key: s:<id> | d:<cnpj> | n:<nome> */
export function supplierRatings(cid, actor, key) {
  ratingViewer(actor);
  const k = String(key || '');
  let where, arg, name = null, doc = null;
  if (/^s:\d+$/.test(k) || /^\d+$/.test(k)) {
    const sid = Number(k.replace('s:', ''));
    const s = db.prepare('SELECT id, name, cnpj FROM suppliers WHERE id = ? AND company_id = ?').get(sid, cid);
    if (!s) throw fail('NAO_ENCONTRADO', 'Fornecedor não encontrado', 404);
    where = 'r.supplier_id = ?'; arg = s.id; name = s.name; doc = s.cnpj;
  } else if (k.startsWith('d:')) { where = 'r.supplier_id IS NULL AND r.supplier_doc = ?'; arg = k.slice(2); doc = arg; } else if (k.startsWith('n:')) { where = 'r.supplier_id IS NULL AND r.supplier_doc IS NULL AND lower(r.supplier_name) = ?'; arg = k.slice(2); } else throw fail('NAO_ENCONTRADO', 'Fornecedor não encontrado', 404);
  const history = db.prepare(`${RATING_SELECT} WHERE r.company_id = ? AND ${where} ORDER BY r.id DESC LIMIT 500`).all(cid, arg).map(ratingShape);
  const valid = history.filter((h) => !h.voided);
  const avg = (f) => (valid.length ? Math.round((valid.reduce((s2, h) => s2 + h[f], 0) / valid.length) * 100) / 100 : null);
  return {
    key: k, name: name || history[0]?.supplier_name || null, doc: doc || history[0]?.supplier_doc || null,
    summary: valid.length ? { avaliacoes: valid.length, media: Math.round(valid.reduce((s2, h) => s2 + h.score_x100, 0) / valid.length) / 100, prazo: avg('prazo'), qualidade: avg('qualidade'), preco: avg('preco'), atendimento: avg('atendimento') } : { avaliacoes: 0, media: null },
    history, criteria: RATING_CRITERIA,
  };
}

// ---------- rotas (/api/compras) ----------
/** Uso interno de src/suprimentos.js (094): mesmas regras de saldo, custo médio, escopo e permissões. */
export const _interno = { human, need, move, itemOf, locationOf, purchaseOf, purchaseUnitId, balanceOf, log, sc, OPEN, fail, txt, longTxt, truthy, parseQty, parseCents, dateOr, qtyTxt, lineTotal, brl, brDate, today, now, who, decorateItem, ITEM_SELECT, activeLines };

export function comprasRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Compras e estoque:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const b = (req) => req.body || {};
  const qs = (req) => Object.fromEntries(Object.entries(req.query || {}).map(([k, v]) => [k, String(v ?? '')]));
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE, files: 1 } });
  r.get('/meta', auth, wrap((req) => meta(cid(req), actor(req))));
  r.get('/opcoes', auth, wrap((req) => comprasOpcoes(cid(req), actor(req)))); // 125
  r.put('/opcoes', auth, wrap((req) => setComprasOpcao(cid(req), actor(req), String(b(req).key || ''), b(req).on)));
  r.get('/resumo', auth, wrap((req) => summary(cid(req), actor(req))));
  // estoque
  r.get('/locais', auth, wrap((req) => ({ list: listLocations(cid(req), actor(req), { all: truthy(req.query.todos) }) })));
  r.post('/locais', auth, wrap((req) => createLocation(cid(req), actor(req), b(req))));
  r.put('/locais/:id', auth, wrap((req) => updateLocation(cid(req), actor(req), req.params.id, b(req))));
  r.post('/locais/:id/desativar', auth, wrap((req) => archiveLocation(cid(req), actor(req), req.params.id, true)));
  r.post('/locais/:id/reativar', auth, wrap((req) => archiveLocation(cid(req), actor(req), req.params.id, false)));
  r.get('/itens', auth, wrap((req) => comLista(listItems(cid(req), actor(req), qs(req))))); // 219: { list, total, limite, cortada }
  r.post('/itens', auth, wrap((req) => createItem(cid(req), actor(req), b(req))));
  r.get('/itens/:id', auth, wrap((req) => itemDetail(cid(req), actor(req), req.params.id)));
  r.put('/itens/:id', auth, wrap((req) => updateItem(cid(req), actor(req), req.params.id, b(req))));
  r.post('/itens/:id/arquivar', auth, wrap((req) => archiveItem(cid(req), actor(req), req.params.id, true)));
  r.post('/itens/:id/reativar', auth, wrap((req) => archiveItem(cid(req), actor(req), req.params.id, false)));
  r.get('/movimentos', auth, wrap((req) => comLista(listMovements(cid(req), actor(req), qs(req))))); // 219
  r.post('/movimentos/entrada', auth, wrap((req) => entry(cid(req), actor(req), b(req))));
  r.post('/movimentos/saida', auth, wrap((req) => exit(cid(req), actor(req), b(req))));
  r.post('/movimentos/devolucao', auth, wrap((req) => giveBack(cid(req), actor(req), b(req))));
  r.post('/movimentos/ajuste', auth, wrap((req) => adjust(cid(req), actor(req), b(req))));
  r.post('/movimentos/transferencia', auth, wrap((req) => transfer(cid(req), actor(req), b(req))));
  r.get('/alertas', auth, wrap((req) => ({ list: alerts(cid(req), actor(req)) })));
  r.get('/os/:id/pecas', auth, wrap((req) => workOrderParts(cid(req), actor(req), req.params.id)));
  r.post('/os/:id/pecas', auth, wrap((req) => exit(cid(req), actor(req), { ...b(req), work_order_id: req.params.id })));
  // compras
  r.get('/pedidos', auth, wrap((req) => comLista(listPurchases(cid(req), actor(req), { status: String(req.query.status ?? 'abertas'), q: String(req.query.q || '') })))); // 219
  r.post('/pedidos', auth, wrap((req) => createPurchase(cid(req), actor(req), b(req))));
  r.get('/pedidos/:id', auth, wrap((req) => purchaseDetail(cid(req), actor(req), req.params.id)));
  r.put('/pedidos/:id', auth, wrap((req) => updatePurchase(cid(req), actor(req), req.params.id, b(req))));
  r.put('/pedidos/:id/itens', auth, wrap((req) => setLines(cid(req), actor(req), req.params.id, b(req).items)));
  r.post('/pedidos/:id/cotacoes', auth, wrap((req) => addQuote(cid(req), actor(req), req.params.id, b(req))));
  r.post('/pedidos/:id/cotacoes/:qid/retirar', auth, wrap((req) => removeQuote(cid(req), actor(req), req.params.id, req.params.qid, b(req))));
  r.post('/pedidos/:id/cotacoes/:qid/escolher', auth, wrap((req) => chooseQuote(cid(req), actor(req), req.params.id, req.params.qid, b(req))));
  r.post('/pedidos/:id/enviar', auth, wrap((req) => submit(cid(req), actor(req), req.params.id)));
  r.post('/pedidos/:id/aprovar', auth, wrap((req) => approve(cid(req), actor(req), req.params.id, b(req))));
  r.post('/pedidos/:id/reprovar', auth, wrap((req) => reject(cid(req), actor(req), req.params.id, b(req))));
  r.post('/pedidos/:id/emitir', auth, wrap((req) => issueOrder(cid(req), actor(req), req.params.id, b(req))));
  r.post('/pedidos/:id/receber', auth, wrap((req) => receive(cid(req), actor(req), req.params.id, b(req))));
  r.post('/pedidos/:id/avaliacao', auth, wrap((req) => ratePurchase(cid(req), actor(req), req.params.id, b(req))));
  r.get('/os/:id/avaliacao', auth, wrap((req) => workOrderRating(cid(req), actor(req), req.params.id)));
  r.post('/os/:id/avaliacao', auth, wrap((req) => rateWorkOrder(cid(req), actor(req), req.params.id, b(req))));
  r.post('/avaliacoes/:id/anular', auth, wrap((req) => voidRating(cid(req), actor(req), req.params.id, b(req))));
  r.get('/fornecedores', auth, wrap((req) => comLista(listSupplierRatings(cid(req), actor(req), qs(req)), { criteria: RATING_CRITERIA }))); // 222 (P-221a): leva total/limite/cortada
  r.get('/fornecedores/avaliacoes', auth, wrap((req) => supplierRatings(cid(req), actor(req), String(req.query.key || ''))));
  r.post('/pedidos/:id/cancelar', auth, wrap((req) => cancel(cid(req), actor(req), req.params.id, b(req))));
  r.post('/pedidos/:id/anexos', auth, upload.single('file'), wrap((req) => addFile(cid(req), actor(req), req.params.id, req.file, b(req))));
  r.get('/pedidos/:id/anexos/:fileId', auth, (req, res) => {
    try {
      const f = readFile(cid(req), actor(req), req.params.id, req.params.fileId);
      res.set({ 'Content-Type': f.mime, 'Content-Disposition': `${req.query.view === '1' && f.mime !== 'application/xml' ? 'inline' : 'attachment'}; filename="${encodeURIComponent(f.name)}"`, 'Cache-Control': 'private, no-store', 'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox", 'X-Content-Type-Options': 'nosniff' });
      res.send(f.buffer);
    } catch (err) { res.status(err.status || 404).json({ error: err.message, code: err.code || null }); }
  });
  r.post('/nfe-xml', auth, upload.single('file'), wrap((req) => {
    receiver(actor(req));
    if (!req.file?.buffer?.length) throw fail('SEM_ARQUIVO', 'Escolha o XML da nota');
    return parseNfeXml(req.file.buffer);
  }));
  return r;
}
