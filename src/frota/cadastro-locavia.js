// ---------------------------------------------------------------------------
// Frente 169 — paridade com o LOCAVIA no cadastro do veículo e na movimentação (manuais 04, 05 e 06).
//
//  CADASTRO DO VEÍCULO (aba Principal, Compra, Equipamentos e Venda do LOCAVIA): MVA, classificação, ano modelo,
//    tipo de combustível, nº do CRV, data de fabricação, portas, passageiros, empresa de posse (CNPJ do grupo),
//    município/UF de emplacamento, pátio, nível de combustível, localização, restrição, cliente reservado,
//    "autorizado a sair", nº do contrato master reservado (só referência; o contrato master é da frente 167);
//    compra: empresa de compra, nº da NF, nº do imobilizado, ordem de investimento, integração SAP (só marca),
//    SITUAÇÃO DO PROPRIETÁRIO (pendente de alienação, pendência de gravame, liberado, sublocado, garantia, alienado,
//    próprio) e credor da alienação/gravame; implantação (nº, data, situação, pedido, motivo, item, segmentações,
//    estoque comercial); itens de série e acessórios; plano de venda (data/valor previstos, entrada para venda,
//    URL do anúncio) e depreciação informada. Os campos entram pela MESMA rota do cadastro (PUT /api/frota/veiculos/:id)
//    pelo gancho vehicleDataHooks de src/frota/store.js; a ficha devolve tudo (vehicleDetail usa SELECT *).
//    Grupo (sub-descrição) e Modelo (código FIPE e capacidade do tanque) têm rota própria abaixo.
//  MOVIMENTAÇÃO com DATA E HORA: toda saída/devolução da Frota grava a hora (start_time/return_time), o nível de
//    combustível em oitavos e, na saída, a autorização (motivo, destino, quem autorizou, condutor). Cada uma vira
//    uma linha em fleet_movements (entrada/saída, situação antes/depois) — a lista "Entradas e Saídas" do LOCAVIA.
//    Entrada inicial: carro "Em preparação" → "Disponível" com data/hora, km e combustível.
//  AUTORIZAÇÃO DE SAÍDA (carro fora de contrato: abastecimento, manutenção, translado…): cadastro próprio; a saída
//    que usa a autorização a marca como usada. Carro com RESTRIÇÃO não sai para locação/reserva (uso interno, sim).
//  TAXAS DO VEÍCULO (IPVA, licenciamento, seguro obrigatório e outras — distinto dos adicionais da locação/fee_types):
//    tipos de taxa (padrão do nº do documento, natureza do gasto), taxa por placa e exercício com vários valores
//    (tipo, fornecedor, valor, vencimento, código de barras), valores padrão por UF e o "Gerenciador": gerar as
//    contas a pagar (frota.taxas.pagar, SÓ PESSOA — o Lion nunca) e estornar enquanto a conta estiver em aberto.
//    Valores vencendo em 30 dias viram pendência do carro. Nenhum valor de taxa é inventado: tudo é digitado.
// Documentação: docs/FROTA.md › "Cadastro completo, movimentação com hora e taxas do veículo (169)".
// ---------------------------------------------------------------------------
import express from 'express';
import { db } from '../db.js';
import { comTeto, levarTeto, comLista, tetoDe } from '../core/lista-teto.js'; // 221 (P-219a): listas com teto informam o total
import { migration } from '../core/migrate.js';
import { audit, companyOf } from '../core/tenancy.js';
import { requirePerm, PermissionError } from '../core/permissions.js';
import { isoDate, digits, isCnpj, isCpf } from '../core/validate.js';
import { scopeOf, vehicleInScope, outOfScope, keepInScope, vehicleScopeSql } from '../core/escopo.js';
import { createEntry, updateEntry, getEntry } from '../financeiro.js';
import * as f from './store.js';
import { recusarOutraCarteira } from '../crm/carteira-197.js'; // 199 (P-197c)

const COLS_VEICULO = [
  ['mva', 'TEXT'], ['classification', 'TEXT'], ['model_year', 'INTEGER'], ['fuel_type', 'TEXT'], ['crv_number', 'TEXT'], ['manufacture_date', 'TEXT'],
  ['doors', 'INTEGER'], ['passengers', 'INTEGER'], ['owner_entity_id', 'INTEGER'], ['plate_city', 'TEXT'], ['plate_state', 'TEXT'], ['yard', 'TEXT'],
  ['fuel_level', 'INTEGER'], ['location', 'TEXT'], ['restriction', 'TEXT'], ['restriction_reason', 'TEXT'], ['reserved_customer_id', 'INTEGER'],
  ['authorized_exit', 'INTEGER'], ['master_contract_ref', 'TEXT'],
  ['purchase_entity_id', 'INTEGER'], ['purchase_invoice', 'TEXT'], ['asset_number', 'TEXT'], ['investment_order', 'TEXT'], ['sap_integration', 'INTEGER'],
  ['owner_situation', 'TEXT'], ['lien_holder', 'TEXT'],
  ['implantation_number', 'TEXT'], ['implantation_at', 'TEXT'], ['implantation_status', 'TEXT'], ['commercial_stock', 'INTEGER'], ['stock_assoc_date', 'TEXT'],
  ['order_number', 'TEXT'], ['order_date', 'TEXT'], ['order_reason', 'TEXT'], ['order_item', 'TEXT'], ['business_segment', 'TEXT'], ['product_segment', 'TEXT'],
  ['serial_items', 'TEXT'], ['accessories', 'TEXT'],
  ['sale_forecast_date', 'TEXT'], ['sale_forecast_cents', 'INTEGER'], ['sale_entry_date', 'TEXT'], ['sale_ad_url', 'TEXT'],
  ['depreciation_include_accessories', 'INTEGER'], ['accessories_value_cents', 'INTEGER'], ['depreciation_monthly_cents', 'INTEGER'], ['depreciation_daily_cents', 'INTEGER'],
];
const COLS_USO = [['start_time', 'TEXT'], ['return_time', 'TEXT'], ['fuel_out', 'INTEGER'], ['fuel_in', 'INTEGER'], ['exit_auth_id', 'INTEGER'], ['exit_reason', 'TEXT'],
  ['authorized_by', 'TEXT'], ['destination', 'TEXT'], ['driver_name', 'TEXT'], ['driver_id', 'INTEGER']];

migration('169_frota_cadastro', (d) => {
  const add = (t, list) => { const have = new Set(d.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name)); for (const [c, ty] of list) if (!have.has(c)) d.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${ty}`); };
  add('fleet_vehicles', COLS_VEICULO);
  add('fleet_uses', COLS_USO);
  if (d.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'vehicle_models'").get()) add('vehicle_models', [['fipe_code', 'TEXT'], ['tank_liters', 'INTEGER']]);
  if (d.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'vehicle_categories'").get()) add('vehicle_categories', [['sub_description', 'TEXT']]);
  d.exec(`
  CREATE TABLE IF NOT EXISTS fleet_movements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    vehicle_id INTEGER NOT NULL,
    kind TEXT NOT NULL,                     -- entrada | saida
    at_date TEXT NOT NULL, at_time TEXT,    -- data e HORA (horário de Cuiabá)
    km INTEGER, fuel_level INTEGER,         -- combustível em oitavos (0 = vazio, 8 = cheio)
    status_before TEXT, status_after TEXT,
    use_id INTEGER, exit_auth_id INTEGER,
    reason TEXT, destination TEXT, authorized_by TEXT, driver_name TEXT, contract_ref TEXT, notes TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_fleet_mov ON fleet_movements(company_id, at_date, at_time);
  CREATE INDEX IF NOT EXISTS idx_fleet_mov_vehicle ON fleet_movements(vehicle_id, at_date);
  CREATE TABLE IF NOT EXISTS fleet_exit_auths (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    vehicle_id INTEGER NOT NULL,
    authorized_by_id INTEGER, authorized_by_name TEXT NOT NULL,
    reason TEXT NOT NULL,                   -- EXIT_REASONS
    supplier_id INTEGER, destination TEXT,  -- fornecedor / local onde o carro vai ficar
    driver_id INTEGER, driver_name TEXT,
    notes TEXT,
    status TEXT NOT NULL DEFAULT 'aberta',  -- aberta | usada | cancelada
    use_id INTEGER, cancel_reason TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_fleet_exit_auth ON fleet_exit_auths(company_id, status, vehicle_id);
  CREATE TABLE IF NOT EXISTS fleet_tax_types (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'outra',     -- ipva | licenciamento | seguro_obrigatorio | outra
    doc_pattern TEXT,                       -- padrão do nº do documento nos pagamentos
    expense_nature TEXT,                    -- natureza do gasto (preenche o valor)
    active INTEGER NOT NULL DEFAULT 1,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS fleet_taxes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    vehicle_id INTEGER NOT NULL,
    issue_date TEXT NOT NULL, exercise_year INTEGER NOT NULL,
    notes TEXT,
    status TEXT NOT NULL DEFAULT 'ativa',   -- ativa | cancelada
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_fleet_taxes ON fleet_taxes(company_id, vehicle_id, exercise_year);
  CREATE TABLE IF NOT EXISTS fleet_tax_values (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    tax_id INTEGER NOT NULL REFERENCES fleet_taxes(id),
    type_id INTEGER NOT NULL,
    supplier_id INTEGER, supplier_doc TEXT, supplier_name TEXT,
    expense_nature TEXT,
    amount_cents INTEGER NOT NULL, due_date TEXT NOT NULL, barcode TEXT,
    status TEXT NOT NULL DEFAULT 'pendente', -- pendente | gerado | estornado | cancelado
    fin_entry_id INTEGER, generated_by INTEGER, generated_at INTEGER,
    reversed_by INTEGER, reversed_at INTEGER, reverse_reason TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_fleet_tax_values ON fleet_tax_values(company_id, status, due_date);
  CREATE TABLE IF NOT EXISTS fleet_tax_uf (
    company_id INTEGER NOT NULL, uf TEXT NOT NULL, type_id INTEGER NOT NULL,
    amount_cents INTEGER NOT NULL, notes TEXT, updated_by INTEGER, updated_at INTEGER NOT NULL,
    PRIMARY KEY (company_id, uf, type_id)
  );`);
});

// ------------------------------------------------------------------ listas fixas
export const FUEL_TYPES = { flex: 'Flex (gasolina/etanol)', gasolina: 'Gasolina', etanol: 'Etanol', diesel: 'Diesel', gnv: 'GNV', eletrico: 'Elétrico', hibrido: 'Híbrido', outro: 'Outro' };
export const OWNER_SITUATIONS = {
  pendente_alienacao: 'Pendente de alienação', pendencia_gravame: 'Pendência de gravame', liberado_alienacao: 'Liberado alienação',
  sublocado: 'Sublocado (ainda não é da empresa)', garantia: 'Garantia (bem dado em garantia)', alienado: 'Alienado', proprio: 'Próprio (sem restrição)',
};
export const RESTRICTIONS = { uso_interno: 'Bloqueado — uso interno', preparacao_venda: 'Preparação para venda', oficina: 'Saída para oficina', documentacao: 'Documentação pendente', outro: 'Outro motivo' };
export const EXIT_REASONS = { venda: 'À venda', abastecimento: 'Abastecimento', locacao: 'Locação', manutencao: 'Manutenção', preparacao_venda: 'Preparação para venda', translado: 'Translado', uso_interno: 'Uso interno', lavagem: 'Lavagem', vistoria: 'Vistoria / documentação', outro: 'Outro' };
export const FUEL_LEVELS = { 0: 'Vazio', 1: '1/8', 2: '2/8 (1/4)', 3: '3/8', 4: '4/8 (1/2)', 5: '5/8', 6: '6/8 (3/4)', 7: '7/8', 8: 'Cheio' };
export const TAX_KINDS = { ipva: 'IPVA', licenciamento: 'Licenciamento', seguro_obrigatorio: 'Seguro obrigatório', outra: 'Outra taxa' };
export const TAX_VALUE_STATUS = { pendente: 'Pendente', gerado: 'Conta a pagar gerada', estornado: 'Estornado', cancelado: 'Cancelado' };
export const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'];
// O LOCAVIA tem a situação "Em preparação" (carro cadastrado, ainda não disponível).
if (!f.STATUS.em_preparacao) f.STATUS.em_preparacao = 'Em preparação';

const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const has = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
const userOf = (actor) => (actor?.type === 'user' ? actor.user : null);
const humano = (actor, msg) => { if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError(msg || 'Só um funcionário faz esta operação (o Lion nunca).'); };
const sim = (v) => v === true || v === 1 || v === '1' || v === 'true' || v === 'on' || v === 'sim';
/** Hora HH:MM (aceita H:MM); vazio → null; inválida → erro. */
export function hhmm(v, label = 'Hora') {
  if (v === '' || v == null) return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(v).trim());
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) throw fail('HORA_INVALIDA', `${label}: hora inválida (use HH:MM)`);
  return `${m[1].padStart(2, '0')}:${m[2]}`;
}
/** Hora atual em Cuiabá (UTC−4). */
const nowHHMM = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(11, 16);
const fuel = (v, label = 'Nível de combustível') => {
  if (v === '' || v == null) return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 8) throw fail('COMBUSTIVEL_INVALIDO', `${label}: use de 0 (vazio) a 8 (cheio) oitavos`);
  return n;
};
const intOrNull = (v, label, max) => {
  if (v === '' || v == null) return null;
  const n = Number(String(v).replace(/\D/g, ''));
  if (!Number.isInteger(n) || n < 0 || n > max) throw fail('VALOR_INVALIDO', `${label} inválido`);
  return n;
};
/** Reais (1.234,56 / 1234.56) → centavos. */
export const reais = (v, label = 'Valor') => {
  if (v === '' || v == null) return null;
  if (typeof v === 'number') { if (!Number.isFinite(v) || v < 0) throw fail('VALOR_INVALIDO', `${label} inválido`); return Math.round(v * 100); }
  const s = String(v).replace(/[R$\s]/g, '');
  const n = s.includes(',') ? Number(s.replace(/\./g, '').replace(',', '.')) : /^\d{1,3}(\.\d{3})+$/.test(s) ? Number(s.replace(/\./g, '')) : Number(s);
  if (!Number.isFinite(n) || n < 0 || n >= 1e9) throw fail('VALOR_INVALIDO', `${label} inválido`);
  return Math.round(n * 100);
};
const dateOrNull = (v, label) => { if (v === '' || v == null) return null; const d = isoDate(v); if (!d) throw fail('DATA_INVALIDA', `${label}: data inválida`); return d; };
const enumOrNull = (v, map, label) => { if (v === '' || v == null) return null; if (!Object.hasOwn(map, v)) throw fail('VALOR_INVALIDO', `${label} inválido`); return v; };

// ------------------------------------------------------------------ campos do cadastro (gancho do store.js)
/** Converte o corpo do formulário nas colunas novas. Só mexe no que veio. cur = linha atual (para company_id). */
export function vehicleExtras(b = {}, cur = {}, actor = null) {
  const out = {};
  const T = (k, max = 120) => { if (b[k] !== undefined) out[k] = txt(b[k], max); };
  for (const k of ['mva', 'classification', 'crv_number', 'yard', 'location', 'restriction_reason', 'master_contract_ref', 'purchase_invoice', 'asset_number', 'investment_order',
    'lien_holder', 'implantation_number', 'implantation_status', 'order_number', 'order_reason', 'order_item', 'business_segment', 'product_segment']) T(k);
  for (const k of ['serial_items', 'accessories']) T(k, 1000);
  if (b.sale_ad_url !== undefined) { const u = txt(b.sale_ad_url, 300); if (u && !/^https:\/\/[^\s"'<>]+$/i.test(u)) throw fail('VALOR_INVALIDO', 'URL do anúncio de venda: use um endereço https://'); out.sale_ad_url = u; }
  if (b.plate_city !== undefined) out.plate_city = txt(b.plate_city, 80);
  if (b.plate_state !== undefined) { const uf = txt(b.plate_state, 2)?.toUpperCase() || null; if (uf && !UFS.includes(uf)) throw fail('VALOR_INVALIDO', 'UF de emplacamento inválida'); out.plate_state = uf; }
  if (b.model_year !== undefined) { const y = intOrNull(b.model_year, 'Ano modelo', 2100); if (y != null && y < 1950) throw fail('ANO_INVALIDO', 'Ano modelo inválido'); out.model_year = y; }
  if (b.doors !== undefined) out.doors = intOrNull(b.doors, 'Portas', 9);
  if (b.passengers !== undefined) out.passengers = intOrNull(b.passengers, 'Passageiros', 99);
  if (b.fuel_type !== undefined) out.fuel_type = enumOrNull(b.fuel_type, FUEL_TYPES, 'Tipo de combustível');
  if (b.owner_situation !== undefined) out.owner_situation = enumOrNull(b.owner_situation, OWNER_SITUATIONS, 'Situação do proprietário');
  if (b.restriction !== undefined) out.restriction = enumOrNull(b.restriction, RESTRICTIONS, 'Restrição');
  if (b.fuel_level !== undefined) out.fuel_level = fuel(b.fuel_level);
  for (const [k, l] of [['manufacture_date', 'Data de fabricação'], ['implantation_at', 'Data da implantação'], ['stock_assoc_date', 'Data da associação ao estoque'], ['order_date', 'Data do pedido'],
    ['sale_forecast_date', 'Data prevista de venda'], ['sale_entry_date', 'Data de entrada para venda']]) if (b[k] !== undefined) out[k] = dateOrNull(b[k], l);
  for (const [k, src, l] of [['sale_forecast_cents', 'sale_forecast', 'Valor previsto de venda'], ['accessories_value_cents', 'accessories_value', 'Valor atual dos acessórios'],
    ['depreciation_monthly_cents', 'depreciation_monthly', 'Depreciação mensal'], ['depreciation_daily_cents', 'depreciation_daily', 'Depreciação diária']]) if (b[src] !== undefined) out[k] = reais(b[src], l);
  for (const k of ['authorized_exit', 'sap_integration', 'commercial_stock', 'depreciation_include_accessories']) if (b[k] !== undefined) out[k] = sim(b[k]) ? 1 : 0;
  // empresa de posse / de compra: CNPJ do grupo (Empresas › legal_entities) da MESMA empresa do sistema
  const companyId = cur.company_id; // createVehicle passa { company_id }; updateVehicle, a linha atual
  for (const k of ['owner_entity_id', 'purchase_entity_id']) {
    if (b[k] === undefined) continue;
    const id = Number(b[k]) || null;
    if (id && (!has('legal_entities') || !db.prepare('SELECT 1 FROM legal_entities WHERE id = ? AND company_id = ?').get(id, companyId))) throw fail('VALOR_INVALIDO', `${k === 'owner_entity_id' ? 'Empresa de posse' : 'Empresa de compra'}: escolha um CNPJ cadastrado em Empresas`);
    out[k] = id;
  }
  if (b.reserved_customer_id !== undefined) {
    const id = Number(b.reserved_customer_id) || null;
    if (id && !db.prepare('SELECT 1 FROM customers WHERE id = ? AND company_id = ?').get(id, companyId)) throw fail('VALOR_INVALIDO', 'Cliente reservado não encontrado');
    // 199 (P-197c): reservar o carro para cliente de outra carteira é vínculo novo — recusado dizendo de quem é
    if (actor && id && id !== Number(cur.reserved_customer_id || 0)) recusarOutraCarteira(companyId, actor, id, 'reservar este carro para ele');
    out.reserved_customer_id = id;
  }
  return out;
}
f.vehicleDataHooks.push((b, cur, actor) => vehicleExtras(b, cur, actor));

// ------------------------------------------------------------------ restrição e movimentação (ganchos)
const vehicleRow = (companyId, id) => db.prepare('SELECT * FROM fleet_vehicles WHERE id = ? AND company_id = ?').get(Number(id), companyId);
const recMovement = (m) => db.prepare(`INSERT INTO fleet_movements (company_id, vehicle_id, kind, at_date, at_time, km, fuel_level, status_before, status_after, use_id, exit_auth_id,
    reason, destination, authorized_by, driver_name, contract_ref, notes, created_by, created_at) VALUES (@company_id, @vehicle_id, @kind, @at_date, @at_time, @km, @fuel_level, @status_before, @status_after,
    @use_id, @exit_auth_id, @reason, @destination, @authorized_by, @driver_name, @contract_ref, @notes, @created_by, @created_at)`)
  .run({ use_id: null, exit_auth_id: null, reason: null, destination: null, authorized_by: null, driver_name: null, contract_ref: null, notes: null, fuel_level: null, km: null, at_time: null, ...m, created_at: now() }).lastInsertRowid;

/** Antes da saída: carro com restrição não sai para locação/reserva/substituto (uso interno e autorização de saída, sim). */
export function guardUse(companyId, vehicleId, b = {}, kind = 'saida') {
  const v = vehicleRow(companyId, vehicleId);
  if (!v) return;
  if (kind === 'devolucao') { hhmm(b.return_time, 'Hora da devolução'); fuel(b.fuel_in, 'Combustível na devolução'); return; }
  const useKind = f.USE_KINDS[b.kind] ? b.kind : 'locacao';
  if (v.restriction && useKind !== 'uso_interno' && !Number(b.exit_auth_id)) {
    throw fail('VEICULO_RESTRITO', `O carro ${v.plate} está com restrição (${RESTRICTIONS[v.restriction] || v.restriction}${v.restriction_reason ? `: ${v.restriction_reason}` : ''}). Remova a restrição no cadastro ou use uma autorização de saída.`, 409);
  }
  if (b.start_time !== undefined) hhmm(b.start_time, 'Hora da saída');
  if (b.fuel_out !== undefined) fuel(b.fuel_out, 'Combustível na saída');
  if (Number(b.exit_auth_id)) {
    const a = db.prepare('SELECT * FROM fleet_exit_auths WHERE id = ? AND company_id = ?').get(Number(b.exit_auth_id), companyId);
    if (!a || a.vehicle_id !== v.id) throw fail('AUTORIZACAO_INVALIDA', 'Autorização de saída não encontrada para este carro', 404);
    if (a.status !== 'aberta') throw fail('AUTORIZACAO_INVALIDA', 'Esta autorização de saída já foi usada ou cancelada');
  }
}
f.useGuards.push(guardUse);

/** Depois da saída/devolução: grava hora, combustível, autorização e a linha de movimentação. */
export function afterUse(companyId, actor, useId, b = {}, kind, ctx = {}) {
  const u = db.prepare('SELECT * FROM fleet_uses WHERE id = ? AND company_id = ?').get(Number(useId), companyId);
  if (!u) return;
  const v = vehicleRow(companyId, u.vehicle_id); // já com a situação nova (a store chama depois de mudar)
  const before = ctx.statusBefore ?? null;
  if (kind === 'saida') {
    const time = hhmm(b.start_time, 'Hora da saída') || nowHHMM();
    const fl = fuel(b.fuel_out, 'Combustível na saída');
    const auth = Number(b.exit_auth_id) ? db.prepare('SELECT * FROM fleet_exit_auths WHERE id = ? AND company_id = ?').get(Number(b.exit_auth_id), companyId) : null;
    const set = {
      start_time: time, fuel_out: fl,
      exit_auth_id: auth?.id || null,
      exit_reason: auth?.reason || enumOrNull(b.exit_reason || null, EXIT_REASONS, 'Motivo da saída') || (u.kind === 'locacao' || u.kind === 'substituto' ? 'locacao' : u.kind === 'uso_interno' ? 'uso_interno' : null),
      authorized_by: auth?.authorized_by_name || txt(b.authorized_by, 120) || userOf(actor)?.name || null,
      destination: auth?.destination || txt(b.destination, 160),
      driver_name: auth?.driver_name || txt(b.driver_name, 160),
      driver_id: auth?.driver_id || (Number(b.driver_id) || null),
    };
    db.prepare(`UPDATE fleet_uses SET ${Object.keys(set).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(set), u.id);
    if (auth) db.prepare("UPDATE fleet_exit_auths SET status = 'usada', use_id = ?, updated_at = ? WHERE id = ?").run(u.id, now(), auth.id);
    if (fl != null) db.prepare('UPDATE fleet_vehicles SET fuel_level = ? WHERE id = ?').run(fl, v.id);
    if (u.kind !== 'reserva') {
      recMovement({ company_id: companyId, vehicle_id: v.id, kind: 'saida', at_date: u.start_date, at_time: time, km: u.km_out, fuel_level: fl, status_before: before,
        status_after: v.status, use_id: u.id, exit_auth_id: auth?.id || null, reason: set.exit_reason, destination: set.destination, authorized_by: set.authorized_by,
        driver_name: set.driver_name || u.customer_name, contract_ref: u.contract_ref, notes: u.notes, created_by: userOf(actor)?.id || null });
    }
  } else {
    const time = hhmm(b.return_time, 'Hora da devolução') || nowHHMM();
    const fl = fuel(b.fuel_in, 'Combustível na devolução');
    db.prepare('UPDATE fleet_uses SET return_time = ?, fuel_in = ? WHERE id = ?').run(time, fl, u.id);
    if (fl != null) db.prepare('UPDATE fleet_vehicles SET fuel_level = ? WHERE id = ?').run(fl, v.id);
    recMovement({ company_id: companyId, vehicle_id: v.id, kind: 'entrada', at_date: u.returned_at, at_time: time, km: u.km_in, fuel_level: fl, status_before: before, status_after: v.status,
      use_id: u.id, contract_ref: u.contract_ref, driver_name: u.driver_name || u.customer_name, created_by: userOf(actor)?.id || null });
  }
}
f.useHooks.push(afterUse);

/** Entrada inicial (LOCAVIA: "Em preparação" → "Disponível", tipo Entrada). */
export function initialEntry(companyId, actor, vehicleId, b = {}) {
  humano(actor);
  requirePerm(actor, 'frota.editar');
  const v = vehicleRow(companyId, vehicleId);
  if (!v) throw fail('NAO_ENCONTRADO', 'Veículo não encontrado', 404);
  if (!vehicleInScope(companyId, scopeOf(actor, companyId), v.id)) throw outOfScope();
  if (!['em_preparacao', 'inativo'].includes(v.status)) throw fail('SITUACAO_INVALIDA', `A entrada inicial é para carro "Em preparação" (este está "${f.STATUS[v.status] || v.status}")`);
  const day = dateOrNull(b.date, 'Data') || f.today();
  const time = hhmm(b.time, 'Hora') || nowHHMM();
  const km = intOrNull(b.km, 'Hodômetro', 9_999_999);
  const fl = fuel(b.fuel_level);
  db.transaction(() => {
    recMovement({ company_id: companyId, vehicle_id: v.id, kind: 'entrada', at_date: day, at_time: time, km: km ?? v.km, fuel_level: fl, status_before: v.status, status_after: 'disponivel',
      reason: 'entrada_inicial', notes: txt(b.notes, 500), created_by: actor.user.id });
    db.prepare('UPDATE fleet_vehicles SET status = ?, fuel_level = COALESCE(?, fuel_level), updated_at = ? WHERE id = ?').run('disponivel', fl, now(), v.id);
    if (km != null) f.bumpKm(v, km);
  })();
  audit(companyId, actor, 'frota.entrada_inicial', 'fleet_vehicle', v.id, { data: day, hora: time, km, combustivel: fl });
  return f.vehicleDetail(companyId, v.id);
}

export function listMovements(companyId, actor, { vehicle_id = '', from = '', to = '', kind = '' } = {}) {
  requirePerm(actor, 'frota.ver');
  const a = isoDate(from) || '0000-01-01'; const z = isoDate(to) || '9999-12-31';
  const rows = comTeto(`SELECT m.*, v.plate, v.brand, v.model, u.name AS created_by_name FROM fleet_movements m JOIN fleet_vehicles v ON v.id = m.vehicle_id LEFT JOIN users u ON u.id = m.created_by
    WHERE m.company_id = ? AND (? = 0 OR m.vehicle_id = ?) AND m.at_date >= ? AND m.at_date <= ? AND (? = '' OR m.kind = ?)${vehicleScopeSql(scopeOf(actor, companyId), 'm.vehicle_id')}
    ORDER BY m.at_date DESC, COALESCE(m.at_time, '') DESC, m.id DESC`, [companyId, Number(vehicle_id) || 0, Number(vehicle_id) || 0, a, z, kind, kind], 500);
  return levarTeto(rows, keepInScope(companyId, scopeOf(actor, companyId), rows).map((m) => ({ ...m, kind_label: m.kind === 'entrada' ? 'Entrada' : 'Saída', reason_label: EXIT_REASONS[m.reason] || (m.reason === 'entrada_inicial' ? 'Entrada inicial' : m.reason),
    fuel_label: m.fuel_level == null ? null : FUEL_LEVELS[m.fuel_level], status_before_label: f.STATUS[m.status_before] || m.status_before, status_after_label: f.STATUS[m.status_after] || m.status_after })));
}

// ------------------------------------------------------------------ autorização de saída
export function createExitAuth(companyId, actor, b = {}) {
  humano(actor);
  requirePerm(actor, 'frota.editar');
  const v = vehicleRow(companyId, b.vehicle_id);
  if (!v) throw fail('NAO_ENCONTRADO', 'Veículo não encontrado', 404);
  if (!vehicleInScope(companyId, scopeOf(actor, companyId), v.id)) throw outOfScope();
  const reason = enumOrNull(b.reason, EXIT_REASONS, 'Motivo');
  if (!reason) throw fail('MOTIVO_OBRIGATORIO', 'Escolha o motivo da saída');
  const supplierId = Number(b.supplier_id) || null;
  let destination = txt(b.destination, 160);
  if (supplierId) {
    const s = has('suppliers') ? db.prepare('SELECT name FROM suppliers WHERE id = ? AND company_id = ?').get(supplierId, companyId) : null;
    if (!s) throw fail('VALOR_INVALIDO', 'Fornecedor não encontrado');
    destination = destination || s.name;
  }
  if (!destination) throw fail('DESTINO_OBRIGATORIO', 'Informe o fornecedor ou o local onde o carro vai ficar');
  let driverName = txt(b.driver_name, 160); const driverId = Number(b.driver_id) || null;
  if (driverId) {
    const dr = db.prepare('SELECT name FROM customer_drivers WHERE id = ? AND company_id = ?').get(driverId, companyId);
    if (!dr) throw fail('VALOR_INVALIDO', 'Condutor não encontrado');
    driverName = dr.name;
  }
  const byName = txt(b.authorized_by_name, 120) || actor.user.name || `Usuário ${actor.user.id}`;
  const t = now();
  const id = Number(db.prepare(`INSERT INTO fleet_exit_auths (company_id, vehicle_id, authorized_by_id, authorized_by_name, reason, supplier_id, destination, driver_id, driver_name, notes, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(companyId, v.id, actor.user.id, byName, reason, supplierId, destination, driverId, driverName, txt(b.notes, 1000), actor.user.id, t, t).lastInsertRowid);
  audit(companyId, actor, 'frota.autorizacao_saida', 'fleet_exit_auth', id, { placa: v.plate, motivo: reason, destino: destination });
  return exitAuthRow(companyId, id);
}
const exitAuthRow = (companyId, id) => {
  const a = db.prepare('SELECT a.*, v.plate FROM fleet_exit_auths a JOIN fleet_vehicles v ON v.id = a.vehicle_id WHERE a.id = ? AND a.company_id = ?').get(Number(id), companyId);
  if (!a) throw fail('NAO_ENCONTRADO', 'Autorização não encontrada', 404);
  return { ...a, reason_label: EXIT_REASONS[a.reason] || a.reason };
};
export function listExitAuths(companyId, actor, { status = '', vehicle_id = '' } = {}) {
  requirePerm(actor, 'frota.ver');
  const rows = comTeto(`SELECT a.*, v.plate FROM fleet_exit_auths a JOIN fleet_vehicles v ON v.id = a.vehicle_id WHERE a.company_id = ? AND (? = '' OR a.status = ?) AND (? = 0 OR a.vehicle_id = ?)${vehicleScopeSql(scopeOf(actor, companyId), 'a.vehicle_id')}
    ORDER BY a.id DESC`, [companyId, status, status, Number(vehicle_id) || 0, Number(vehicle_id) || 0], 300);
  return levarTeto(rows, keepInScope(companyId, scopeOf(actor, companyId), rows).map((a) => ({ ...a, reason_label: EXIT_REASONS[a.reason] || a.reason })));
}
export function cancelExitAuth(companyId, actor, id, reason) {
  humano(actor);
  requirePerm(actor, 'frota.editar');
  const a = exitAuthRow(companyId, id);
  if (!vehicleInScope(companyId, scopeOf(actor, companyId), a.vehicle_id)) throw outOfScope();
  if (a.status !== 'aberta') throw fail('SITUACAO_INVALIDA', 'Só autorização em aberto pode ser cancelada');
  const why = txt(reason, 300);
  if (!why || why.length < 3) throw fail('MOTIVO_OBRIGATORIO', 'Escreva o motivo do cancelamento');
  db.prepare("UPDATE fleet_exit_auths SET status = 'cancelada', cancel_reason = ?, updated_at = ? WHERE id = ?").run(why, now(), a.id);
  audit(companyId, actor, 'frota.autorizacao_saida_cancelada', 'fleet_exit_auth', a.id, { motivo: why });
  return exitAuthRow(companyId, a.id);
}

// ------------------------------------------------------------------ grupo e modelo (manual 06)
export function saveCategoryExtra(companyId, actor, id, b = {}) {
  humano(actor); requirePerm(actor, 'precos.gerenciar');
  const c = db.prepare('SELECT id FROM vehicle_categories WHERE id = ? AND company_id = ?').get(Number(id), companyId);
  if (!c) throw fail('NAO_ENCONTRADO', 'Grupo/categoria não encontrado', 404);
  db.prepare('UPDATE vehicle_categories SET sub_description = ? WHERE id = ?').run(txt(b.sub_description, 300), c.id);
  audit(companyId, actor, 'frota.grupo_subdescricao', 'vehicle_category', c.id, null);
  return db.prepare('SELECT id, code, name, sub_description FROM vehicle_categories WHERE id = ?').get(c.id);
}
export function saveModelExtra(companyId, actor, id, b = {}) {
  humano(actor); requirePerm(actor, 'precos.gerenciar');
  const m = db.prepare('SELECT id FROM vehicle_models WHERE id = ? AND company_id = ?').get(Number(id), companyId);
  if (!m) throw fail('NAO_ENCONTRADO', 'Modelo não encontrado', 404);
  const fipe = txt(b.fipe_code, 20);
  if (fipe && !/^\d{6}-\d$/.test(fipe)) throw fail('VALOR_INVALIDO', 'Código FIPE no formato 000000-0');
  const tank = intOrNull(b.tank_liters, 'Capacidade do tanque', 500);
  db.prepare('UPDATE vehicle_models SET fipe_code = ?, tank_liters = ? WHERE id = ?').run(fipe, tank, m.id);
  audit(companyId, actor, 'frota.modelo_fipe_tanque', 'vehicle_model', m.id, { fipe, tanque: tank });
  return db.prepare('SELECT id, brand, model, fipe_code, tank_liters FROM vehicle_models WHERE id = ?').get(m.id);
}

// ------------------------------------------------------------------ taxas do veículo (manual 04)
const taxType = (companyId, id) => { const t = db.prepare('SELECT * FROM fleet_tax_types WHERE id = ? AND company_id = ?').get(Number(id), companyId); if (!t) throw fail('NAO_ENCONTRADO', 'Tipo de taxa não encontrado', 404); return t; };
export function listTaxTypes(companyId, actor, { all = false } = {}) {
  requirePerm(actor, 'frota.ver');
  return db.prepare(`SELECT * FROM fleet_tax_types WHERE company_id = ? ${all ? '' : 'AND active = 1'} ORDER BY name`).all(companyId).map((t) => ({ ...t, kind_label: TAX_KINDS[t.kind] || t.kind }));
}
export function saveTaxType(companyId, actor, id, b = {}) {
  humano(actor); requirePerm(actor, 'frota.editar');
  const name = txt(b.name, 80);
  if (!name) throw fail('NOME_OBRIGATORIO', 'Dê o nome do tipo de taxa (ex.: IPVA, Licenciamento)');
  const kind = enumOrNull(b.kind || 'outra', TAX_KINDS, 'Classificação');
  const vals = { name, kind, doc_pattern: txt(b.doc_pattern, 80), expense_nature: txt(b.expense_nature, 80), active: b.active === undefined ? 1 : (sim(b.active) ? 1 : 0) };
  const t = now();
  if (id) {
    const cur = taxType(companyId, id);
    db.prepare('UPDATE fleet_tax_types SET name = @name, kind = @kind, doc_pattern = @doc_pattern, expense_nature = @expense_nature, active = @active, updated_at = @t WHERE id = @id').run({ ...vals, t, id: cur.id });
    audit(companyId, actor, 'frota.taxa_tipo_alterado', 'fleet_tax_type', cur.id, vals);
    return taxType(companyId, cur.id);
  }
  const nid = Number(db.prepare('INSERT INTO fleet_tax_types (company_id, name, kind, doc_pattern, expense_nature, active, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(companyId, name, kind, vals.doc_pattern, vals.expense_nature, vals.active, actor.user.id, t, t).lastInsertRowid);
  audit(companyId, actor, 'frota.taxa_tipo_criado', 'fleet_tax_type', nid, vals);
  return taxType(companyId, nid);
}

const taxRow = (companyId, id) => { const x = db.prepare('SELECT t.*, v.plate, v.unit_id FROM fleet_taxes t JOIN fleet_vehicles v ON v.id = t.vehicle_id WHERE t.id = ? AND t.company_id = ?').get(Number(id), companyId); if (!x) throw fail('NAO_ENCONTRADO', 'Taxa não encontrada', 404); return x; };
const valueRow = (companyId, id) => { const x = db.prepare('SELECT * FROM fleet_tax_values WHERE id = ? AND company_id = ?').get(Number(id), companyId); if (!x) throw fail('NAO_ENCONTRADO', 'Valor da taxa não encontrado', 404); return x; };
const valuesOf = (taxId) => db.prepare(`SELECT tv.*, tt.name AS type_name, tt.kind AS type_kind FROM fleet_tax_values tv JOIN fleet_tax_types tt ON tt.id = tv.type_id WHERE tv.tax_id = ? ORDER BY tv.due_date, tv.id`).all(taxId)
  .map((x) => ({ ...x, status_label: TAX_VALUE_STATUS[x.status] || x.status, kind_label: TAX_KINDS[x.type_kind] || x.type_kind }));
const scopedVehicle = (companyId, actor, vehicleId) => {
  const v = vehicleRow(companyId, vehicleId);
  if (!v) throw fail('NAO_ENCONTRADO', 'Veículo não encontrado', 404);
  if (!vehicleInScope(companyId, scopeOf(actor, companyId), v.id)) throw outOfScope();
  return v;
};
export function taxDetail(companyId, actor, id) {
  requirePerm(actor, 'frota.ver');
  const t = taxRow(companyId, id);
  scopedVehicle(companyId, actor, t.vehicle_id);
  const values = valuesOf(t.id);
  return { ...t, values, total_cents: values.filter((x) => x.status !== 'cancelado').reduce((s, x) => s + x.amount_cents, 0) };
}
export function listTaxes(companyId, actor, { vehicle_id = '', year = '', status = '', due_until = '' } = {}) {
  requirePerm(actor, 'frota.ver');
  const rows = comTeto(`SELECT tv.*, t.vehicle_id, t.exercise_year, t.issue_date, v.plate, tt.name AS type_name, tt.kind AS type_kind, fe.status AS fin_status FROM fleet_tax_values tv
      JOIN fleet_taxes t ON t.id = tv.tax_id JOIN fleet_vehicles v ON v.id = t.vehicle_id JOIN fleet_tax_types tt ON tt.id = tv.type_id LEFT JOIN fin_entries fe ON fe.id = tv.fin_entry_id
    WHERE tv.company_id = ? AND t.status = 'ativa' AND (? = 0 OR t.vehicle_id = ?) AND (? = 0 OR t.exercise_year = ?) AND (? = '' OR tv.status = ?) AND (? = '' OR tv.due_date <= ?)${vehicleScopeSql(scopeOf(actor, companyId), 't.vehicle_id')}
    ORDER BY tv.due_date, v.plate`, [companyId, Number(vehicle_id) || 0, Number(vehicle_id) || 0, Number(year) || 0, Number(year) || 0, status, status, isoDate(due_until) || '', isoDate(due_until) || ''], 1000);
  return levarTeto(rows, keepInScope(companyId, scopeOf(actor, companyId), rows).map((x) => ({ ...x, status_label: TAX_VALUE_STATUS[x.status] || x.status, kind_label: TAX_KINDS[x.type_kind] || x.type_kind })));
}
export function createTax(companyId, actor, b = {}) {
  humano(actor); requirePerm(actor, 'frota.editar');
  const v = scopedVehicle(companyId, actor, b.vehicle_id);
  const issue = dateOrNull(b.issue_date, 'Data de emissão');
  if (!issue) throw fail('DATA_OBRIGATORIA', 'Informe a data de emissão');
  const year = intOrNull(b.exercise_year, 'Exercício', 2100);
  if (!year || year < 1990) throw fail('EXERCICIO_INVALIDO', 'Informe o exercício (ano de referência)');
  const t = now();
  // 181: tudo ou nada — um valor inválido não deixa a taxa gravada pela metade (reenviar criava a mesma taxa de novo, com os valores em dobro)
  const id = db.transaction(() => {
    const nid = Number(db.prepare('INSERT INTO fleet_taxes (company_id, vehicle_id, issue_date, exercise_year, notes, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(companyId, v.id, issue, year, txt(b.notes, 1000), actor.user.id, t, t).lastInsertRowid);
    audit(companyId, actor, 'frota.taxa_criada', 'fleet_tax', nid, { placa: v.plate, exercicio: year });
    for (const x of Array.isArray(b.values) ? b.values.slice(0, 20) : []) addTaxValue(companyId, actor, nid, x);
    return nid;
  })();
  return taxDetail(companyId, actor, id);
}
function valueData(companyId, b, cur = {}) {
  const type = taxType(companyId, b.type_id ?? cur.type_id);
  if (!type.active && !cur.id) throw fail('VALOR_INVALIDO', 'Tipo de taxa desativado');
  const amount = reais(b.amount ?? (cur.amount_cents != null ? cur.amount_cents / 100 : undefined), 'Valor');
  if (!(amount > 0)) throw fail('VALOR_OBRIGATORIO', 'Informe o valor da taxa');
  const due = dateOrNull(b.due_date ?? cur.due_date, 'Vencimento');
  if (!due) throw fail('DATA_OBRIGATORIA', 'Informe o vencimento');
  let supplierId = b.supplier_id !== undefined ? (Number(b.supplier_id) || null) : cur.supplier_id ?? null;
  let supplierName = b.supplier_name !== undefined ? txt(b.supplier_name, 160) : cur.supplier_name ?? null;
  let supplierDoc = b.supplier_doc !== undefined ? (digits(b.supplier_doc) || null) : cur.supplier_doc ?? null;
  if (supplierId) {
    const s = has('suppliers') ? db.prepare('SELECT id, name, cnpj FROM suppliers WHERE id = ? AND company_id = ?').get(supplierId, companyId) : null;
    if (!s) throw fail('VALOR_INVALIDO', 'Fornecedor não encontrado');
    supplierName = supplierName || s.name; supplierDoc = supplierDoc || s.cnpj;
  }
  if (supplierDoc && !(isCnpj(supplierDoc) || isCpf(supplierDoc))) throw fail('DOC_INVALIDO', 'CNPJ do fornecedor (órgão) inválido');
  if (!supplierName) throw fail('FORNECEDOR_OBRIGATORIO', 'Informe o fornecedor (ex.: o órgão de trânsito)');
  return { type_id: type.id, supplier_id: supplierId, supplier_doc: supplierDoc, supplier_name: supplierName,
    expense_nature: (b.expense_nature !== undefined ? txt(b.expense_nature, 80) : cur.expense_nature) || type.expense_nature || null,
    amount_cents: amount, due_date: due, barcode: b.barcode !== undefined ? (txt(b.barcode, 80) || null) : cur.barcode ?? null };
}
export function addTaxValue(companyId, actor, taxId, b = {}) {
  humano(actor); requirePerm(actor, 'frota.editar');
  const tax = taxRow(companyId, taxId);
  scopedVehicle(companyId, actor, tax.vehicle_id);
  if (tax.status !== 'ativa') throw fail('SITUACAO_INVALIDA', 'Taxa cancelada');
  const d = valueData(companyId, b);
  const t = now();
  const id = Number(db.prepare(`INSERT INTO fleet_tax_values (company_id, tax_id, type_id, supplier_id, supplier_doc, supplier_name, expense_nature, amount_cents, due_date, barcode, created_by, created_at, updated_at)
    VALUES (@company_id, @tax_id, @type_id, @supplier_id, @supplier_doc, @supplier_name, @expense_nature, @amount_cents, @due_date, @barcode, @by, @t, @t)`).run({ ...d, company_id: companyId, tax_id: tax.id, by: actor.user.id, t }).lastInsertRowid);
  audit(companyId, actor, 'frota.taxa_valor', 'fleet_tax_value', id, { taxa: tax.id, placa: tax.plate, valor_cents: d.amount_cents, vencimento: d.due_date });
  return taxDetail(companyId, actor, tax.id);
}
export function updateTaxValue(companyId, actor, id, b = {}) {
  humano(actor); requirePerm(actor, 'frota.editar');
  const cur = valueRow(companyId, id);
  const tax = taxRow(companyId, cur.tax_id);
  scopedVehicle(companyId, actor, tax.vehicle_id);
  if (b.status === 'cancelado') {
    if (cur.status === 'gerado') throw fail('SITUACAO_INVALIDA', 'Conta a pagar já gerada: estorne antes de cancelar');
    db.prepare("UPDATE fleet_tax_values SET status = 'cancelado', updated_at = ? WHERE id = ?").run(now(), cur.id);
    audit(companyId, actor, 'frota.taxa_valor_cancelado', 'fleet_tax_value', cur.id, null);
    return taxDetail(companyId, actor, tax.id);
  }
  if (!['pendente', 'estornado'].includes(cur.status)) throw fail('SITUACAO_INVALIDA', 'Só valor pendente (sem conta a pagar) pode ser alterado');
  const d = valueData(companyId, b, cur);
  db.prepare(`UPDATE fleet_tax_values SET ${Object.keys(d).map((k) => `${k} = @${k}`).join(', ')}, status = 'pendente', updated_at = @t WHERE id = @id`).run({ ...d, t: now(), id: cur.id });
  audit(companyId, actor, 'frota.taxa_valor_alterado', 'fleet_tax_value', cur.id, { valor_cents: d.amount_cents, vencimento: d.due_date });
  return taxDetail(companyId, actor, tax.id);
}

/** Gerenciador de Taxas: gera UMA conta a pagar por valor selecionado (pessoa com frota.taxas.pagar). */
export function generatePayables(companyId, actor, b = {}) {
  humano(actor, 'Contas a pagar de taxas são geradas por um funcionário (o Lion nunca).');
  requirePerm(actor, 'frota.taxas.pagar');
  const ids = [...new Set((Array.isArray(b.ids) ? b.ids : []).map(Number).filter(Boolean))].slice(0, 200);
  if (!ids.length) throw fail('NADA_SELECIONADO', 'Selecione os valores de taxa');
  const out = []; const warnings = [];
  const scope = scopeOf(actor, companyId);
  db.transaction(() => {
    for (const id of ids) {
      const x = valueRow(companyId, id);
      const tax = taxRow(companyId, x.tax_id);
      if (!vehicleInScope(companyId, scope, tax.vehicle_id)) throw outOfScope();
      if (!['pendente', 'estornado'].includes(x.status)) throw fail('SITUACAO_INVALIDA', `O valor #${x.id} (${tax.plate}) já tem conta a pagar ou foi cancelado`);
      if (!x.supplier_doc) throw fail('DOC_OBRIGATORIO', `Valor #${x.id} (${tax.plate}): informe o CNPJ do fornecedor para gerar a conta a pagar`);
      const type = taxType(companyId, x.type_id);
      const doc = type.doc_pattern ? type.doc_pattern.replace(/\{placa\}/gi, tax.plate).replace(/\{exercicio\}/gi, String(tax.exercise_year)) : `${type.name} ${tax.exercise_year} ${tax.plate}`;
      if (['ipva', 'licenciamento', 'seguro_obrigatorio'].includes(type.kind) && has('fleet_vehicle_docs')) {
        const kindDoc = type.kind === 'ipva' ? 'ipva' : type.kind === 'licenciamento' ? 'crlv' : 'seguro';
        const dup = db.prepare("SELECT 1 FROM fleet_vehicle_docs WHERE vehicle_id = ? AND kind = ? AND status = 'ativo' AND substr(COALESCE(due_date, issued_date, ''), 1, 4) = ?").get(tax.vehicle_id, kindDoc, String(tax.exercise_year));
        if (dup) warnings.push(`${tax.plate}: já existe documento de ${type.name} ${tax.exercise_year} na aba Documentos do carro — confira para não lançar o custo duas vezes.`);
      }
      const e = createEntry(companyId, actor, {
        audience: 'fornecedor', doc: x.supplier_doc, name: x.supplier_name, description: `${type.name} ${tax.exercise_year} · ${tax.plate}`.slice(0, 200), ref: doc.slice(0, 60),
        amount: (x.amount_cents / 100).toFixed(2), due_date: x.due_date, plate: tax.plate, visible: 0, source: 'frota_taxa', source_ref: `taxa:${x.id}:${now()}`,
        notes: [`Gerada pelas Taxas do veículo (Frota). Natureza do gasto: ${x.expense_nature || type.expense_nature || '—'}.`, x.barcode ? `Código de barras: ${x.barcode}` : null, b.method ? `Forma de pagamento indicada: ${txt(b.method, 40)}` : null].filter(Boolean).join('\n'),
      });
      db.prepare("UPDATE fleet_tax_values SET status = 'gerado', fin_entry_id = ?, generated_by = ?, generated_at = ?, updated_at = ? WHERE id = ?").run(e.id, actor.user.id, now(), now(), x.id);
      audit(companyId, actor, 'frota.taxa_conta_pagar', 'fleet_tax_value', x.id, { fin_entry: e.id, placa: tax.plate, valor_cents: x.amount_cents });
      out.push({ value_id: x.id, fin_entry_id: e.id });
    }
  })();
  return { generated: out, warnings };
}
/** Estorna: cancela a conta a pagar ainda EM ABERTO e o valor volta a "estornado" (pode gerar de novo). Paga = só pelo Financeiro. */
export function reversePayable(companyId, actor, id, reason) {
  humano(actor, 'Estorno de conta a pagar é feito por um funcionário (o Lion nunca).');
  requirePerm(actor, 'frota.taxas.pagar');
  const x = valueRow(companyId, id);
  const tax = taxRow(companyId, x.tax_id);
  if (!vehicleInScope(companyId, scopeOf(actor, companyId), tax.vehicle_id)) throw outOfScope();
  if (x.status !== 'gerado' || !x.fin_entry_id) throw fail('SITUACAO_INVALIDA', 'Este valor não tem conta a pagar gerada');
  const why = txt(reason, 300);
  if (!why || why.length < 3) throw fail('MOTIVO_OBRIGATORIO', 'Escreva o motivo do estorno');
  const e = getEntry(companyId, x.fin_entry_id);
  if (e.status === 'pago') throw fail('JA_PAGO', 'A conta a pagar já foi paga: o estorno do pagamento é feito no Financeiro');
  db.transaction(() => {
    if (e.status !== 'cancelado') updateEntry(companyId, actor, e.id, { status: 'cancelado', notes: `${e.notes || ''}\nEstornada pelas Taxas do veículo: ${why}`.trim() });
    db.prepare("UPDATE fleet_tax_values SET status = 'estornado', reversed_by = ?, reversed_at = ?, reverse_reason = ?, updated_at = ? WHERE id = ?").run(actor.user.id, now(), why, now(), x.id);
  })();
  audit(companyId, actor, 'frota.taxa_estorno', 'fleet_tax_value', x.id, { fin_entry: e.id, motivo: why });
  return taxDetail(companyId, actor, tax.id);
}

export function listTaxUf(companyId, actor) {
  requirePerm(actor, 'frota.ver');
  return db.prepare('SELECT u.*, t.name AS type_name FROM fleet_tax_uf u JOIN fleet_tax_types t ON t.id = u.type_id WHERE u.company_id = ? ORDER BY u.uf, t.name').all(companyId);
}
export function saveTaxUf(companyId, actor, b = {}) {
  humano(actor); requirePerm(actor, 'frota.editar');
  const uf = txt(b.uf, 2)?.toUpperCase();
  if (!UFS.includes(uf)) throw fail('VALOR_INVALIDO', 'UF inválida');
  const type = taxType(companyId, b.type_id);
  const amount = reais(b.amount, 'Valor padrão');
  if (amount == null) {
    db.prepare('DELETE FROM fleet_tax_uf WHERE company_id = ? AND uf = ? AND type_id = ?').run(companyId, uf, type.id); // tabela de apoio (padrão por UF), não é dado de negócio
  } else {
    db.prepare(`INSERT INTO fleet_tax_uf (company_id, uf, type_id, amount_cents, notes, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(company_id, uf, type_id) DO UPDATE SET amount_cents = excluded.amount_cents, notes = excluded.notes, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
      .run(companyId, uf, type.id, amount, txt(b.notes, 200), actor.user.id, now());
  }
  audit(companyId, actor, 'frota.taxa_uf', 'fleet_tax_type', type.id, { uf, valor_cents: amount });
  return listTaxUf(companyId, actor);
}

// pendência do carro: valor de taxa pendente vencendo em 30 dias (ou vencido); restrição ativa
f.extraAlerts.push((v, day) => {
  const out = [];
  if (v.restriction) out.push({ kind: 'restricao', level: 'proximo', text: `Restrição: ${RESTRICTIONS[v.restriction] || v.restriction}${v.restriction_reason ? ` (${v.restriction_reason})` : ''}` });
  if (['vendido', 'inativo'].includes(v.status)) return out;
  const lim = new Date(Date.parse(`${day}T12:00:00Z`) + 30 * 86400000).toISOString().slice(0, 10);
  const rows = f.batchRows('taxas169', v.id, (j) => db.prepare(`SELECT t.vehicle_id, tv.due_date, tt.name FROM fleet_tax_values tv JOIN fleet_taxes t ON t.id = tv.tax_id JOIN fleet_tax_types tt ON tt.id = tv.type_id
      WHERE t.vehicle_id IN ${f.BATCH_IDS} AND t.status = 'ativa' AND tv.status IN ('pendente','estornado') AND tv.due_date <= ? ORDER BY tv.due_date`).all(j, lim))
    ?? db.prepare(`SELECT tv.due_date, tt.name FROM fleet_tax_values tv JOIN fleet_taxes t ON t.id = tv.tax_id JOIN fleet_tax_types tt ON tt.id = tv.type_id
      WHERE t.vehicle_id = ? AND t.status = 'ativa' AND tv.status IN ('pendente','estornado') AND tv.due_date <= ? ORDER BY tv.due_date`).all(v.id, lim);
  for (const r of rows) {
    const late = r.due_date < day;
    out.push({ kind: 'taxa', level: late ? 'vencido' : 'proximo', text: `${r.name} ${late ? 'vencido' : 'vence'} em ${r.due_date.split('-').reverse().join('/')} (sem conta a pagar gerada)` });
  }
  return out;
});

export function meta(companyId) {
  return {
    fuel_types: FUEL_TYPES, owner_situations: OWNER_SITUATIONS, restrictions: RESTRICTIONS, exit_reasons: EXIT_REASONS, fuel_levels: FUEL_LEVELS, tax_kinds: TAX_KINDS,
    tax_value_status: TAX_VALUE_STATUS, ufs: UFS, status: f.STATUS,
    entities: has('legal_entities') ? db.prepare('SELECT id, razao, fantasia, cnpj FROM legal_entities WHERE company_id = ? AND active = 1 ORDER BY is_default DESC, razao').all(companyId) : [],
    suppliers: has('suppliers') ? db.prepare("SELECT id, name, cnpj FROM suppliers WHERE company_id = ? AND status != 'bloqueado' ORDER BY name LIMIT 500").all(companyId) : [],
  };
}

// ------------------------------------------------------------------ rotas (/api/frota/...)
export function cadastroFrotaRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.code === 'NAO_ENCONTRADO' ? 404 : (err.status || 400);
      if (status >= 500 || !err.code) console.error('Frota/cadastro 169:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const ver = (req, res, next) => { try { requirePerm(actor(req), 'frota.ver'); next(); } catch (err) { res.status(403).json({ error: err.message, code: err.code }); } };
  const b = (req) => req.body || {};
  r.get('/cadastro/meta', auth, ver, wrap((req) => meta(cid(req))));
  r.put('/cadastro/grupos/:id', auth, wrap((req) => saveCategoryExtra(cid(req), actor(req), req.params.id, b(req))));
  r.put('/cadastro/modelos/:id', auth, wrap((req) => saveModelExtra(cid(req), actor(req), req.params.id, b(req))));
  r.post('/veiculos/:id/entrada-inicial', auth, wrap((req) => initialEntry(cid(req), actor(req), req.params.id, b(req))));
  r.get('/movimentacoes', auth, wrap((req) => comLista(listMovements(cid(req), actor(req), req.query || {}))));
  r.get('/autorizacoes-saida', auth, wrap((req) => comLista(listExitAuths(cid(req), actor(req), req.query || {}))));
  r.post('/autorizacoes-saida', auth, wrap((req) => createExitAuth(cid(req), actor(req), b(req))));
  r.post('/autorizacoes-saida/:id/cancelar', auth, wrap((req) => cancelExitAuth(cid(req), actor(req), req.params.id, b(req).reason)));
  r.get('/taxas/tipos', auth, wrap((req) => ({ list: listTaxTypes(cid(req), actor(req), { all: req.query.all === '1' }) })));
  r.post('/taxas/tipos', auth, wrap((req) => saveTaxType(cid(req), actor(req), null, b(req))));
  r.put('/taxas/tipos/:id', auth, wrap((req) => saveTaxType(cid(req), actor(req), req.params.id, b(req))));
  r.get('/taxas/uf', auth, wrap((req) => ({ list: listTaxUf(cid(req), actor(req)) })));
  r.put('/taxas/uf', auth, wrap((req) => ({ list: saveTaxUf(cid(req), actor(req), b(req)) })));
  r.get('/taxas', auth, wrap((req) => comLista(listTaxes(cid(req), actor(req), req.query || {}))));
  r.post('/taxas', auth, wrap((req) => createTax(cid(req), actor(req), b(req))));
  r.post('/taxas/valores/gerar-pagamento', auth, wrap((req) => generatePayables(cid(req), actor(req), b(req))));
  r.put('/taxas/valores/:id', auth, wrap((req) => updateTaxValue(cid(req), actor(req), req.params.id, b(req))));
  r.post('/taxas/valores/:id/estornar', auth, wrap((req) => reversePayable(cid(req), actor(req), req.params.id, b(req).reason)));
  r.get('/taxas/:id', auth, wrap((req) => taxDetail(cid(req), actor(req), req.params.id)));
  r.post('/taxas/:id/valores', auth, wrap((req) => addTaxValue(cid(req), actor(req), req.params.id, b(req))));
  return r;
}
