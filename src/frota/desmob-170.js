// ---------------------------------------------------------------------------
// FRENTE 170 — DESMOBILIZAÇÃO e VENDA DE VEÍCULOS com os campos do LOCAVIA (manual "15 - Desmobilização"), sobre a
// desmobilização da SAL (src/frota/desmobilizacao.js, migração 087), que continua sendo quem grava a venda no carro.
//  DESMOBILIZAÇÃO (pré-venda): tipo de venda (tabela "Tipos de Venda"), data término, data prevista de conclusão,
//    loja de destino (unidade da empresa), aprovação de seminovos (data/hora, situação na empresa de origem e de destino,
//    justificativa), DESCONTO TÉCNICO (itens com valor; o total aparece na desmobilização), checklist de pré-venda
//    (confirmação de equipamentos, conclusão da checagem, pendência de multas, remoção de equipamentos, restrição de
//    vendas — cada um com a data), equipamentos (verificado/removido com datas), itens de checagem (modelo por empresa),
//    manutenção externa (início/término) e as OS/requisições ligadas, sinistros e histórico de manutenção do carro, anexos.
//    "Liberar para venda" = concluir a pré-venda do LOCAVIA (situação "À venda"); "Reabrir" volta (com motivo).
//    A situação do VEÍCULO não muda aqui: a lista de situações do cadastro é da frente 169 (pendência P-170-05);
//    o carro "À venda" aparece pela desmobilização liberada.
//  VENDA DE VEÍCULOS: nº, empresa (CNPJ do grupo), cliente (CPF/CNPJ, nome, fantasia), empresa de recebimento, data,
//    veículos (valor de cada), natureza da receita, juros, vendedor, tipo de mídia, pessoas e papéis, formas de pagamento
//    (parcelas), observações, anexos. APROVAR (só pessoa com frota.vender): conclui a desmobilização de cada carro
//    (o carro vira "Vendido", com data e valor — regra da SAL) e gera as CONTAS A RECEBER EM RASCUNHO (aprovação humana
//    no Financeiro). Devolução de venda e cancelamento com motivo. Documento de venda para impressão (HTML).
//    A NF-e de venda do ativo e a transferência no Detran ficam fora do sistema (contador/despachante — P-170-06).
// Documentação: docs/PATRIMONIO-FROTA-170.md
// ---------------------------------------------------------------------------
import { db } from '../db.js';
import { migration, hasColumn } from '../core/migrate.js';
import { audit } from '../core/tenancy.js';
import { requirePerm, PermissionError } from '../core/permissions.js';
import { scopeOf, vehicleInScope } from '../core/escopo.js';
import { docOf } from '../financeiro.js';
import * as D from './desmobilizacao.js';
import * as B from './p170-base.js';
import './sinistros.js';
import './ordens.js';
import '../ligacoes.js'; // fleet_disposals.fin_entry_id
import { marcarSituacao, desfazerSituacao } from './situacao-patrimonial.js'; // 171: status À venda

const { fail, txt, longTxt, flag, now, uid, who, cents, date, enumOf, brl, esc, brDate } = B;

export const CHECKS = { conf_equip: 'Confirmação de equipamentos', conf_check: 'Conclusão da checagem', pend_multas: 'Pendência de multas verificada', remocao_equip: 'Remoção de equipamentos', restricao_vendas: 'Restrição de vendas verificada' };
export const SALE_STATUS = { aberta: 'Aberta (aguardando aprovação)', aprovada: 'Aprovada', cancelada: 'Cancelada', devolvida: 'Devolvida' };
export const SALE_ROLES = { vendedor: 'Vendedor', comprador: 'Comprador', avalista: 'Avalista', intermediario: 'Intermediário', despachante: 'Despachante', outro: 'Outro' };
export const MEDIA = { indicacao: 'Indicação', portal: 'Portal de anúncios', redes_sociais: 'Redes sociais', loja: 'Loja / balcão', leilao: 'Leilão', outro: 'Outro' };

migration('170_desmobilizacao', (d) => {
  const add = (t, c, type) => { if (!hasColumn(t, c)) d.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${type}`); };
  for (const [c, t] of [['sale_type_id', 'INTEGER'], ['end_date', 'TEXT'], ['expected_done_date', 'TEXT'], ['dest_unit_id', 'INTEGER'], ['dest_status', 'TEXT'],
    ['ext_maint_start', 'TEXT'], ['ext_maint_end', 'TEXT'], ['ready_at', 'INTEGER'], ['ready_by', 'INTEGER'], ['ready_note', 'TEXT'], ['reopened_at', 'INTEGER'], ['reopened_by', 'INTEGER'], ['reopen_reason', 'TEXT']]) add('fleet_disposals', c, t);
  for (const k of Object.keys(CHECKS)) { add('fleet_disposals', k, 'INTEGER NOT NULL DEFAULT 0'); add('fleet_disposals', `${k}_date`, 'TEXT'); }
  d.exec(`CREATE TABLE IF NOT EXISTS p170_sale_types (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL, name TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_p170_saletypes ON p170_sale_types(company_id, name);
  CREATE TABLE IF NOT EXISTS p170_check_templates (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL, kind TEXT NOT NULL DEFAULT 'checagem', -- checagem | equipamento
    name TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_p170_checktpl ON p170_check_templates(company_id, kind, name);
  CREATE TABLE IF NOT EXISTS p170_disposal_discounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT, disposal_id INTEGER NOT NULL REFERENCES fleet_disposals(id), description TEXT NOT NULL, value_cents INTEGER NOT NULL,
    user_id INTEGER, at INTEGER NOT NULL, removed_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS p170_disposal_equipment (
    id INTEGER PRIMARY KEY AUTOINCREMENT, disposal_id INTEGER NOT NULL REFERENCES fleet_disposals(id), name TEXT NOT NULL,
    verified INTEGER NOT NULL DEFAULT 0, verified_date TEXT, removed INTEGER NOT NULL DEFAULT 0, removed_date TEXT, user_id INTEGER, at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS p170_disposal_checks (
    id INTEGER PRIMARY KEY AUTOINCREMENT, disposal_id INTEGER NOT NULL REFERENCES fleet_disposals(id), item TEXT NOT NULL,
    verified INTEGER NOT NULL DEFAULT 0, verified_date TEXT, user_id INTEGER, at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS p170_disposal_orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT, disposal_id INTEGER NOT NULL REFERENCES fleet_disposals(id), work_order_id INTEGER, purchase_id INTEGER, user_id INTEGER, at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS p170_disposal_approvals (
    id INTEGER PRIMARY KEY AUTOINCREMENT, disposal_id INTEGER NOT NULL REFERENCES fleet_disposals(id), date TEXT NOT NULL, time TEXT,
    origin_status TEXT, dest_status TEXT, dest_unit_id INTEGER, justification TEXT, user_id INTEGER, at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS p170_vehicle_sales (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL, number INTEGER NOT NULL,
    entity_id INTEGER, status TEXT NOT NULL DEFAULT 'aberta',
    customer_doc TEXT NOT NULL, customer_name TEXT NOT NULL, customer_trade_name TEXT, customer_id INTEGER,
    receiving_entity_id INTEGER, sale_date TEXT NOT NULL, interest_cents INTEGER NOT NULL DEFAULT 0, revenue_nature TEXT,
    seller_user_id INTEGER, seller_name TEXT, media_type TEXT, notes TEXT,
    approved_by INTEGER, approved_at INTEGER, canceled_by INTEGER, canceled_at INTEGER, cancel_reason TEXT,
    returned_by INTEGER, returned_at INTEGER, return_reason TEXT, return_date TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    UNIQUE (company_id, number)
  );
  CREATE TABLE IF NOT EXISTS p170_vehicle_sale_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT, sale_id INTEGER NOT NULL REFERENCES p170_vehicle_sales(id), vehicle_id INTEGER NOT NULL, disposal_id INTEGER, value_cents INTEGER NOT NULL, removed_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS p170_vehicle_sale_people (
    id INTEGER PRIMARY KEY AUTOINCREMENT, sale_id INTEGER NOT NULL REFERENCES p170_vehicle_sales(id), role TEXT NOT NULL, name TEXT NOT NULL, doc TEXT, phone TEXT, removed_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS p170_vehicle_sale_payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT, sale_id INTEGER NOT NULL REFERENCES p170_vehicle_sales(id), method TEXT NOT NULL, value_cents INTEGER NOT NULL,
    installments INTEGER NOT NULL DEFAULT 1, first_due TEXT NOT NULL, interval_days INTEGER, weekend TEXT NOT NULL DEFAULT 'manter', notes TEXT, removed_at INTEGER
  );`);
});

// ligação com a conta a receber antiga (ligacoes.createSaleReceivable): aprovado o rascunho, a desmobilização fica com
// o lançamento e a SAL não deixa lançar de novo por lá.
B.ON_APPROVED.venda_veiculo = (cid, draft, entry) => {
  for (const r of db.prepare('SELECT disposal_id FROM p170_vehicle_sale_items WHERE sale_id = ? AND removed_at IS NULL AND disposal_id IS NOT NULL').all(draft.origin_id)) {
    db.prepare('UPDATE fleet_disposals SET fin_entry_id = COALESCE(fin_entry_id, ?), updated_at = ? WHERE id = ? AND company_id = ?').run(entry.id, now(), r.disposal_id, cid);
  }
};

const person = (a) => { if (a?.type !== 'user' || !a.user?.id) throw new PermissionError('Só pessoas da equipe fazem esta operação (o Lion apenas consulta)'); return a.user; };
const viewer = (a) => { person(a); requirePerm(a, 'frota.ver'); };
const editor = (a) => { person(a); requirePerm(a, 'frota.editar'); };
const seller = (a) => { person(a); requirePerm(a, 'frota.vender', 'Só quem tem "Frota: vender/baixar" faz esta operação'); };
const log = (id, actor, text) => db.prepare('INSERT INTO fleet_disposal_log (disposal_id, user_id, text, at) VALUES (?, ?, ?, ?)').run(id, uid(actor), text, now());
function disposalOf(cid, actor, id) {
  const d = db.prepare('SELECT * FROM fleet_disposals WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!d || !vehicleInScope(cid, scopeOf(actor, cid), d.vehicle_id)) throw fail('NAO_ENCONTRADO', 'Desmobilização não encontrada', 404);
  return d;
}
const OPEN = ['planejada', 'anunciada', 'proposta_aceita'];
const openOnly = (d) => { if (!OPEN.includes(d.status)) throw fail('SITUACAO_INVALIDA', 'A desmobilização não está em andamento', 409); };
const hasTable = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);

// ---------- tabelas auxiliares ----------
export function listSaleTypes(cid) { return db.prepare('SELECT * FROM p170_sale_types WHERE company_id = ? ORDER BY active DESC, name').all(cid); }
export function saveSaleType(cid, actor, id, b = {}) {
  editor(actor);
  const name = txt(b.name, 120); if (!name) throw fail('SEM_DESCRICAO', 'Informe a descrição');
  const active = b.active === undefined ? 1 : flag(b.active); const t = now();
  try {
    if (id) { const r = db.prepare('UPDATE p170_sale_types SET name = ?, active = ?, updated_at = ? WHERE id = ? AND company_id = ?').run(name, active, t, Number(id), cid); if (!r.changes) throw fail('NAO_ENCONTRADO', 'Tipo não encontrado', 404); }
    else id = Number(db.prepare('INSERT INTO p170_sale_types (company_id, name, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(cid, name, active, t, t).lastInsertRowid);
  } catch (e) { if (/UNIQUE/.test(e.message)) throw fail('DUPLICADO', 'Já existe esse tipo de venda', 409); throw e; }
  audit(cid, who(actor), 'desmob.tipo_venda', 'p170_sale_types', Number(id), { name });
  return db.prepare('SELECT * FROM p170_sale_types WHERE id = ?').get(Number(id));
}
export function listTemplates(cid) { return db.prepare('SELECT * FROM p170_check_templates WHERE company_id = ? ORDER BY kind, active DESC, name').all(cid); }
export function saveTemplate(cid, actor, id, b = {}) {
  editor(actor);
  const name = txt(b.name, 120); if (!name) throw fail('SEM_DESCRICAO', 'Informe o item');
  const kind = enumOf({ checagem: 1, equipamento: 1 }, b.kind, 'Tipo', 'checagem');
  const active = b.active === undefined ? 1 : flag(b.active); const t = now();
  try {
    if (id) { const r = db.prepare('UPDATE p170_check_templates SET name = ?, kind = ?, active = ?, updated_at = ? WHERE id = ? AND company_id = ?').run(name, kind, active, t, Number(id), cid); if (!r.changes) throw fail('NAO_ENCONTRADO', 'Item não encontrado', 404); }
    else id = Number(db.prepare('INSERT INTO p170_check_templates (company_id, kind, name, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(cid, kind, name, active, t, t).lastInsertRowid);
  } catch (e) { if (/UNIQUE/.test(e.message)) throw fail('DUPLICADO', 'Item repetido', 409); throw e; }
  return db.prepare('SELECT * FROM p170_check_templates WHERE id = ?').get(Number(id));
}

// ---------- desmobilização (campos LOCAVIA) ----------
export function detail(cid, actor, id) {
  viewer(actor);
  const d = disposalOf(cid, actor, id);
  const base = D.disposalDetail(cid, actor, d.id);
  const v = db.prepare('SELECT id, plate, brand, model, version, year, color, km, status, category, chassis, renavam, unit_id FROM fleet_vehicles WHERE id = ?').get(d.vehicle_id) || {};
  const claims = hasTable('fleet_claims') ? db.prepare('SELECT id, number, kind, status, occurred_date, description FROM fleet_claims WHERE vehicle_id = ? AND company_id = ? ORDER BY occurred_date DESC').all(d.vehicle_id, cid) : [];
  const maint = hasTable('fleet_work_orders') ? db.prepare(`SELECT w.id, w.number, w.kind, w.status, w.opened_date, w.finished_date,
      (SELECT COALESCE(SUM(i.total_cents), 0) FROM fleet_work_order_items i WHERE i.work_order_id = w.id AND i.removed_at IS NULL) AS total_cents
    FROM fleet_work_orders w WHERE w.vehicle_id = ? AND w.company_id = ? ORDER BY w.opened_date DESC, w.id DESC`).all(d.vehicle_id, cid) : [];
  const services = db.prepare("SELECT id, kind, date, km, description, cost_cents FROM fleet_services WHERE vehicle_id = ? AND company_id = ? AND status = 'feita' ORDER BY date DESC LIMIT 200").all(d.vehicle_id, cid);
  const discounts = db.prepare('SELECT * FROM p170_disposal_discounts WHERE disposal_id = ? AND removed_at IS NULL ORDER BY id').all(d.id);
  const orders = db.prepare(`SELECT o.*, w.number AS os_number, w.status AS os_status, w.opened_date AS os_date, p.number AS rc_number, p.po_number, p.status AS rc_status, p.created_at AS rc_at,
      (SELECT COALESCE(SUM(i.total_cents), 0) FROM fleet_work_order_items i WHERE i.work_order_id = w.id AND i.removed_at IS NULL) AS os_total_cents
    FROM p170_disposal_orders o LEFT JOIN fleet_work_orders w ON w.id = o.work_order_id LEFT JOIN purchases p ON p.id = o.purchase_id WHERE o.disposal_id = ? ORDER BY o.id`).all(d.id);
  const ok = orders.filter((o) => o.os_status !== 'cancelada' && o.rc_status !== 'cancelada');
  const dest = d.dest_unit_id ? db.prepare('SELECT u.id, u.name, u.cidade, u.uf, e.cnpj, e.razao FROM units u LEFT JOIN legal_entities e ON e.id = u.entity_id WHERE u.id = ? AND u.company_id = ?').get(d.dest_unit_id, cid) : null;
  return {
    ...base,
    sale_type_name: B.auxName('p170_sale_types', cid, d.sale_type_id), dest_unit: dest,
    tech_discount_cents: discounts.reduce((a, x) => a + x.value_cents, 0),
    vehicle_data: { ...v, possui_sinistro: claims.length > 0, valor_total_manutencao_cents: maint.filter((w) => w.status !== 'cancelada').reduce((a, w) => a + (w.total_cents || 0), 0) + services.filter((s) => s.cost_cents).reduce((a, s) => a + s.cost_cents, 0) },
    checks: Object.fromEntries(Object.keys(CHECKS).map((k) => [k, { label: CHECKS[k], done: !!d[k], date: d[`${k}_date`] }])),
    equipment: db.prepare('SELECT * FROM p170_disposal_equipment WHERE disposal_id = ? ORDER BY id').all(d.id),
    check_items: db.prepare('SELECT * FROM p170_disposal_checks WHERE disposal_id = ? ORDER BY id').all(d.id),
    discounts, orders,
    orders_total: { nao_canceladas_cents: ok.reduce((a, o) => a + (o.os_total_cents || 0), 0), canceladas: orders.length - ok.length },
    approvals: db.prepare('SELECT a.*, u.name AS user_name FROM p170_disposal_approvals a LEFT JOIN users u ON u.id = a.user_id WHERE a.disposal_id = ? ORDER BY a.id DESC').all(d.id),
    claims, maintenance: maint, services, files: B.filesOf(cid, 'desmobilizacao', d.id),
    situacao_locavia: d.status === 'concluida' ? 'Concluída' : d.status === 'cancelada' ? 'Cancelada' : d.ready_at ? 'À venda (pré-venda concluída)' : 'Em preparação',
  };
}
export function updateDisposal(cid, actor, id, b = {}) {
  editor(actor);
  const d = disposalOf(cid, actor, id); openOnly(d);
  const has = (k) => Object.prototype.hasOwnProperty.call(b, k);
  const v = {};
  if (has('sale_type_id')) v.sale_type_id = B.auxId('p170_sale_types', cid, b.sale_type_id, 'Tipo de venda');
  if (has('end_date')) v.end_date = date(b.end_date, 'Data término');
  if (has('expected_done_date')) v.expected_done_date = date(b.expected_done_date, 'Data prevista de conclusão');
  if (has('dest_unit_id')) v.dest_unit_id = b.dest_unit_id ? (db.prepare('SELECT id FROM units WHERE id = ? AND company_id = ?').pluck().get(Number(b.dest_unit_id), cid) ?? (() => { throw fail('OPCAO_INVALIDA', 'Loja de destino: escolha uma unidade da empresa'); })()) : null;
  if (has('dest_status')) v.dest_status = txt(b.dest_status, 80);
  if (has('ext_maint_start')) v.ext_maint_start = date(b.ext_maint_start, 'Manutenção externa — início');
  if (has('ext_maint_end')) v.ext_maint_end = date(b.ext_maint_end, 'Manutenção externa — término');
  if ((v.ext_maint_start || d.ext_maint_start) && (v.ext_maint_end || d.ext_maint_end) && (v.ext_maint_end || d.ext_maint_end) < (v.ext_maint_start || d.ext_maint_start)) throw fail('DATA_INVALIDA', 'Término da manutenção externa antes do início');
  for (const k of Object.keys(CHECKS)) {
    if (has(k)) { v[k] = flag(b[k]); v[`${k}_date`] = v[k] ? (date(b[`${k}_date`], CHECKS[k]) || d[`${k}_date`] || B.today()) : null; }
  }
  if (!Object.keys(v).length) return detail(cid, actor, d.id);
  db.prepare(`UPDATE fleet_disposals SET ${Object.keys(v).map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...Object.values(v), now(), d.id);
  log(d.id, actor, `Dados da pré-venda alterados (${Object.keys(v).filter((k) => !k.endsWith('_date')).join(', ')})`);
  audit(cid, who(actor), 'desmob.dados', 'fleet_disposal', d.id, v);
  return detail(cid, actor, d.id);
}
export function setDiscounts(cid, actor, id, list = []) {
  editor(actor);
  const d = disposalOf(cid, actor, id); openOnly(d);
  const rows = (Array.isArray(list) ? list : []).slice(0, 50).map((x, i) => {
    const description = txt(x.description, 200); if (!description) throw fail('SEM_DESCRICAO', `Desconto ${i + 1}: descreva o motivo (ex.: para-choque riscado)`);
    const value = cents(x.value, `Desconto ${i + 1}`, { allowZero: false }); if (value == null) throw fail('VALOR_INVALIDO', `Desconto ${i + 1}: informe o valor`);
    return { description, value };
  });
  const t = now();
  db.transaction(() => {
    db.prepare('UPDATE p170_disposal_discounts SET removed_at = ? WHERE disposal_id = ? AND removed_at IS NULL').run(t, d.id);
    for (const r of rows) db.prepare('INSERT INTO p170_disposal_discounts (disposal_id, description, value_cents, user_id, at) VALUES (?, ?, ?, ?, ?)').run(d.id, r.description, r.value, uid(actor), t);
  })();
  const total = rows.reduce((a, r) => a + r.value, 0);
  log(d.id, actor, `Desconto técnico: ${brl(total)} (${rows.length} item(ns))`);
  audit(cid, who(actor), 'desmob.desconto_tecnico', 'fleet_disposal', d.id, { total_cents: total, itens: rows.length });
  return detail(cid, actor, d.id);
}
/** Equipamentos e itens de checagem (lista completa). Sem lista enviada e sem itens: copia o modelo da empresa. */
export function setChecklist(cid, actor, id, b = {}) {
  editor(actor);
  const d = disposalOf(cid, actor, id); openOnly(d);
  const t = now();
  const eq = Array.isArray(b.equipment) ? b.equipment.slice(0, 60) : null;
  const ck = Array.isArray(b.check_items) ? b.check_items.slice(0, 100) : null;
  db.transaction(() => {
    if (eq) {
      db.prepare('DELETE FROM p170_disposal_equipment WHERE disposal_id = ?').run(d.id);
      for (const [i, x] of eq.entries()) {
        const name = txt(x.name, 120); if (!name) throw fail('SEM_DESCRICAO', `Equipamento ${i + 1}: informe o nome`);
        const ver = flag(x.verified); const rem = flag(x.removed);
        db.prepare('INSERT INTO p170_disposal_equipment (disposal_id, name, verified, verified_date, removed, removed_date, user_id, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
          .run(d.id, name, ver, ver ? (date(x.verified_date, `${name}: data de verificação`) || B.today()) : null, rem, rem ? (date(x.removed_date, `${name}: data de remoção`) || B.today()) : null, uid(actor), t);
      }
    }
    if (ck) {
      db.prepare('DELETE FROM p170_disposal_checks WHERE disposal_id = ?').run(d.id);
      for (const [i, x] of ck.entries()) {
        const item = txt(x.item, 160); if (!item) throw fail('SEM_DESCRICAO', `Item de checagem ${i + 1}: informe o item`);
        const ver = flag(x.verified);
        db.prepare('INSERT INTO p170_disposal_checks (disposal_id, item, verified, verified_date, user_id, at) VALUES (?, ?, ?, ?, ?, ?)').run(d.id, item, ver, ver ? (date(x.verified_date, `${item}: data`) || B.today()) : null, uid(actor), t);
      }
    }
    if (!eq && !ck) {
      for (const tp of db.prepare('SELECT * FROM p170_check_templates WHERE company_id = ? AND active = 1').all(cid)) {
        if (tp.kind === 'equipamento' && !db.prepare('SELECT 1 FROM p170_disposal_equipment WHERE disposal_id = ? AND name = ?').get(d.id, tp.name)) db.prepare('INSERT INTO p170_disposal_equipment (disposal_id, name, user_id, at) VALUES (?, ?, ?, ?)').run(d.id, tp.name, uid(actor), t);
        if (tp.kind === 'checagem' && !db.prepare('SELECT 1 FROM p170_disposal_checks WHERE disposal_id = ? AND item = ?').get(d.id, tp.name)) db.prepare('INSERT INTO p170_disposal_checks (disposal_id, item, user_id, at) VALUES (?, ?, ?, ?)').run(d.id, tp.name, uid(actor), t);
      }
    }
  })();
  audit(cid, who(actor), 'desmob.checklist', 'fleet_disposal', d.id, { equipamentos: eq?.length, checagem: ck?.length });
  return detail(cid, actor, d.id);
}
export function addApproval(cid, actor, id, b = {}) {
  editor(actor);
  const d = disposalOf(cid, actor, id); openOnly(d);
  const day = date(b.date, 'Data da aprovação') || B.today();
  const time = /^\d{2}:\d{2}$/.test(String(b.time || '')) ? b.time : null;
  const dest = b.dest_unit_id ? db.prepare('SELECT id FROM units WHERE id = ? AND company_id = ?').pluck().get(Number(b.dest_unit_id), cid) : null;
  if (b.dest_unit_id && !dest) throw fail('OPCAO_INVALIDA', 'Empresa/loja de destino inválida');
  const aid = Number(db.prepare('INSERT INTO p170_disposal_approvals (disposal_id, date, time, origin_status, dest_status, dest_unit_id, justification, user_id, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(d.id, day, time, txt(b.origin_status, 80), txt(b.dest_status, 80), dest, longTxt(b.justification, 1000), uid(actor), now()).lastInsertRowid);
  log(d.id, actor, `Aprovação de seminovos registrada (${txt(b.origin_status, 80) || '—'} → ${txt(b.dest_status, 80) || '—'})`);
  audit(cid, who(actor), 'desmob.aprovacao_seminovos', 'fleet_disposal', d.id, { approval: aid });
  return detail(cid, actor, d.id);
}
/** Liga uma OS ou requisição de compra existente à desmobilização (aba Requisições). */
export function linkOrder(cid, actor, id, b = {}) {
  editor(actor);
  const d = disposalOf(cid, actor, id); openOnly(d);
  const wo = b.work_order_id ? db.prepare('SELECT id FROM fleet_work_orders WHERE id = ? AND company_id = ? AND vehicle_id = ?').pluck().get(Number(b.work_order_id), cid, d.vehicle_id) : null;
  const pu = b.purchase_id ? db.prepare('SELECT id FROM purchases WHERE id = ? AND company_id = ?').pluck().get(Number(b.purchase_id), cid) : null;
  if ((b.work_order_id && !wo) || (b.purchase_id && !pu)) throw fail('NAO_ENCONTRADO', 'OS (deste carro) ou requisição não encontrada', 404);
  if (!wo && !pu) throw fail('SEM_SELECAO', 'Escolha a OS ou a requisição');
  db.prepare('INSERT INTO p170_disposal_orders (disposal_id, work_order_id, purchase_id, user_id, at) VALUES (?, ?, ?, ?, ?)').run(d.id, wo, pu, uid(actor), now());
  log(d.id, actor, `Ligada ${wo ? `OS #${wo}` : ''}${wo && pu ? ' e ' : ''}${pu ? `requisição #${pu}` : ''}`);
  return detail(cid, actor, d.id);
}
/** Conclui a pré-venda (LOCAVIA: Concluir → "Venda"). Pendências do checklist bloqueiam, salvo justificativa. */
export function releaseForSale(cid, actor, id, b = {}) {
  editor(actor);
  const d = disposalOf(cid, actor, id); openOnly(d);
  if (d.ready_at) throw fail('JA_LIBERADA', 'A desmobilização já está liberada para venda', 409);
  const pend = [
    ...Object.keys(CHECKS).filter((k) => !d[k]).map((k) => CHECKS[k]),
    ...db.prepare('SELECT name FROM p170_disposal_equipment WHERE disposal_id = ? AND verified = 0').pluck().all(d.id).map((n) => `Equipamento não verificado: ${n}`),
    ...db.prepare('SELECT item FROM p170_disposal_checks WHERE disposal_id = ? AND verified = 0').pluck().all(d.id).map((n) => `Checagem pendente: ${n}`),
  ];
  const just = txt(b.justification, 500);
  if (pend.length && !just) throw Object.assign(fail('PENDENCIAS', `Há ${pend.length} pendência(s) na pré-venda: ${pend.slice(0, 6).join('; ')}. Resolva ou informe a justificativa.`, 409), { pendencias: pend });
  db.prepare('UPDATE fleet_disposals SET ready_at = ?, ready_by = ?, ready_note = ?, updated_at = ? WHERE id = ?').run(now(), uid(actor), pend.length ? `Liberada com ${pend.length} pendência(s): ${just}` : null, now(), d.id);
  if (d.reason === 'venda') marcarSituacao(cid, d.vehicle_id, 'a_venda', { origem: 'desmobilizacao', ref: d.id, actor }); // 171: status do veículo "À venda"
  log(d.id, actor, `🏷️ Pré-venda concluída: carro À VENDA${pend.length ? ` (com ${pend.length} pendência(s) justificadas: ${just})` : ''}`);
  audit(cid, who(actor), 'desmob.liberada_venda', 'fleet_disposal', d.id, { pendencias: pend.length, justificativa: just });
  return detail(cid, actor, d.id);
}
export function reopen(cid, actor, id, b = {}) {
  editor(actor);
  const d = disposalOf(cid, actor, id); openOnly(d);
  if (!d.ready_at) throw fail('SITUACAO_INVALIDA', 'A pré-venda ainda não foi concluída', 409);
  const reason = txt(b.reason, 300); if (!reason) throw fail('SEM_MOTIVO', 'Informe o motivo da reabertura');
  if (db.prepare("SELECT 1 FROM p170_vehicle_sale_items i JOIN p170_vehicle_sales s ON s.id = i.sale_id WHERE i.disposal_id = ? AND i.removed_at IS NULL AND s.status = 'aberta'").get(d.id)) throw fail('EM_VENDA', 'O carro está numa venda aberta: cancele a venda antes', 409);
  db.prepare('UPDATE fleet_disposals SET ready_at = NULL, ready_by = NULL, reopened_at = ?, reopened_by = ?, reopen_reason = ?, updated_at = ? WHERE id = ?').run(now(), uid(actor), reason, now(), d.id);
  desfazerSituacao(cid, d.vehicle_id, 'a_venda', { origem: 'desmobilizacao_reaberta', ref: d.id, actor }); // 171
  log(d.id, actor, `Pré-venda reaberta: ${reason}`);
  audit(cid, who(actor), 'desmob.reaberta', 'fleet_disposal', d.id, { motivo: reason });
  return detail(cid, actor, d.id);
}
/** Carros à venda (pré-venda concluída, desmobilização em andamento). */
export function forSale(cid, actor) {
  viewer(actor);
  const scope = scopeOf(actor, cid);
  return db.prepare(`SELECT d.id AS disposal_id, d.vehicle_id, d.plate, d.asking_cents, d.ready_at, v.brand, v.model, v.year, v.km, v.color,
      (SELECT COALESCE(SUM(value_cents), 0) FROM p170_disposal_discounts x WHERE x.disposal_id = d.id AND x.removed_at IS NULL) AS tech_discount_cents
    FROM fleet_disposals d JOIN fleet_vehicles v ON v.id = d.vehicle_id WHERE d.company_id = ? AND d.ready_at IS NOT NULL AND d.status IN ('planejada','anunciada','proposta_aceita') ORDER BY d.ready_at`).all(cid)
    .filter((r) => vehicleInScope(cid, scope, r.vehicle_id));
}

// ---------- venda de veículos ----------
const saleNo = (n) => `CV${String(n).padStart(6, '0')}`;
function saleOf(cid, actor, id) {
  const s = db.prepare('SELECT * FROM p170_vehicle_sales WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!s) throw fail('NAO_ENCONTRADO', 'Venda não encontrada', 404);
  const scope = scopeOf(actor, cid);
  const items = db.prepare('SELECT vehicle_id FROM p170_vehicle_sale_items WHERE sale_id = ? AND removed_at IS NULL').pluck().all(s.id);
  if (items.some((vid) => !vehicleInScope(cid, scope, vid))) throw fail('NAO_ENCONTRADO', 'Venda não encontrada', 404);
  return s;
}
export function saleDetail(cid, actor, id) {
  viewer(actor);
  const s = saleOf(cid, actor, id);
  const items = db.prepare(`SELECT i.*, v.plate, v.brand, v.model, v.year, v.chassis, v.renavam, v.color, v.km FROM p170_vehicle_sale_items i JOIN fleet_vehicles v ON v.id = i.vehicle_id WHERE i.sale_id = ? AND i.removed_at IS NULL ORDER BY i.id`).all(s.id);
  const total = items.reduce((a, i) => a + i.value_cents, 0);
  const ent = (eid) => (eid ? db.prepare('SELECT id, razao, fantasia, cnpj, cidade, uf FROM legal_entities WHERE id = ? AND company_id = ?').get(eid, cid) : null);
  return {
    ...s, number_label: saleNo(s.number), status_label: SALE_STATUS[s.status], items, total_vehicles_cents: total, total_cents: total + (s.interest_cents || 0),
    entity: ent(s.entity_id), receiving_entity: ent(s.receiving_entity_id),
    people: db.prepare('SELECT * FROM p170_vehicle_sale_people WHERE sale_id = ? AND removed_at IS NULL ORDER BY id').all(s.id),
    payments: db.prepare('SELECT * FROM p170_vehicle_sale_payments WHERE sale_id = ? AND removed_at IS NULL ORDER BY id').all(s.id),
    drafts: B.draftsOf(cid, 'venda_veiculo', s.id), files: B.filesOf(cid, 'venda', s.id),
  };
}
export function listSales(cid, actor, { status = '' } = {}) {
  viewer(actor);
  const scope = scopeOf(actor, cid);
  return db.prepare(`SELECT s.*, (SELECT COALESCE(SUM(value_cents), 0) FROM p170_vehicle_sale_items i WHERE i.sale_id = s.id AND i.removed_at IS NULL) AS total_vehicles_cents,
      (SELECT GROUP_CONCAT(v.plate, ', ') FROM p170_vehicle_sale_items i JOIN fleet_vehicles v ON v.id = i.vehicle_id WHERE i.sale_id = s.id AND i.removed_at IS NULL) AS plates
    FROM p170_vehicle_sales s WHERE s.company_id = ? ${SALE_STATUS[status] ? 'AND s.status = ?' : ''} ORDER BY s.number DESC`).all(cid, ...(SALE_STATUS[status] ? [status] : []))
    .filter((s) => db.prepare('SELECT vehicle_id FROM p170_vehicle_sale_items WHERE sale_id = ? AND removed_at IS NULL').pluck().all(s.id).every((vid) => vehicleInScope(cid, scope, vid)))
    .map((s) => ({ ...s, number_label: saleNo(s.number), status_label: SALE_STATUS[s.status] }));
}
function cleanSale(cid, b, cur = {}) {
  const has = (k) => Object.prototype.hasOwnProperty.call(b, k);
  const v = {};
  const ent = (x, label) => (x ? (db.prepare('SELECT id FROM legal_entities WHERE id = ? AND company_id = ?').pluck().get(Number(x), cid) ?? (() => { throw fail('OPCAO_INVALIDA', `${label}: escolha um CNPJ do grupo`); })()) : null);
  if (has('entity_id')) v.entity_id = ent(b.entity_id, 'Empresa');
  if (has('receiving_entity_id')) v.receiving_entity_id = ent(b.receiving_entity_id, 'Empresa de recebimento');
  if (has('customer_doc')) { v.customer_doc = docOf(b.customer_doc); if (!v.customer_doc) throw fail('DOC_INVALIDO', 'CPF/CNPJ do cliente inválido'); }
  if (has('customer_name')) v.customer_name = txt(b.customer_name, 160);
  if (has('customer_trade_name')) v.customer_trade_name = txt(b.customer_trade_name, 160);
  if (has('sale_date')) v.sale_date = date(b.sale_date, 'Data da venda');
  if (has('interest_value')) v.interest_cents = cents(b.interest_value, 'Valor de juros') ?? 0;
  if (has('revenue_nature')) v.revenue_nature = txt(b.revenue_nature, 120);
  if (has('seller_name')) v.seller_name = txt(b.seller_name, 120);
  if (has('seller_user_id')) v.seller_user_id = b.seller_user_id ? (db.prepare('SELECT id FROM users WHERE id = ? AND company_id = ?').pluck().get(Number(b.seller_user_id), cid) ?? null) : null;
  if (has('media_type')) v.media_type = enumOf(MEDIA, b.media_type, 'Tipo de mídia', null);
  if (has('notes')) v.notes = longTxt(b.notes, 4000);
  const m = { ...cur, ...v };
  if (!m.customer_doc) throw fail('DOC_OBRIGATORIO', 'Informe o CPF/CNPJ do cliente');
  if (!m.customer_name) throw fail('NOME_OBRIGATORIO', 'Informe o nome do cliente');
  if (!m.sale_date) throw fail('DATA_OBRIGATORIA', 'Informe a data da venda');
  if (m.sale_date > B.today()) throw fail('DATA_INVALIDA', 'A data da venda não pode ser no futuro');
  return v;
}
function setSaleChildren(cid, actor, s, b) {
  const t = now();
  if (Array.isArray(b.items)) {
    const scope = scopeOf(actor, cid);
    const rows = b.items.slice(0, 50).map((x, i) => {
      const d = db.prepare("SELECT * FROM fleet_disposals WHERE company_id = ? AND status IN ('planejada','anunciada','proposta_aceita') AND (vehicle_id = ? OR id = ?)").get(cid, Number(x.vehicle_id) || -1, Number(x.disposal_id) || -1);
      if (!d || !vehicleInScope(cid, scope, d.vehicle_id)) throw fail('SEM_DESMOBILIZACAO', `Veículo ${i + 1}: só vende carro com desmobilização em andamento`);
      if (d.reason !== 'venda') throw fail('NAO_E_VENDA', `${d.plate}: a desmobilização não é por venda`);
      if (!d.ready_at) throw fail('NAO_LIBERADO', `${d.plate}: conclua a pré-venda (liberar para venda) antes`);
      const other = db.prepare("SELECT s.number FROM p170_vehicle_sale_items i JOIN p170_vehicle_sales s ON s.id = i.sale_id WHERE i.vehicle_id = ? AND i.removed_at IS NULL AND s.status IN ('aberta','aprovada') AND s.id != ?").pluck().get(d.vehicle_id, s.id);
      if (other) throw fail('EM_OUTRA_VENDA', `${d.plate} já está na venda ${saleNo(other)}`, 409);
      const value = cents(x.value, `${d.plate}: valor`, { allowZero: false }); if (value == null) throw fail('VALOR_OBRIGATORIO', `${d.plate}: informe o valor de venda`);
      return { vehicle_id: d.vehicle_id, disposal_id: d.id, value };
    });
    if (new Set(rows.map((r) => r.vehicle_id)).size !== rows.length) throw fail('REPETIDO', 'Veículo repetido na venda');
    db.prepare('UPDATE p170_vehicle_sale_items SET removed_at = ? WHERE sale_id = ? AND removed_at IS NULL').run(t, s.id);
    for (const r of rows) db.prepare('INSERT INTO p170_vehicle_sale_items (sale_id, vehicle_id, disposal_id, value_cents) VALUES (?, ?, ?, ?)').run(s.id, r.vehicle_id, r.disposal_id, r.value);
  }
  if (Array.isArray(b.people)) {
    db.prepare('UPDATE p170_vehicle_sale_people SET removed_at = ? WHERE sale_id = ? AND removed_at IS NULL').run(t, s.id);
    for (const [i, x] of b.people.slice(0, 20).entries()) {
      const name = txt(x.name, 160); if (!name) throw fail('NOME_OBRIGATORIO', `Pessoa ${i + 1}: informe o nome`);
      const doc = x.doc ? docOf(x.doc) : null; if (x.doc && !doc) throw fail('DOC_INVALIDO', `${name}: CPF/CNPJ inválido`);
      db.prepare('INSERT INTO p170_vehicle_sale_people (sale_id, role, name, doc, phone) VALUES (?, ?, ?, ?, ?)').run(s.id, enumOf(SALE_ROLES, x.role, `${name}: papel`, 'outro'), name, doc, txt(x.phone, 30));
    }
  }
  if (Array.isArray(b.payments)) {
    db.prepare('UPDATE p170_vehicle_sale_payments SET removed_at = ? WHERE sale_id = ? AND removed_at IS NULL').run(t, s.id);
    for (const [i, x] of b.payments.slice(0, 20).entries()) {
      const method = enumOf(B.METHODS, x.method, `Forma ${i + 1}`, null); if (!method) throw fail('SEM_FORMA', `Forma ${i + 1}: escolha a forma de pagamento`);
      const value = cents(x.value, `Forma ${i + 1}: valor`, { allowZero: false }); if (value == null) throw fail('VALOR_INVALIDO', `Forma ${i + 1}: informe o valor`);
      const n = Math.round(Number(x.installments || 1)); if (!(n >= 1 && n <= 120)) throw fail('PARCELAS_INVALIDAS', `Forma ${i + 1}: parcelas de 1 a 120`);
      const first = date(x.first_due, `Forma ${i + 1}: 1º vencimento`, { required: true });
      db.prepare('INSERT INTO p170_vehicle_sale_payments (sale_id, method, value_cents, installments, first_due, interval_days, weekend, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(s.id, method, value, n, first, Number(x.interval_days) > 0 ? Math.min(365, Math.round(Number(x.interval_days))) : null, enumOf(B.WEEKEND, x.weekend, 'Fim de semana', 'manter'), txt(x.notes, 300));
    }
  }
}
export function createSale(cid, actor, b = {}) {
  editor(actor);
  const v = cleanSale(cid, { sale_date: B.today(), ...b });
  const t = now();
  const id = db.transaction(() => {
    const number = (db.prepare('SELECT MAX(number) FROM p170_vehicle_sales WHERE company_id = ?').pluck().get(cid) || 0) + 1;
    const cols = { company_id: cid, number, ...v, created_by: uid(actor), created_at: t, updated_at: t };
    const nid = Number(db.prepare(`INSERT INTO p170_vehicle_sales (${Object.keys(cols).join(', ')}) VALUES (${Object.keys(cols).map(() => '?').join(', ')})`).run(...Object.values(cols)).lastInsertRowid);
    setSaleChildren(cid, actor, { id: nid }, b);
    return nid;
  })();
  audit(cid, who(actor), 'venda_veiculo.criada', 'p170_vehicle_sales', id, { cliente: v.customer_doc });
  return saleDetail(cid, actor, id);
}
export function updateSale(cid, actor, id, b = {}) {
  editor(actor);
  const s = saleOf(cid, actor, id);
  if (s.status !== 'aberta') throw fail('SITUACAO_INVALIDA', `Venda ${SALE_STATUS[s.status].toLowerCase()}: não dá para alterar`, 409);
  const v = cleanSale(cid, b, s);
  db.transaction(() => {
    if (Object.keys(v).length) db.prepare(`UPDATE p170_vehicle_sales SET ${Object.keys(v).map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...Object.values(v), now(), s.id);
    setSaleChildren(cid, actor, s, b);
  })();
  audit(cid, who(actor), 'venda_veiculo.editada', 'p170_vehicle_sales', s.id, Object.keys(v));
  return saleDetail(cid, actor, s.id);
}
/** Aprovar: conclui a desmobilização de cada carro (Vendido, data e valor) e gera contas a receber EM RASCUNHO. */
export function approveSale(cid, actor, id, b = {}) {
  seller(actor);
  const s = saleDetail(cid, actor, id);
  if (s.status !== 'aberta') throw fail('SITUACAO_INVALIDA', `Venda ${SALE_STATUS[s.status].toLowerCase()}`, 409);
  if (!s.items.length) throw fail('SEM_VEICULOS', 'Inclua os veículos vendidos');
  if (Number(b.confirm_cents) !== s.total_cents) throw fail('CONFIRMAR_VALOR', `Confirme o valor total da venda (${brl(s.total_cents)})`);
  const pays = s.payments.length ? s.payments : [{ method: 'a_definir', value_cents: s.total_cents, installments: 1, first_due: s.sale_date, interval_days: null, weekend: 'manter' }];
  const sum = pays.reduce((a, p) => a + p.value_cents, 0);
  if (sum !== s.total_cents) throw fail('FORMAS_DIFEREM', `As formas de pagamento somam ${brl(sum)} e a venda é ${brl(s.total_cents)}`);
  for (const i of s.items) {
    const d = db.prepare('SELECT * FROM fleet_disposals WHERE id = ?').get(i.disposal_id);
    if (!d || !OPEN.includes(d.status)) throw fail('SITUACAO_INVALIDA', `${i.plate}: a desmobilização não está mais em andamento`, 409);
    if (d.fin_entry_id) throw fail('JA_LANCADA', `${i.plate}: a conta a receber desta venda já existe no Financeiro (lançamento #${d.fin_entry_id})`, 409);
  }
  const list = [];
  let seq = 0;
  for (const p of pays) for (const x of B.installments({ total: p.value_cents, n: p.installments, first_due: p.first_due, interval_days: p.interval_days, weekend: p.weekend })) {
    seq += 1;
    list.push({ seq, label: `${saleNo(s.number)}/${seq}`, audience: 'cliente', doc: s.customer_doc, name: s.customer_name, description: `Venda de veículo ${saleNo(s.number)} — ${s.items.map((it) => it.plate).join(', ')}`.slice(0, 200), amount_cents: x.amount_cents, due_date: x.due_date, method: p.method });
  }
  db.transaction(() => {
    for (const i of s.items) {
      D.complete(cid, actor, i.disposal_id, { buyer_name: s.customer_name, buyer_doc: s.customer_doc, amount: (i.value_cents / 100).toFixed(2), confirm_cents: i.value_cents, date: s.sale_date, note: `Venda ${saleNo(s.number)}` });
    }
    B.createDrafts(cid, actor, 'venda_veiculo', s.id, list);
    db.prepare("UPDATE p170_vehicle_sales SET status = 'aprovada', approved_by = ?, approved_at = ?, updated_at = ? WHERE id = ?").run(uid(actor), now(), now(), s.id);
  })();
  audit(cid, who(actor), 'venda_veiculo.aprovada', 'p170_vehicle_sales', s.id, { total_cents: s.total_cents, veiculos: s.items.map((i) => i.plate), rascunhos: list.length });
  return saleDetail(cid, actor, s.id);
}
export function cancelSale(cid, actor, id, b = {}) {
  editor(actor);
  const s = saleOf(cid, actor, id);
  if (s.status !== 'aberta') throw fail('SITUACAO_INVALIDA', 'Só a venda aberta é cancelada (a aprovada tem "Devolução de venda")', 409);
  const reason = txt(b.reason, 300); if (!reason) throw fail('SEM_MOTIVO', 'Informe o motivo');
  db.prepare("UPDATE p170_vehicle_sales SET status = 'cancelada', cancel_reason = ?, canceled_by = ?, canceled_at = ?, updated_at = ? WHERE id = ?").run(reason, uid(actor), now(), now(), s.id);
  audit(cid, who(actor), 'venda_veiculo.cancelada', 'p170_vehicle_sales', s.id, { motivo: reason });
  return saleDetail(cid, actor, s.id);
}
/** Devolução de venda: só pessoa com frota.vender; recusa se alguma parcela já está lançada (cancele no Financeiro). */
export function returnSale(cid, actor, id, b = {}) {
  seller(actor);
  const s = saleDetail(cid, actor, id);
  if (s.status !== 'aprovada') throw fail('SITUACAO_INVALIDA', 'Só a venda aprovada tem devolução', 409);
  const reason = txt(b.reason, 300); if (!reason) throw fail('SEM_MOTIVO', 'Informe o motivo da devolução');
  const day = date(b.date, 'Data da devolução') || B.today();
  db.transaction(() => {
    B.discardOrigin(cid, actor, 'venda_veiculo', s.id, `Devolução: ${reason}`);
    for (const i of s.items) {
      const d = db.prepare('SELECT * FROM fleet_disposals WHERE id = ?').get(i.disposal_id);
      if (!d) continue;
      const back = d.prev_status && !['vendido', 'inativo'].includes(d.prev_status) ? d.prev_status : 'disponivel';
      db.prepare("UPDATE fleet_vehicles SET status = ?, sale_date = NULL, sale_cents = NULL, updated_at = ? WHERE id = ? AND status = 'vendido'").run(back, now(), i.vehicle_id);
      db.prepare("UPDATE fleet_disposals SET status = 'planejada', done_date = NULL, done_cents = NULL, done_at = NULL, done_by = NULL, accepted_offer_id = NULL, updated_at = ? WHERE id = ?").run(now(), d.id);
      log(d.id, actor, `↩️ Venda ${saleNo(s.number)} devolvida em ${brDate(day)}: ${reason}. Carro volta para "${back}" (chaves inativadas continuam inativas: reative na Frota).`);
    }
    db.prepare("UPDATE p170_vehicle_sales SET status = 'devolvida', return_reason = ?, return_date = ?, returned_by = ?, returned_at = ?, updated_at = ? WHERE id = ?").run(reason, day, uid(actor), now(), now(), s.id);
  })();
  audit(cid, who(actor), 'venda_veiculo.devolvida', 'p170_vehicle_sales', s.id, { motivo: reason, data: day });
  return saleDetail(cid, actor, s.id);
}
/** Documento de venda para impressão (não é nota fiscal). */
export function saleHtml(cid, actor, id) {
  const s = saleDetail(cid, actor, id);
  const ent = s.entity || db.prepare('SELECT razao, fantasia, cnpj, cidade, uf FROM legal_entities WHERE company_id = ? AND is_default = 1').get(cid) || {};
  const rows = s.items.map((i) => `<tr><td>${esc(i.plate)}</td><td>${esc([i.brand, i.model, i.year].filter(Boolean).join(' '))}</td><td>${esc(i.chassis || '')}</td><td>${esc(i.renavam || '')}</td><td style="text-align:right">${esc(brl(i.value_cents))}</td></tr>`).join('');
  const pays = s.payments.map((p) => `<li>${esc(B.METHODS[p.method] || p.method)}: ${esc(brl(p.value_cents))} em ${p.installments}x, 1º vencimento ${esc(brDate(p.first_due))}</li>`).join('');
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Venda ${esc(s.number_label)}</title>
<style>body{font-family:system-ui,sans-serif;margin:24px;color:#111}table{border-collapse:collapse;width:100%}td,th{border:1px solid #999;padding:6px;font-size:13px}h1{font-size:18px}small{color:#555}</style></head><body>
<h1>Documento de venda de veículo ${esc(s.number_label)}</h1>
<p><b>Vendedora:</b> ${esc(ent.razao || '')} ${ent.cnpj ? `— CNPJ ${esc(ent.cnpj)}` : ''}<br><b>Comprador:</b> ${esc(s.customer_name)} — ${esc(s.customer_doc)}${s.customer_trade_name ? ` (${esc(s.customer_trade_name)})` : ''}<br>
<b>Data da venda:</b> ${esc(brDate(s.sale_date))} · <b>Situação:</b> ${esc(s.status_label)}</p>
<table><thead><tr><th>Placa</th><th>Veículo</th><th>Chassi</th><th>Renavam</th><th>Valor</th></tr></thead><tbody>${rows}</tbody></table>
<p><b>Total dos veículos:</b> ${esc(brl(s.total_vehicles_cents))}${s.interest_cents ? ` · <b>Juros:</b> ${esc(brl(s.interest_cents))}` : ''} · <b>Total:</b> ${esc(brl(s.total_cents))}</p>
${pays ? `<p><b>Formas de pagamento</b></p><ul>${pays}</ul>` : ''}${s.notes ? `<p><b>Observações:</b> ${esc(s.notes)}</p>` : ''}
<p><small>Documento interno de controle. Não substitui a nota fiscal nem a transferência no Detran.</small></p>
<p style="margin-top:48px">______________________________<br>Vendedora</p><p style="margin-top:32px">______________________________<br>Comprador</p>
</body></html>`;
}
