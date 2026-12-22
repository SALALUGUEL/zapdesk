// ---------------------------------------------------------------------------
// FRENTE 170 — SINISTROS com os campos do LOCAVIA (manual "16 - Sinistros"), sobre src/frota/sinistros.js.
//  Tipos de sinistro (tabela por empresa: descrição + marcações Roubo / Sinistro / Perda total; Roubo e Perda total
//  imobilizam o carro como na SAL — a situação "Roubado"/"Perda total" do cadastro do veículo é da frente 169, P-170-05).
//  Principal: sinistro de usuário interno, seguradora (texto), tipo de sinistro. Dados do ocorrido: logradouro, número,
//  referência, bairro, cidade, UF, houve vítima, vítima fatal, declaração de culpa. Condutor: cadastrado (cliente) ou
//  avulso — nome, CNH, órgão, validade, endereço completo, telefone, celular. Terceiros (com seguro, seguradora,
//  apólice, placa, modelo, tipo de pessoa, CPF/CNPJ, RG, órgão emissor, emissão, nascimento, sexo, estado civil,
//  telefone, endereço e contatos, observação) e testemunhas (mesmos dados pessoais). Faturamento do sinistro
//  (cliente/terceiro, nome, valor) gera CONTAS A RECEBER EM RASCUNHO (só pessoa com sinistros.decidir; aprovação no
//  Financeiro). Reabrir (com motivo), recuperar veículo roubado (fornecedor/local, carro "Em manutenção") e impressão.
// Documentação: docs/PATRIMONIO-FROTA-170.md
// ---------------------------------------------------------------------------
import { db } from '../db.js';
import { migration, hasColumn } from '../core/migrate.js';
import { audit } from '../core/tenancy.js';
import { requirePerm, PermissionError } from '../core/permissions.js';
import { scopeOf, vehicleInScope } from '../core/escopo.js';
import { docOf } from '../financeiro.js';
import * as S from './sinistros.js';
import { recusarOutraCarteira } from '../crm/carteira-197.js'; // 199 (P-197c)
import * as B from './p170-base.js';
import { marcarSituacao } from './situacao-patrimonial.js'; // 171: status Roubado / Perda total
import { fmtTel } from '../core/formato-tela.js'; // 202 (P-201c): telefone com máscara no impresso

const { fail, txt, longTxt, flag, now, uid, who, cents, date, enumOf, brl, esc, brDate } = B;

export const PERSON_TYPES = { fisica: 'Pessoa física', juridica: 'Pessoa jurídica' };
export const SEX = { feminino: 'Feminino', masculino: 'Masculino', outro: 'Outro', nao_informado: 'Não informado' };
export const MARITAL = { solteiro: 'Solteiro(a)', casado: 'Casado(a)', uniao_estavel: 'União estável', divorciado: 'Divorciado(a)', viuvo: 'Viúvo(a)', outro: 'Outro' };
export const BILL_TARGETS = { cliente: 'Cliente', terceiro: 'Terceiro' };
const UFS = 'AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' ');

const CLAIM_COLS = [['claim_type_id', 'INTEGER'], ['internal_user', 'INTEGER NOT NULL DEFAULT 0'], ['insurer_text', 'TEXT'],
  ['place_street', 'TEXT'], ['place_number', 'TEXT'], ['place_ref', 'TEXT'], ['place_district', 'TEXT'], ['place_city', 'TEXT'], ['place_uf', 'TEXT'],
  ['victim', 'INTEGER NOT NULL DEFAULT 0'], ['fatal_victim', 'INTEGER NOT NULL DEFAULT 0'], ['guilt_declaration', 'INTEGER NOT NULL DEFAULT 0'],
  ['driver_registered', 'INTEGER NOT NULL DEFAULT 0'], ['driver_customer_id', 'INTEGER'], ['driver_cnh', 'TEXT'], ['driver_cnh_organ', 'TEXT'], ['driver_cnh_validity', 'TEXT'],
  ['driver_cep', 'TEXT'], ['driver_street', 'TEXT'], ['driver_number', 'TEXT'], ['driver_complement', 'TEXT'], ['driver_district', 'TEXT'], ['driver_city', 'TEXT'], ['driver_uf', 'TEXT'],
  ['driver_phone', 'TEXT'], ['driver_mobile', 'TEXT'],
  ['reopened_at', 'INTEGER'], ['reopened_by', 'INTEGER'], ['reopen_reason', 'TEXT'],
  ['recovered_date', 'TEXT'], ['recovered_supplier', 'TEXT'], ['recovered_note', 'TEXT'], ['recovered_by', 'INTEGER']];

migration('170_sinistros', (d) => {
  for (const [c, t] of CLAIM_COLS) if (!hasColumn('fleet_claims', c)) d.exec(`ALTER TABLE fleet_claims ADD COLUMN ${c} ${t}`);
  d.exec(`CREATE TABLE IF NOT EXISTS p170_claim_types (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL, name TEXT NOT NULL,
    is_theft INTEGER NOT NULL DEFAULT 0, is_claim INTEGER NOT NULL DEFAULT 1, is_total_loss INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_p170_claimtypes ON p170_claim_types(company_id, name);
  CREATE TABLE IF NOT EXISTS p170_claim_people (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL, claim_id INTEGER NOT NULL REFERENCES fleet_claims(id),
    role TEXT NOT NULL,                                  -- terceiro | testemunha
    has_insurance INTEGER NOT NULL DEFAULT 0, insurer TEXT, policy TEXT, plate TEXT, model TEXT,
    person_type TEXT, name TEXT NOT NULL, trade_name TEXT, doc TEXT, rg TEXT, rg_organ TEXT, rg_date TEXT, birth_date TEXT, sex TEXT, marital TEXT,
    phone TEXT, notes TEXT, addresses TEXT NOT NULL DEFAULT '[]', contacts TEXT NOT NULL DEFAULT '[]',
    removed_at INTEGER, created_by INTEGER, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_p170_claim_people ON p170_claim_people(claim_id);
  CREATE TABLE IF NOT EXISTS p170_claim_billings (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL, claim_id INTEGER NOT NULL REFERENCES fleet_claims(id),
    target TEXT NOT NULL, name TEXT NOT NULL, doc TEXT NOT NULL, value_cents INTEGER NOT NULL, due_date TEXT NOT NULL, method TEXT,
    status TEXT NOT NULL DEFAULT 'pendente',             -- pendente | gerado | cancelado
    draft_id INTEGER, created_by INTEGER, created_at INTEGER NOT NULL, canceled_at INTEGER, canceled_by INTEGER
  );`);
});

const human = (a) => { if (a?.type !== 'user' || !a.user?.id) throw new PermissionError('Só pessoas da equipe fazem esta operação (o Lion apenas consulta)'); return a.user; };
const viewer = (a) => { human(a); requirePerm(a, 'sinistros.ver'); };
const editor = (a) => { human(a); requirePerm(a, 'sinistros.editar'); };
const decider = (a) => { human(a); requirePerm(a, 'sinistros.decidir', 'Sem permissão: decisões com dinheiro em sinistros'); };
const log = (id, actor, body) => db.prepare('INSERT INTO fleet_insurance_events (owner, owner_id, user_id, body, at) VALUES (?, ?, ?, ?, ?)').run('sinistro', id, uid(actor), body, now());
function claimOf(cid, actor, id) {
  const c = db.prepare('SELECT * FROM fleet_claims WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!c || !vehicleInScope(cid, scopeOf(actor, cid), c.vehicle_id)) throw fail('NAO_ENCONTRADO', 'Sinistro não encontrado', 404);
  return c;
}
const uf = (v, label) => { const s = txt(v, 2)?.toUpperCase() || null; if (s && !UFS.includes(s)) throw fail('UF_INVALIDA', `${label}: UF inválida`); return s; };
const json = (v, fb = []) => { try { return JSON.parse(v || ''); } catch { return fb; } };

// ---------- tipos ----------
export function listTypes(cid) { return db.prepare('SELECT * FROM p170_claim_types WHERE company_id = ? ORDER BY active DESC, name').all(cid); }
export function saveType(cid, actor, id, b = {}) {
  editor(actor);
  const name = txt(b.name, 120); if (!name) throw fail('SEM_DESCRICAO', 'Informe a descrição');
  const v = { name, is_theft: flag(b.is_theft), is_claim: b.is_claim === undefined ? 1 : flag(b.is_claim), is_total_loss: flag(b.is_total_loss), active: b.active === undefined ? 1 : flag(b.active) };
  const t = now();
  try {
    if (id) { const r = db.prepare(`UPDATE p170_claim_types SET ${Object.keys(v).map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ? AND company_id = ?`).run(...Object.values(v), t, Number(id), cid); if (!r.changes) throw fail('NAO_ENCONTRADO', 'Tipo não encontrado', 404); }
    else id = Number(db.prepare(`INSERT INTO p170_claim_types (company_id, ${Object.keys(v).join(', ')}, created_at, updated_at) VALUES (?, ${Object.keys(v).map(() => '?').join(', ')}, ?, ?)`).run(cid, ...Object.values(v), t, t).lastInsertRowid);
  } catch (e) { if (/UNIQUE/.test(e.message)) throw fail('DUPLICADO', 'Já existe esse tipo', 409); throw e; }
  audit(cid, who(actor), 'sinistros.tipo', 'p170_claim_types', Number(id), v);
  return db.prepare('SELECT * FROM p170_claim_types WHERE id = ?').get(Number(id));
}

// ---------- dados LOCAVIA do sinistro ----------
export function detail(cid, actor, id) {
  viewer(actor);
  const c = claimOf(cid, actor, id);
  const base = S.claimDetail(cid, actor, c.id);
  const people = db.prepare('SELECT * FROM p170_claim_people WHERE claim_id = ? AND removed_at IS NULL ORDER BY role, id').all(c.id).map((p) => ({ ...p, addresses: json(p.addresses), contacts: json(p.contacts) }));
  const type = c.claim_type_id ? db.prepare('SELECT * FROM p170_claim_types WHERE id = ?').get(c.claim_type_id) : null;
  return {
    ...base, extra: Object.fromEntries(CLAIM_COLS.map(([k]) => [k, c[k]])), claim_type: type,
    third_parties_full: people.filter((p) => p.role === 'terceiro'), witnesses: people.filter((p) => p.role === 'testemunha'),
    billings: db.prepare('SELECT b.*, d.status AS draft_status, d.fin_entry_id FROM p170_claim_billings b LEFT JOIN p170_fin_drafts d ON d.id = b.draft_id WHERE b.claim_id = ? ORDER BY b.id').all(c.id),
  };
}
export function updateExtra(cid, actor, id, b = {}) {
  editor(actor);
  const c = claimOf(cid, actor, id);
  if (['encerrado', 'cancelado'].includes(c.status)) throw fail('SITUACAO_INVALIDA', 'Sinistro encerrado ou cancelado: reabra antes', 409);
  const has = (k) => Object.prototype.hasOwnProperty.call(b, k);
  const v = {};
  if (has('claim_type_id')) v.claim_type_id = B.auxId('p170_claim_types', cid, b.claim_type_id, 'Tipo de sinistro');
  for (const k of ['internal_user', 'victim', 'fatal_victim', 'guilt_declaration', 'driver_registered']) if (has(k)) v[k] = flag(b[k]);
  if (v.fatal_victim) v.victim = 1;
  for (const [k, max] of [['insurer_text', 120], ['place_street', 160], ['place_number', 20], ['place_ref', 160], ['place_district', 80], ['place_city', 80],
    ['driver_cnh', 20], ['driver_cnh_organ', 20], ['driver_street', 160], ['driver_number', 20], ['driver_complement', 80], ['driver_district', 80], ['driver_city', 80], ['driver_phone', 30], ['driver_mobile', 30]]) if (has(k)) v[k] = txt(b[k], max);
  if (has('place_uf')) v.place_uf = uf(b.place_uf, 'Local');
  if (has('driver_uf')) v.driver_uf = uf(b.driver_uf, 'Condutor');
  if (has('driver_cep')) { const z = B.onlyDigits(b.driver_cep); if (z && z.length !== 8) throw fail('CEP_INVALIDO', 'CEP do condutor inválido'); v.driver_cep = z || null; }
  if (has('driver_cnh_validity')) v.driver_cnh_validity = date(b.driver_cnh_validity, 'Validade da CNH');
  if (has('driver_customer_id')) v.driver_customer_id = b.driver_customer_id ? (db.prepare('SELECT id FROM customers WHERE id = ? AND company_id = ?').pluck().get(Number(b.driver_customer_id), cid) ?? (() => { throw fail('OPCAO_INVALIDA', 'Condutor: cliente não encontrado'); })()) : null;
  // 199 (P-197c): condutor = cliente cadastrado — vínculo novo com cliente de outra carteira é recusado dizendo de quem é
  if (v.driver_customer_id && Number(v.driver_customer_id) !== Number(c.driver_customer_id || 0)) recusarOutraCarteira(cid, actor, v.driver_customer_id, 'ligar este sinistro ao cadastro dele');
  const t = now();
  db.transaction(() => {
    if (Object.keys(v).length) db.prepare(`UPDATE fleet_claims SET ${Object.keys(v).map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...Object.values(v), t, c.id);
    // Roubo ou perda total: o carro fica imobilizado (situação "Sinistrado" da SAL), como no LOCAVIA.
    const type = v.claim_type_id ? db.prepare('SELECT * FROM p170_claim_types WHERE id = ?').get(v.claim_type_id) : null;
    if (type && (type.is_theft || type.is_total_loss) && (!c.vehicle_blocked || db.prepare('SELECT status FROM fleet_vehicles WHERE id = ?').pluck().get(c.vehicle_id) === 'sinistrado') && ['aberto', 'em_analise', 'aguardando_seguradora', 'aprovado', 'indenizado', 'negado'].includes(c.status)) {
      const veh = db.prepare('SELECT status FROM fleet_vehicles WHERE id = ?').get(c.vehicle_id);
      if (veh && veh.status !== 'vendido') {
        // 171: o carro vai para "Roubado" ou "Perda total" (status do LOCAVIA), fora da capacidade de locação
        const imob = ['sinistrado', 'roubado', 'perda_total'].includes(veh.status);
        const prev = imob ? (c.vehicle_prev_status || 'disponivel') : veh.status;
        marcarSituacao(cid, c.vehicle_id, type.is_theft ? 'roubado' : 'perda_total', { origem: 'sinistro', ref: c.id, actor, prev });
        db.prepare('UPDATE fleet_claims SET vehicle_blocked = 1, vehicle_prev_status = ?, updated_at = ? WHERE id = ?').run(prev, t, c.id);
        log(c.id, actor, `🚧 Tipo "${type.name}" (${type.is_theft ? 'roubo' : 'perda total'}): carro imobilizado na Frota`);
      }
    }
  })();
  if (Object.keys(v).length) { log(c.id, actor, 'Dados complementares atualizados (ocorrido, condutor, tipo)'); audit(cid, who(actor), 'sinistros.dados_locavia', 'fleet_claim', c.id, Object.keys(v)); }
  return detail(cid, actor, c.id);
}
function personData(x, i, role) {
  const name = txt(x.name, 160); const label = `${role === 'terceiro' ? 'Terceiro' : 'Testemunha'} ${i + 1}`;
  if (!name) throw fail('NOME_OBRIGATORIO', `${label}: informe o nome completo`);
  const doc = x.doc ? docOf(x.doc) : null; if (x.doc && !doc) throw fail('DOC_INVALIDO', `${name}: CPF/CNPJ inválido`);
  const addresses = (Array.isArray(x.addresses) ? x.addresses : []).slice(0, 5).map((a) => ({ cep: B.onlyDigits(a.cep).slice(0, 8) || null, street: txt(a.street, 160), number: txt(a.number, 20), complement: txt(a.complement, 80), district: txt(a.district, 80), city: txt(a.city, 80), uf: uf(a.uf, name) }));
  const contacts = (Array.isArray(x.contacts) ? x.contacts : []).slice(0, 10).map((k) => ({ kind: txt(k.kind, 30), value: txt(k.value, 120), name: txt(k.name, 120) })).filter((k) => k.value);
  const out = {
    role, name, doc, trade_name: txt(x.trade_name, 160), rg: txt(x.rg, 20), rg_organ: txt(x.rg_organ, 20), rg_date: date(x.rg_date, `${name}: emissão do RG`), birth_date: date(x.birth_date, `${name}: nascimento`),
    sex: enumOf(SEX, x.sex, `${name}: sexo`, null), marital: enumOf(MARITAL, x.marital, `${name}: estado civil`, null), phone: txt(x.phone, 30), notes: longTxt(x.notes, 1000),
    addresses: JSON.stringify(addresses), contacts: JSON.stringify(contacts),
    has_insurance: 0, insurer: null, policy: null, plate: null, model: null, person_type: null,
  };
  if (role === 'terceiro') {
    out.person_type = enumOf(PERSON_TYPES, x.person_type, `${name}: tipo de pessoa`, doc?.length === 14 ? 'juridica' : 'fisica');
    out.has_insurance = flag(x.has_insurance);
    out.insurer = txt(x.insurer, 120); out.policy = txt(x.policy, 60);
    if (out.has_insurance && (!out.insurer || !out.policy)) throw fail('SEGURO_INCOMPLETO', `${name}: com seguro, informe a seguradora e a apólice`);
    out.plate = txt(x.plate, 10)?.toUpperCase().replace(/[^A-Z0-9]/g, '') || null; out.model = txt(x.model, 120);
  }
  return out;
}
/** Grava a lista completa de terceiros ou de testemunhas (os anteriores ficam marcados como retirados). */
export function setPeople(cid, actor, id, role, list = []) {
  editor(actor);
  if (!['terceiro', 'testemunha'].includes(role)) throw fail('TIPO_INVALIDO', 'Tipo inválido');
  const c = claimOf(cid, actor, id);
  const rows = (Array.isArray(list) ? list : []).slice(0, 20).map((x, i) => {
    if (!x || typeof x !== 'object') throw fail('NOME_OBRIGATORIO', `${role === 'terceiro' ? 'Terceiro' : 'Testemunha'} ${i + 1}: informe o nome`); // 181: item vazio na lista = 400 em português
    return personData(x, i, role);
  });
  const t = now();
  db.transaction(() => {
    db.prepare('UPDATE p170_claim_people SET removed_at = ? WHERE claim_id = ? AND role = ? AND removed_at IS NULL').run(t, c.id, role);
    for (const r of rows) {
      const cols = { company_id: cid, claim_id: c.id, ...r, created_by: uid(actor), created_at: t };
      db.prepare(`INSERT INTO p170_claim_people (${Object.keys(cols).join(', ')}) VALUES (${Object.keys(cols).map(() => '?').join(', ')})`).run(...Object.values(cols));
    }
    if (role === 'terceiro') { // mantém a lista resumida da SAL (fleet_claims.third_parties) em dia
      db.prepare('UPDATE fleet_claims SET third_parties = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(rows.slice(0, 10).map((r) => ({ name: r.name, doc: r.doc, phone: r.phone, plate: r.plate, vehicle: r.model, insurer: r.insurer, notes: r.notes }))), t, c.id);
    }
  })();
  log(c.id, actor, `${role === 'terceiro' ? 'Terceiros' : 'Testemunhas'}: ${rows.length}`);
  audit(cid, who(actor), `sinistros.${role}s`, 'fleet_claim', c.id, { qtd: rows.length });
  return detail(cid, actor, c.id);
}
/** Faturamento do sinistro: cobra cliente ou terceiro → conta a receber em RASCUNHO (aprovação no Financeiro). */
export function addBilling(cid, actor, id, b = {}) {
  decider(actor);
  const c = claimOf(cid, actor, id);
  if (c.status === 'cancelado') throw fail('SITUACAO_INVALIDA', 'Sinistro cancelado', 409);
  const target = enumOf(BILL_TARGETS, b.target, 'Cobrar de', null); if (!target) throw fail('SEM_ALVO', 'Escolha: cliente ou terceiro');
  // 181 (P-180e): a cobrança do cliente já lançada pelo fluxo antigo ("Cobrar o cliente" com lançamento, src/frota/sinistros.js)
  // e ainda não cancelada no Financeiro — outro faturamento do cliente aqui cobraria em dobro
  if (target === 'cliente' && c.charge_fin_entry_id && db.prepare("SELECT 1 FROM fin_entries WHERE id = ? AND company_id = ? AND status <> 'cancelado'").get(c.charge_fin_entry_id, cid)) {
    throw fail('JA_LANCADA', `A cobrança do cliente deste sinistro já foi lançada no Financeiro (lançamento #${c.charge_fin_entry_id}, pelo botão "Cobrar o cliente"): cancele aquele lançamento no Financeiro antes de gerar outro faturamento do cliente`, 409);
  }
  const name = txt(b.name, 160); if (!name) throw fail('NOME_OBRIGATORIO', 'Informe o nome');
  const doc = docOf(b.doc); if (!doc) throw fail('DOC_INVALIDO', 'Informe um CPF/CNPJ válido');
  const value = cents(b.value, 'Valor', { allowZero: false }); if (value == null) throw fail('VALOR_OBRIGATORIO', 'Informe o valor');
  const due = date(b.due_date, 'Vencimento', { required: true });
  if (Number(b.confirm_cents) !== value) throw fail('CONFIRMAR_VALOR', `Confirme o valor (${brl(value)})`);
  const method = enumOf(B.METHODS, b.method, 'Forma', 'a_definir');
  const t = now();
  const bid = db.transaction(() => {
    const nid = Number(db.prepare('INSERT INTO p170_claim_billings (company_id, claim_id, target, name, doc, value_cents, due_date, method, status, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(cid, c.id, target, name, doc, value, due, method, 'gerado', uid(actor), t).lastInsertRowid);
    const [draft] = B.createDrafts(cid, actor, 'sinistro', c.id, [{ seq: nid, label: `${S.sinNumber(c.number)} — ${BILL_TARGETS[target]}`, audience: 'cliente', doc, name, description: `Faturamento do sinistro ${S.sinNumber(c.number)} (${c.plate})`, amount_cents: value, due_date: due, method, plate: c.plate }]);
    db.prepare('UPDATE p170_claim_billings SET draft_id = ? WHERE id = ?').run(draft, nid);
    return nid;
  })();
  log(c.id, actor, `💰 Faturamento (${BILL_TARGETS[target]} ${name}): ${brl(value)} — rascunho aguardando aprovação no Financeiro`);
  audit(cid, who(actor), 'sinistros.faturamento', 'fleet_claim', c.id, { billing: bid, target, value_cents: value });
  return detail(cid, actor, c.id);
}
export function cancelBilling(cid, actor, id, billingId, b = {}) {
  decider(actor);
  const c = claimOf(cid, actor, id);
  const bl = db.prepare('SELECT * FROM p170_claim_billings WHERE id = ? AND claim_id = ?').get(Number(billingId), c.id);
  if (!bl) throw fail('NAO_ENCONTRADO', 'Faturamento não encontrado', 404);
  if (bl.status === 'cancelado') throw fail('SITUACAO_INVALIDA', 'Já cancelado', 409);
  const d = bl.draft_id ? db.prepare('SELECT * FROM p170_fin_drafts WHERE id = ?').get(bl.draft_id) : null;
  if (d?.status === 'aprovado') throw fail('JA_APROVADO', `Já lançado no Financeiro (lançamento #${d.fin_entry_id}): cancele lá`, 409);
  const reason = txt(b.reason, 300); if (!reason) throw fail('SEM_MOTIVO', 'Informe o motivo');
  db.transaction(() => {
    if (d) db.prepare("UPDATE p170_fin_drafts SET status = 'descartado', note = ?, decided_by = ?, decided_at = ? WHERE id = ? AND status = 'rascunho'").run(reason, uid(actor), now(), d.id);
    db.prepare("UPDATE p170_claim_billings SET status = 'cancelado', canceled_at = ?, canceled_by = ? WHERE id = ?").run(now(), uid(actor), bl.id);
  })();
  log(c.id, actor, `Faturamento #${bl.id} cancelado: ${reason}`);
  audit(cid, who(actor), 'sinistros.faturamento_cancelado', 'fleet_claim', c.id, { billing: bl.id, motivo: reason });
  return detail(cid, actor, c.id);
}
/** Reabrir sinistro encerrado ou cancelado (volta para "Aberto"). */
export function reopen(cid, actor, id, b = {}) {
  editor(actor);
  const c = claimOf(cid, actor, id);
  if (!['encerrado', 'cancelado'].includes(c.status)) throw fail('SITUACAO_INVALIDA', 'Só reabre sinistro encerrado ou cancelado', 409);
  const reason = txt(b.reason, 300); if (!reason) throw fail('SEM_MOTIVO', 'Informe o motivo da reabertura');
  db.prepare("UPDATE fleet_claims SET status = 'aberto', reopened_at = ?, reopened_by = ?, reopen_reason = ?, closed_at = NULL, closed_by = NULL, canceled_at = NULL, canceled_by = NULL, updated_at = ? WHERE id = ?").run(now(), uid(actor), reason, now(), c.id);
  log(c.id, actor, `↩️ Reaberto: ${reason}`);
  audit(cid, who(actor), 'sinistros.reaberto', 'fleet_claim', c.id, { de: c.status, motivo: reason });
  return detail(cid, actor, c.id);
}
/** Veículo roubado recuperado: data, para onde foi (fornecedor/oficina) e o carro passa a "Em manutenção". */
export function recoverVehicle(cid, actor, id, b = {}) {
  editor(actor);
  const c = claimOf(cid, actor, id);
  const type = c.claim_type_id ? db.prepare('SELECT * FROM p170_claim_types WHERE id = ?').get(c.claim_type_id) : null;
  if (!(type?.is_theft || c.kind === 'roubo_furto')) throw fail('NAO_E_ROUBO', 'Só sinistro de roubo/furto tem recuperação do veículo', 409);
  if (c.recovered_date) throw fail('JA_RECUPERADO', 'Veículo já recuperado', 409);
  const day = date(b.date, 'Data da recuperação') || B.today();
  const sup = txt(b.supplier, 160); if (!sup) throw fail('SEM_FORNECEDOR', 'Informe para onde o carro foi levado (oficina/fornecedor)');
  const t = now();
  db.transaction(() => {
    db.prepare('UPDATE fleet_claims SET recovered_date = ?, recovered_supplier = ?, recovered_note = ?, recovered_by = ?, vehicle_blocked = 0, updated_at = ? WHERE id = ?').run(day, sup, txt(b.note, 500), uid(actor), t, c.id);
    db.prepare("UPDATE fleet_vehicles SET status = 'manutencao', updated_at = ? WHERE id = ? AND status <> 'vendido'").run(t, c.vehicle_id);
  })();
  log(c.id, actor, `🚗 Veículo recuperado em ${brDate(day)} e levado para ${sup}: situação "Em manutenção"`);
  audit(cid, who(actor), 'sinistros.veiculo_recuperado', 'fleet_claim', c.id, { data: day, fornecedor: sup });
  return detail(cid, actor, c.id);
}
export function claimHtml(cid, actor, id) {
  const x = detail(cid, actor, id); const e = x.extra;
  const ppl = (list) => list.map((p) => `<tr><td>${esc(p.name)}</td><td>${esc(p.doc || '')}</td><td>${esc(p.plate || '')}</td><td>${esc(p.model || '')}</td><td>${esc(fmtTel(p.phone))}</td><td>${p.has_insurance ? esc(`${p.insurer} / ${p.policy}`) : ''}</td></tr>`).join('');
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Sinistro ${esc(x.code)}</title>
<style>body{font-family:system-ui,sans-serif;margin:24px;color:#111}table{border-collapse:collapse;width:100%;margin-bottom:12px}td,th{border:1px solid #999;padding:5px;font-size:12px}h1{font-size:18px}h2{font-size:14px;margin:16px 0 6px}</style></head><body>
<h1>Sinistro ${esc(x.code)} — ${esc(x.plate)} (${esc(x.vehicle_label)})</h1>
<p><b>Situação:</b> ${esc(x.status_label)} · <b>Tipo:</b> ${esc(x.claim_type?.name || x.kind_label)} · <b>Data/hora:</b> ${esc(brDate(x.occurred_date))} ${esc(x.occurred_time || '')} · <b>B.O.:</b> ${esc(x.police_report || '—')} · <b>Seguradora:</b> ${esc(e.insurer_text || x.insurer_name || '—')}</p>
<p><b>Local:</b> ${esc([e.place_street, e.place_number, e.place_district, e.place_city, e.place_uf].filter(Boolean).join(', ') || x.place || '—')}${e.place_ref ? ` (ref.: ${esc(e.place_ref)})` : ''}<br>
<b>Vítima:</b> ${e.victim ? 'Sim' : 'Não'} · <b>Vítima fatal:</b> ${e.fatal_victim ? 'Sim' : 'Não'} · <b>Declaração de culpa:</b> ${e.guilt_declaration ? 'Sim' : 'Não'}</p>
<p><b>Ocorrido:</b> ${esc(x.description)}</p>
<h2>Condutor</h2><p>${esc(x.driver_name || '—')} · CPF ${esc(x.driver_doc || '—')} · CNH ${esc(e.driver_cnh || '—')} ${esc(e.driver_cnh_organ || '')} val. ${esc(brDate(e.driver_cnh_validity))} · ${esc(fmtTel(e.driver_phone))} ${esc(fmtTel(e.driver_mobile))}</p>
<h2>Terceiros</h2><table><tr><th>Nome</th><th>CPF/CNPJ</th><th>Placa</th><th>Modelo</th><th>Telefone</th><th>Seguro</th></tr>${ppl(x.third_parties_full)}</table>
<h2>Testemunhas</h2><table><tr><th>Nome</th><th>CPF</th><th></th><th></th><th>Telefone</th><th></th></tr>${ppl(x.witnesses)}</table>
<p><small>Franquia: ${esc(brl(x.franchise_cents))} · Estimado: ${esc(brl(x.estimated_cents))}</small></p></body></html>`;
}
