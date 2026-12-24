// ---------------------------------------------------------------------------
// Sinistros e seguros (Missão M10).
//  - APÓLICES: por veículo ou de frota (vários carros): seguradora, corretor, nº da apólice, vigência,
//    coberturas, franquia e prêmio. Alerta de apólices vencendo (lista e painel). A apólice ativa mais longa
//    de cada carro atualiza o "vencimento do seguro" da Frota (só para frente).
//    O prêmio NÃO é pago pelo sistema: opcionalmente vira UMA conta a pagar EM ABERTO no 💰 Financeiro
//    (source = 'seguro', sem placa), lançada por quem tem financeiro.editar. A 📈 Rentabilidade NÃO soma
//    essa conta (149: o seguro entra lá pelos DOCUMENTOS de seguro de cada carro, rateados pela vigência): um
//    caminho só, sem contar duas vezes.
//  - SINISTROS: veículo, data/local, tipo, condutor/cliente, saída da Frota, contrato e reserva (se houver),
//    B.O., terceiros, nº do sinistro na seguradora, franquia e valores (estimado, aprovado, indenizado,
//    cobrado do cliente). Fluxo: aberto → em análise → aguardando seguradora → aprovado → indenizado →
//    encerrado; ou negado → encerrado; cancelado a qualquer momento em aberto.
//  - DECISÕES COM DINHEIRO (seguradora aprovou/negou, indenização recebida, cobrar o cliente) só por pessoa
//    com sinistros.decidir (HUMAN_ONLY): o Lion e automações nunca decidem. Cobrar o cliente não cobra nada
//    sozinho: no máximo cria UMA conta a receber EM ABERTO no Financeiro (exige também financeiro.editar).
//  - Carro "Sinistrado" (indisponível) na Frota enquanto o sinistro o imobiliza (roubo/furto sempre).
//  - Botão para abrir uma OS de manutenção do tipo sinistro (M09) ligada ao sinistro.
//  - Anexos (fotos, B.O., laudos, PDF da apólice) cifrados em DATA_DIR/sinistros (backup dos arquivos).
//  - Nada é apagado: cancelar/retirar só marca. Histórico por apólice e por sinistro + auditoria (sinistros.*).
//  - Sem integração com seguradoras (nenhuma API disponível): tudo é lançado à mão.
// Documentação: docs/SINISTROS.md
// ---------------------------------------------------------------------------
import express from 'express';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, DATA_DIR } from '../db.js';
import { comTeto, levarTeto, comLista } from '../core/lista-teto.js'; // 221 (P-219a): sinistros e apólices informam o total do filtro
import { migration } from '../core/migrate.js';
import { audit, companyOf } from '../core/tenancy.js';
import { isoDate, ValidationError } from '../core/validate.js';
import { PermissionError, requirePerm, can } from '../core/permissions.js';
import { encrypt, decrypt, sniffMime } from '../crm/documents.js';
import { recusarOutraCarteira } from '../crm/carteira-197.js'; // 199 (P-197c): restrito à própria carteira não liga sinistro a cliente de outra
import * as frota from './store.js';                       // veículos (030)
import { createOrder, osNumber } from './ordens.js';        // OS de manutenção (047)
import { createEntry, docOf } from '../financeiro.js';      // contas a pagar/receber (035)
import './rentabilidade.js';                                // fin_entries.plate (037)
import { scopeOf, scopeGuard, keepInScope, visibleVehicleIds, vehicleInScope, outOfScope, vehicleScopeSql } from '../core/escopo.js'; // M07: restrito às suas unidades

migration('048_sinistros', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS fleet_insurance_policies (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    scope TEXT NOT NULL DEFAULT 'veiculo',      -- veiculo | frota
    policy_number TEXT NOT NULL,
    insurer_name TEXT NOT NULL, insurer_doc TEXT,
    broker_name TEXT, broker_doc TEXT,
    start_date TEXT NOT NULL, end_date TEXT NOT NULL,
    coverages TEXT,                             -- coberturas (uma por linha)
    franchise_cents INTEGER, premium_cents INTEGER, installments INTEGER,
    status TEXT NOT NULL DEFAULT 'ativa',       -- ativa | cancelada
    cancel_reason TEXT, canceled_by INTEGER, canceled_at INTEGER,
    fin_entry_id INTEGER,                       -- conta a pagar do prêmio (opcional, em aberto)
    notes TEXT,
    created_by INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_fip_company ON fleet_insurance_policies(company_id, status, end_date);
  CREATE TABLE IF NOT EXISTS fleet_insurance_policy_vehicles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    policy_id INTEGER NOT NULL REFERENCES fleet_insurance_policies(id),
    vehicle_id INTEGER NOT NULL REFERENCES fleet_vehicles(id),
    added_by INTEGER, added_at INTEGER NOT NULL,
    removed_at INTEGER, removed_by INTEGER      -- retirado da apólice (não se apaga)
  );
  CREATE INDEX IF NOT EXISTS idx_fipv_policy ON fleet_insurance_policy_vehicles(policy_id);
  CREATE INDEX IF NOT EXISTS idx_fipv_vehicle ON fleet_insurance_policy_vehicles(vehicle_id);
  CREATE TABLE IF NOT EXISTS fleet_claims (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    number INTEGER NOT NULL,                    -- sequência por empresa (SIN-00001)
    vehicle_id INTEGER NOT NULL REFERENCES fleet_vehicles(id),
    plate TEXT NOT NULL,
    policy_id INTEGER,                          -- apólice acionada (se houver)
    kind TEXT NOT NULL,                         -- colisao | roubo_furto | avaria | terceiros | vidros | outro
    status TEXT NOT NULL DEFAULT 'aberto',      -- aberto | em_analise | aguardando_seguradora | aprovado | indenizado | negado | encerrado | cancelado
    occurred_date TEXT NOT NULL, occurred_time TEXT, place TEXT,
    description TEXT NOT NULL,
    police_report TEXT,                         -- nº do boletim de ocorrência
    insurer_claim_number TEXT,                  -- nº do sinistro/aviso na seguradora
    driver_name TEXT, driver_doc TEXT,
    customer_id INTEGER, customer_name TEXT,
    use_id INTEGER, contract_id INTEGER, reservation_id INTEGER,
    third_parties TEXT NOT NULL DEFAULT '[]',   -- [{ name, doc, phone, plate, vehicle, insurer, notes }]
    franchise_cents INTEGER, estimated_cents INTEGER,
    insurer_approved_cents INTEGER, indemnity_cents INTEGER, indemnity_date TEXT,
    decided_by INTEGER, decided_at INTEGER, decision_note TEXT,
    charged_cents INTEGER, charged_by INTEGER, charged_at INTEGER, charge_note TEXT, charge_fin_entry_id INTEGER,
    work_order_id INTEGER,                      -- OS de manutenção (M09) do conserto
    vehicle_blocked INTEGER NOT NULL DEFAULT 0, vehicle_prev_status TEXT,
    closed_at INTEGER, closed_by INTEGER, close_note TEXT,
    cancel_reason TEXT, canceled_by INTEGER, canceled_at INTEGER,
    created_by INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    UNIQUE (company_id, number)
  );
  CREATE INDEX IF NOT EXISTS idx_fcl_company ON fleet_claims(company_id, status);
  CREATE INDEX IF NOT EXISTS idx_fcl_vehicle ON fleet_claims(vehicle_id);
  CREATE TABLE IF NOT EXISTS fleet_insurance_files (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    owner TEXT NOT NULL,                        -- apolice | sinistro
    owner_id INTEGER NOT NULL,
    kind TEXT NOT NULL DEFAULT 'outro',
    file TEXT NOT NULL, name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL,
    user_id INTEGER, at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_fif_owner ON fleet_insurance_files(owner, owner_id);
  CREATE TABLE IF NOT EXISTS fleet_insurance_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    owner TEXT NOT NULL, owner_id INTEGER NOT NULL,
    user_id INTEGER, body TEXT NOT NULL, at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_fie_owner ON fleet_insurance_events(owner, owner_id);`);
});

export const SCOPES = { veiculo: 'Um veículo', frota: 'Frota (vários veículos)' };
export const POLICY_STATUS = { ativa: 'Ativa', cancelada: 'Cancelada' };
export const VIGENCIA = { futura: 'Ainda não começou', vigente: 'Vigente', vencendo: 'Vence em até 30 dias', vencida: 'Vencida', cancelada: 'Cancelada' };
export const KINDS = { colisao: 'Colisão', roubo_furto: 'Roubo / furto', avaria: 'Avaria', terceiros: 'Danos a terceiros', vidros: 'Vidros', outro: 'Outro' };
export const STATUS = {
  aberto: 'Aberto', em_analise: 'Em análise / regulação', aguardando_seguradora: 'Aguardando seguradora', aprovado: 'Aprovado pela seguradora',
  indenizado: 'Indenizado', negado: 'Negado pela seguradora', encerrado: 'Encerrado', cancelado: 'Cancelado',
};
export const FILE_KINDS = { foto: 'Foto', bo: 'Boletim de ocorrência', laudo: 'Laudo / vistoria', orcamento: 'Orçamento', carta: 'Carta / comunicado da seguradora', apolice: 'Apólice', boleto: 'Boleto / cobrança', outro: 'Outro' };
export const OPEN = ['aberto', 'em_analise', 'aguardando_seguradora', 'aprovado', 'indenizado', 'negado'];
/** Mudanças de situação SEM dinheiro (sinistros.editar). As decisões ficam em decide(). */
export const FLOW = {
  aberto: ['em_analise', 'aguardando_seguradora', 'encerrado'],
  em_analise: ['aguardando_seguradora', 'encerrado'],
  aguardando_seguradora: ['em_analise', 'encerrado'],
  aprovado: ['encerrado'],
  indenizado: ['encerrado'],
  negado: ['em_analise', 'encerrado'], // recurso: volta para análise
};
/** Decisões com dinheiro (sinistros.decidir, só pessoas). */
export const DECISIONS = { aprovado: ['em_analise', 'aguardando_seguradora'], negado: ['em_analise', 'aguardando_seguradora'], indenizado: ['aprovado'] };
export const WARN_DAYS = 30;
export const MAX_FILES = 40;
export const MAX_THIRD = 10;
const MAX_FILE = 10 * 1024 * 1024;
const FILE_MIMES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
const DIR = path.join(DATA_DIR, 'sinistros');

const now = () => Math.floor(Date.now() / 1000);
const today = () => frota.today();
const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const fail = (code, msg, status = 400) => Object.assign(new ValidationError(code, msg), { status });
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const longTxt = (v, max = 3000) => { const s = String(v ?? '').trim(); return s ? s.slice(0, max) : null; };
const truthy = (v) => v === true || v === 1 || v === '1' || v === 'true' || v === 'on' || v === 'sim';
export const sinNumber = (n) => `SIN-${String(n).padStart(5, '0')}`;
const brl = (c) => (Number(c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const brDate = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
const digits = (v) => String(v ?? '').replace(/\D/g, '');

/** Valor em reais (1.234,56 / 1234.56 / número) → centavos. */
export function parseCents(v, label = 'Valor') {
  if (v === '' || v == null) return null;
  if (typeof v === 'number') { if (!Number.isFinite(v) || v < 0 || v >= 1e9) throw fail('VALOR_INVALIDO', `${label} inválido`); return Math.round(v * 100); }
  const s = String(v).replace(/[R$\s]/g, '');
  const n = s.includes(',') ? Number(s.replace(/\./g, '').replace(',', '.')) : /^\d{1,3}(\.\d{3})+$/.test(s) ? Number(s.replace(/\./g, '')) : Number(s);
  if (!Number.isFinite(n) || n < 0 || n >= 1e9) throw fail('VALOR_INVALIDO', `${label} inválido`);
  return Math.round(n * 100);
}
const dateOr = (v, label, fallback = null) => { if (v === '' || v == null) return fallback; const d = isoDate(v); if (!d) throw fail('DATA_INVALIDA', `${label}: data inválida`); return d; };
const optDoc = (v, label) => { const raw = digits(v); if (!raw) return null; const d = docOf(raw); if (!d) throw fail('DOC_INVALIDO', `${label}: CPF/CNPJ inválido`); return d; };

// ---------- quem pode ----------
function human(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Somente funcionários mexem em sinistros e seguros. O Lion não vê, não registra e não decide.');
  return actor.user;
}
function viewer(actor) { const u = human(actor); requirePerm(actor, 'sinistros.ver', 'Sem permissão: ver sinistros e seguros'); return u; }
function editor(actor) { const u = human(actor); requirePerm(actor, 'sinistros.editar', 'Sem permissão: registrar e editar sinistros e apólices'); return u; }
function decider(actor) { const u = human(actor); requirePerm(actor, 'sinistros.decidir', 'Sem permissão: decisões com dinheiro em sinistros (indenização, cobrança do cliente)'); return u; }
const who = (u) => ({ type: 'user', id: u.id });

function log(owner, ownerId, userId, body) {
  db.prepare('INSERT INTO fleet_insurance_events (owner, owner_id, user_id, body, at) VALUES (?, ?, ?, ?, ?)').run(owner, ownerId, userId || null, body, now());
}
const history = (owner, id) => db.prepare(`SELECT e.body, e.at, u.name AS user_name FROM fleet_insurance_events e LEFT JOIN users u ON u.id = e.user_id
  WHERE e.owner = ? AND e.owner_id = ? ORDER BY e.at, e.id`).all(owner, id);
const filesOf = (cid, owner, id) => db.prepare(`SELECT f.id, f.kind, f.name, f.mime, f.size, f.at, u.name AS user_name FROM fleet_insurance_files f
  LEFT JOIN users u ON u.id = f.user_id WHERE f.company_id = ? AND f.owner = ? AND f.owner_id = ? ORDER BY f.at, f.id`).all(cid, owner, id).map((f) => ({ ...f, kind_label: FILE_KINDS[f.kind] || f.kind }));
function vehicleOf(cid, id) {
  const v = db.prepare('SELECT * FROM fleet_vehicles WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!v) throw fail('VEICULO_INVALIDO', 'Escolha um veículo da frota', 404);
  return v;
}
const finOf = (cid, id) => (id ? db.prepare('SELECT id, status, amount_cents, due_date, paid_at, audience FROM fin_entries WHERE id = ? AND company_id = ?').get(id, cid) || null : null);

// ======================================================================== APÓLICES
function policyRow(cid, id) {
  const p = db.prepare('SELECT * FROM fleet_insurance_policies WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!p) throw fail('NAO_ENCONTRADO', 'Apólice não encontrada', 404);
  return p;
}
const policyVehicles = (pid) => db.prepare(`SELECT v.id, v.plate, v.brand, v.model, v.year, v.status FROM fleet_insurance_policy_vehicles pv
  JOIN fleet_vehicles v ON v.id = pv.vehicle_id WHERE pv.policy_id = ? AND pv.removed_at IS NULL ORDER BY v.plate`).all(pid);

export function vigenciaOf(p, day = today()) {
  if (p.status === 'cancelada') return 'cancelada';
  if (p.start_date > day) return 'futura';
  if (p.end_date < day) return 'vencida';
  if (p.end_date <= addDays(day, WARN_DAYS)) return 'vencendo';
  return 'vigente';
}
const decoratePolicy = (p, day = today()) => {
  const vig = vigenciaOf(p, day);
  const vehicles = policyVehicles(p.id);
  return {
    ...p, scope_label: SCOPES[p.scope] || p.scope, status_label: POLICY_STATUS[p.status] || p.status, vigencia: vig, vigencia_label: VIGENCIA[vig],
    vehicles, plates: vehicles.map((v) => v.plate).join(', '),
    days_left: Math.round((Date.parse(`${p.end_date}T12:00:00Z`) - Date.parse(`${day}T12:00:00Z`)) / 86400000),
  };
};

/** Apólice ativa que cobre o carro na data (a de fim mais distante). */
export function activePolicyFor(cid, vehicleId, day = today()) {
  return db.prepare(`SELECT p.* FROM fleet_insurance_policies p JOIN fleet_insurance_policy_vehicles pv ON pv.policy_id = p.id AND pv.removed_at IS NULL
    WHERE p.company_id = ? AND pv.vehicle_id = ? AND p.status = 'ativa' AND p.start_date <= ? AND p.end_date >= ? ORDER BY p.end_date DESC LIMIT 1`).get(cid, Number(vehicleId), day, day) || null;
}

/** "Vencimento do seguro" da Frota acompanha a apólice ativa mais longa do carro (só para frente). */
function syncInsuranceDue(cid, vehicleIds) {
  for (const vid of vehicleIds) {
    const end = db.prepare(`SELECT MAX(p.end_date) FROM fleet_insurance_policies p JOIN fleet_insurance_policy_vehicles pv ON pv.policy_id = p.id AND pv.removed_at IS NULL
      WHERE p.company_id = ? AND pv.vehicle_id = ? AND p.status = 'ativa'`).pluck().get(cid, vid);
    if (end) db.prepare('UPDATE fleet_vehicles SET insurance_due = ?, updated_at = ? WHERE id = ? AND company_id = ? AND (insurance_due IS NULL OR insurance_due < ?)').run(end, now(), vid, cid, end);
  }
}

function policyData(cid, b, cur = {}) {
  const out = {};
  if (b.scope !== undefined || !cur.scope) { const s = SCOPES[b.scope] ? b.scope : (cur.scope || 'veiculo'); out.scope = s; }
  if (b.policy_number !== undefined || !cur.id) { const n = txt(b.policy_number, 60); if (!n) throw fail('SEM_NUMERO', 'Informe o número da apólice'); out.policy_number = n; }
  if (b.insurer_name !== undefined || !cur.id) { const n = txt(b.insurer_name, 160); if (!n) throw fail('SEM_SEGURADORA', 'Informe a seguradora'); out.insurer_name = n; }
  if (b.insurer_doc !== undefined) out.insurer_doc = optDoc(b.insurer_doc, 'Seguradora');
  if (b.broker_name !== undefined) out.broker_name = txt(b.broker_name, 160);
  if (b.broker_doc !== undefined) out.broker_doc = optDoc(b.broker_doc, 'Corretor');
  const start = b.start_date !== undefined ? dateOr(b.start_date, 'Início da vigência') : cur.start_date;
  const end = b.end_date !== undefined ? dateOr(b.end_date, 'Fim da vigência') : cur.end_date;
  if (!start || !end) throw fail('SEM_VIGENCIA', 'Informe o início e o fim da vigência');
  if (end < start) throw fail('DATA_INVALIDA', 'O fim da vigência é antes do início');
  if (start !== cur.start_date) out.start_date = start;
  if (end !== cur.end_date) out.end_date = end;
  if (b.coverages !== undefined) out.coverages = longTxt(b.coverages, 4000);
  if (b.franchise !== undefined) out.franchise_cents = parseCents(b.franchise, 'Franquia');
  if (b.premium !== undefined) out.premium_cents = parseCents(b.premium, 'Prêmio');
  if (b.installments !== undefined) {
    const n = b.installments === '' || b.installments == null ? null : Number(b.installments);
    if (n != null && (!Number.isInteger(n) || n < 1 || n > 24)) throw fail('PARCELAS_INVALIDAS', 'Parcelas: de 1 a 24');
    out.installments = n;
  }
  if (b.notes !== undefined) out.notes = longTxt(b.notes, 2000);
  return out;
}
function vehicleIdsOf(cid, b, scope, actor = null) {
  const raw = Array.isArray(b.vehicle_ids) ? b.vehicle_ids : b.vehicle_ids != null && b.vehicle_ids !== '' ? String(b.vehicle_ids).split(',') : b.vehicle_id ? [b.vehicle_id] : [];
  const ids = [...new Set(raw.map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  if (!ids.length) throw fail('SEM_VEICULO', 'Escolha o(s) veículo(s) cobertos pela apólice');
  if (scope === 'veiculo' && ids.length > 1) throw fail('VEICULOS_DEMAIS', 'Apólice de um veículo: escolha só um carro (ou mude para apólice de frota)');
  if (ids.length > 500) throw fail('VEICULOS_DEMAIS', 'Limite de 500 veículos por apólice');
  for (const id of ids) vehicleOf(cid, id);
  const sc = scopeOf(actor, cid);
  if (sc && !ids.every((id) => vehicleInScope(cid, sc, id))) throw outOfScope('A apólice só pode cobrir carros das suas unidades');
  return ids;
}

/** M07: para o restrito, só apólices que cobrem ao menos um carro das suas unidades. */
function policiesInScope(cid, actor, list) {
  const vis = visibleVehicleIds(cid, scopeOf(actor, cid));
  return vis ? list.filter((p) => p.vehicles.some((v) => vis.has(v.id))) : list;
}

export function listPolicies(cid, actor, { vigencia = 'ativas', vehicle_id = '', q = '' } = {}) {
  viewer(actor);
  const where = ['p.company_id = ?']; const args = [cid];
  const day = today();
  if (vigencia === 'ativas') where.push("p.status = 'ativa' AND p.end_date >= ?"), args.push(day);
  else if (vigencia === 'vencendo') where.push("p.status = 'ativa' AND p.end_date BETWEEN ? AND ?"), args.push(day, addDays(day, WARN_DAYS));
  else if (vigencia === 'vencidas') where.push("p.status = 'ativa' AND p.end_date < ?"), args.push(day);
  else if (vigencia === 'canceladas') where.push("p.status = 'cancelada'");
  if (vehicle_id) where.push('EXISTS (SELECT 1 FROM fleet_insurance_policy_vehicles pv WHERE pv.policy_id = p.id AND pv.vehicle_id = ? AND pv.removed_at IS NULL)'), args.push(Number(vehicle_id));
  const s = txt(q, 80);
  if (s) {
    where.push(`(p.policy_number LIKE ? OR p.insurer_name LIKE ? OR p.broker_name LIKE ? OR EXISTS (SELECT 1 FROM fleet_insurance_policy_vehicles pv JOIN fleet_vehicles v ON v.id = pv.vehicle_id
      WHERE pv.policy_id = p.id AND pv.removed_at IS NULL AND v.plate LIKE ?))`);
    args.push(`%${s}%`, `%${s}%`, `%${s}%`, `%${s.toUpperCase().replace(/[^A-Z0-9]/g, '')}%`);
  }
  // 221 (P-219a): para o restrito, a regra de policiesInScope vai NA CONSULTA (antes: cortava 500 da empresa e só depois tirava as de outra unidade)
  const sc = scopeOf(actor, cid);
  if (sc) where.push(`EXISTS (SELECT 1 FROM fleet_insurance_policy_vehicles spv WHERE spv.policy_id = p.id AND spv.removed_at IS NULL${vehicleScopeSql(sc, 'spv.vehicle_id')})`);
  const rows = comTeto(`SELECT p.* FROM fleet_insurance_policies p WHERE ${where.join(' AND ')} ORDER BY p.status = 'cancelada', p.end_date`, args, 500);
  return levarTeto(rows, policiesInScope(cid, actor, rows.map((p) => decoratePolicy(p, day))));
}

export function policyDetail(cid, actor, id) {
  viewer(actor);
  const p = policyRow(cid, id);
  const claims = db.prepare('SELECT id, number, vehicle_id, plate, kind, status, occurred_date FROM fleet_claims WHERE company_id = ? AND policy_id = ? ORDER BY number DESC').all(cid, p.id)
    .map((c) => ({ ...c, code: sinNumber(c.number), kind_label: KINDS[c.kind] || c.kind, status_label: STATUS[c.status] || c.status }));
  const createdBy = db.prepare('SELECT name FROM users WHERE id = ?').pluck().get(p.created_by);
  const d = decoratePolicy(p);
  const sc = scopeOf(actor, cid);
  if (sc) { // M07: o restrito vê só os carros (e sinistros) das suas unidades dentro da apólice
    d.vehicles = keepInScope(cid, sc, d.vehicles, (v) => v.id); d.plates = d.vehicles.map((v) => v.plate).join(', ');
  }
  return {
    ...d, created_by_name: createdBy || null, files: filesOf(cid, 'apolice', p.id), history: history('apolice', p.id), claims: sc ? keepInScope(cid, sc, claims, (c) => c.vehicle_id) : claims,
    fin_entry: finOf(cid, p.fin_entry_id), can_edit: can(actor, 'sinistros.editar'), can_fin: can(actor, 'financeiro.editar'),
  };
}

export function createPolicy(cid, actor, b = {}) {
  const u = editor(actor);
  const data = policyData(cid, b);
  const ids = vehicleIdsOf(cid, b, data.scope, actor);
  const t = now();
  const id = db.transaction(() => {
    const cols = Object.keys(data);
    const pid = Number(db.prepare(`INSERT INTO fleet_insurance_policies (company_id, ${cols.join(', ')}, created_by, created_at, updated_at) VALUES (?, ${cols.map(() => '?').join(', ')}, ?, ?, ?)`)
      .run(cid, ...Object.values(data), u.id, t, t).lastInsertRowid);
    const ins = db.prepare('INSERT INTO fleet_insurance_policy_vehicles (policy_id, vehicle_id, added_by, added_at) VALUES (?, ?, ?, ?)');
    for (const vid of ids) ins.run(pid, vid, u.id, t);
    syncInsuranceDue(cid, ids);
    log('apolice', pid, u.id, `Apólice ${data.policy_number} (${data.insurer_name}) cadastrada · vigência ${brDate(data.start_date)} a ${brDate(data.end_date)} · ${ids.length} veículo(s)`);
    audit(cid, who(u), 'sinistros.apolice_criada', 'fleet_insurance_policy', pid, { policy_number: data.policy_number, vehicles: ids.length });
    return pid;
  })();
  return policyDetail(cid, actor, id);
}

export function updatePolicy(cid, actor, id, b = {}) {
  const u = editor(actor);
  const p = policyRow(cid, id);
  if (p.status === 'cancelada') throw fail('SITUACAO_INVALIDA', 'Apólice cancelada não se edita', 409);
  const data = policyData(cid, b, p);
  const scope = data.scope || p.scope;
  const changes = [];
  for (const [k, label] of [['policy_number', 'Nº'], ['insurer_name', 'Seguradora'], ['broker_name', 'Corretor']]) if (data[k] !== undefined && data[k] !== p[k]) changes.push(`${label}: ${data[k] || '—'}`);
  if (data.start_date || data.end_date) changes.push(`Vigência: ${brDate(data.start_date || p.start_date)} a ${brDate(data.end_date || p.end_date)}`);
  if (data.franchise_cents !== undefined && data.franchise_cents !== p.franchise_cents) changes.push(`Franquia: ${data.franchise_cents == null ? '—' : brl(data.franchise_cents)}`);
  if (data.premium_cents !== undefined && data.premium_cents !== p.premium_cents) changes.push(`Prêmio: ${data.premium_cents == null ? '—' : brl(data.premium_cents)}`);
  if (data.coverages !== undefined && data.coverages !== p.coverages) changes.push('Coberturas alteradas');
  const t = now();
  db.transaction(() => {
    for (const k of Object.keys(data)) if (data[k] === p[k]) delete data[k];
    const keys = Object.keys(data);
    if (keys.length) db.prepare(`UPDATE fleet_insurance_policies SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...Object.values(data), t, p.id);
    let touched = policyVehicles(p.id).map((v) => v.id);
    if (b.vehicle_ids !== undefined || b.vehicle_id !== undefined) {
      const ids = vehicleIdsOf(cid, b, scope, actor);
      const cur = new Set(touched);
      const out = touched.filter((x) => !ids.includes(x));
      const add = ids.filter((x) => !cur.has(x));
      for (const vid of out) db.prepare('UPDATE fleet_insurance_policy_vehicles SET removed_at = ?, removed_by = ? WHERE policy_id = ? AND vehicle_id = ? AND removed_at IS NULL').run(t, u.id, p.id, vid);
      for (const vid of add) db.prepare('INSERT INTO fleet_insurance_policy_vehicles (policy_id, vehicle_id, added_by, added_at) VALUES (?, ?, ?, ?)').run(p.id, vid, u.id, t);
      if (out.length || add.length) changes.push(`Veículos: ${add.length ? `+${add.length}` : ''}${add.length && out.length ? ' ' : ''}${out.length ? `−${out.length} (retirados, não apagados)` : ''}`);
      touched = [...new Set([...touched, ...ids])];
    } else if (scope === 'veiculo' && touched.length > 1) throw fail('VEICULOS_DEMAIS', 'Apólice de um veículo: deixe só um carro');
    syncInsuranceDue(cid, touched);
    if (changes.length) log('apolice', p.id, u.id, changes.join(' · '));
    audit(cid, who(u), 'sinistros.apolice_editada', 'fleet_insurance_policy', p.id, { campos: Object.keys(data) });
  })();
  return policyDetail(cid, actor, p.id);
}

export function cancelPolicy(cid, actor, id, b = {}) {
  const u = editor(actor);
  const p = policyRow(cid, id);
  if (p.status === 'cancelada') throw fail('SITUACAO_INVALIDA', 'A apólice já está cancelada', 409);
  const reason = txt(b.reason, 500);
  if (!reason) throw fail('SEM_MOTIVO', 'Diga o motivo do cancelamento');
  const t = now();
  db.prepare("UPDATE fleet_insurance_policies SET status = 'cancelada', cancel_reason = ?, canceled_by = ?, canceled_at = ?, updated_at = ? WHERE id = ?").run(reason, u.id, t, t, p.id);
  log('apolice', p.id, u.id, `🚫 Apólice cancelada: ${reason}`);
  audit(cid, who(u), 'sinistros.apolice_cancelada', 'fleet_insurance_policy', p.id, { reason });
  return policyDetail(cid, actor, p.id);
}

/**
 * Conta a pagar do prêmio (opcional): UMA por apólice, EM ABERTO, nunca paga pelo sistema.
 * Sem placa e com source = 'seguro': a rentabilidade não soma (149: o seguro entra pelos documentos de seguro de cada carro).
 */
export function premiumPayable(cid, actor, id, b = {}) {
  const u = editor(actor);
  requirePerm(actor, 'financeiro.editar', 'Sem permissão para lançar a conta a pagar no Financeiro (precisa de financeiro.editar).');
  const p = policyRow(cid, id);
  if (p.status === 'cancelada') throw fail('SITUACAO_INVALIDA', 'Apólice cancelada', 409);
  if (p.fin_entry_id && finOf(cid, p.fin_entry_id)) throw fail('JA_LANCADA', 'A conta a pagar desta apólice já foi lançada (veja no Financeiro; demais parcelas, lance por lá)', 409);
  const amount = parseCents(b.amount, 'Valor') ?? p.premium_cents;
  if (!(amount > 0)) throw fail('VALOR_INVALIDO', 'Informe o valor (ou o prêmio na apólice)');
  const payee = b.payee === 'corretor' ? 'corretor' : 'seguradora';
  const doc = docOf(payee === 'corretor' ? p.broker_doc : p.insurer_doc);
  if (!doc || doc.length !== 14) throw fail('SEM_CNPJ', `Para lançar a conta a pagar, informe o CNPJ ${payee === 'corretor' ? 'do corretor' : 'da seguradora'} na apólice`);
  const due = dateOr(b.due_date, 'Vencimento');
  let e;
  db.transaction(() => {
    e = createEntry(cid, actor, {
      audience: 'fornecedor', doc, name: payee === 'corretor' ? p.broker_name || '' : p.insurer_name,
      description: `Seguro — apólice ${p.policy_number}${p.installments > 1 ? ` (${p.installments} parcelas)` : ''}`.slice(0, 200), ref: p.policy_number.slice(0, 60),
      amount: (amount / 100).toFixed(2), due_date: due || '', visible: 0, source: 'seguro', source_ref: `apolice:${p.id}`,
      notes: 'Gerada a partir da apólice (Frota › Sinistros e seguros). Dar baixa só depois de pagar.',
    });
    db.prepare('UPDATE fleet_insurance_policies SET fin_entry_id = ?, updated_at = ? WHERE id = ?').run(e.id, now(), p.id);
    log('apolice', p.id, u.id, `💰 Conta a pagar lançada no Financeiro (em aberto): ${brl(amount)}${due ? `, vence ${brDate(due)}` : ''}`);
  })();
  audit(cid, who(u), 'sinistros.apolice_conta_pagar', 'fleet_insurance_policy', p.id, { amount_cents: amount, fin_entry: e.id });
  return policyDetail(cid, actor, p.id);
}

/** Apólices vencendo (até 30 dias) e vencidas há até 30 dias cujos carros ficaram sem outra apólice vigente. Sem checar permissão (painel). */
export function expiringPolicies(cid) {
  const day = today();
  const rows = db.prepare("SELECT * FROM fleet_insurance_policies WHERE company_id = ? AND status = 'ativa' AND end_date BETWEEN ? AND ? ORDER BY end_date").all(cid, addDays(day, -WARN_DAYS), addDays(day, WARN_DAYS));
  const out = [];
  for (const p of rows) {
    const d = decoratePolicy(p, day);
    if (d.vigencia === 'vencida') {
      const uncovered = d.vehicles.filter((v) => !['vendido', 'inativo'].includes(v.status) && !activePolicyFor(cid, v.id, day));
      if (!uncovered.length) continue; // já renovada
      d.uncovered = uncovered.map((v) => v.plate);
    } else {
      // vencendo: se todos os carros já têm outra apólice que vai além, não é alerta
      const renewed = d.vehicles.every((v) => db.prepare(`SELECT 1 FROM fleet_insurance_policies x JOIN fleet_insurance_policy_vehicles pv ON pv.policy_id = x.id AND pv.removed_at IS NULL
        WHERE x.company_id = ? AND pv.vehicle_id = ? AND x.status = 'ativa' AND x.id <> ? AND x.end_date > ?`).get(cid, v.id, p.id, p.end_date));
      if (renewed && d.vehicles.length) continue;
    }
    out.push(d);
  }
  return out;
}

// ======================================================================== SINISTROS
function claimRow(cid, id) {
  const c = db.prepare('SELECT * FROM fleet_claims WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!c) throw fail('NAO_ENCONTRADO', 'Sinistro não encontrado', 404);
  return c;
}
const parseJSON = (v, fb) => { try { return JSON.parse(v || ''); } catch { return fb; } };
const SELECT = `SELECT c.*, v.brand, v.model, v.year, v.status AS vehicle_status, uc.name AS created_by_name, ud.name AS decided_by_name, uch.name AS charged_by_name,
    p.policy_number, p.insurer_name,
    (SELECT COUNT(*) FROM fleet_insurance_files f WHERE f.owner = 'sinistro' AND f.owner_id = c.id) AS files
  FROM fleet_claims c JOIN fleet_vehicles v ON v.id = c.vehicle_id
  LEFT JOIN users uc ON uc.id = c.created_by LEFT JOIN users ud ON ud.id = c.decided_by LEFT JOIN users uch ON uch.id = c.charged_by
  LEFT JOIN fleet_insurance_policies p ON p.id = c.policy_id`;
const decorateClaim = (c) => ({
  ...c, code: sinNumber(c.number), kind_label: KINDS[c.kind] || c.kind, status_label: STATUS[c.status] || c.status,
  vehicle_label: [c.brand, c.model, c.year].filter(Boolean).join(' '), third_parties: parseJSON(c.third_parties, []), open: OPEN.includes(c.status),
});

function thirdParties(list) {
  if (list === undefined) return undefined;
  const arr = typeof list === 'string' ? parseJSON(list, null) : list;
  if (!Array.isArray(arr)) throw fail('TERCEIROS_INVALIDOS', 'Terceiros: envie uma lista');
  if (arr.length > MAX_THIRD) throw fail('TERCEIROS_INVALIDOS', `No máximo ${MAX_THIRD} terceiros por sinistro`);
  return JSON.stringify(arr.map((t, i) => {
    const o = { name: txt(t?.name, 160), doc: digits(t?.doc).slice(0, 14) || null, phone: digits(t?.phone).slice(0, 13) || null, plate: frota.normPlate(t?.plate).slice(0, 8) || null, vehicle: txt(t?.vehicle, 120), insurer: txt(t?.insurer, 120), notes: txt(t?.notes, 500) };
    if (!o.name && !o.plate) throw fail('TERCEIROS_INVALIDOS', `Terceiro ${i + 1}: informe ao menos o nome ou a placa`);
    return o;
  }));
}

/** Saída da Frota que estava com o carro na data (cliente / contrato). */
function useAt(cid, vehicleId, day) {
  return db.prepare(`SELECT * FROM fleet_uses WHERE company_id = ? AND vehicle_id = ? AND kind <> 'reserva' AND start_date <= ? AND COALESCE(returned_at, '9999-12-31') >= ?
    ORDER BY start_date DESC, id DESC LIMIT 1`).get(cid, Number(vehicleId), day, day) || null;
}

/** Ligações (cliente, saída, contrato, reserva, apólice) validadas na empresa. */
function links(cid, b, vehicleId, cur = {}, actor = null) {
  // 199 (P-197c): vínculo NOVO com cliente de outra carteira é recusado (403 dizendo de quem é); o que já está ligado continua
  const carteira = (id) => { if (actor && id && Number(id) !== Number(cur.customer_id || 0)) recusarOutraCarteira(cid, actor, id, 'ligar este sinistro ao cadastro dele'); };
  const out = {};
  if (b.customer_id !== undefined) {
    const id = Number(b.customer_id) || null;
    if (id && !db.prepare('SELECT 1 FROM customers WHERE id = ? AND company_id = ?').get(id, cid)) throw fail('CLIENTE_INVALIDO', 'Cliente não encontrado');
    carteira(id);
    out.customer_id = id;
  }
  if (b.customer_doc !== undefined && digits(b.customer_doc) && out.customer_id === undefined) {
    // CPF/CNPJ que não está no CRM não impede o registro: só não liga ao cadastro
    const c = db.prepare('SELECT id, name FROM customers WHERE company_id = ? AND doc = ? AND anonymized_at IS NULL').get(cid, digits(b.customer_doc));
    if (c) {
      carteira(c.id);
      out.customer_id = c.id;
      if (b.customer_name === undefined || !txt(b.customer_name)) out.customer_name = c.name;
    }
  }
  if (b.customer_name !== undefined && out.customer_name === undefined) out.customer_name = txt(b.customer_name, 160);
  if (b.use_id !== undefined) {
    const id = Number(b.use_id) || null;
    if (id && !db.prepare('SELECT 1 FROM fleet_uses WHERE id = ? AND company_id = ? AND vehicle_id = ?').get(id, cid, vehicleId)) throw fail('SAIDA_INVALIDA', 'Saída da Frota não encontrada para este carro');
    out.use_id = id;
  }
  const hasContracts = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'contracts'").get();
  if (b.contract_id !== undefined || b.contract_number !== undefined) {
    let id = Number(b.contract_id) || null;
    const num = txt(b.contract_number, 40);
    if (!id && num && hasContracts) {
      id = db.prepare('SELECT id FROM contracts WHERE company_id = ? AND number = ?').pluck().get(cid, num) || null;
      if (!id) throw fail('CONTRATO_INVALIDO', `Contrato ${num} não encontrado`);
    }
    if (id) {
      const k = hasContracts && db.prepare('SELECT id, reservation_id, customer_id FROM contracts WHERE id = ? AND company_id = ?').get(id, cid);
      if (!k) throw fail('CONTRATO_INVALIDO', 'Contrato não encontrado');
      out.contract_id = k.id;
      if (b.reservation_id === undefined && !cur.reservation_id) out.reservation_id = k.reservation_id;
      if (out.customer_id === undefined && !cur.customer_id && k.customer_id) out.customer_id = k.customer_id;
    } else out.contract_id = null;
  }
  if (b.reservation_id !== undefined) {
    const id = Number(b.reservation_id) || null;
    if (id && !db.prepare('SELECT 1 FROM reservation_requests WHERE id = ? AND company_id = ?').get(id, cid)) throw fail('RESERVA_INVALIDA', 'Reserva não encontrada');
    out.reservation_id = id;
  }
  if (b.policy_id !== undefined) {
    const id = Number(b.policy_id) || null;
    if (id) {
      const p = db.prepare(`SELECT p.id FROM fleet_insurance_policies p JOIN fleet_insurance_policy_vehicles pv ON pv.policy_id = p.id
        WHERE p.id = ? AND p.company_id = ? AND pv.vehicle_id = ?`).get(id, cid, vehicleId);
      if (!p) throw fail('APOLICE_INVALIDA', 'Esta apólice não cobre este veículo');
    }
    out.policy_id = id;
  }
  return out;
}

function claimFields(b, cur = {}) {
  const out = {};
  if (b.kind !== undefined || !cur.id) { if (!KINDS[b.kind]) throw fail('TIPO_INVALIDO', 'Escolha o tipo: colisão, roubo/furto, avaria, terceiros, vidros ou outro'); out.kind = b.kind; }
  if (b.description !== undefined || !cur.id) { const d = longTxt(b.description); if (!d) throw fail('SEM_DESCRICAO', 'Descreva o que aconteceu'); out.description = d; }
  if (b.occurred_date !== undefined || !cur.id) {
    const d = dateOr(b.occurred_date, 'Data do sinistro', cur.id ? undefined : today());
    if (!d) throw fail('DATA_INVALIDA', 'Informe a data do sinistro');
    if (d > today()) throw fail('DATA_INVALIDA', 'A data do sinistro está no futuro');
    out.occurred_date = d;
  }
  if (b.occurred_time !== undefined) { const h = txt(b.occurred_time, 5); if (h && !/^([01]\d|2[0-3]):[0-5]\d$/.test(h)) throw fail('HORA_INVALIDA', 'Hora inválida (use HH:MM)'); out.occurred_time = h; }
  if (b.place !== undefined) out.place = txt(b.place, 300);
  if (b.police_report !== undefined) out.police_report = txt(b.police_report, 60);
  if (b.insurer_claim_number !== undefined) out.insurer_claim_number = txt(b.insurer_claim_number, 60);
  if (b.driver_name !== undefined) out.driver_name = txt(b.driver_name, 160);
  if (b.driver_doc !== undefined) out.driver_doc = digits(b.driver_doc).slice(0, 14) || null;
  if (b.franchise !== undefined) out.franchise_cents = parseCents(b.franchise, 'Franquia');
  if (b.estimated !== undefined) out.estimated_cents = parseCents(b.estimated, 'Valor estimado');
  const tp = thirdParties(b.third_parties);
  if (tp !== undefined) out.third_parties = tp;
  return out;
}

export function listClaims(cid, actor, { status = 'abertos', vehicle_id = '', q = '' } = {}) {
  viewer(actor);
  const where = ['c.company_id = ?']; const args = [cid];
  if (status === 'abertos') { where.push(`c.status IN (${OPEN.map(() => '?').join(',')})`); args.push(...OPEN); }
  else if (STATUS[status]) { where.push('c.status = ?'); args.push(status); }
  if (vehicle_id) { where.push('c.vehicle_id = ?'); args.push(Number(vehicle_id)); }
  const s = txt(q, 80);
  if (s) {
    const n = Number(digits(s));
    where.push('(c.plate LIKE ? OR c.description LIKE ? OR c.customer_name LIKE ? OR c.police_report LIKE ? OR c.insurer_claim_number LIKE ? OR c.number = ?)');
    args.push(`%${s.toUpperCase().replace(/[^A-Z0-9]/g, '')}%`, `%${s}%`, `%${s}%`, `%${s}%`, `%${s}%`, Number.isFinite(n) && n ? n : -1);
  }
  // 221 (P-219a): o escopo de unidade vai NA CONSULTA (antes: cortava 500 da empresa e só depois tirava os de outra unidade)
  const sc = scopeOf(actor, cid);
  const rows = comTeto(`${SELECT} WHERE ${where.join(' AND ')}${vehicleScopeSql(sc, 'c.vehicle_id')}
    ORDER BY CASE c.status WHEN 'aberto' THEN 0 WHEN 'em_analise' THEN 1 WHEN 'aguardando_seguradora' THEN 2 WHEN 'aprovado' THEN 3 WHEN 'negado' THEN 4 WHEN 'indenizado' THEN 5 ELSE 6 END, c.number DESC`, args, 500);
  return levarTeto(rows, keepInScope(cid, sc, rows).map(decorateClaim));
}

export function claimDetail(cid, actor, id) {
  viewer(actor);
  const c = claimRow(cid, id);
  const x = decorateClaim(db.prepare(`${SELECT} WHERE c.id = ?`).get(c.id));
  const use = c.use_id ? db.prepare('SELECT id, kind, customer_name, start_date, end_date, returned_at, contract_ref FROM fleet_uses WHERE id = ? AND company_id = ?').get(c.use_id, cid) : null;
  const contract = c.contract_id ? db.prepare('SELECT id, number, status FROM contracts WHERE id = ? AND company_id = ?').get(c.contract_id, cid) : null;
  const reservation = c.reservation_id ? db.prepare('SELECT id, code, status FROM reservation_requests WHERE id = ? AND company_id = ?').get(c.reservation_id, cid) : null;
  const customer = c.customer_id ? db.prepare('SELECT id, name, doc FROM customers WHERE id = ? AND company_id = ?').get(c.customer_id, cid) : null;
  const wo = c.work_order_id ? db.prepare('SELECT id, number, status, total_cents, final_cost_cents FROM fleet_work_orders WHERE id = ? AND company_id = ?').get(c.work_order_id, cid) : null;
  return {
    ...x, use: use || null, contract: contract || null, reservation: reservation || null, customer: customer || null,
    work_order: wo ? { ...wo, code: osNumber(wo.number) } : null,
    files: filesOf(cid, 'sinistro', c.id), history: history('sinistro', c.id), charge_fin_entry: finOf(cid, c.charge_fin_entry_id),
    next_status: FLOW[c.status] || [], decisions: Object.keys(DECISIONS).filter((k) => DECISIONS[k].includes(c.status)),
    can_edit: can(actor, 'sinistros.editar'), can_decide: can(actor, 'sinistros.decidir'), can_fin: can(actor, 'financeiro.editar'), can_os: can(actor, 'manutencao.editar'),
  };
}

/** Imobiliza o carro (situação "Sinistrado" na Frota), guardando a situação anterior. */
function blockVehicle(cid, c, t) {
  const v = vehicleOf(cid, c.vehicle_id);
  if (v.status === 'vendido') return false;
  const prev = v.status === 'sinistrado' ? (c.vehicle_prev_status || 'disponivel') : v.status;
  db.prepare("UPDATE fleet_vehicles SET status = 'sinistrado', updated_at = ? WHERE id = ?").run(t, v.id);
  db.prepare('UPDATE fleet_claims SET vehicle_blocked = 1, vehicle_prev_status = ?, updated_at = ? WHERE id = ?').run(prev, t, c.id);
  return true;
}
/** Libera o carro se nenhum outro sinistro o imobiliza e ninguém mudou a situação à mão. */
function releaseVehicle(c, t) {
  db.prepare('UPDATE fleet_claims SET vehicle_blocked = 0, updated_at = ? WHERE id = ?').run(t, c.id);
  const other = db.prepare('SELECT 1 FROM fleet_claims WHERE vehicle_id = ? AND vehicle_blocked = 1 AND id <> ?').get(c.vehicle_id, c.id);
  if (other) return;
  const v = db.prepare('SELECT status FROM fleet_vehicles WHERE id = ?').get(c.vehicle_id);
  if (!['sinistrado', 'roubado', 'perda_total'].includes(v?.status)) return; // 171: roubado / perda total (sinistros-170)
  const back = ['disponivel', 'locado', 'reservado', 'manutencao', 'uso_interno', 'inativo'].includes(c.vehicle_prev_status) ? c.vehicle_prev_status : 'disponivel';
  db.prepare('UPDATE fleet_vehicles SET status = ?, updated_at = ? WHERE id = ?').run(back, t, c.vehicle_id);
}

export function createClaim(cid, actor, b = {}, { herdado = false } = {}) { // herdado (só chamada interna): cliente vem de registro que já existe
  const u = editor(actor);
  const v = vehicleOf(cid, b.vehicle_id);
  if (!vehicleInScope(cid, scopeOf(actor, cid), v.id)) throw outOfScope();
  if (v.status === 'vendido') throw fail('VEICULO_INVALIDO', 'Este veículo está marcado como vendido');
  const f = claimFields(b);
  const l = links(cid, b, v.id, {}, herdado ? null : actor);
  // sugestões automáticas (podem ser trocadas depois): quem estava com o carro e a apólice vigente na data
  const use = l.use_id === undefined ? useAt(cid, v.id, f.occurred_date) : null;
  if (use) {
    l.use_id = use.id;
    if (!l.customer_name) l.customer_name = use.customer_name || null;
    if (l.customer_id === undefined && use.customer_id) l.customer_id = use.customer_id;
  }
  if (l.policy_id === undefined) { const p = activePolicyFor(cid, v.id, f.occurred_date); if (p) { l.policy_id = p.id; if (f.franchise_cents === undefined) f.franchise_cents = p.franchise_cents; } }
  const block = f.kind === 'roubo_furto' || truthy(b.vehicle_blocked);
  const t = now();
  const id = db.transaction(() => {
    const number = (db.prepare('SELECT MAX(number) FROM fleet_claims WHERE company_id = ?').pluck().get(cid) || 0) + 1;
    const data = { ...f, ...l };
    const cols = Object.keys(data);
    const nid = Number(db.prepare(`INSERT INTO fleet_claims (company_id, number, vehicle_id, plate, status, ${cols.join(', ')}, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'aberto', ${cols.map(() => '?').join(', ')}, ?, ?, ?)`).run(cid, number, v.id, v.plate, ...Object.values(data), u.id, t, t).lastInsertRowid);
    const blocked = block ? blockVehicle(cid, { id: nid, vehicle_id: v.id }, t) : false;
    log('sinistro', nid, u.id, `${sinNumber(number)} registrado (${KINDS[f.kind]}) em ${brDate(f.occurred_date)}${use ? ` · carro estava com ${use.customer_name || 'cliente'}` : ''}${l.policy_id ? ' · apólice vigente ligada' : ''}${blocked ? ' · carro "Sinistrado" (indisponível) na Frota' : ''}`);
    audit(cid, who(u), 'sinistros.registrado', 'fleet_claim', nid, { vehicle_id: v.id, plate: v.plate, kind: f.kind });
    return nid;
  })();
  return claimDetail(cid, actor, id);
}

export function updateClaim(cid, actor, id, b = {}) {
  const u = editor(actor);
  const c = claimRow(cid, id);
  if (!OPEN.includes(c.status)) throw fail('SITUACAO_INVALIDA', 'Sinistro encerrado ou cancelado não se edita', 409);
  const f = claimFields(b, c);
  const l = links(cid, b, c.vehicle_id, c, actor);
  if (b.work_order_id !== undefined) {
    const wid = Number(b.work_order_id) || null;
    if (wid && !db.prepare('SELECT 1 FROM fleet_work_orders WHERE id = ? AND company_id = ? AND vehicle_id = ?').get(wid, cid, c.vehicle_id)) throw fail('OS_INVALIDA', 'OS não encontrada para este carro');
    l.work_order_id = wid;
  }
  const set = { ...f, ...l };
  for (const k of Object.keys(set)) if (set[k] === c[k]) delete set[k];
  const keys = Object.keys(set);
  if (!keys.length) return claimDetail(cid, actor, c.id);
  db.prepare(`UPDATE fleet_claims SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...Object.values(set), now(), c.id);
  const names = { kind: 'tipo', description: 'descrição', occurred_date: 'data', occurred_time: 'hora', place: 'local', police_report: 'B.O.', insurer_claim_number: 'nº na seguradora', driver_name: 'condutor', driver_doc: 'documento do condutor',
    franchise_cents: 'franquia', estimated_cents: 'valor estimado', third_parties: 'terceiros', customer_id: 'cliente', customer_name: 'cliente', use_id: 'saída da Frota', contract_id: 'contrato', reservation_id: 'reserva', policy_id: 'apólice', work_order_id: 'OS' };
  log('sinistro', c.id, u.id, `Alterado: ${[...new Set(keys.map((k) => names[k] || k))].join(', ')}${set.estimated_cents != null ? ` · estimado ${brl(set.estimated_cents)}` : ''}${set.franchise_cents != null ? ` · franquia ${brl(set.franchise_cents)}` : ''}`);
  audit(cid, who(u), 'sinistros.editado', 'fleet_claim', c.id, { campos: keys });
  return claimDetail(cid, actor, c.id);
}

/** Mudança de situação sem dinheiro (análise, aguardando seguradora, encerrar). */
export function moveClaim(cid, actor, id, b = {}) {
  const u = editor(actor);
  const c = claimRow(cid, id);
  const to = String(b.status || '');
  if (DECISIONS[to]) throw fail('DECISAO_HUMANA', 'Aprovar, negar ou registrar indenização é uma decisão: use "Decisão da seguradora" (precisa da permissão Decide sinistros)', 409);
  if (!(FLOW[c.status] || []).includes(to)) throw fail('SITUACAO_INVALIDA', `De "${STATUS[c.status]}" não vai para "${STATUS[to] || to}"`, 409);
  const note = txt(b.note, 500);
  const t = now();
  db.transaction(() => {
    if (to === 'encerrado') {
      db.prepare("UPDATE fleet_claims SET status = 'encerrado', closed_at = ?, closed_by = ?, close_note = ?, updated_at = ? WHERE id = ?").run(t, u.id, note, t, c.id);
      if (c.vehicle_blocked && truthy(b.liberar_carro)) releaseVehicle(c, t);
    } else db.prepare('UPDATE fleet_claims SET status = ?, updated_at = ? WHERE id = ?').run(to, t, c.id);
    log('sinistro', c.id, u.id, `${to === 'encerrado' ? '🏁' : '➡️'} ${STATUS[to]}${note ? ` · ${note}` : ''}${to === 'encerrado' && c.vehicle_blocked && truthy(b.liberar_carro) ? ' · carro liberado na Frota' : ''}`);
  })();
  audit(cid, who(u), 'sinistros.situacao', 'fleet_claim', c.id, { de: c.status, para: to });
  return claimDetail(cid, actor, c.id);
}

/**
 * Decisão com dinheiro (só pessoa com sinistros.decidir; nunca o Lion):
 *  - aprovado: a seguradora aprovou; valor aprovado (obrigatório).
 *  - negado: a seguradora negou; motivo obrigatório.
 *  - indenizado: indenização recebida (valor e data). Não lança nada no Financeiro.
 */
export function decide(cid, actor, id, b = {}) {
  const u = decider(actor);
  const c = claimRow(cid, id);
  const to = String(b.decision || '');
  if (!DECISIONS[to]) throw fail('DECISAO_INVALIDA', 'Decisão inválida (aprovado, negado ou indenizado)');
  if (!DECISIONS[to].includes(c.status)) throw fail('SITUACAO_INVALIDA', `Não é possível registrar "${STATUS[to]}" com o sinistro em "${STATUS[c.status]}"`, 409);
  const note = txt(b.note, 500);
  const t = now();
  let msg; let logged = null;
  if (to === 'aprovado') {
    const v = parseCents(b.amount, 'Valor aprovado');
    if (!(v > 0)) throw fail('VALOR_INVALIDO', 'Informe o valor aprovado pela seguradora');
    logged = v;
    db.prepare("UPDATE fleet_claims SET status = 'aprovado', insurer_approved_cents = ?, decided_by = ?, decided_at = ?, decision_note = ?, updated_at = ? WHERE id = ?").run(v, u.id, t, note, t, c.id);
    msg = `✅ Seguradora aprovou ${brl(v)} — registrado por ${u.name || `usuário ${u.id}`}`;
  } else if (to === 'negado') {
    if (!note) throw fail('SEM_MOTIVO', 'Diga o motivo informado pela seguradora');
    db.prepare("UPDATE fleet_claims SET status = 'negado', decided_by = ?, decided_at = ?, decision_note = ?, updated_at = ? WHERE id = ?").run(u.id, t, note, t, c.id);
    msg = `❌ Seguradora negou — registrado por ${u.name || `usuário ${u.id}`}`;
  } else {
    const v = parseCents(b.amount, 'Valor indenizado') ?? c.insurer_approved_cents;
    if (!(v > 0)) throw fail('VALOR_INVALIDO', 'Informe o valor indenizado');
    if (b.confirm_cents !== undefined && b.confirm_cents !== null && b.confirm_cents !== '' && Number(b.confirm_cents) !== v) throw fail('VALOR_MUDOU', 'O valor mudou; confira e confirme de novo', 409);
    const day = dateOr(b.date, 'Data da indenização', today());
    logged = v;
    db.prepare("UPDATE fleet_claims SET status = 'indenizado', indemnity_cents = ?, indemnity_date = ?, decided_by = ?, decided_at = ?, decision_note = COALESCE(?, decision_note), updated_at = ? WHERE id = ?").run(v, day, u.id, t, note, t, c.id);
    msg = `💵 Indenização de ${brl(v)} registrada (${brDate(day)}) por ${u.name || `usuário ${u.id}`}${c.insurer_approved_cents && v !== c.insurer_approved_cents ? ` · aprovado era ${brl(c.insurer_approved_cents)}` : ''}`;
  }
  log('sinistro', c.id, u.id, `${msg}${note ? ` · ${note}` : ''}`);
  audit(cid, who(u), `sinistros.decisao_${to}`, 'fleet_claim', c.id, { amount_cents: logged });
  return claimDetail(cid, actor, c.id);
}

/**
 * Cobrar o cliente (franquia/avaria): decisão humana (sinistros.decidir). Registra o valor e, se pedido,
 * cria UMA conta a receber EM ABERTO no Financeiro (financeiro.editar). Nada é cobrado nem enviado sozinho.
 */
export function chargeCustomer(cid, actor, id, b = {}) {
  const u = decider(actor);
  const c = claimRow(cid, id);
  if (c.status === 'cancelado') throw fail('SITUACAO_INVALIDA', 'Sinistro cancelado', 409);
  const amount = parseCents(b.amount, 'Valor a cobrar');
  if (!(amount > 0)) throw fail('VALOR_INVALIDO', 'Informe o valor a cobrar do cliente');
  const note = txt(b.note, 500);
  const entry = truthy(b.lancamento);
  let doc = null;
  if (entry) {
    requirePerm(actor, 'financeiro.editar', 'Sem permissão para lançar a conta a receber no Financeiro (precisa de financeiro.editar). Registre a cobrança sem o lançamento e peça ao financeiro.');
    if (c.charge_fin_entry_id && finOf(cid, c.charge_fin_entry_id)) throw fail('JA_LANCADA', 'A conta a receber deste sinistro já foi lançada (ajuste no Financeiro)', 409);
    // 181 (P-180e): faturamento do sinistro contra o CLIENTE já gerado pela aba Faturamento (170, src/frota/sinistros-170.js),
    // em rascunho ou já lançado e não cancelado — outra conta aqui cobraria o cliente em dobro
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'p170_claim_billings'").get() && db.prepare(`SELECT 1 FROM p170_claim_billings b
        LEFT JOIN p170_fin_drafts d ON d.id = b.draft_id LEFT JOIN fin_entries e ON e.id = d.fin_entry_id
        WHERE b.company_id = ? AND b.claim_id = ? AND b.target = 'cliente' AND b.status = 'gerado'
          AND (d.id IS NULL OR d.status = 'rascunho' OR (d.status = 'aprovado' AND COALESCE(e.status, '') <> 'cancelado'))`).get(cid, c.id)) {
      throw fail('JA_GERADO', 'A cobrança do cliente deste sinistro já foi gerada pela aba Faturamento do sinistro (rascunho ou lançamento no Financeiro): registre a decisão sem marcar o lançamento, ou cancele aquele faturamento antes', 409);
    }
    const cust = c.customer_id ? db.prepare('SELECT doc FROM customers WHERE id = ? AND company_id = ?').get(c.customer_id, cid) : null;
    doc = docOf(b.doc) || docOf(cust?.doc) || docOf(c.driver_doc);
    if (!doc) throw fail('SEM_DOC', 'Para lançar a conta a receber, informe o CPF/CNPJ do cliente');
  }
  const due = entry ? dateOr(b.due_date, 'Vencimento') : null;
  const t = now();
  let finId = null;
  db.transaction(() => {
    if (entry) {
      const e = createEntry(cid, actor, {
        audience: 'cliente', doc, name: c.customer_name || c.driver_name || '', description: `${KINDS[c.kind]} — ${sinNumber(c.number)} · ${c.plate}`.slice(0, 200), ref: sinNumber(c.number),
        amount: (amount / 100).toFixed(2), due_date: due || '', plate: c.plate, visible: 0, source: 'sinistro', source_ref: `sin:${c.id}`,
        notes: `Gerada a partir do ${sinNumber(c.number)}. Fica oculta na Minha conta até alguém decidir mostrar; dar baixa só quando receber.`,
      });
      finId = e.id;
    }
    db.prepare(`UPDATE fleet_claims SET charged_cents = ?, charged_by = ?, charged_at = ?, charge_note = ?, charge_fin_entry_id = COALESCE(?, charge_fin_entry_id), updated_at = ? WHERE id = ?`)
      .run(amount, u.id, t, note, finId, t, c.id);
    log('sinistro', c.id, u.id, `🧾 Cobrança do cliente decidida por ${u.name || `usuário ${u.id}`}: ${brl(amount)}${finId ? ' · conta a receber lançada no Financeiro (em aberto, oculta na Minha conta)' : ' · sem lançamento no Financeiro'}${note ? ` · ${note}` : ''}`);
  })();
  audit(cid, who(u), 'sinistros.cobranca_cliente', 'fleet_claim', c.id, { amount_cents: amount, fin_entry: finId });
  return claimDetail(cid, actor, c.id);
}

export function cancelClaim(cid, actor, id, b = {}) {
  const u = editor(actor);
  const c = claimRow(cid, id);
  if (!OPEN.includes(c.status)) throw fail('SITUACAO_INVALIDA', 'Este sinistro já foi encerrado', 409);
  const reason = txt(b.reason, 500);
  if (!reason) throw fail('SEM_MOTIVO', 'Diga o motivo do cancelamento');
  const t = now();
  db.transaction(() => {
    db.prepare("UPDATE fleet_claims SET status = 'cancelado', cancel_reason = ?, canceled_by = ?, canceled_at = ?, updated_at = ? WHERE id = ?").run(reason, u.id, t, t, c.id);
    if (c.vehicle_blocked) releaseVehicle(c, t);
    log('sinistro', c.id, u.id, `🚫 Cancelado: ${reason}${c.vehicle_blocked ? ' · carro liberado na Frota' : ''}`);
  })();
  audit(cid, who(u), 'sinistros.cancelado', 'fleet_claim', c.id, { reason, de: c.status });
  return claimDetail(cid, actor, c.id);
}

export function setVehicleBlock(cid, actor, id, block) {
  const u = editor(actor);
  const c = claimRow(cid, id);
  if (!OPEN.includes(c.status)) throw fail('SITUACAO_INVALIDA', 'Sinistro encerrado ou cancelado', 409);
  const t = now();
  db.transaction(() => {
    if (block) { if (!blockVehicle(cid, c, t)) throw fail('VEICULO_INVALIDO', 'Veículo vendido'); log('sinistro', c.id, u.id, '🚧 Carro marcado como "Sinistrado" (indisponível) na Frota'); }
    else { if (!c.vehicle_blocked) throw fail('SITUACAO_INVALIDA', 'O carro não está imobilizado por este sinistro', 409); releaseVehicle(c, t); log('sinistro', c.id, u.id, '✅ Carro liberado na Frota'); }
  })();
  audit(cid, who(u), block ? 'sinistros.carro_imobilizado' : 'sinistros.carro_liberado', 'fleet_claim', c.id, { vehicle_id: c.vehicle_id });
  return claimDetail(cid, actor, c.id);
}

/** Abre a OS de manutenção (tipo sinistro) para o conserto e liga ao sinistro. Exige também manutencao.editar. */
export function openWorkOrder(cid, actor, id, b = {}) {
  const u = editor(actor);
  const c = claimRow(cid, id);
  if (!OPEN.includes(c.status)) throw fail('SITUACAO_INVALIDA', 'Sinistro encerrado ou cancelado', 409);
  if (c.work_order_id) {
    const w = db.prepare('SELECT status FROM fleet_work_orders WHERE id = ?').get(c.work_order_id);
    if (w && w.status !== 'cancelada') throw fail('JA_TEM_OS', 'Este sinistro já tem uma OS ligada', 409);
  }
  const problem = longTxt(b.problem) || `${sinNumber(c.number)} — ${KINDS[c.kind]}: ${c.description}`;
  const w = createOrder(cid, actor, { vehicle_id: c.vehicle_id, kind: 'sinistro', problem: problem.slice(0, 3000), supplier_id: b.supplier_id, supplier_name: b.supplier_name, supplier_doc: b.supplier_doc });
  db.prepare('UPDATE fleet_claims SET work_order_id = ?, updated_at = ? WHERE id = ?').run(w.id, now(), c.id);
  log('sinistro', c.id, u.id, `🔧 ${w.code} aberta para o conserto`);
  audit(cid, who(u), 'sinistros.os_aberta', 'fleet_claim', c.id, { work_order_id: w.id });
  return { ...claimDetail(cid, actor, c.id), opened_work_order: { id: w.id, code: w.code } };
}

/** Sugestões para o formulário: quem estava com o carro, contratos do cliente e apólice vigente. */
export function suggest(cid, actor, vehicleId, day) {
  viewer(actor);
  const v = vehicleOf(cid, vehicleId);
  if (!vehicleInScope(cid, scopeOf(actor, cid), v.id)) throw fail('VEICULO_INVALIDO', 'Escolha um veículo da frota', 404);
  const d = isoDate(day) || today();
  const use = useAt(cid, v.id, d);
  const policy = activePolicyFor(cid, v.id, d);
  const custId = use?.customer_id || null;
  const contracts = custId && db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'contracts'").get()
    ? db.prepare('SELECT id, number, status, reservation_id FROM contracts WHERE company_id = ? AND customer_id = ? ORDER BY id DESC LIMIT 10').all(cid, custId) : [];
  return {
    use: use ? { id: use.id, customer_name: use.customer_name, customer_id: use.customer_id, doc: use.doc, start_date: use.start_date, returned_at: use.returned_at, contract_ref: use.contract_ref } : null,
    policy: policy ? { id: policy.id, policy_number: policy.policy_number, insurer_name: policy.insurer_name, franchise_cents: policy.franchise_cents } : null,
    policies: db.prepare(`SELECT p.id, p.policy_number, p.insurer_name, p.end_date, p.status FROM fleet_insurance_policies p JOIN fleet_insurance_policy_vehicles pv ON pv.policy_id = p.id AND pv.removed_at IS NULL
      WHERE p.company_id = ? AND pv.vehicle_id = ? ORDER BY p.end_date DESC LIMIT 20`).all(cid, v.id),
    contracts,
  };
}

// ======================================================================== ANEXOS
function ownerRow(cid, owner, id) { return owner === 'apolice' ? policyRow(cid, id) : claimRow(cid, id); }
export function addFile(cid, actor, owner, id, file, kind = 'outro') {
  const u = editor(actor);
  if (!['apolice', 'sinistro'].includes(owner)) throw fail('NAO_ENCONTRADO', 'Destino inválido', 404);
  const row = ownerRow(cid, owner, id);
  if (!file?.buffer?.length) throw fail('SEM_ARQUIVO', 'Escolha o arquivo');
  if (file.buffer.length > MAX_FILE) throw fail('ARQUIVO_GRANDE', 'O arquivo passa de 10 MB');
  const mime = sniffMime(file.buffer);
  if (!FILE_MIMES.includes(mime)) throw fail('ARQUIVO_INVALIDO', 'Envie PDF ou imagem (JPG, PNG ou WEBP)');
  if (db.prepare('SELECT COUNT(*) FROM fleet_insurance_files WHERE owner = ? AND owner_id = ?').pluck().get(owner, row.id) >= MAX_FILES) throw fail('MUITOS_ARQUIVOS', `Limite de ${MAX_FILES} anexos`);
  const k = FILE_KINDS[kind] ? kind : (mime.startsWith('image/') ? 'foto' : 'outro');
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
  const name = `${crypto.randomBytes(12).toString('hex')}.bin`;
  fs.writeFileSync(path.join(DIR, name), encrypt(file.buffer, `sinistros:${name}`), { mode: 0o600 });
  const label = txt(file.originalname, 120) || (mime === 'application/pdf' ? 'documento.pdf' : 'imagem');
  db.prepare('INSERT INTO fleet_insurance_files (company_id, owner, owner_id, kind, file, name, mime, size, user_id, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(cid, owner, row.id, k, name, label, mime, file.buffer.length, u.id, now());
  db.prepare(`UPDATE ${owner === 'apolice' ? 'fleet_insurance_policies' : 'fleet_claims'} SET updated_at = ? WHERE id = ?`).run(now(), row.id);
  log(owner, row.id, u.id, `📎 Anexo (${FILE_KINDS[k]}): ${label}`);
  audit(cid, who(u), 'sinistros.anexo', owner === 'apolice' ? 'fleet_insurance_policy' : 'fleet_claim', row.id, { name: label, kind: k });
  return owner === 'apolice' ? policyDetail(cid, actor, row.id) : claimDetail(cid, actor, row.id);
}
export function readFile(cid, actor, owner, id, fileId) {
  viewer(actor);
  const row = ownerRow(cid, owner, id);
  const f = db.prepare('SELECT * FROM fleet_insurance_files WHERE id = ? AND owner = ? AND owner_id = ? AND company_id = ?').get(Number(fileId), owner, row.id, cid);
  if (!f) throw fail('NAO_ENCONTRADO', 'Anexo não encontrado', 404);
  const full = path.join(DIR, path.basename(f.file));
  if (!fs.existsSync(full)) throw fail('NAO_ENCONTRADO', 'Arquivo não encontrado', 404);
  return { buffer: decrypt(fs.readFileSync(full), `sinistros:${f.file}`), name: f.name, mime: f.mime };
}

// ======================================================================== RESUMO / PAINEL
/** Contadores (sem checar permissão: uso interno do painel). scope = unidades do restrito (null = todas, consulta igual):
 *  sinistros pelo carro; apólices que cobrem ao menos um carro das unidades dele (mesma regra da lista). */
export function companySummary(cid, scope = null) {
  const day = today();
  const c = db.prepare(`SELECT
      SUM(status IN ('aberto','em_analise','aguardando_seguradora','aprovado','indenizado','negado')) AS sinistros_abertos,
      SUM(status = 'aguardando_seguradora') AS aguardando_seguradora,
      SUM(status = 'aprovado') AS aprovados_a_receber,
      COALESCE(SUM(CASE WHEN status IN ('aberto','em_analise','aguardando_seguradora') THEN estimated_cents END), 0) AS estimado_aberto_cents,
      COALESCE(SUM(CASE WHEN substr(indemnity_date, 1, 7) = @month THEN indemnity_cents END), 0) AS indenizado_mes_cents,
      SUM(vehicle_blocked = 1) AS carros_imobilizados
    FROM fleet_claims WHERE company_id = @cid${vehicleScopeSql(scope)}`).get({ cid, month: day.slice(0, 7) });
  const polScope = scope ? ` AND EXISTS (SELECT 1 FROM fleet_insurance_policy_vehicles pv WHERE pv.policy_id = fleet_insurance_policies.id AND pv.removed_at IS NULL${vehicleScopeSql(scope, 'pv.vehicle_id')})` : '';
  const p = db.prepare(`SELECT SUM(start_date <= @day AND end_date >= @day) AS vigentes FROM fleet_insurance_policies WHERE company_id = @cid AND status = 'ativa'${polScope}`).get({ cid, day });
  const vis = visibleVehicleIds(cid, scope);
  const exp = vis ? expiringPolicies(cid).filter((x) => x.vehicles.some((v) => vis.has(v.id))) : expiringPolicies(cid);
  const out = { ...c, apolices_vigentes: p.vigentes, apolices_vencendo: exp.filter((x) => x.vigencia !== 'vencida').length, apolices_vencidas: exp.filter((x) => x.vigencia === 'vencida').length };
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v ?? 0]));
}
export const hasData = (cid) => !!(db.prepare('SELECT 1 FROM fleet_insurance_policies WHERE company_id = ? LIMIT 1').get(cid) || db.prepare('SELECT 1 FROM fleet_claims WHERE company_id = ? LIMIT 1').get(cid));

export function summary(cid, actor) { viewer(actor); return companySummary(cid, scopeOf(actor, cid)); }

export function meta(cid, actor) {
  viewer(actor);
  return {
    kinds: KINDS, status: STATUS, scopes: SCOPES, vigencia: VIGENCIA, file_kinds: FILE_KINDS, flow: FLOW, decisions: DECISIONS, today: today(), warn_days: WARN_DAYS,
    can_edit: can(actor, 'sinistros.editar'), can_decide: can(actor, 'sinistros.decidir'), can_fin: can(actor, 'financeiro.editar'), can_os: can(actor, 'manutencao.editar'),
    vehicles: keepInScope(cid, scopeOf(actor, cid), db.prepare("SELECT id, plate, brand, model, year, status FROM fleet_vehicles WHERE company_id = ? AND status <> 'vendido' ORDER BY plate").all(cid), (v) => v.id),
  };
}

// ======================================================================== ROTAS (/api/sinistros)
export function sinistrosRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Sinistros e seguros:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const b = (req) => req.body || {};
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE, files: 1 } });
  const sendFile = (owner) => (req, res) => {
    try {
      const f = readFile(cid(req), actor(req), owner, req.params.id, req.params.fileId);
      res.set({ 'Content-Type': f.mime, 'Content-Disposition': `${req.query.view === '1' ? 'inline' : 'attachment'}; filename="${encodeURIComponent(f.name)}"`, 'Cache-Control': 'private, no-store', 'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox" });
      res.send(f.buffer);
    } catch (err) { res.status(err.status || 404).json({ error: err.message, code: err.code || null }); }
  };
  // M07: funcionário restrito às suas unidades — apólice: ler basta um carro das suas unidades, alterar exige todos
  const policyCars = (c, id) => (db.prepare('SELECT 1 FROM fleet_insurance_policies WHERE id = ? AND company_id = ?').get(id, c)
    ? db.prepare('SELECT vehicle_id FROM fleet_insurance_policy_vehicles WHERE policy_id = ? AND removed_at IS NULL').pluck().all(id) : undefined);
  r.use('/apolices/:id', scopeGuard(auth, policyCars));
  r.use('/sinistros/:id', scopeGuard(auth, (c, id) => db.prepare('SELECT vehicle_id FROM fleet_claims WHERE id = ? AND company_id = ?').pluck().get(id, c) ?? undefined));
  r.get('/meta', auth, wrap((req) => meta(cid(req), actor(req))));
  r.get('/resumo', auth, wrap((req) => summary(cid(req), actor(req))));
  r.get('/vencendo', auth, wrap((req) => { viewer(actor(req)); return { list: policiesInScope(cid(req), actor(req), expiringPolicies(cid(req))) }; }));
  r.get('/sugestao', auth, wrap((req) => suggest(cid(req), actor(req), req.query.vehicle_id, String(req.query.date || ''))));
  // apólices
  r.get('/apolices', auth, wrap((req) => comLista(listPolicies(cid(req), actor(req), { vigencia: String(req.query.vigencia ?? 'ativas'), vehicle_id: String(req.query.vehicle_id || ''), q: String(req.query.q || '') }))));
  r.post('/apolices', auth, wrap((req) => createPolicy(cid(req), actor(req), b(req))));
  r.get('/apolices/:id', auth, wrap((req) => policyDetail(cid(req), actor(req), req.params.id)));
  r.put('/apolices/:id', auth, wrap((req) => updatePolicy(cid(req), actor(req), req.params.id, b(req))));
  r.post('/apolices/:id/cancelar', auth, wrap((req) => cancelPolicy(cid(req), actor(req), req.params.id, b(req))));
  r.post('/apolices/:id/conta-pagar', auth, wrap((req) => premiumPayable(cid(req), actor(req), req.params.id, b(req))));
  r.post('/apolices/:id/anexos', auth, upload.single('file'), wrap((req) => addFile(cid(req), actor(req), 'apolice', req.params.id, req.file, b(req).kind)));
  r.get('/apolices/:id/anexos/:fileId', auth, sendFile('apolice'));
  // sinistros
  r.get('/sinistros', auth, wrap((req) => comLista(listClaims(cid(req), actor(req), { status: String(req.query.status ?? 'abertos'), vehicle_id: String(req.query.vehicle_id || ''), q: String(req.query.q || '') }))));
  r.post('/sinistros', auth, wrap((req) => createClaim(cid(req), actor(req), b(req))));
  r.get('/sinistros/:id', auth, wrap((req) => claimDetail(cid(req), actor(req), req.params.id)));
  r.put('/sinistros/:id', auth, wrap((req) => updateClaim(cid(req), actor(req), req.params.id, b(req))));
  r.post('/sinistros/:id/situacao', auth, wrap((req) => moveClaim(cid(req), actor(req), req.params.id, b(req))));
  r.post('/sinistros/:id/decisao', auth, wrap((req) => decide(cid(req), actor(req), req.params.id, b(req))));
  r.post('/sinistros/:id/cobrar', auth, wrap((req) => chargeCustomer(cid(req), actor(req), req.params.id, b(req))));
  r.post('/sinistros/:id/cancelar', auth, wrap((req) => cancelClaim(cid(req), actor(req), req.params.id, b(req))));
  r.post('/sinistros/:id/imobilizar', auth, wrap((req) => setVehicleBlock(cid(req), actor(req), req.params.id, true)));
  r.post('/sinistros/:id/liberar-carro', auth, wrap((req) => setVehicleBlock(cid(req), actor(req), req.params.id, false)));
  r.post('/sinistros/:id/os', auth, wrap((req) => openWorkOrder(cid(req), actor(req), req.params.id, b(req))));
  r.post('/sinistros/:id/anexos', auth, upload.single('file'), wrap((req) => addFile(cid(req), actor(req), 'sinistro', req.params.id, req.file, b(req).kind)));
  r.get('/sinistros/:id/anexos/:fileId', auth, sendFile('sinistro'));
  return r;
}
