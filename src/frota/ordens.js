// ---------------------------------------------------------------------------
// Manutenção: ordens de serviço (Missão M09).
//  - OS ligada a um veículo da Frota: tipo (preventiva, corretiva, sinistro, revisão), km, oficina
//    (fornecedor cadastrado pelo site ou só o nome/CNPJ), descrição do problema, datas e previsão de retorno.
//  - Fluxo: aberta → orçamento (aguardando aprovação) → aprovada → em execução → concluída; ou cancelada.
//    Orçamento reprovado volta para "aberta" com o motivo.
//  - Orçamento com itens (peça/serviço, quantidade, valor unitário) e total. Itens retirados não são
//    apagados: ficam marcados (removed_at) e somem do total.
//  - APROVAÇÃO só por pessoa com manutencao.aprovar (HUMAN_ONLY): o Lion e automações nunca aprovam.
//    Fica registrado quem aprovou, quando e o total aprovado.
//  - Em execução o carro fica "Em manutenção" na Frota (e volta para Disponível ao concluir/cancelar).
//  - Anexos (orçamento em PDF, nota, fotos) cifrados em DATA_DIR/manutencao (backup dos arquivos).
//  - Ao concluir: vira um lançamento "feito" nas manutenções do carro (fleet_services), que já entra na
//    rentabilidade por carro e, se for revisão, recalcula a próxima. Opcionalmente cria uma conta a pagar
//    no 💰 Financeiro (em aberto, NUNCA paga automaticamente; a rentabilidade não conta duas vezes).
// Documentação: docs/MANUTENCAO.md
// ---------------------------------------------------------------------------
import express from 'express';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, DATA_DIR } from '../db.js';
import { migration } from '../core/migrate.js';
import { audit, companyOf } from '../core/tenancy.js';
import { isoDate, ValidationError } from '../core/validate.js';
import { PermissionError, requirePerm, can } from '../core/permissions.js';
import { encrypt, decrypt, sniffMime } from '../crm/documents.js';
import '../portal/store.js';                  // fornecedores (022)
import * as frota from './store.js';           // veículos e manutenções (030)
import { createEntry, docOf } from '../financeiro.js'; // contas a pagar (035)
import './rentabilidade.js';                   // fin_entries.plate (037)
import { scopeOf, scopeGuard, keepInScope, vehicleInScope, outOfScope, vehicleScopeSql } from '../core/escopo.js'; // M07: restrito às suas unidades
import { vehicleRecordScopeSql } from '../core/escopo.js'; // 219 (P-215b): filtro de unidade na consulta da lista
import { semAcento } from '../core/sem-acento.js'; // 219 (P-215c): procura sem acento (função crm_norm)
import { rescheduleOrder } from './calendario.js'; // 148: remarcar OS aprovada pelo calendário
import { checkAlcada, registrarReprovacao } from '../alcadas.js'; // 067: alçadas de aprovação (sem regra = como antes)
import { fichaVersionada } from '../core/trava-otimista.js'; // 212: aviso de "alterado por outra pessoa"
import { comTotal } from '../core/lista-teto.js'; // 215 (P-212c): total do filtro nas listas com teto

migration('047_manutencao', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS fleet_work_orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    number INTEGER NOT NULL,                    -- sequência por empresa (OS-00001)
    vehicle_id INTEGER NOT NULL REFERENCES fleet_vehicles(id),
    plate TEXT NOT NULL,                        -- placa no momento da abertura
    kind TEXT NOT NULL,                         -- preventiva | corretiva | sinistro | revisao
    status TEXT NOT NULL DEFAULT 'aberta',      -- aberta | orcamento | aprovada | em_execucao | concluida | cancelada
    km INTEGER,
    problem TEXT NOT NULL,                      -- descrição do problema / do serviço pedido
    supplier_id INTEGER,                        -- oficina = fornecedor (suppliers)
    supplier_name TEXT, supplier_doc TEXT,
    opened_date TEXT NOT NULL,
    expected_return TEXT,                       -- previsão de retorno do carro
    started_date TEXT, finished_date TEXT,
    total_cents INTEGER NOT NULL DEFAULT 0,     -- total do orçamento (itens ativos)
    submitted_by INTEGER, submitted_at INTEGER,
    approved_by INTEGER, approved_at INTEGER, approved_total_cents INTEGER,
    rejected_by INTEGER, rejected_at INTEGER, reject_reason TEXT,
    final_cost_cents INTEGER, final_note TEXT,
    cancel_reason TEXT, canceled_by INTEGER, canceled_at INTEGER,
    vehicle_prev_status TEXT,                   -- situação do carro antes de entrar em execução
    service_id INTEGER,                         -- lançamento em fleet_services criado na conclusão
    fin_entry_id INTEGER,                       -- conta a pagar criada na conclusão (opcional)
    notes TEXT,
    created_by INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    UNIQUE (company_id, number)
  );
  CREATE INDEX IF NOT EXISTS idx_fwo_company ON fleet_work_orders(company_id, status);
  CREATE INDEX IF NOT EXISTS idx_fwo_vehicle ON fleet_work_orders(vehicle_id);
  CREATE TABLE IF NOT EXISTS fleet_work_order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    work_order_id INTEGER NOT NULL REFERENCES fleet_work_orders(id),
    kind TEXT NOT NULL DEFAULT 'peca',          -- peca | servico
    description TEXT NOT NULL,
    qty_milli INTEGER NOT NULL,                 -- quantidade × 1000 (aceita 1,5 L de óleo)
    unit_cents INTEGER NOT NULL, total_cents INTEGER NOT NULL,
    position INTEGER NOT NULL DEFAULT 0,
    created_by INTEGER, created_at INTEGER NOT NULL,
    removed_at INTEGER, removed_by INTEGER     -- retirado do orçamento (não se apaga)
  );
  CREATE INDEX IF NOT EXISTS idx_fwo_items ON fleet_work_order_items(work_order_id);
  CREATE TABLE IF NOT EXISTS fleet_work_order_files (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    work_order_id INTEGER NOT NULL REFERENCES fleet_work_orders(id),
    kind TEXT NOT NULL DEFAULT 'outro',         -- orcamento | nota | foto | outro
    file TEXT NOT NULL, name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL,
    user_id INTEGER, at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_fwo_files ON fleet_work_order_files(work_order_id);
  CREATE TABLE IF NOT EXISTS fleet_work_order_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    work_order_id INTEGER NOT NULL REFERENCES fleet_work_orders(id),
    user_id INTEGER, body TEXT NOT NULL, at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_fwo_events ON fleet_work_order_events(work_order_id);`);
  const cols = d.prepare('PRAGMA table_info(fleet_services)').all().map((c) => c.name);
  if (!cols.includes('work_order_id')) d.exec('ALTER TABLE fleet_services ADD COLUMN work_order_id INTEGER');
});
// 148: ENTRADA PREVISTA NA OFICINA (OS ainda não iniciada). Com ela, a OS APROVADA aparece no calendário da Frota e pode
// ser remarcada lá (src/frota/calendario.js › rescheduleOrder). Opcional; ao iniciar, vale a data real de entrada.
migration('148_os_entrada_prevista', (d) => {
  const cols = d.prepare('PRAGMA table_info(fleet_work_orders)').all().map((c) => c.name);
  if (!cols.includes('planned_date')) d.exec('ALTER TABLE fleet_work_orders ADD COLUMN planned_date TEXT');
});

export const KINDS = { preventiva: 'Preventiva', corretiva: 'Corretiva', sinistro: 'Sinistro (acidente)', revisao: 'Revisão (do fabricante)' };
export const STATUS = { aberta: 'Aberta', orcamento: 'Aguardando aprovação do orçamento', aprovada: 'Aprovada', em_execucao: 'Em execução', concluida: 'Concluída', cancelada: 'Cancelada' };
export const ITEM_KINDS = { peca: 'Peça', servico: 'Serviço / mão de obra' };
export const FILE_KINDS = { orcamento: 'Orçamento', nota: 'Nota fiscal / recibo', foto: 'Foto', outro: 'Outro' };
const OPEN = ['aberta', 'orcamento', 'aprovada', 'em_execucao'];
const SERVICE_KIND = { preventiva: 'preventiva', corretiva: 'corretiva', sinistro: 'sinistro', revisao: 'revisao' };
export const MAX_ITEMS = 100;
export const MAX_FILES = 30;
const MAX_FILE = 10 * 1024 * 1024;
const FILE_MIMES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
const DIR = path.join(DATA_DIR, 'manutencao');

const now = () => Math.floor(Date.now() / 1000);
const today = () => frota.today();
const fail = (code, msg, status = 400) => Object.assign(new ValidationError(code, msg), { status });
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const longTxt = (v, max = 3000) => { const s = String(v ?? '').trim(); return s ? s.slice(0, max) : null; };
const truthy = (v) => v === true || v === 1 || v === '1' || v === 'true' || v === 'on' || v === 'sim';
export const osNumber = (n) => `OS-${String(n).padStart(5, '0')}`;
const brl = (c) => (Number(c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const brDate = (iso) => (iso ? iso.split('-').reverse().join('/') : '');

/** Valor em reais (1.234,56 / 1234.56 / número) → centavos. */
export function parseCents(v, label = 'Valor') {
  if (v === '' || v == null) return null;
  if (typeof v === 'number') { if (!Number.isFinite(v) || v < 0 || v >= 1e8) throw fail('VALOR_INVALIDO', `${label} inválido`); return Math.round(v * 100); }
  const s = String(v).replace(/[R$\s]/g, '');
  const n = s.includes(',') ? Number(s.replace(/\./g, '').replace(',', '.')) : /^\d{1,3}(\.\d{3})+$/.test(s) ? Number(s.replace(/\./g, '')) : Number(s);
  if (!Number.isFinite(n) || n < 0 || n >= 1e8) throw fail('VALOR_INVALIDO', `${label} inválido`);
  return Math.round(n * 100);
}
/** Quantidade (1 / 1,5 / 2.25) → milésimos. */
function parseQty(v) {
  if (v === '' || v == null) return 1000;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/\s/g, '').replace(',', '.'));
  if (!Number.isFinite(n) || n <= 0 || n > 100000) throw fail('QTD_INVALIDA', 'Quantidade inválida');
  return Math.round(n * 1000);
}
const parseKm = (v) => {
  if (v === '' || v == null) return null;
  const n = Number(String(v).replace(/[.\s]|km/gi, '').replace(',', '.'));
  if (!Number.isFinite(n) || n < 0 || n > 9_999_999) throw fail('KM_INVALIDO', 'Quilometragem inválida');
  return Math.round(n);
};
const dateOr = (v, label, fallback = null) => { if (v === '' || v == null) return fallback; const d = isoDate(v); if (!d) throw fail('DATA_INVALIDA', `${label}: data inválida`); return d; };

// ---------- quem pode ----------
function human(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Somente funcionários mexem nas ordens de serviço. O Lion não abre, edita nem aprova OS.');
  return actor.user;
}
function viewer(actor) { const u = human(actor); requirePerm(actor, 'manutencao.ver', 'Sem permissão: ver as ordens de serviço de manutenção'); return u; }
function editor(actor) { const u = human(actor); requirePerm(actor, 'manutencao.editar', 'Sem permissão: abrir e editar ordens de serviço de manutenção'); return u; }
function approver(actor) { const u = human(actor); requirePerm(actor, 'manutencao.aprovar', 'Sem permissão: aprovar orçamentos de manutenção'); return u; }
const who = (u) => ({ type: 'user', id: u.id });

function log(woId, userId, body) {
  db.prepare('INSERT INTO fleet_work_order_events (work_order_id, user_id, body, at) VALUES (?, ?, ?, ?)').run(woId, userId || null, body, now());
}
function rowOf(cid, id) {
  const w = db.prepare('SELECT * FROM fleet_work_orders WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!w) throw fail('NAO_ENCONTRADO', 'Ordem de serviço não encontrada', 404);
  return w;
}
function vehicleOf(cid, id) {
  const v = db.prepare('SELECT * FROM fleet_vehicles WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!v) throw fail('VEICULO_INVALIDO', 'Escolha um veículo da frota', 404);
  return v;
}
function needStatus(w, list, msg) { if (!list.includes(w.status)) throw fail('SITUACAO_INVALIDA', msg || `Não é possível nesta situação (${STATUS[w.status]})`, 409); }
const activeItems = (woId) => db.prepare('SELECT * FROM fleet_work_order_items WHERE work_order_id = ? AND removed_at IS NULL ORDER BY position, id').all(woId);
const recalc = (woId) => {
  const total = db.prepare('SELECT COALESCE(SUM(total_cents), 0) FROM fleet_work_order_items WHERE work_order_id = ? AND removed_at IS NULL').pluck().get(woId);
  db.prepare('UPDATE fleet_work_orders SET total_cents = ?, updated_at = ? WHERE id = ?').run(total, now(), woId);
  return total;
};

/** Oficina: fornecedor do cadastro (supplier_id) ou nome + CNPJ/CPF digitados. Sem nada informado, não muda. */
function supplierData(cid, b, cur = {}) {
  if (b.supplier_id != null && b.supplier_id !== '') {
    const s = db.prepare('SELECT id, name, cnpj FROM suppliers WHERE id = ? AND company_id = ?').get(Number(b.supplier_id), cid);
    if (!s) throw fail('FORNECEDOR_INVALIDO', 'Oficina não encontrada no cadastro de fornecedores');
    return { supplier_id: s.id, supplier_name: s.name, supplier_doc: s.cnpj };
  }
  if (b.supplier_id === undefined && b.supplier_name === undefined && b.supplier_doc === undefined) return {};
  const keep = !cur.supplier_id; // texto livre anterior continua valendo no que não veio
  const name = b.supplier_name !== undefined ? txt(b.supplier_name, 160) : (keep ? cur.supplier_name ?? null : null);
  const raw = b.supplier_doc !== undefined ? String(b.supplier_doc ?? '').replace(/\D/g, '') : (keep ? cur.supplier_doc ?? '' : '');
  if (raw && !docOf(raw)) throw fail('DOC_INVALIDO', 'CNPJ/CPF da oficina inválido');
  return { supplier_id: null, supplier_name: name, supplier_doc: raw || null };
}

// ---------- leitura ----------
const SELECT = `SELECT w.*, v.brand, v.model, v.year, v.status AS vehicle_status, uc.name AS created_by_name, ua.name AS approved_by_name,
    (SELECT COUNT(*) FROM fleet_work_order_files f WHERE f.work_order_id = w.id) AS files
  FROM fleet_work_orders w JOIN fleet_vehicles v ON v.id = w.vehicle_id
  LEFT JOIN users uc ON uc.id = w.created_by LEFT JOIN users ua ON ua.id = w.approved_by`;
const decorate = (w, day = today()) => ({
  ...w, code: osNumber(w.number), kind_label: KINDS[w.kind] || w.kind, status_label: STATUS[w.status] || w.status,
  vehicle_label: [w.brand, w.model, w.year].filter(Boolean).join(' '),
  late: w.status === 'em_execucao' && !!w.expected_return && w.expected_return < day,
  open: OPEN.includes(w.status),
});

// 215 (P-212c): a tela recebe até 500 OS; `listOrdersInfo` diz também quantas o filtro tem ({ list, total, limite, cortada }).
export const OS_MAX = 500;
export const listOrders = (cid, actor, f = {}) => listOrdersInfo(cid, actor, f).list;
export function listOrdersInfo(cid, actor, { status = 'abertas', vehicle_id = '', q = '' } = {}) {
  viewer(actor);
  const where = ['w.company_id = ?']; const args = [cid];
  if (status === 'abertas') { where.push(`w.status IN (${OPEN.map(() => '?').join(',')})`); args.push(...OPEN); }
  else if (status === 'atrasadas') { where.push("w.status = 'em_execucao' AND w.expected_return IS NOT NULL AND w.expected_return < ?"); args.push(today()); }
  else if (STATUS[status]) { where.push('w.status = ?'); args.push(status); }
  if (vehicle_id) { where.push('w.vehicle_id = ?'); args.push(Number(vehicle_id)); }
  const s = txt(q, 80);
  if (s) {
    const n = Number(String(s).replace(/\D/g, ''));
    // 219 (P-215c): problema e oficina procurados sem acento e sem diferença de maiúsculas; placa e número como antes
    where.push('(w.plate LIKE ? OR w.problem LIKE ? OR w.supplier_name LIKE ? OR w.number = ? OR instr(crm_norm(w.problem), ?) > 0 OR instr(crm_norm(w.supplier_name), ?) > 0)');
    args.push(`%${s.toUpperCase().replace(/[^A-Z0-9]/g, '')}%`, `%${s}%`, `%${s}%`, Number.isFinite(n) && n ? n : -1, semAcento(s), semAcento(s));
  }
  // 219 (P-215b): o filtro de unidade (carro da OS) entra na consulta — o corte de 500 e o total já são só das OS que a
  // pessoa restrita enxerga (antes: cortava 500 da empresa, tirava as de outra unidade depois e não informava o total).
  const sc = scopeOf(actor, cid);
  const escopoSql = vehicleRecordScopeSql(sc, 'w');
  if (escopoSql) where.push(escopoSql.replace(/^ AND /, ''));
  const day = today();
  const rows = db.prepare(`${SELECT} WHERE ${where.join(' AND ')}
    ORDER BY CASE w.status WHEN 'orcamento' THEN 0 WHEN 'em_execucao' THEN 1 WHEN 'aprovada' THEN 2 WHEN 'aberta' THEN 3 ELSE 4 END, w.number DESC LIMIT ${OS_MAX}`).all(...args);
  return comTotal({ brutas: rows, visiveis: keepInScope(cid, sc, rows).map((w) => decorate(w, day)), teto: OS_MAX,
    contar: () => db.prepare(`SELECT COUNT(*) FROM fleet_work_orders w JOIN fleet_vehicles v ON v.id = w.vehicle_id WHERE ${where.join(' AND ')}`).pluck().get(...args) });
}

export function orderDetail(cid, actor, id) {
  viewer(actor);
  const w = rowOf(cid, id);
  const x = db.prepare(`${SELECT} WHERE w.id = ?`).get(w.id);
  const items = activeItems(w.id).map((i) => ({ ...i, kind_label: ITEM_KINDS[i.kind] || i.kind, qty: i.qty_milli / 1000 }));
  const files = db.prepare(`SELECT f.id, f.kind, f.name, f.mime, f.size, f.at, u.name AS user_name FROM fleet_work_order_files f
    LEFT JOIN users u ON u.id = f.user_id WHERE f.work_order_id = ? ORDER BY f.at, f.id`).all(w.id).map((f) => ({ ...f, kind_label: FILE_KINDS[f.kind] || f.kind }));
  const history = db.prepare(`SELECT e.body, e.at, u.name AS user_name FROM fleet_work_order_events e LEFT JOIN users u ON u.id = e.user_id
    WHERE e.work_order_id = ? ORDER BY e.at, e.id`).all(w.id);
  const fin = w.fin_entry_id ? db.prepare('SELECT id, status, amount_cents, due_date, paid_at FROM fin_entries WHERE id = ? AND company_id = ?').get(w.fin_entry_id, cid) : null;
  return {
    ...decorate(x), items, files, history, fin_entry: fin || null,
    can_edit: can(actor, 'manutencao.editar'), can_approve: can(actor, 'manutencao.aprovar'),
  };
}

// ---------- abrir e editar ----------
export function createOrder(cid, actor, b = {}) {
  const u = editor(actor);
  const v = vehicleOf(cid, b.vehicle_id);
  if (!vehicleInScope(cid, scopeOf(actor, cid), v.id)) throw outOfScope();
  if (['vendido'].includes(v.status)) throw fail('VEICULO_INVALIDO', 'Este veículo está marcado como vendido');
  const kind = KINDS[b.kind] ? b.kind : null;
  if (!kind) throw fail('TIPO_INVALIDO', 'Escolha o tipo: preventiva, corretiva, sinistro ou revisão');
  const problem = longTxt(b.problem);
  if (!problem) throw fail('SEM_DESCRICAO', 'Descreva o problema ou o serviço pedido');
  const km = parseKm(b.km);
  const opened = dateOr(b.opened_date, 'Data de abertura', today());
  const expected = dateOr(b.expected_return, 'Previsão de retorno');
  if (expected && expected < opened) throw fail('DATA_INVALIDA', 'A previsão de retorno é antes da abertura');
  const sup = supplierData(cid, b);
  const t = now();
  const id = db.transaction(() => {
    const number = (db.prepare('SELECT MAX(number) FROM fleet_work_orders WHERE company_id = ?').pluck().get(cid) || 0) + 1;
    const nid = Number(db.prepare(`INSERT INTO fleet_work_orders (company_id, number, vehicle_id, plate, kind, status, km, problem, supplier_id, supplier_name, supplier_doc,
        opened_date, expected_return, notes, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'aberta', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(cid, number, v.id, v.plate, kind, km ?? v.km ?? null, problem, sup.supplier_id ?? null, sup.supplier_name ?? null, sup.supplier_doc ?? null,
        opened, expected, longTxt(b.notes, 2000), u.id, t, t).lastInsertRowid);
    if (km != null) frota.bumpKm(v, km);
    log(nid, u.id, `${osNumber(number)} aberta (${KINDS[kind]})`);
    audit(cid, who(u), 'manutencao.os_aberta', 'fleet_work_order', nid, { vehicle_id: v.id, plate: v.plate, kind });
    return nid;
  })();
  return orderDetail(cid, actor, id);
}

export function updateOrder(cid, actor, id, b = {}) {
  const u = editor(actor);
  const w = rowOf(cid, id);
  needStatus(w, OPEN, 'OS concluída ou cancelada não se edita');
  const set = {};
  const changes = [];
  if (b.kind !== undefined && b.kind !== w.kind) { if (!KINDS[b.kind]) throw fail('TIPO_INVALIDO', 'Tipo inválido'); set.kind = b.kind; changes.push(`Tipo: ${KINDS[b.kind]}`); }
  if (b.problem !== undefined) { const p = longTxt(b.problem); if (!p) throw fail('SEM_DESCRICAO', 'Descreva o problema'); if (p !== w.problem) { set.problem = p; changes.push('Descrição alterada'); } }
  if (b.km !== undefined) { const k = parseKm(b.km); if (k !== w.km) { set.km = k; changes.push(`Km: ${k ?? '—'}`); } }
  if (b.expected_return !== undefined) {
    const e = dateOr(b.expected_return, 'Previsão de retorno');
    if (e && e < w.opened_date) throw fail('DATA_INVALIDA', 'A previsão de retorno é antes da abertura');
    if (e !== w.expected_return) { set.expected_return = e; changes.push(`Previsão de retorno: ${e ? brDate(e) : 'sem previsão'}`); }
  }
  if (b.planned_date !== undefined) { // 148: entrada prevista na oficina (só antes de iniciar)
    const pd = dateOr(b.planned_date, 'Entrada prevista na oficina');
    if (pd !== (w.planned_date || null)) {
      if (w.status === 'em_execucao') throw fail('SITUACAO_INVALIDA', 'A OS já está em execução: a entrada na oficina já foi registrada', 409);
      if (pd && pd < w.opened_date) throw fail('DATA_INVALIDA', 'A entrada prevista é antes da abertura da OS');
      set.planned_date = pd; changes.push(`Entrada prevista na oficina: ${pd ? brDate(pd) : 'sem data'}`);
    }
  }
  if (b.notes !== undefined) set.notes = longTxt(b.notes, 2000);
  const sup = supplierData(cid, b, w);
  if (Object.keys(sup).length && (sup.supplier_id !== w.supplier_id || sup.supplier_name !== w.supplier_name || sup.supplier_doc !== w.supplier_doc)) {
    if (['aprovada', 'em_execucao'].includes(w.status)) throw fail('SITUACAO_INVALIDA', 'A oficina não muda depois da aprovação do orçamento (cancele e abra outra OS)', 409);
    Object.assign(set, sup); changes.push(`Oficina: ${sup.supplier_name || '—'}`);
  }
  const keys = Object.keys(set);
  if (!keys.length) return orderDetail(cid, actor, w.id);
  db.prepare(`UPDATE fleet_work_orders SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...Object.values(set), now(), w.id);
  if (set.km != null) frota.bumpKm(vehicleOf(cid, w.vehicle_id), set.km);
  if (changes.length) log(w.id, u.id, changes.join(' · '));
  audit(cid, who(u), 'manutencao.os_editada', 'fleet_work_order', w.id, { campos: keys, ...('expected_return' in set ? { previsao: { de: w.expected_return || null, para: set.expected_return || null } } : {}), ...('planned_date' in set ? { entrada_prevista: { de: w.planned_date || null, para: set.planned_date || null } } : {}) }); // 146: previsão de término de/para (usada no calendário da Frota)
  return orderDetail(cid, actor, w.id);
}

/**
 * Itens do orçamento: a lista enviada passa a ser o orçamento. Itens que saíram ficam marcados como
 * retirados (não se apagam). Só enquanto a OS está aberta ou aguardando aprovação.
 */
export function setItems(cid, actor, id, items = []) {
  const u = editor(actor);
  const w = rowOf(cid, id);
  needStatus(w, ['aberta', 'orcamento'], 'Depois de aprovado, o orçamento não muda (cancele e abra outra OS, ou registre a diferença ao concluir)');
  if (!Array.isArray(items)) throw fail('ITENS_INVALIDOS', 'Envie a lista de itens');
  if (items.length > MAX_ITEMS) throw fail('MUITOS_ITENS', `Limite de ${MAX_ITEMS} itens por orçamento`);
  const clean = items.map((it, i) => {
    const description = txt(it.description, 200);
    if (!description) throw fail('ITEM_INVALIDO', `Item ${i + 1}: descreva a peça ou o serviço`);
    const kind = ITEM_KINDS[it.kind] ? it.kind : 'peca';
    const qty = parseQty(it.qty);
    const unit = parseCents(it.unit ?? it.unit_value, `Item ${i + 1}: valor unitário`);
    if (unit == null) throw fail('VALOR_INVALIDO', `Item ${i + 1}: informe o valor unitário`);
    return { kind, description, qty_milli: qty, unit_cents: unit, total_cents: Math.round(qty * unit / 1000), position: i };
  });
  const t = now();
  const total = db.transaction(() => {
    db.prepare('UPDATE fleet_work_order_items SET removed_at = ?, removed_by = ? WHERE work_order_id = ? AND removed_at IS NULL').run(t, u.id, w.id);
    const ins = db.prepare('INSERT INTO fleet_work_order_items (work_order_id, kind, description, qty_milli, unit_cents, total_cents, position, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
    for (const it of clean) ins.run(w.id, it.kind, it.description, it.qty_milli, it.unit_cents, it.total_cents, it.position, u.id, t);
    const tot = recalc(w.id);
    log(w.id, u.id, `Orçamento atualizado: ${clean.length} item(ns), total ${brl(tot)}`);
    return tot;
  })();
  audit(cid, who(u), 'manutencao.orcamento', 'fleet_work_order', w.id, { itens: clean.length, total_cents: total });
  return orderDetail(cid, actor, w.id);
}

// ---------- fluxo ----------
/** Aberta → aguardando aprovação (precisa de oficina e de ao menos um item com valor). */
export function submitQuote(cid, actor, id) {
  const u = editor(actor);
  const w = rowOf(cid, id);
  needStatus(w, ['aberta'], 'Só uma OS aberta vai para aprovação');
  if (!w.supplier_id && !w.supplier_name) throw fail('SEM_OFICINA', 'Informe a oficina antes de pedir a aprovação');
  const items = activeItems(w.id);
  if (!items.length || w.total_cents <= 0) throw fail('SEM_ITENS', 'Lance os itens do orçamento (peças e serviços com valor) antes de pedir a aprovação');
  db.prepare("UPDATE fleet_work_orders SET status = 'orcamento', submitted_by = ?, submitted_at = ?, updated_at = ? WHERE id = ?").run(u.id, now(), now(), w.id);
  log(w.id, u.id, `Orçamento enviado para aprovação: ${brl(w.total_cents)}`);
  audit(cid, who(u), 'manutencao.orcamento_enviado', 'fleet_work_order', w.id, { total_cents: w.total_cents });
  return orderDetail(cid, actor, w.id);
}

/** Aprovação do orçamento: só pessoa com manutencao.aprovar (nunca o Lion). Guarda quem, quando e o total. */
export function approve(cid, actor, id, b = {}) {
  const u = approver(actor);
  const w = rowOf(cid, id);
  needStatus(w, ['orcamento'], 'Só um orçamento aguardando aprovação pode ser aprovado');
  const total = recalc(w.id);
  if (total <= 0) throw fail('SEM_ITENS', 'Orçamento sem valor');
  // confirmação do valor que a pessoa viu na tela (evita aprovar um orçamento que mudou no meio do caminho)
  if (b.total_cents !== undefined && b.total_cents !== null && Number(b.total_cents) !== total) throw fail('ORCAMENTO_MUDOU', `O orçamento mudou (agora ${brl(total)}). Confira e aprove de novo.`, 409);
  // Governança (067): alçada de aprovação. Sem regra cadastrada, passa direto (como antes).
  // 137: quem abriu a OS e quem enviou o orçamento para aprovação são os solicitantes (como na Compra: created_by + submitted_by)
  const alc = checkAlcada(cid, 'os', total, actor, { requesterId: [w.created_by, w.submitted_by].filter(Boolean), refId: w.id, comentario: b.note });
  if (!alc.concluida) {
    log(w.id, u.id, `✍️ ${alc.mensagem} — etapa ${alc.etapa} aprovada por ${u.name || `usuário ${u.id}`}: ${brl(total)}`);
    return { ...orderDetail(cid, actor, w.id), alcada: alc };
  }
  const t = now();
  db.prepare("UPDATE fleet_work_orders SET status = 'aprovada', approved_by = ?, approved_at = ?, approved_total_cents = ?, updated_at = ? WHERE id = ?").run(u.id, t, total, t, w.id);
  const note = txt(b.note, 300);
  log(w.id, u.id, `✅ Orçamento aprovado por ${u.name || `usuário ${u.id}`}: ${brl(total)}${note ? ` · ${note}` : ''}`);
  audit(cid, who(u), 'manutencao.orcamento_aprovado', 'fleet_work_order', w.id, { total_cents: total });
  return alc.regra ? { ...orderDetail(cid, actor, w.id), alcada: alc } : orderDetail(cid, actor, w.id);
}

/** Reprovação: volta para "aberta" com o motivo (a oficina refaz o orçamento). */
export function reject(cid, actor, id, b = {}) {
  const u = approver(actor);
  const w = rowOf(cid, id);
  needStatus(w, ['orcamento'], 'Só um orçamento aguardando aprovação pode ser reprovado');
  const reason = txt(b.reason, 500);
  if (!reason) throw fail('SEM_MOTIVO', 'Diga o motivo da reprovação');
  const t = now();
  db.prepare("UPDATE fleet_work_orders SET status = 'aberta', rejected_by = ?, rejected_at = ?, reject_reason = ?, updated_at = ? WHERE id = ?").run(u.id, t, reason, t, w.id);
  registrarReprovacao(cid, 'os', w.id, actor, { valorCents: w.total_cents, comentario: reason });
  log(w.id, u.id, `❌ Orçamento reprovado: ${reason}`);
  audit(cid, who(u), 'manutencao.orcamento_reprovado', 'fleet_work_order', w.id, { reason });
  return orderDetail(cid, actor, w.id);
}

/** Aprovada → em execução: o carro fica "Em manutenção" na Frota. */
export function start(cid, actor, id, b = {}) {
  const u = editor(actor);
  const w = rowOf(cid, id);
  needStatus(w, ['aprovada'], 'Só uma OS aprovada entra em execução');
  const v = vehicleOf(cid, w.vehicle_id);
  const use = db.prepare("SELECT customer_name FROM fleet_uses WHERE vehicle_id = ? AND returned_at IS NULL AND kind <> 'reserva' LIMIT 1").get(v.id);
  if (use) throw fail('VEICULO_EM_USO', `O carro está com ${use.customer_name || 'alguém'}. Registre a devolução na Frota antes de mandar para a oficina.`, 409);
  const day = dateOr(b.started_date, 'Data de entrada na oficina', today());
  if (day < w.opened_date) throw fail('DATA_INVALIDA', 'A entrada na oficina é antes da abertura da OS');
  const expected = b.expected_return !== undefined ? dateOr(b.expected_return, 'Previsão de retorno') : w.expected_return;
  if (expected && expected < day) throw fail('DATA_INVALIDA', 'A previsão de retorno é antes da entrada na oficina');
  const t = now();
  db.transaction(() => {
    const prev = v.status === 'manutencao' ? (w.vehicle_prev_status || 'disponivel') : v.status;
    db.prepare("UPDATE fleet_work_orders SET status = 'em_execucao', started_date = ?, expected_return = ?, vehicle_prev_status = ?, updated_at = ? WHERE id = ?").run(day, expected, prev, t, w.id);
    db.prepare("UPDATE fleet_vehicles SET status = 'manutencao', updated_at = ? WHERE id = ?").run(t, v.id);
    log(w.id, u.id, `🔧 Em execução desde ${brDate(day)}${expected ? ` · previsão de retorno ${brDate(expected)}` : ''} · carro indisponível na Frota`);
  })();
  audit(cid, who(u), 'manutencao.os_execucao', 'fleet_work_order', w.id, { vehicle_id: v.id });
  return orderDetail(cid, actor, w.id);
}

/** Libera o carro se não houver outra OS em execução para ele. */
function releaseVehicle(w, t) {
  const other = db.prepare("SELECT 1 FROM fleet_work_orders WHERE vehicle_id = ? AND status = 'em_execucao' AND id <> ?").get(w.vehicle_id, w.id);
  if (other) return;
  const v = db.prepare('SELECT status FROM fleet_vehicles WHERE id = ?').get(w.vehicle_id);
  if (v?.status !== 'manutencao') return; // alguém já mudou a situação à mão: respeita
  const back = ['disponivel', 'reservado', 'uso_interno', 'inativo'].includes(w.vehicle_prev_status) ? w.vehicle_prev_status : 'disponivel';
  db.prepare('UPDATE fleet_vehicles SET status = ?, updated_at = ? WHERE id = ?').run(back, t, w.vehicle_id);
}

/**
 * Conclusão: custo final (padrão = total aprovado; acima dele exige justificativa), vira manutenção "feita"
 * do carro (rentabilidade) e, se pedido, uma conta a pagar EM ABERTO no Financeiro (nunca paga sozinha).
 */
export function finish(cid, actor, id, b = {}) {
  const u = editor(actor);
  const w = rowOf(cid, id);
  needStatus(w, ['em_execucao'], 'Só uma OS em execução pode ser concluída');
  const day = dateOr(b.finished_date, 'Data de conclusão', today());
  if (w.started_date && day < w.started_date) throw fail('DATA_INVALIDA', 'A conclusão é antes da entrada na oficina');
  const cost = parseCents(b.final_cost, 'Custo final') ?? w.approved_total_cents;
  if (!(cost > 0)) throw fail('VALOR_INVALIDO', 'Informe o custo final');
  const note = longTxt(b.final_note, 1000);
  if (cost > w.approved_total_cents && !note) throw fail('JUSTIFICATIVA', `O custo final (${brl(cost)}) passa do aprovado (${brl(w.approved_total_cents)}): explique a diferença`);
  const km = b.km !== undefined && b.km !== '' ? parseKm(b.km) : w.km;
  const payable = truthy(b.conta_pagar);
  let doc = null;
  if (payable) {
    requirePerm(actor, 'financeiro.editar', 'Sem permissão para lançar a conta a pagar no Financeiro (precisa de financeiro.editar). Conclua sem a conta a pagar e peça ao financeiro.');
    doc = docOf(w.supplier_doc);
    if (!doc) throw fail('SEM_CNPJ', 'Para gerar a conta a pagar, a oficina precisa de CNPJ (cadastre o fornecedor ou informe o CNPJ na OS)');
    // 180: pagamentos da OS já gerados em rascunho (170, src/frota/os-170.js) — outra conta aqui pagaria a oficina em dobro
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'p170_fin_drafts'").get() && db.prepare("SELECT 1 FROM p170_fin_drafts WHERE company_id = ? AND origin = 'os' AND origin_id = ? AND status <> 'descartado'").get(cid, w.id)) {
      throw fail('JA_GERADO', 'Os pagamentos desta OS já foram gerados em rascunho (aba Financeiro da OS): conclua sem marcar a conta a pagar, ou descarte os rascunhos antes', 409);
    }
  }
  const due = payable ? dateOr(b.due_date, 'Vencimento') : null;
  const t = now();
  db.transaction(() => {
    // 1) manutenção feita no histórico do carro (entra na rentabilidade; revisão recalcula a próxima)
    frota.addService(cid, actor, w.vehicle_id, {
      kind: SERVICE_KIND[w.kind], status: 'feita', date: day, km: km ?? '', cost: cost / 100,
      description: `${osNumber(w.number)} — ${w.problem}`.slice(0, 2000), supplier_name: w.supplier_name || '', supplier_id: w.supplier_id || '',
    });
    const sid = db.prepare('SELECT id FROM fleet_services WHERE vehicle_id = ? AND company_id = ? ORDER BY id DESC LIMIT 1').pluck().get(w.vehicle_id, cid);
    db.prepare('UPDATE fleet_services SET work_order_id = ? WHERE id = ?').run(w.id, sid);
    // 2) conta a pagar (opcional), sempre em aberto
    let finId = null;
    if (payable) {
      const e = createEntry(cid, actor, {
        audience: 'fornecedor', doc, name: w.supplier_name || '', description: `Manutenção ${osNumber(w.number)} · ${w.plate}`.slice(0, 200), ref: osNumber(w.number),
        amount: (cost / 100).toFixed(2), due_date: due || '', plate: w.plate, visible: 0, source: 'manutencao', source_ref: `os:${w.id}`,
        notes: `Gerada ao concluir a ${osNumber(w.number)} (${KINDS[w.kind]}). Dar baixa só depois de pagar.`,
      });
      finId = e.id;
    }
    db.prepare(`UPDATE fleet_work_orders SET status = 'concluida', finished_date = ?, final_cost_cents = ?, final_note = ?, km = COALESCE(?, km),
      service_id = ?, fin_entry_id = ?, updated_at = ? WHERE id = ?`).run(day, cost, note, km, sid, finId, t, w.id);
    releaseVehicle(w, t);
    log(w.id, u.id, `🏁 Concluída em ${brDate(day)} · custo final ${brl(cost)}${cost !== w.approved_total_cents ? ` (aprovado ${brl(w.approved_total_cents)})` : ''}${finId ? ' · conta a pagar lançada no Financeiro (em aberto)' : ''}${note ? ` · ${note}` : ''}`);
  })();
  audit(cid, who(u), 'manutencao.os_concluida', 'fleet_work_order', w.id, { final_cost_cents: cost, conta_pagar: payable });
  return orderDetail(cid, actor, w.id);
}

/** Cancelar (qualquer situação em aberto), com motivo. Nada é apagado; o carro é liberado se estava na oficina. */
export function cancel(cid, actor, id, b = {}) {
  const u = editor(actor);
  const w = rowOf(cid, id);
  needStatus(w, OPEN, 'Esta OS já foi encerrada');
  const reason = txt(b.reason, 500);
  if (!reason) throw fail('SEM_MOTIVO', 'Diga o motivo do cancelamento');
  const t = now();
  db.transaction(() => {
    db.prepare("UPDATE fleet_work_orders SET status = 'cancelada', cancel_reason = ?, canceled_by = ?, canceled_at = ?, updated_at = ? WHERE id = ?").run(reason, u.id, t, t, w.id);
    if (w.status === 'em_execucao') releaseVehicle(w, t);
    log(w.id, u.id, `🚫 Cancelada: ${reason}`);
  })();
  audit(cid, who(u), 'manutencao.os_cancelada', 'fleet_work_order', w.id, { reason, de: w.status });
  return orderDetail(cid, actor, w.id);
}

// ---------- anexos ----------
export function addFile(cid, actor, id, file, kind = 'outro') {
  const u = editor(actor);
  const w = rowOf(cid, id);
  if (!file?.buffer?.length) throw fail('SEM_ARQUIVO', 'Escolha o arquivo');
  if (file.buffer.length > MAX_FILE) throw fail('ARQUIVO_GRANDE', 'O arquivo passa de 10 MB');
  const mime = sniffMime(file.buffer);
  if (!FILE_MIMES.includes(mime)) throw fail('ARQUIVO_INVALIDO', 'Envie PDF ou imagem (JPG, PNG ou WEBP)');
  if (db.prepare('SELECT COUNT(*) FROM fleet_work_order_files WHERE work_order_id = ?').pluck().get(w.id) >= MAX_FILES) throw fail('MUITOS_ARQUIVOS', `Limite de ${MAX_FILES} anexos por OS`);
  const k = FILE_KINDS[kind] ? kind : (mime.startsWith('image/') ? 'foto' : 'outro');
  fs.mkdirSync(DIR, { recursive: true });
  const name = `${crypto.randomBytes(12).toString('hex')}.bin`;
  fs.writeFileSync(path.join(DIR, name), encrypt(file.buffer, `manutencao:${name}`));
  const label = txt(file.originalname, 120) || (mime === 'application/pdf' ? 'documento.pdf' : 'imagem');
  db.prepare('INSERT INTO fleet_work_order_files (work_order_id, kind, file, name, mime, size, user_id, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(w.id, k, name, label, mime, file.buffer.length, u.id, now());
  db.prepare('UPDATE fleet_work_orders SET updated_at = ? WHERE id = ?').run(now(), w.id);
  log(w.id, u.id, `📎 Anexo (${FILE_KINDS[k]}): ${label}`);
  audit(cid, who(u), 'manutencao.anexo', 'fleet_work_order', w.id, { name: label, kind: k });
  return orderDetail(cid, actor, w.id);
}
export function readFile(cid, actor, id, fileId) {
  viewer(actor);
  const w = rowOf(cid, id);
  const f = db.prepare('SELECT * FROM fleet_work_order_files WHERE id = ? AND work_order_id = ?').get(Number(fileId), w.id);
  if (!f) throw fail('NAO_ENCONTRADO', 'Anexo não encontrado', 404);
  const full = path.join(DIR, path.basename(f.file));
  if (!fs.existsSync(full)) throw fail('NAO_ENCONTRADO', 'Arquivo não encontrado', 404);
  return { buffer: decrypt(fs.readFileSync(full), `manutencao:${f.file}`), name: f.name, mime: f.mime };
}

// ---------- resumo, revisões e painel ----------
/** Contadores (sem checar permissão: uso interno do painel e do resumo). scope = unidades do restrito (null = todas, consulta igual). */
export function companySummary(cid, scope = null) {
  const day = today();
  const c = db.prepare(`SELECT
      SUM(status IN ('aberta','orcamento','aprovada','em_execucao')) AS abertas,
      SUM(status = 'aberta') AS sem_orcamento,
      SUM(status = 'orcamento') AS aguardando_aprovacao,
      COALESCE(SUM(CASE WHEN status = 'orcamento' THEN total_cents END), 0) AS aguardando_aprovacao_cents,
      SUM(status = 'aprovada') AS aprovadas,
      SUM(status = 'em_execucao') AS em_execucao,
      SUM(status = 'em_execucao' AND expected_return IS NOT NULL AND expected_return < @day) AS atrasadas,
      COALESCE(SUM(CASE WHEN status = 'concluida' AND substr(finished_date, 1, 7) = @month THEN final_cost_cents END), 0) AS custo_mes_cents,
      SUM(status = 'concluida' AND substr(finished_date, 1, 7) = @month) AS concluidas_mes
    FROM fleet_work_orders WHERE company_id = @cid${vehicleScopeSql(scope)}`).get({ cid, day, month: day.slice(0, 7) });
  return Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v ?? 0]));
}

/** Revisões chegando ou vencidas (cálculo da Frota) e se o carro já tem OS em aberto. */
export function revisionAlerts(cid) {
  const open = new Set(db.prepare(`SELECT vehicle_id FROM fleet_work_orders WHERE company_id = ? AND status IN ('aberta','orcamento','aprovada','em_execucao')`).pluck().all(cid));
  return frota.listVehicles(cid).flatMap((v) => v.alerts.filter((a) => a.kind === 'revisao' && a.level !== 'info').map((a) => ({
    vehicle_id: v.id, plate: v.plate, model: [v.brand, v.model].filter(Boolean).join(' '), km: v.km, level: a.level, text: a.text, next_revision: v.next_revision, has_open_os: open.has(v.id),
  }))).sort((x, y) => (x.level === y.level ? (x.plate < y.plate ? -1 : 1) : x.level === 'vencido' ? -1 : 1));
}

export function summary(cid, actor) {
  viewer(actor);
  const rev = keepInScope(cid, scopeOf(actor, cid), revisionAlerts(cid));
  return { ...companySummary(cid, scopeOf(actor, cid)), revisoes: rev.length, revisoes_sem_os: rev.filter((r) => !r.has_open_os).length };
}

export function meta(cid, actor) {
  viewer(actor);
  return {
    kinds: KINDS, status: STATUS, item_kinds: ITEM_KINDS, file_kinds: FILE_KINDS, today: today(),
    can_edit: can(actor, 'manutencao.editar'), can_approve: can(actor, 'manutencao.aprovar'), can_fin: can(actor, 'financeiro.editar'),
    suppliers: db.prepare("SELECT id, name, cnpj, status FROM suppliers WHERE company_id = ? AND status <> 'bloqueado' ORDER BY name LIMIT 2000").all(cid),
    vehicles: keepInScope(cid, scopeOf(actor, cid), db.prepare("SELECT id, plate, brand, model, year, km, status FROM fleet_vehicles WHERE company_id = ? AND status <> 'vendido' ORDER BY plate").all(cid), (v) => v.id),
  };
}

// ---------- rotas (/api/manutencao) ----------
export function manutencaoRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Manutenção (OS):', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const b = (req) => req.body || {};
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE, files: 1 } });
  // M07: funcionário restrito às suas unidades só abre OS de carros das suas unidades
  r.use('/os/:id', scopeGuard(auth, (c, id) => db.prepare('SELECT vehicle_id FROM fleet_work_orders WHERE id = ? AND company_id = ?').pluck().get(id, c) ?? undefined));
  r.get('/meta', auth, wrap((req) => meta(cid(req), actor(req))));
  r.get('/resumo', auth, wrap((req) => summary(cid(req), actor(req))));
  r.get('/revisoes', auth, wrap((req) => { viewer(actor(req)); return { list: keepInScope(cid(req), scopeOf(actor(req), cid(req)), revisionAlerts(cid(req))) }; }));
  r.get('/os', auth, wrap((req) => listOrdersInfo(cid(req), actor(req), { status: String(req.query.status ?? 'abertas'), vehicle_id: String(req.query.vehicle_id || ''), q: String(req.query.q || '') }))); // 215: { list, total, limite, cortada }
  r.post('/os', auth, wrap((req) => createOrder(cid(req), actor(req), b(req))));
  r.use('/os/:id', fichaVersionada(auth, { tabela: 'fleet_work_orders', rotulo: 'esta ordem de serviço', entidades: ['fleet_work_order', 'os'], perms: ['manutencao.editar'] })); // 212
  r.get('/os/:id', auth, wrap((req) => orderDetail(cid(req), actor(req), req.params.id)));
  r.put('/os/:id', auth, wrap((req) => updateOrder(cid(req), actor(req), req.params.id, b(req))));
  r.put('/os/:id/itens', auth, wrap((req) => setItems(cid(req), actor(req), req.params.id, b(req).items)));
  r.post('/os/:id/enviar', auth, wrap((req) => submitQuote(cid(req), actor(req), req.params.id)));
  r.post('/os/:id/aprovar', auth, wrap((req) => approve(cid(req), actor(req), req.params.id, b(req))));
  r.post('/os/:id/reprovar', auth, wrap((req) => reject(cid(req), actor(req), req.params.id, b(req))));
  r.put('/os/:id/remarcar', auth, wrap((req) => rescheduleOrder(cid(req), actor(req), req.params.id, b(req)))); // 148: OS aprovada no calendário da Frota (escopo pela guarda de /os/:id)
  r.post('/os/:id/iniciar', auth, wrap((req) => start(cid(req), actor(req), req.params.id, b(req))));
  r.post('/os/:id/concluir', auth, wrap((req) => finish(cid(req), actor(req), req.params.id, b(req))));
  r.post('/os/:id/cancelar', auth, wrap((req) => cancel(cid(req), actor(req), req.params.id, b(req))));
  r.post('/os/:id/anexos', auth, upload.single('file'), wrap((req) => addFile(cid(req), actor(req), req.params.id, req.file, b(req).kind)));
  r.get('/os/:id/anexos/:fileId', auth, (req, res) => {
    try {
      const f = readFile(cid(req), actor(req), req.params.id, req.params.fileId);
      res.set({ 'Content-Type': f.mime, 'Content-Disposition': `${req.query.view === '1' ? 'inline' : 'attachment'}; filename="${encodeURIComponent(f.name)}"`, 'Cache-Control': 'private, no-store', 'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox" });
      res.send(f.buffer);
    } catch (err) { res.status(err.status || 404).json({ error: err.message, code: err.code || null }); }
  });
  return r;
}
