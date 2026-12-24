// ---------------------------------------------------------------------------
// Frente 187 (bloco B) — Manutenção e Frota:
//  7. Reabrir OS concluída e desfazer o cancelamento da OS (manual 18).
//  8. Equipamentos/acessórios do modelo, ligados ao material do estoque, e os carros de cada modelo (manual 06).
// 11. Etapas "orçamento solicitado" e "orçamento recebido" da OS, exigidas para abrir a requisição de compra (manual 03).
// 14. Movimentação conjunta AUTOMÁTICA do implemento com o trator (manual 22).
//
// Opções da empresa (padrão do LOCAVIA = ligadas; só o administrador muda):
//   lv187_implemento_auto      → o implemento engatado acompanha a situação do trator sozinho
//   lv187_os_orcamento_etapas  → "Gerar compra" na OS só abre com as duas etapas do orçamento preenchidas
//
// DINHEIRO: reabrir a OS nunca cria nem apaga conta. Se a conta a pagar da OS (a da conclusão ou a dos rascunhos
// aprovados da frente 170) já foi PAGA, a OS não reabre (409). Se está em aberto, também não reabre: a pessoa do
// Financeiro cancela a conta antes — assim a nova conclusão não gera conta em dobro. Rascunhos ainda não aprovados
// ficam como estão (e continuam travando a "conta a pagar" da conclusão — trava da frente 180).
// ---------------------------------------------------------------------------
import { db } from './db.js';
import { migration } from './core/migrate.js';
import { audit, companySetting, setCompanySetting } from './core/tenancy.js';
import { requirePerm, can, PermissionError } from './core/permissions.js';
import { scopeOf, vehicleInScope, notFound, vehicleRecordScopeSql } from './core/escopo.js';
import { comTeto, levarTeto, tetoDe, comLista } from './core/lista-teto.js'; // 222 (P-221a): as listas de OS informam o total
import { osNumber, STATUS as OS_STATUS } from './frota/ordens.js';
import { STATUS as VEHICLE_STATUS } from './frota/store.js'; // 218 (P-217c): situação do carro com nome de tela
const stCarro = (s) => VEHICLE_STATUS[s] || s;
import { EXTRA, now, fail, txt, truthy, person, uid, who, isAdmin, dateReq, dateOrNull, intOrNull, today, br, brl } from './locavia-187.js';

const SYNC = ['disponivel', 'locado', 'reservado', 'manutencao', 'uso_interno', 'sinistrado', 'inativo']; // as mesmas de src/frota/implementos.js
migration('187_b_frota_manutencao', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS lv187_model_equipment (     -- equipamentos de série e acessórios do modelo
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL, model_id INTEGER NOT NULL,
    kind TEXT NOT NULL DEFAULT 'serie',                    -- serie | acessorio
    name TEXT NOT NULL, qty INTEGER NOT NULL DEFAULT 1, stock_item_id INTEGER, notes TEXT,
    active INTEGER NOT NULL DEFAULT 1, created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_lv187_meq ON lv187_model_equipment(company_id, model_id);
  CREATE TABLE IF NOT EXISTS lv187_os_reopens (          -- reaberturas e cancelamentos desfeitos da OS
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL, work_order_id INTEGER NOT NULL,
    action TEXT NOT NULL,                                  -- reabrir | desfazer_cancelamento
    status_before TEXT NOT NULL, status_after TEXT NOT NULL, reason TEXT NOT NULL, snapshot_json TEXT,
    user_id INTEGER NOT NULL, at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_lv187_reopens ON lv187_os_reopens(company_id, work_order_id);
  CREATE TABLE IF NOT EXISTS lv187_os_quote_steps (      -- etapas do atendimento ao fornecedor
    work_order_id INTEGER PRIMARY KEY, company_id INTEGER NOT NULL,
    requested_on TEXT, requested_note TEXT, requested_by INTEGER,
    received_on TEXT, received_note TEXT, received_cents INTEGER, received_by INTEGER, updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS lv187_implement_moves (     -- registro do que a movimentação automática fez
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL, tractor_id INTEGER NOT NULL, implement_id INTEGER NOT NULL,
    status_before TEXT, status_after TEXT NOT NULL, at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_lv187_impl_moves ON lv187_implement_moves(company_id, at);`);
  // 14: o implemento engatado acompanha a situação do trator em QUALQUER caminho que mude o trator (saída, devolução,
  // OS, tela da frota). Vale enquanto a empresa não desligar a opção (ausente = ligada, padrão do LOCAVIA).
  if (d.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'p170_implement_links'").get()) {
    d.exec(`CREATE TRIGGER IF NOT EXISTS trg187_implemento_auto AFTER UPDATE OF status ON fleet_vehicles
      WHEN NEW.status <> OLD.status AND NEW.status IN (${SYNC.map((s) => `'${s}'`).join(',')})
        AND NOT EXISTS (SELECT 1 FROM company_settings WHERE company_id = NEW.company_id AND key = 'lv187_implemento_auto' AND value = '0')
        AND EXISTS (SELECT 1 FROM p170_implement_links WHERE tractor_id = NEW.id AND uncoupled_at IS NULL)
      BEGIN
        INSERT INTO lv187_implement_moves (company_id, tractor_id, implement_id, status_before, status_after, at)
          SELECT NEW.company_id, NEW.id, i.id, i.status, NEW.status, CAST(strftime('%s','now') AS INTEGER) FROM p170_implement_links l JOIN fleet_vehicles i ON i.id = l.implement_id
          WHERE l.tractor_id = NEW.id AND l.uncoupled_at IS NULL AND i.company_id = NEW.company_id AND i.status <> NEW.status AND i.status <> 'vendido';
        UPDATE fleet_vehicles SET status = NEW.status, updated_at = CAST(strftime('%s','now') AS INTEGER)
          WHERE company_id = NEW.company_id AND status <> NEW.status AND status <> 'vendido'
            AND id IN (SELECT implement_id FROM p170_implement_links WHERE tractor_id = NEW.id AND uncoupled_at IS NULL);
      END;`);
  }
});

// ================================================================ opções da empresa
export const OPTIONS = {
  lv187_implemento_auto: { label: 'Implemento engatado acompanha o trator sozinho', hint: 'Ao mudar a situação do veículo trator (saída, devolução, oficina), os implementos engatados mudam junto. Desligado, vale o botão "Sincronizar" da Frota.' },
  lv187_os_orcamento_etapas: { label: 'Requisição da OS só abre com orçamento solicitado e recebido', hint: 'O botão "Gerar compra" da ordem de serviço só funciona depois de registrar as duas etapas do atendimento ao fornecedor.' },
};
export const optionOn = (cid, key) => companySetting(cid, key, '1') !== '0';
export function options(cid, actor) {
  person(actor);
  return { options: Object.fromEntries(Object.entries(OPTIONS).map(([k, o]) => [k, { ...o, on: optionOn(cid, k) }])), can_change: isAdmin(actor) };
}
export function setOption(cid, actor, key, value) {
  person(actor);
  if (!isAdmin(actor)) throw new PermissionError('Só o administrador muda esta opção da empresa');
  if (!Object.hasOwn(OPTIONS, key)) throw notFound();
  const on = truthy(value);
  setCompanySetting(cid, key, on ? '1' : '0');
  audit(cid, who(actor), 'locavia187.opcao', 'company_settings', null, { opcao: key, ligada: on });
  return options(cid, actor);
}

// ================================================================ 7. reabrir OS / desfazer cancelamento
function wo(cid, actor, id) {
  const w = db.prepare('SELECT * FROM fleet_work_orders WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!w || !vehicleInScope(cid, scopeOf(actor, cid), w.vehicle_id)) throw notFound();
  return w;
}
const logWo = (id, actor, body) => db.prepare('INSERT INTO fleet_work_order_events (work_order_id, user_id, body, at) VALUES (?, ?, ?, ?)').run(id, uid(actor), body, now());
/** Contas a pagar VIVAS da OS: a da conclusão e as dos rascunhos aprovados (170). Cancelada não conta. */
function livePayables(cid, w) {
  const out = [];
  if (w.fin_entry_id) { const e = db.prepare('SELECT id, status, amount_cents FROM fin_entries WHERE id = ? AND company_id = ?').get(w.fin_entry_id, cid); if (e && e.status !== 'cancelado') out.push({ ...e, origem: 'conta lançada na conclusão' }); }
  for (const e of db.prepare(`SELECT e.id, e.status, e.amount_cents FROM p170_fin_drafts d JOIN fin_entries e ON e.id = d.fin_entry_id AND e.company_id = d.company_id
    WHERE d.company_id = ? AND d.origin = 'os' AND d.origin_id = ? AND d.status = 'aprovado' AND e.status <> 'cancelado'`).all(cid, w.id)) out.push({ ...e, origem: 'pagamento aprovado da OS' });
  return out;
}
/** Lista para a aba: OS concluídas e canceladas (o que pode ser reaberto), com o motivo de não poder, se houver. */
export function closedOrders(cid, actor, q = {}) {
  requirePerm(actor, 'manutencao.ver');
  const scope = scopeOf(actor, cid);
  const term = txt(q.q, 60);
  // 222 (P-221a): escopo de unidade na consulta (antes do corte de 300 e de 100); a resposta leva total/limite/cortada
  const brutas = comTeto(`SELECT w.id, w.number, w.plate, w.vehicle_id, w.status, w.problem, w.supplier_name, w.finished_date, w.final_cost_cents, w.cancel_reason, w.canceled_at, w.fin_entry_id, w.billing_released_at
    FROM fleet_work_orders w WHERE w.company_id = ? AND w.status IN ('concluida','cancelada') ${term ? 'AND (w.plate LIKE ? OR w.problem LIKE ? OR w.number = ?)' : ''}${vehicleRecordScopeSql(scope, 'w')} ORDER BY w.updated_at DESC`,
    [cid, ...(term ? [`%${term.toUpperCase()}%`, `%${term}%`, Number(term.replace(/\D/g, '')) || -1] : [])], 300);
  const rows = levarTeto(brutas, brutas.filter((w) => vehicleInScope(cid, scope, w.vehicle_id)));
  const hBrutas = comTeto(`SELECT r.id, r.work_order_id, r.action, r.status_before, r.status_after, r.reason, r.at, u.name AS user_name, w.number, w.plate, w.vehicle_id FROM lv187_os_reopens r
      JOIN fleet_work_orders w ON w.id = r.work_order_id LEFT JOIN users u ON u.id = r.user_id WHERE r.company_id = ?${vehicleRecordScopeSql(scope, 'w')} ORDER BY r.id DESC`, [cid], 100);
  const history = levarTeto(hBrutas, hBrutas.filter((r) => vehicleInScope(cid, scope, r.vehicle_id)).map((r) => ({ ...r, code: osNumber(r.number) })));
  return {
    can_reopen: can(actor, 'manutencao.aprovar'), ...tetoDe(rows), history_corte: tetoDe(history),
    list: rows.map((w) => {
      const pay = w.status === 'concluida' ? livePayables(cid, w) : [];
      const block = w.status !== 'concluida' ? null : w.billing_released_at ? 'liberada para faturamento' : pay.some((p) => p.status === 'pago') ? 'conta a pagar já paga' : pay.length ? 'conta a pagar em aberto (cancele no Financeiro antes)' : null;
      return { id: w.id, code: osNumber(w.number), plate: w.plate, status: w.status, status_label: OS_STATUS[w.status], problem: w.problem, supplier_name: w.supplier_name, finished_date: w.finished_date,
        final_cost_cents: w.final_cost_cents, cancel_reason: w.cancel_reason, block };
    }),
    history,
  };
}
/**
 * Reabre uma OS concluída: volta para "em execução", o carro volta para a oficina e a manutenção "feita" que a
 * conclusão lançou no histórico do carro é cancelada (senão o custo contaria duas vezes na rentabilidade).
 * Só quem aprova manutenção (pessoa), com motivo. Conta paga ou em aberto = 409 (ver cabeçalho).
 */
export function reopenOrder(cid, actor, id, b = {}) {
  person(actor); requirePerm(actor, 'manutencao.aprovar', 'Só quem aprova manutenção reabre uma OS concluída');
  const w = wo(cid, actor, id);
  if (w.status !== 'concluida') throw fail('SITUACAO_INVALIDA', `Só OS concluída é reaberta (esta está ${OS_STATUS[w.status] || w.status})`, 409);
  const reason = txt(b.reason, 500); if (!reason || reason.length < 5) throw fail('SEM_MOTIVO', 'Diga o motivo da reabertura');
  if (w.billing_released_at) throw fail('JA_LIBERADA', 'Esta OS já foi liberada para faturamento ao cliente: não reabre', 409);
  const pay = livePayables(cid, w);
  const paid = pay.filter((p) => p.status === 'pago');
  if (paid.length) throw fail('CONTA_PAGA', `A conta a pagar desta OS já foi paga (lançamento #${paid.map((p) => p.id).join(', #')}): a OS não pode ser reaberta. Abra uma OS nova para o serviço adicional.`, 409);
  if (pay.length) throw fail('CONTA_ABERTA', `Há conta a pagar em aberto desta OS no Financeiro (lançamento #${pay.map((p) => p.id).join(', #')}). Peça ao Financeiro para cancelar a conta e reabra em seguida — assim a nova conclusão não gera conta em dobro.`, 409);
  const v = db.prepare('SELECT id, plate, status FROM fleet_vehicles WHERE id = ? AND company_id = ?').get(w.vehicle_id, cid);
  const use = db.prepare("SELECT customer_name FROM fleet_uses WHERE vehicle_id = ? AND returned_at IS NULL AND kind <> 'reserva' LIMIT 1").get(w.vehicle_id);
  if (use) throw fail('VEICULO_EM_USO', `O carro está com ${use.customer_name || 'alguém'}. Registre a devolução na Frota antes de reabrir a OS.`, 409);
  if (!v || ['vendido'].includes(v.status)) throw fail('VEICULO_INVALIDO', 'O carro desta OS foi vendido: a OS não reabre', 409);
  const t = now();
  db.transaction(() => {
    db.prepare('INSERT INTO lv187_os_reopens (company_id, work_order_id, action, status_before, status_after, reason, snapshot_json, user_id, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(cid, w.id, 'reabrir', 'concluida', 'em_execucao', reason, JSON.stringify({ finished_date: w.finished_date, final_cost_cents: w.final_cost_cents, final_note: w.final_note, service_id: w.service_id, fin_entry_id: w.fin_entry_id }), uid(actor), t);
    // a conta da conclusão anterior (já CANCELADA no Financeiro) guarda a chave "os:<id>"; a nova conclusão usa a mesma chave.
    // Só a chave técnica da conta cancelada muda (valor, situação e histórico ficam), para a nova conta poder nascer.
    db.prepare("UPDATE fin_entries SET source_ref = source_ref || '/reaberta-' || ? WHERE company_id = ? AND source = 'manutencao' AND source_ref = ? AND status = 'cancelado'").run(t, cid, `os:${w.id}`);
    if (w.service_id) db.prepare("UPDATE fleet_services SET status = 'cancelada', updated_at = ? WHERE id = ? AND company_id = ? AND status = 'feita'").run(t, w.service_id, cid);
    db.prepare("UPDATE fleet_work_orders SET status = 'em_execucao', finished_date = NULL, final_cost_cents = NULL, final_note = NULL, service_id = NULL, fin_entry_id = NULL, vehicle_prev_status = ?, updated_at = ? WHERE id = ?")
      .run(v.status === 'manutencao' ? (w.vehicle_prev_status || 'disponivel') : v.status, t, w.id);
    if (v.status !== 'manutencao') db.prepare("UPDATE fleet_vehicles SET status = 'manutencao', updated_at = ? WHERE id = ?").run(t, v.id);
    logWo(w.id, actor, `🔓 OS reaberta (estava concluída em ${br(w.finished_date)}, custo final R$ ${brl(w.final_cost_cents)}): ${reason} · carro de volta à oficina`);
    audit(cid, who(actor), 'manutencao.os_reaberta', 'fleet_work_order', w.id, { motivo: reason, custo_anterior_cents: w.final_cost_cents });
  })();
  return { id: w.id, code: osNumber(w.number), status: 'em_execucao' };
}
/**
 * Desfaz o cancelamento. A OS volta para "Aprovada" quando o orçamento aprovado continua igual ao total dos itens;
 * senão volta para "Aberta" (o orçamento passa de novo pela aprovação). Nunca volta direto para "em execução":
 * a entrada na oficina é registrada de novo, com as conferências de sempre.
 */
export function undoCancel(cid, actor, id, b = {}) {
  person(actor); requirePerm(actor, 'manutencao.aprovar', 'Só quem aprova manutenção desfaz o cancelamento de uma OS');
  const w = wo(cid, actor, id);
  if (w.status !== 'cancelada') throw fail('SITUACAO_INVALIDA', 'Esta OS não está cancelada', 409);
  const reason = txt(b.reason, 500); if (!reason || reason.length < 5) throw fail('SEM_MOTIVO', 'Diga o motivo de desfazer o cancelamento');
  const v = db.prepare('SELECT status FROM fleet_vehicles WHERE id = ? AND company_id = ?').get(w.vehicle_id, cid);
  if (!v || v.status === 'vendido') throw fail('VEICULO_INVALIDO', 'O carro desta OS foi vendido: o cancelamento não é desfeito', 409);
  const back = w.approved_at && w.approved_total_cents != null && w.approved_total_cents === w.total_cents ? 'aprovada' : 'aberta';
  const t = now();
  db.transaction(() => {
    db.prepare('INSERT INTO lv187_os_reopens (company_id, work_order_id, action, status_before, status_after, reason, snapshot_json, user_id, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(cid, w.id, 'desfazer_cancelamento', 'cancelada', back, reason, JSON.stringify({ cancel_reason: w.cancel_reason, canceled_by: w.canceled_by, canceled_at: w.canceled_at }), uid(actor), t);
    db.prepare('UPDATE fleet_work_orders SET status = ?, cancel_reason = NULL, canceled_by = NULL, canceled_at = NULL, started_date = NULL, updated_at = ? WHERE id = ?').run(back, t, w.id);
    logWo(w.id, actor, `↩️ Cancelamento desfeito (motivo do cancelamento: ${w.cancel_reason || '—'}): ${reason} · OS voltou para "${OS_STATUS[back]}"`);
    audit(cid, who(actor), 'manutencao.os_cancelamento_desfeito', 'fleet_work_order', w.id, { motivo: reason, para: back });
  })();
  return { id: w.id, code: osNumber(w.number), status: back };
}

// ================================================================ 11. etapas do orçamento na OS
export function quoteSteps(cid, actor, id) {
  requirePerm(actor, 'manutencao.ver');
  const w = wo(cid, actor, id);
  const s = db.prepare(`SELECT s.*, a.name AS requested_by_name, c.name AS received_by_name FROM lv187_os_quote_steps s LEFT JOIN users a ON a.id = s.requested_by LEFT JOIN users c ON c.id = s.received_by WHERE s.work_order_id = ?`).get(w.id) || {};
  return { work_order_id: w.id, code: osNumber(w.number), plate: w.plate, status: w.status, supplier_name: w.supplier_name, requested_on: s.requested_on || null, requested_note: s.requested_note || null, requested_by_name: s.requested_by_name || null,
    received_on: s.received_on || null, received_note: s.received_note || null, received_cents: s.received_cents ?? null, received_by_name: s.received_by_name || null,
    complete: !!(s.requested_on && s.received_on), required: optionOn(cid, 'lv187_os_orcamento_etapas'), can_edit: can(actor, 'manutencao.editar') };
}
/** Registra as etapas. b: { requested_on, requested_note, received_on, received_note, received_value }. O recebido não vem antes do solicitado. */
export function saveQuoteSteps(cid, actor, id, b = {}) {
  person(actor); requirePerm(actor, 'manutencao.editar');
  const w = wo(cid, actor, id);
  if (['concluida', 'cancelada'].includes(w.status)) throw fail('SITUACAO_INVALIDA', 'OS encerrada: as etapas do orçamento não mudam', 409);
  const cur = db.prepare('SELECT * FROM lv187_os_quote_steps WHERE work_order_id = ?').get(w.id) || {};
  const pick = (k) => (b[k] === undefined ? cur[k] : b[k]);
  const req = dateOrNull(pick('requested_on'), 'Orçamento solicitado em');
  const rec = dateOrNull(pick('received_on'), 'Orçamento recebido em');
  if (rec && !req) throw fail('ETAPA_FORA_DE_ORDEM', 'Registre primeiro quando o orçamento foi solicitado');
  if (rec && rec < req) throw fail('DATA_INVALIDA', 'O orçamento não pode ter sido recebido antes de solicitado');
  if ((req && req > today()) || (rec && rec > today())) throw fail('DATA_INVALIDA', 'As etapas do orçamento não aceitam data futura');
  const value = b.received_value === undefined ? cur.received_cents ?? null : (b.received_value === '' || b.received_value == null ? null : Math.round(Number(String(b.received_value).replace(/\./g, '').replace(',', '.')) * 100));
  if (value != null && !(Number.isFinite(value) && value >= 0)) throw fail('VALOR_INVALIDO', 'Valor do orçamento inválido');
  const t = now();
  db.prepare(`INSERT INTO lv187_os_quote_steps (work_order_id, company_id, requested_on, requested_note, requested_by, received_on, received_note, received_cents, received_by, updated_at) VALUES (@id, @cid, @req, @reqn, @reqby, @rec, @recn, @val, @recby, @t)
    ON CONFLICT(work_order_id) DO UPDATE SET requested_on = excluded.requested_on, requested_note = excluded.requested_note, requested_by = excluded.requested_by, received_on = excluded.received_on, received_note = excluded.received_note,
      received_cents = excluded.received_cents, received_by = excluded.received_by, updated_at = excluded.updated_at`).run({ id: w.id, cid, req, reqn: txt(pick('requested_note'), 300), reqby: req ? (req === cur.requested_on ? cur.requested_by ?? uid(actor) : uid(actor)) : null,
    rec, recn: txt(pick('received_note'), 300), val: rec ? value : null, recby: rec ? (rec === cur.received_on ? cur.received_by ?? uid(actor) : uid(actor)) : null, t });
  if (req !== (cur.requested_on || null)) logWo(w.id, actor, req ? `📨 Orçamento solicitado ao fornecedor em ${br(req)}` : 'Etapa "orçamento solicitado" limpa');
  if (rec !== (cur.received_on || null)) logWo(w.id, actor, rec ? `📩 Orçamento recebido do fornecedor em ${br(rec)}${value != null ? ` (R$ ${brl(value)})` : ''}` : 'Etapa "orçamento recebido" limpa');
  audit(cid, who(actor), 'manutencao.os_etapas_orcamento', 'fleet_work_order', w.id, { solicitado: req, recebido: rec });
  return quoteSteps(cid, actor, w.id);
}
/** Trava de "Gerar compra" da OS: com a opção ligada, exige as duas etapas. Usada pela rota (src/server.js). */
export function assertQuoteSteps(cid, workOrderId) {
  if (!optionOn(cid, 'lv187_os_orcamento_etapas')) return;
  const s = db.prepare('SELECT requested_on, received_on FROM lv187_os_quote_steps WHERE work_order_id = ? AND company_id = ?').get(Number(workOrderId), cid);
  if (!s?.requested_on || !s?.received_on) throw fail('ORCAMENTO_ETAPAS', `Antes de abrir a requisição de compra, registre na OS ${!s?.requested_on ? 'quando o orçamento foi solicitado ao fornecedor' : 'quando o orçamento foi recebido'} (Cadastros LOCAVIA › Ordens de serviço › Etapas do orçamento).`, 409);
}
/** Middleware montado antes do roteador da frente 170: só olha POST /os/:id/gerar-compra. */
export function osQuoteGuard({ auth, companyOf }) {
  return (req, res, next) => {
    const m = req.method === 'POST' && /^\/os\/(\d+)\/gerar-compra\/?$/.exec(req.path);
    if (!m) return next();
    return auth(req, res, () => { try { assertQuoteSteps(companyOf(req.user), m[1]); next(); } catch (err) { res.status(err.status || 400).json({ error: err.message, code: err.code || null }); } });
  };
}
/** OS em andamento com a situação das etapas (para a aba). */
export function openOrdersSteps(cid, actor) {
  requirePerm(actor, 'manutencao.ver');
  const scope = scopeOf(actor, cid);
  // 222 (P-221a): escopo de unidade na consulta (antes do corte de 300)
  const rows = comTeto(`SELECT w.id, w.number, w.plate, w.vehicle_id, w.status, w.problem, w.supplier_name, s.requested_on, s.received_on, s.received_cents FROM fleet_work_orders w
    LEFT JOIN lv187_os_quote_steps s ON s.work_order_id = w.id WHERE w.company_id = ? AND w.status IN ('aberta','orcamento','aprovada','em_execucao')${vehicleRecordScopeSql(scope, 'w')} ORDER BY w.number DESC`, [cid], 300);
  return levarTeto(rows, rows.filter((w) => vehicleInScope(cid, scope, w.vehicle_id)).map((w) => ({ ...w, code: osNumber(w.number), status_label: OS_STATUS[w.status] })));
}

// ================================================================ 8. equipamentos do modelo
export const EQUIP_KINDS = { serie: 'Item de série', acessorio: 'Acessório' };
function model(cid, id) {
  const m = db.prepare('SELECT id, brand, model, year, version, active FROM vehicle_models WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!m) throw notFound();
  return m;
}
const equipWriter = (actor) => { person(actor); if (!can(actor, 'frota.editar') && !can(actor, 'precos.gerenciar')) throw new PermissionError('Sem permissão: é preciso "Editar a frota" ou "Editar tabela de preços"'); };
/** Modelos da empresa com a quantidade de equipamentos e de carros da frota (dentro das unidades do usuário). */
export function models(cid, actor) {
  requirePerm(actor, 'frota.ver');
  const scope = scopeOf(actor, cid);
  const cars = db.prepare("SELECT id, lower(trim(brand)) AS b, lower(trim(model)) AS m FROM fleet_vehicles WHERE company_id = ? AND status <> 'vendido'").all(cid).filter((v) => vehicleInScope(cid, scope, v.id));
  return db.prepare(`SELECT m.id, m.brand, m.model, m.year, m.version, m.active, (SELECT COUNT(*) FROM lv187_model_equipment e WHERE e.model_id = m.id AND e.active = 1) AS equipment
    FROM vehicle_models m WHERE m.company_id = ? ORDER BY m.active DESC, m.brand, m.model`).all(cid)
    .map((m) => ({ ...m, vehicles: cars.filter((c) => c.b === String(m.brand).trim().toLowerCase() && c.m === String(m.model).trim().toLowerCase()).length }));
}
export function modelEquipment(cid, actor, modelId) {
  requirePerm(actor, 'frota.ver');
  const m = model(cid, modelId);
  const stock = can(actor, 'estoque.ver');
  const scope = scopeOf(actor, cid);
  const items = db.prepare(`SELECT e.*, s.code AS stock_code, s.description AS stock_description, s.unit AS stock_unit, s.archived_at AS stock_archived,
      (SELECT COALESCE(SUM(b.qty_milli), 0) FROM stock_balances b WHERE b.item_id = s.id) AS stock_milli
    FROM lv187_model_equipment e LEFT JOIN stock_items s ON s.id = e.stock_item_id AND s.company_id = e.company_id WHERE e.model_id = ? AND e.company_id = ? ORDER BY e.active DESC, e.kind DESC, e.name`).all(m.id, cid)
    .map((e) => ({ id: e.id, kind: e.kind, kind_label: EQUIP_KINDS[e.kind] || e.kind, name: e.name, qty: e.qty, notes: e.notes, active: e.active, stock_item_id: e.stock_item_id,
      stock_label: e.stock_item_id ? `${e.stock_code} — ${e.stock_description}${e.stock_archived ? ' (arquivado)' : ''}` : null, stock_balance: e.stock_item_id && stock && !scope ? e.stock_milli / 1000 : null, stock_unit: e.stock_unit || null }));
  const vehicles = db.prepare("SELECT id, plate, year, color, status, km FROM fleet_vehicles WHERE company_id = ? AND lower(trim(brand)) = lower(trim(?)) AND lower(trim(model)) = lower(trim(?)) AND status <> 'vendido' ORDER BY plate").all(cid, m.brand, m.model)
    .filter((v) => vehicleInScope(cid, scope, v.id)).map((v) => ({ ...v, status_label: stCarro(v.status) }));
  return { model: m, items, vehicles, kinds: EQUIP_KINDS, can_edit: can(actor, 'frota.editar') || can(actor, 'precos.gerenciar'),
    stock_items: stock ? db.prepare('SELECT id, code, description, unit FROM stock_items WHERE company_id = ? AND archived_at IS NULL ORDER BY description LIMIT 1000').all(cid) : [] };
}
export function saveEquipment(cid, actor, modelId, id, b = {}) {
  equipWriter(actor);
  const m = model(cid, modelId);
  const cur = id ? db.prepare('SELECT * FROM lv187_model_equipment WHERE id = ? AND model_id = ? AND company_id = ?').get(Number(id), m.id, cid) : null;
  if (id && !cur) throw notFound();
  const pick = (k) => (b[k] === undefined ? cur?.[k] : b[k]);
  const name = txt(pick('name'), 120); if (!name) throw fail('NOME_OBRIGATORIO', 'Informe o equipamento ou acessório');
  const kind = pick('kind') || 'serie'; if (!Object.hasOwn(EQUIP_KINDS, kind)) throw fail('VALOR_INVALIDO', 'Tipo inválido');
  const qty = intOrNull(pick('qty') === '' ? 1 : pick('qty') ?? 1, 'Quantidade', 999) || 1;
  let stockId = pick('stock_item_id'); stockId = stockId === '' || stockId == null ? null : Number(stockId);
  if (stockId) {
    const s = db.prepare('SELECT id, archived_at FROM stock_items WHERE id = ? AND company_id = ?').get(stockId, cid);
    if (!s) throw fail('OPCAO_INVALIDA', 'Material do estoque não encontrado');
    if (s.archived_at && stockId !== cur?.stock_item_id) throw fail('OPCAO_INVALIDA', 'Este material do estoque está arquivado');
  }
  const active = b.active === undefined ? (cur?.active ?? 1) : (truthy(b.active) ? 1 : 0);
  const dup = db.prepare('SELECT id FROM lv187_model_equipment WHERE company_id = ? AND model_id = ? AND lower(name) = lower(?) AND active = 1').pluck().get(cid, m.id, name);
  if (dup && dup !== cur?.id && active) throw fail('JA_EXISTE', 'Este modelo já tem um equipamento com esse nome', 409);
  const t = now();
  if (cur) db.prepare('UPDATE lv187_model_equipment SET kind = ?, name = ?, qty = ?, stock_item_id = ?, notes = ?, active = ?, updated_at = ? WHERE id = ?').run(kind, name, qty, stockId, txt(pick('notes'), 300), active, t, cur.id);
  else db.prepare('INSERT INTO lv187_model_equipment (company_id, model_id, kind, name, qty, stock_item_id, notes, active, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(cid, m.id, kind, name, qty, stockId, txt(pick('notes'), 300), active, uid(actor), t, t);
  audit(cid, who(actor), 'frota.modelo_equipamento', 'vehicle_model', m.id, { equipamento: name, tipo: kind, material: stockId, ativo: !!active });
  return modelEquipment(cid, actor, m.id);
}

// ================================================================ 14. movimentação conjunta automática
export function implementMoves(cid, actor) {
  requirePerm(actor, 'frota.ver');
  const scope = scopeOf(actor, cid);
  return { on: optionOn(cid, 'lv187_implemento_auto'), can_change: isAdmin(actor),
    coupled: db.prepare(`SELECT l.id, t.id AS tractor_id, t.plate AS tractor_plate, t.status AS tractor_status, i.plate AS implement_plate, i.status AS implement_status, l.coupled_date FROM p170_implement_links l
      JOIN fleet_vehicles t ON t.id = l.tractor_id JOIN fleet_vehicles i ON i.id = l.implement_id WHERE l.company_id = ? AND l.uncoupled_at IS NULL ORDER BY t.plate`).all(cid).filter((x) => vehicleInScope(cid, scope, x.tractor_id)).map((x) => ({ ...x, tractor_status_label: stCarro(x.tractor_status), implement_status_label: stCarro(x.implement_status) })),
    moves: db.prepare(`SELECT m.id, m.at, m.status_before, m.status_after, m.tractor_id, t.plate AS tractor_plate, i.plate AS implement_plate FROM lv187_implement_moves m JOIN fleet_vehicles t ON t.id = m.tractor_id
      JOIN fleet_vehicles i ON i.id = m.implement_id WHERE m.company_id = ? ORDER BY m.id DESC LIMIT 100`).all(cid).filter((x) => vehicleInScope(cid, scope, x.tractor_id)).map((x) => ({ ...x, status_before_label: stCarro(x.status_before), status_after_label: stCarro(x.status_after) })) };
}

EXTRA.meta.push((cid) => ({ equip_kinds: EQUIP_KINDS, opcoes187: Object.fromEntries(Object.keys(OPTIONS).map((k) => [k, optionOn(cid, k)])) }));
EXTRA.routes.push(({ r, auth, wrap, A, body }) => {
  r.get('/opcoes', auth, wrap((req) => options(...A(req))));
  r.put('/opcoes/:key', auth, wrap((req) => setOption(...A(req), req.params.key, body(req).on)));
  r.get('/os/encerradas', auth, wrap((req) => closedOrders(...A(req), req.query || {})));
  r.post('/os/:id/reabrir', auth, wrap((req) => reopenOrder(...A(req), req.params.id, body(req))));
  r.post('/os/:id/desfazer-cancelamento', auth, wrap((req) => undoCancel(...A(req), req.params.id, body(req))));
  r.get('/os/etapas', auth, wrap((req) => { const list = openOrdersSteps(...A(req)); return req.query.com_total === '1' ? comLista(list) : list; })); // 222 (P-221a): ?com_total=1 → { list, total, limite, cortada }
  r.get('/os/:id/etapas', auth, wrap((req) => quoteSteps(...A(req), req.params.id)));
  r.put('/os/:id/etapas', auth, wrap((req) => saveQuoteSteps(...A(req), req.params.id, body(req))));
  r.get('/modelos', auth, wrap((req) => models(...A(req))));
  r.get('/modelos/:id/equipamentos', auth, wrap((req) => modelEquipment(...A(req), req.params.id)));
  r.post('/modelos/:id/equipamentos', auth, wrap((req) => saveEquipment(...A(req), req.params.id, null, body(req))));
  r.put('/modelos/:id/equipamentos/:eid', auth, wrap((req) => saveEquipment(...A(req), req.params.id, req.params.eid, body(req))));
  r.get('/implementos', auth, wrap((req) => implementMoves(...A(req))));
});
