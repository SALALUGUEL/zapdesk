// ---------------------------------------------------------------------------
// SAL OWNER — repasse "o que seria devido" e documentos do carro no portal do proprietário/investidor
// (migração 119_proprietario_repasse). Completa o portal de src/portal/portais.js (058/092). Docs: docs/PORTAIS.md.
//
// 1) REGRA DA PARCERIA POR CARRO (cadastrada pela equipe, a partir do contrato daquele carro):
//    base ("receita_bruta" = receita bruta do carro, ou "resultado" = receita − custos, os mesmos números da
//    Rentabilidade da Frota) e o PERCENTUAL do proprietário. O sistema NÃO tem percentual nem base padrão: sem regra
//    cadastrada o carro aparece "Repasse a definir (P-19)". Nada é inventado.
// 2) "O QUE SERIA DEVIDO" no mês: base × percentual, carro a carro, com o total. É uma ESTIMATIVA para conferência:
//    não cria conta a pagar, não paga, não agenda nada (se o repasse vira conta a pagar é decisão do dono — P-19).
//    Resultado negativo dá base zero (anotado). Mostrado ao proprietário (só os carros dele) e à equipe (relatório).
// 3) DOCUMENTOS DO CARRO: a equipe marca, documento a documento (Frota › documentos do veículo), quais o
//    proprietário pode ver/baixar no site (padrão: nenhum). Só documentos válidos dos carros dele.
// Quem: equipe ver = frota.ver (regra/documentos) e financeiro.ver (relatório do que seria devido); alterar regra e
// visibilidade = frota.editar, só PESSOA (o Lion não). Proprietário: só pela sessão do portal (perfil ligado).
// Tudo auditado. Isolamento: tudo parte da conta logada (proprietário) ou da empresa do usuário (equipe).
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';
import { db, DATA_DIR } from '../db.js';
import { migration, hasColumn } from '../core/migrate.js';
import { audit } from '../core/tenancy.js';
import { requirePerm } from '../core/permissions.js';
import { scopeOf, assertVehicleInScope } from '../core/escopo.js'; // 210: regra de repasse e documentos respeitam o escopo de unidade
import { decrypt } from '../crm/documents.js';
import '../frota/gestao.js'; // fleet_vehicle_docs (antes da 119)
import { DOC_KINDS } from '../frota/gestao.js';
import { ownerView, customerOfAccount } from './portais.js';
import { today } from '../frota/store.js';
import { COMPANY } from './store.js'; // o portal do site é da empresa principal

migration('119_proprietario_repasse', (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS owner_payout_rules (
    company_id INTEGER NOT NULL,
    vehicle_id INTEGER NOT NULL,
    base TEXT NOT NULL,                        -- receita_bruta | resultado
    owner_percent_bp INTEGER NOT NULL,         -- percentual do proprietário em centésimos de % (5000 = 50%)
    notes TEXT,                                -- referência do contrato da parceria
    updated_by INTEGER, updated_at INTEGER NOT NULL,
    PRIMARY KEY (company_id, vehicle_id)
  )`);
  if (!hasColumn('fleet_vehicle_docs', 'owner_visible')) d.exec('ALTER TABLE fleet_vehicle_docs ADD COLUMN owner_visible INTEGER NOT NULL DEFAULT 0');
});

export const BASES = { receita_bruta: 'Receita bruta do carro', resultado: 'Resultado do carro (receita − custos da Rentabilidade)' };
export const AVISO = 'Estimativa do que seria devido pela regra cadastrada pela SAL para cada carro. Não é pagamento nem conta a pagar: a SAL confere e combina o repasse com você.';
export const SEM_REGRA = 'Repasse a definir: a regra da parceria deste carro ainda não foi cadastrada.';
const DOC_DIR = path.join(DATA_DIR, 'frota-documentos');
const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const human = (actor) => { if (actor?.type !== 'user') throw fail('SO_HUMANO', 'Somente uma pessoa da equipe pode fazer isto.', 403); };
const ruleOf = (cid, vehicleId) => db.prepare('SELECT * FROM owner_payout_rules WHERE company_id = ? AND vehicle_id = ?').get(cid, vehicleId) || null;
const shapeRule = (r) => (r ? { base: r.base, base_label: BASES[r.base] || r.base, owner_percent: r.owner_percent_bp / 100, notes: r.notes || '', updated_at: r.updated_at } : null);

/** Mês AAAA-MM → { from, to } (mês corrente vai até hoje). */
function monthRange(mes) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(mes || ''));
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) throw fail('MES_INVALIDO', 'Escolha o mês (AAAA-MM)');
  const from = `${m[1]}-${m[2]}-01`;
  if (from > today()) throw fail('MES_INVALIDO', 'Mês ainda não começou');
  const last = new Date(Date.UTC(Number(m[1]), Number(m[2]), 0)).toISOString().slice(0, 10);
  return { mes: `${m[1]}-${m[2]}`, from, to: last < today() ? last : today() };
}

/** Linha "o que seria devido" de um carro a partir da linha do extrato (ownerView) e da regra. */
function devidoDe(x, rule) {
  if (!rule) return { regra: null, base_cents: null, devido_cents: null, observacao: SEM_REGRA };
  const bruto = rule.base === 'resultado' ? x.result_cents : x.revenue_cents;
  const base = Math.max(0, bruto || 0);
  return {
    regra: shapeRule(rule), base_cents: base, devido_cents: Math.round(base * rule.owner_percent_bp / 10000),
    observacao: bruto < 0 ? 'Resultado negativo no mês: base zero.' : null,
  };
}

// ---------------------------------------------------------------- proprietário (sessão do portal)

/** Carros do proprietário logado com a regra e "o que seria devido" no mês. 403 sem perfil (ownerView confere). */
export function ownerRepasse(a, mes) {
  const r = monthRange(mes);
  const v = ownerView(a, { from: r.from, to: r.to });
  const c = customerOfAccount(a);
  const cars = db.prepare('SELECT id, plate FROM fleet_vehicles WHERE company_id = ? AND owner_customer_id = ?').all(COMPANY, c.id);
  const idOf = Object.fromEntries(cars.map((x) => [x.plate, x.id]));
  const list = v.list.map((x) => ({ plate: x.plate, model: x.model, revenue_cents: x.revenue_cents, result_cents: x.result_cents, ...devidoDe(x, ruleOf(COMPANY, idOf[x.plate])) }));
  const comRegra = list.filter((x) => x.regra);
  audit(COMPANY, { type: 'portal', id: a.id }, 'portal.proprietario_repasse', 'customer', c.id, { mes: r.mes, carros: list.length, com_regra: comRegra.length });
  return {
    mes: r.mes, from: r.from, to: r.to, list,
    total_devido_cents: comRegra.length ? comRegra.reduce((s, x) => s + x.devido_cents, 0) : null,
    sem_regra: list.length - comRegra.length, aviso: AVISO,
  };
}

/** Documentos que a equipe liberou para o proprietário (só válidos e só dos carros dele). */
export function ownerDocs(a) {
  ownerView(a, { preset: '30' }); // confere perfil e carros (403)
  const c = customerOfAccount(a);
  const list = db.prepare(`SELECT d.id, d.kind, d.number, d.issued_date, d.due_date, d.file_name, v.plate FROM fleet_vehicle_docs d
      JOIN fleet_vehicles v ON v.id = d.vehicle_id AND v.company_id = d.company_id
    WHERE d.company_id = ? AND v.owner_customer_id = ? AND d.owner_visible = 1 AND d.status = 'ativo' AND d.file IS NOT NULL
    ORDER BY v.plate, d.kind, d.due_date DESC`).all(COMPANY, c.id);
  return { list: list.map((d) => ({ ...d, kind_label: DOC_KINDS[d.kind] || d.kind })) };
}

export function ownerDocFile(a, docId) {
  ownerView(a, { preset: '30' });
  const c = customerOfAccount(a);
  const d = db.prepare(`SELECT d.* FROM fleet_vehicle_docs d JOIN fleet_vehicles v ON v.id = d.vehicle_id AND v.company_id = d.company_id
    WHERE d.id = ? AND d.company_id = ? AND v.owner_customer_id = ? AND d.owner_visible = 1 AND d.status = 'ativo'`).get(Number(docId), COMPANY, c.id);
  if (!d || !d.file) throw fail('NAO_ENCONTRADO', 'Documento não encontrado', 404);
  const full = path.join(DOC_DIR, path.basename(d.file));
  if (!fs.existsSync(full)) throw fail('NAO_ENCONTRADO', 'Documento não encontrado', 404);
  audit(COMPANY, { type: 'portal', id: a.id }, 'portal.proprietario_documento', 'fleet_vehicle_doc', d.id, { kind: d.kind });
  return { buffer: decrypt(fs.readFileSync(full), `frota-doc:${d.file}`), name: d.file_name || `documento-${d.id}`, mime: d.file_mime || 'application/octet-stream' };
}

// ---------------------------------------------------------------- equipe

const vehicleOf = (cid, id) => {
  const v = db.prepare('SELECT id, plate, owner_customer_id FROM fleet_vehicles WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!v) throw fail('NAO_ENCONTRADO', 'Veículo não encontrado', 404);
  return v;
};

export function staffRule(cid, actor, vehicleId) {
  requirePerm(actor, 'frota.ver');
  const v = vehicleOf(cid, vehicleId);
  assertVehicleInScope(cid, scopeOf(actor, cid), v.id); // 210
  return { vehicle_id: v.id, plate: v.plate, has_owner: !!v.owner_customer_id, regra: shapeRule(ruleOf(cid, v.id)), bases: BASES };
}

/** Grava a regra do contrato da parceria do carro (ou apaga com { base: '' }). Ação humana, auditada. */
export function staffSaveRule(cid, actor, vehicleId, b = {}) {
  human(actor);
  requirePerm(actor, 'frota.editar');
  const v = vehicleOf(cid, vehicleId);
  assertVehicleInScope(cid, scopeOf(actor, cid), v.id); // 210
  const antes = ruleOf(cid, v.id);
  if (!b.base) { // tira a regra (configuração; o histórico fica na auditoria)
    db.prepare('DELETE FROM owner_payout_rules WHERE company_id = ? AND vehicle_id = ?').run(cid, v.id);
    audit(cid, { type: 'user', id: actor.user?.id }, 'frota.repasse_regra_removida', 'fleet_vehicle', v.id, { antes: shapeRule(antes) });
    return staffRule(cid, actor, v.id);
  }
  if (!Object.hasOwn(BASES, b.base)) throw fail('BASE_INVALIDA', 'Base do repasse: receita bruta ou resultado.');
  const pct = Number(String(b.owner_percent ?? '').replace(',', '.'));
  if (!Number.isFinite(pct) || pct <= 0 || pct > 100) throw fail('PERCENTUAL_INVALIDO', 'Informe o percentual do proprietário conforme o contrato (maior que 0 e até 100).');
  if (!v.owner_customer_id) throw fail('SEM_PROPRIETARIO', 'Este carro não tem proprietário/investidor ligado.', 409);
  const notes = String(b.notes || '').trim().slice(0, 500) || null;
  db.prepare(`INSERT INTO owner_payout_rules (company_id, vehicle_id, base, owner_percent_bp, notes, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(company_id, vehicle_id) DO UPDATE SET base = excluded.base, owner_percent_bp = excluded.owner_percent_bp, notes = excluded.notes,
    updated_by = excluded.updated_by, updated_at = excluded.updated_at`).run(cid, v.id, b.base, Math.round(pct * 100), notes, actor.user?.id || null, now());
  audit(cid, { type: 'user', id: actor.user?.id }, 'frota.repasse_regra', 'fleet_vehicle', v.id, { antes: shapeRule(antes), base: b.base, owner_percent: pct });
  return staffRule(cid, actor, v.id);
}

/** Documentos do carro com a marca "proprietário vê". */
export function staffDocs(cid, actor, vehicleId) {
  requirePerm(actor, 'frota.ver');
  const v = vehicleOf(cid, vehicleId);
  assertVehicleInScope(cid, scopeOf(actor, cid), v.id); // 210
  const list = db.prepare("SELECT id, kind, number, due_date, file_name, owner_visible FROM fleet_vehicle_docs WHERE company_id = ? AND vehicle_id = ? AND status = 'ativo' ORDER BY kind, id DESC").all(cid, v.id);
  return { vehicle_id: v.id, has_owner: !!v.owner_customer_id, list: list.map((d) => ({ ...d, kind_label: DOC_KINDS[d.kind] || d.kind, owner_visible: !!d.owner_visible })) };
}

export function staffSetDocVisible(cid, actor, docId, visible) {
  human(actor);
  requirePerm(actor, 'frota.editar');
  const d = db.prepare('SELECT id, vehicle_id, kind, owner_visible FROM fleet_vehicle_docs WHERE id = ? AND company_id = ?').get(Number(docId), cid);
  if (!d) throw fail('NAO_ENCONTRADO', 'Documento não encontrado', 404);
  assertVehicleInScope(cid, scopeOf(actor, cid), d.vehicle_id); // 210: documento de carro de outra unidade = 404 para o restrito
  db.prepare('UPDATE fleet_vehicle_docs SET owner_visible = ?, updated_at = ? WHERE id = ?').run(visible ? 1 : 0, now(), d.id);
  audit(cid, { type: 'user', id: actor.user?.id }, 'frota.documento_proprietario', 'fleet_vehicle_doc', d.id, { de: !!d.owner_visible, para: !!visible });
  return staffDocs(cid, actor, d.vehicle_id);
}

/** Relatório da equipe: por proprietário e carro, o que seria devido no mês (sem gerar nada). */
export function staffRepasseReport(cid, actor, mes) {
  requirePerm(actor, 'financeiro.ver');
  const r = monthRange(mes);
  if (cid !== COMPANY) return { mes: r.mes, from: r.from, to: r.to, owners: [], aviso: 'O portal do proprietário é da empresa principal.' };
  const owners = db.prepare(`SELECT DISTINCT c.id, c.name, c.doc FROM fleet_vehicles v JOIN customers c ON c.id = v.owner_customer_id AND c.company_id = v.company_id
    WHERE v.company_id = ? AND v.owner_customer_id IS NOT NULL AND c.anonymized_at IS NULL ORDER BY c.name`).all(cid);
  const out = [];
  for (const o of owners) {
    let v;
    try { v = ownerView({ audience: 'cliente', doc: o.doc }, { from: r.from, to: r.to }); } catch { continue; } // perfil desligado: fora do relatório
    const cars = db.prepare('SELECT id, plate FROM fleet_vehicles WHERE company_id = ? AND owner_customer_id = ?').all(cid, o.id);
    const idOf = Object.fromEntries(cars.map((x) => [x.plate, x.id]));
    const list = v.list.map((x) => ({ vehicle_id: idOf[x.plate], plate: x.plate, revenue_cents: x.revenue_cents, result_cents: x.result_cents, ...devidoDe(x, ruleOf(cid, idOf[x.plate])) }));
    const com = list.filter((x) => x.regra);
    out.push({ customer_id: o.id, name: o.name, list, total_devido_cents: com.length ? com.reduce((s, x) => s + x.devido_cents, 0) : null, sem_regra: list.length - com.length });
  }
  return { mes: r.mes, from: r.from, to: r.to, owners: out, aviso: 'Só estimativa: nenhuma conta a pagar é criada e nada é pago. Se o repasse vira conta a pagar, periodicidade e data dependem de decisão do dono.' };
}
