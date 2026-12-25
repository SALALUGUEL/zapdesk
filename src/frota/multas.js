// ---------------------------------------------------------------------------
// Multas e indicação de condutor. A multa é lançada pela placa e data da infração;
// o sistema acha quem estava com o carro (saídas da 🚗 Frota), controla o prazo para
// indicar o condutor, abre a solicitação para o cliente indicar pelo site e controla
// o repasse do valor. Documentação: docs/MULTAS.md
// ---------------------------------------------------------------------------
import { db } from '../db.js';
import { vehicleRecordScopeSql } from '../core/escopo.js'; // 219 (P-215b): filtro de unidade na consulta da lista
import { semAcento } from '../core/sem-acento.js'; // 219 (P-215c): procura sem acento (função crm_norm)
import { migration } from '../core/migrate.js';
import { audit } from '../core/tenancy.js';
import { isoDate, digits, normPhone, isCpf } from '../core/validate.js';
import { normPlate, isPlate, today } from './store.js';
import { publicar, contatoDe } from '../core/eventos.js'; // 109: webhooks de saída (nunca atrasa nem quebra)
import { pessoaCom229 } from '../core/autor-229.js'; // 229 (P-228a)

migration('032_multas', (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS fleet_fines (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    plate TEXT NOT NULL,
    vehicle_id INTEGER,
    ait TEXT, organ TEXT,
    infraction_date TEXT NOT NULL, infraction_time TEXT,
    place TEXT, description TEXT, code TEXT, points INTEGER,
    amount_cents INTEGER,
    notified_at TEXT,              -- data da notificação de autuação (recebida pela locadora)
    indication_due TEXT,           -- prazo para indicar o condutor
    payment_due TEXT,              -- vencimento do boleto / prazo do desconto
    status TEXT NOT NULL DEFAULT 'recebida',
    use_id INTEGER, customer_id INTEGER, customer_name TEXT, doc TEXT, phone TEXT,
    driver_name TEXT, driver_cpf TEXT, driver_cnh TEXT,
    indicated_at TEXT,
    portal_request_id INTEGER,
    charge TEXT NOT NULL DEFAULT 'a_definir', -- a_definir | cobrar | cobrada | recebida | nao_cobrar
    charged_cents INTEGER,
    paid_at TEXT,                  -- quando a locadora pagou a multa ao órgão
    notes TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_fines_list ON fleet_fines(company_id, status, indication_due);
  CREATE INDEX IF NOT EXISTS idx_fines_plate ON fleet_fines(company_id, plate);`);
});

export const FINE_STATUS = {
  recebida: 'Recebida (falta avisar o cliente)',
  aguardando_condutor: 'Aguardando o cliente indicar o condutor',
  condutor_informado: 'Condutor informado (falta indicar ao órgão)',
  indicada: 'Condutor indicado ao órgão',
  recurso: 'Em recurso',
  encerrada: 'Encerrada',
  cancelada: 'Cancelada / anulada',
};
const OPEN = ['recebida', 'aguardando_condutor', 'condutor_informado'];
export const CHARGE = { a_definir: 'A definir', cobrar: 'Cobrar do cliente', cobrada: 'Cobrada (aguardando pagamento)', recebida: 'Cliente pagou', nao_cobrar: 'Não cobrar' };
/** Prazo padrão para indicar o condutor (dias depois da notificação). */
export const DEFAULT_DAYS = 30;
/** Avisa a equipe quando faltam até estes dias para o prazo. */
export const WARN_DAYS = 7;

const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);
const br = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
const cents = (v) => { if (v === '' || v == null) return null; const n = Number(String(v).replace(/[R$\s.]/g, '').replace(',', '.')); if (!Number.isFinite(n) || n < 0) throw fail('VALOR_INVALIDO', 'Valor inválido'); return Math.round(n * 100); };
const dateOrNull = (v, label) => { if (v === '' || v == null) return null; const d = isoDate(v); if (!d) throw fail('DATA_INVALIDA', `${label}: data inválida`); return d; };

/** Quem estava com o carro na data (saída registrada na frota). */
export function whoHadIt(companyId, plate, date) {
  return db.prepare(`SELECT u.*, v.id AS vehicle_id FROM fleet_uses u JOIN fleet_vehicles v ON v.id = u.vehicle_id
    WHERE u.company_id = ? AND v.plate = ? AND u.kind <> 'reserva' AND u.start_date <= ?
      AND COALESCE(u.returned_at, CASE WHEN u.end_date > ? THEN u.end_date ELSE ? END) >= ?
    ORDER BY u.start_date DESC, u.id DESC LIMIT 1`).get(companyId, plate, date, today(), today(), date) || null;
}

/** Prazo e situação de alerta da multa. */
export function fineAlert(f, day = today()) {
  if (!OPEN.includes(f.status) || !f.indication_due) return null;
  const left = daysBetween(day, f.indication_due);
  if (left > WARN_DAYS) return null;
  return { level: left < 0 ? 'vencido' : 'proximo', days: left, text: left < 0 ? `Prazo para indicar o condutor venceu há ${-left} dia(s)` : left === 0 ? 'Prazo para indicar o condutor termina hoje' : `Faltam ${left} dia(s) para indicar o condutor` };
}

const row = (f) => ({ ...f, status_label: FINE_STATUS[f.status] || f.status, charge_label: CHARGE[f.charge] || f.charge, alert: fineAlert(f) });

// 215 (P-212c): a tela recebe até 500 multas. `listFinesInfo` devolve também `contar()` (quantas o filtro tem no banco)
// para a rota montar o "Mostrando X de Y". O filtro "só com prazo em alerta" passou a ser feito no banco (mesma regra de
// fineAlert): antes era aplicado DEPOIS do corte de 500 e o total não tinha como ser contado.
export const MULTAS_MAX = 500;
export const listFines = (companyId, f = {}) => listFinesInfo(companyId, f).list;
// 219 (P-215b): `scope` = unidades de quem é restrito (null = tudo); o filtro pelo carro da multa entra na consulta.
// 219 (P-215c): cliente e condutor são procurados sem acento e sem diferença de maiúsculas; placa e auto como antes.
export function listFinesInfo(companyId, { q = '', status = '', alert = '', scope = null } = {}) {
  const like = `%${String(q).trim().toUpperCase()}%`;
  // 215: o banco só passa letras SEM acento para maiúsculas — "joão" virava "JOÃO" aqui e "JOãO" lá, e a multa do João não
  // era achada. A procura pelo nome também é feita com o texto como foi digitado.
  const cru = `%${String(q).trim()}%`;
  const soAlerta = alert === 'sim' ? 1 : 0;
  const where = `company_id = ?
      AND (? = '' OR (? = 'abertas' AND status IN ('recebida','aguardando_condutor','condutor_informado')) OR status = ? OR (? = 'cobrar' AND charge IN ('cobrar','cobrada')))
      AND (? = '%%' OR plate LIKE ? OR upper(COALESCE(ait,'')) LIKE ? OR upper(COALESCE(customer_name,'')) LIKE ? OR upper(COALESCE(driver_name,'')) LIKE ?
        OR COALESCE(customer_name,'') LIKE ? OR COALESCE(driver_name,'') LIKE ? OR instr(crm_norm(customer_name), ?) > 0 OR instr(crm_norm(driver_name), ?) > 0)
      AND (? = 0 OR (status IN ('recebida','aguardando_condutor','condutor_informado') AND COALESCE(indication_due, '') <> '' AND indication_due <= ?))${vehicleRecordScopeSql(scope, 'fleet_fines', { porPlaca: true })}`;
  const sa = semAcento(String(q).trim());
  const args = [companyId, status, status, status, status, like, `%${normPlate(q) || '#'}%`, like, like, like, cru, cru, sa, sa, soAlerta, addDays(today(), WARN_DAYS)];
  let rows = db.prepare(`SELECT * FROM fleet_fines WHERE ${where}
    ORDER BY CASE WHEN status IN ('recebida','aguardando_condutor','condutor_informado') THEN 0 ELSE 1 END, COALESCE(indication_due, '9999'), infraction_date DESC LIMIT ${MULTAS_MAX}`)
    .all(...args).map(row);
  const brutas = rows.length;
  if (soAlerta) rows = rows.filter((f) => f.alert);
  return { list: rows, brutas, limite: MULTAS_MAX, contar: () => db.prepare(`SELECT COUNT(*) FROM fleet_fines WHERE ${where}`).pluck().get(...args) };
}

/** plates (M07): Set de placas visíveis ao funcionário restrito às suas unidades; null = todas. */
export function finesSummary(companyId, plates = null) {
  let all = db.prepare("SELECT * FROM fleet_fines WHERE company_id = ? AND (status IN ('recebida','aguardando_condutor','condutor_informado') OR charge IN ('cobrar','cobrada'))").all(companyId);
  if (plates) all = all.filter((f) => plates.has(f.plate));
  const open = all.filter((f) => OPEN.includes(f.status));
  return {
    abertas: open.length,
    falta_avisar: open.filter((f) => f.status === 'recebida').length,
    aguardando_cliente: open.filter((f) => f.status === 'aguardando_condutor').length,
    falta_indicar: open.filter((f) => f.status === 'condutor_informado').length,
    prazo_vencendo: open.filter((f) => fineAlert(f)?.level === 'proximo').length,
    prazo_vencido: open.filter((f) => fineAlert(f)?.level === 'vencido').length,
    a_cobrar: all.filter((f) => ['cobrar', 'cobrada'].includes(f.charge)).length,
    a_cobrar_cents: all.filter((f) => ['cobrar', 'cobrada'].includes(f.charge)).reduce((s, f) => s + (f.charged_cents ?? f.amount_cents ?? 0), 0),
  };
}

export function getFine(companyId, id) {
  const f = db.prepare('SELECT * FROM fleet_fines WHERE id = ? AND company_id = ?').get(Number(id), companyId);
  if (!f) throw fail('NAO_ENCONTRADA', 'Multa não encontrada', 404);
  const req = f.portal_request_id ? db.prepare('SELECT id, protocol, status, data FROM portal_requests WHERE id = ?').get(f.portal_request_id) : null;
  let reqData = null;
  if (req) { try { reqData = JSON.parse(req.data || '{}'); } catch { reqData = {}; } }
  const vehicle = f.vehicle_id ? db.prepare('SELECT id, plate, brand, model, year FROM fleet_vehicles WHERE id = ?').get(f.vehicle_id) : null;
  return { ...row(f), vehicle, request: req ? { id: req.id, protocol: req.protocol, status: req.status, driver_name: reqData.driver_name || null, driver_cnh: reqData.driver_cnh || null } : null };
}

function fineData(b, cur = {}) {
  const out = {};
  for (const [k, max] of [['ait', 40], ['organ', 80], ['place', 200], ['description', 300], ['code', 20], ['notes', 2000], ['customer_name', 160], ['driver_name', 160], ['driver_cnh', 20]]) {
    if (b[k] !== undefined) out[k] = txt(b[k], max);
  }
  if (b.infraction_time !== undefined) out.infraction_time = /^\d{1,2}:\d{2}$/.test(String(b.infraction_time).trim()) ? String(b.infraction_time).trim().padStart(5, '0') : null;
  if (b.points !== undefined) { const p = b.points === '' || b.points == null ? null : Number(b.points); if (p != null && !(Number.isInteger(p) && p >= 0 && p <= 21)) throw fail('PONTOS_INVALIDO', 'Pontos inválidos'); out.points = p; }
  if (b.amount !== undefined) out.amount_cents = cents(b.amount);
  if (b.charged !== undefined) out.charged_cents = cents(b.charged);
  if (b.doc !== undefined) out.doc = digits(b.doc).slice(0, 14) || null;
  if (b.phone !== undefined) out.phone = normPhone(b.phone) || null;
  if (b.driver_cpf !== undefined) { const c = digits(b.driver_cpf); if (c && !isCpf(c)) throw fail('CPF_INVALIDO', 'CPF do condutor inválido'); out.driver_cpf = c || null; }
  for (const [k, label] of [['notified_at', 'Data da notificação'], ['indication_due', 'Prazo para indicar'], ['payment_due', 'Vencimento'], ['indicated_at', 'Data da indicação'], ['paid_at', 'Data do pagamento']]) {
    if (b[k] !== undefined) out[k] = dateOrNull(b[k], label);
  }
  if (b.status !== undefined) { if (!FINE_STATUS[b.status]) throw fail('STATUS_INVALIDO', 'Situação inválida'); out.status = b.status; }
  if (b.charge !== undefined) { if (!CHARGE[b.charge]) throw fail('COBRANCA_INVALIDA', 'Cobrança inválida'); out.charge = b.charge; }
  // condutor preenchido numa multa que esperava o cliente: passa a "falta indicar ao órgão"
  const st = out.status || cur.status;
  if (!b.status && (out.driver_name || out.driver_cnh) && ['recebida', 'aguardando_condutor'].includes(st)) out.status = 'condutor_informado';
  if ((out.status || cur.status) === 'indicada' && !(out.indicated_at || cur.indicated_at)) out.indicated_at = today();
  return out;
}

export function createFine(companyId, actor, b = {}) {
  pessoaCom229(actor, 'frota.editar', 'registra multa'); // 229 (P-228a): antes só a rota conferia
  const plate = normPlate(b.plate);
  if (!isPlate(plate)) throw fail('PLACA_INVALIDA', 'Placa inválida (ex.: ABC1D23)');
  const date = isoDate(b.infraction_date);
  if (!date) throw fail('DATA_INVALIDA', 'Informe a data da infração');
  if (date > today()) throw fail('DATA_INVALIDA', 'A data da infração está no futuro');
  if (b.ait && db.prepare('SELECT 1 FROM fleet_fines WHERE company_id = ? AND upper(ait) = upper(?)').get(companyId, txt(b.ait, 40))) throw fail('AIT_EXISTE', 'Já existe uma multa com esse número de auto de infração', 409);
  const data = fineData(b);
  if (!data.indication_due && data.notified_at) data.indication_due = addDays(data.notified_at, DEFAULT_DAYS);
  const vehicle = db.prepare('SELECT id FROM fleet_vehicles WHERE company_id = ? AND plate = ?').get(companyId, plate);
  // quem estava com o carro (se a equipe não informou)
  const use = whoHadIt(companyId, plate, date);
  if (use && b.customer_name === undefined && b.phone === undefined) {
    Object.assign(data, { use_id: use.id, customer_id: use.customer_id, customer_name: use.customer_name, doc: use.doc, phone: use.phone });
  }
  const t = now();
  const cols = Object.keys(data);
  const id = Number(db.prepare(`INSERT INTO fleet_fines (company_id, plate, vehicle_id, infraction_date, ${cols.join(', ')}${cols.length ? ', ' : ''}created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ${cols.map(() => '?').join(', ')}${cols.length ? ', ' : ''}?, ?, ?)`).run(companyId, plate, vehicle?.id || null, date, ...cols.map((k) => data[k]), actor?.user?.id || null, t, t).lastInsertRowid);
  audit(companyId, { type: 'user', id: actor?.user?.id }, 'frota.multa_lancada', 'fleet_fine', id, { plate, ait: data.ait || null });
  publicar(companyId, 'multa.registrada', () => {
    const x = db.prepare('SELECT * FROM fleet_fines WHERE id = ?').get(id);
    return {
      dados: { multa_id: x.id, placa: x.plate, veiculo_id: x.vehicle_id ?? null, ait: x.ait || null, orgao: x.organ || null, data_infracao: x.infraction_date, codigo_infracao: x.code || null,
        valor_centavos: x.amount_cents ?? null, prazo_indicacao: x.indication_due || null, vencimento: x.payment_due || null, saida_id: x.use_id ?? null, cliente_identificado: !!(x.customer_id || x.customer_name) },
      contato: contatoDe(x.customer_name, x.phone),
    };
  });
  return getFine(companyId, id);
}

export function updateFine(companyId, actor, id, b = {}) {
  pessoaCom229(actor, 'frota.editar', 'altera multa'); // 229 (P-228a): antes só a rota conferia
  const cur = getFine(companyId, id);
  const data = fineData(b, cur);
  if (b.notified_at !== undefined && b.indication_due === undefined && !cur.indication_due && data.notified_at) data.indication_due = addDays(data.notified_at, DEFAULT_DAYS);
  if (Object.keys(data).length) {
    db.prepare(`UPDATE fleet_fines SET ${Object.keys(data).map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...Object.values(data), now(), cur.id);
    audit(companyId, { type: 'user', id: actor?.user?.id }, 'frota.multa_editada', 'fleet_fine', cur.id, { campos: Object.keys(data) });
  }
  return getFine(companyId, cur.id);
}

/** Texto da multa para o cliente. */
export function fineText(f) {
  const lines = [
    `Recebemos uma notificação de multa do veículo placa *${f.plate}*, do período em que ele estava com você.`,
    `• Data: ${br(f.infraction_date)}${f.infraction_time ? ` às ${f.infraction_time}` : ''}`,
    f.place ? `• Local: ${f.place}` : null,
    f.description ? `• Infração: ${f.description}${f.points != null ? ` (${f.points} pontos)` : ''}` : null,
    f.ait ? `• Auto de infração: ${f.ait}${f.organ ? ` (${f.organ})` : ''}` : null,
    f.amount_cents != null ? `• Valor: ${(f.amount_cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}` : null,
    '',
    `Para indicarmos o condutor ao órgão${f.indication_due ? ` até *${br(f.indication_due)}*` : ''}, responda por esta solicitação com o *nome completo*, o *CPF* e uma *foto da CNH* de quem dirigia.`,
    'Se o prazo passar, a multa pode ficar mais cara e os pontos não vão para o condutor.',
  ];
  return lines.filter((l) => l !== null).join('\n');
}

/**
 * Abre a solicitação "Multa e indicação de condutor" para o cliente (com protocolo e chave no WhatsApp)
 * e deixa a multa em "aguardando o cliente". portalCreate = staffCreateRequest (injetado para evitar dependência circular).
 */
export async function askCustomer(companyId, actor, id, portalCreate, b = {}) {
  pessoaCom229(actor, 'frota.editar', 'avisa o cliente da multa'); // 229 (P-228a): antes só a rota conferia
  const f = getFine(companyId, id);
  if (f.portal_request_id) throw fail('JA_AVISADO', `O cliente já foi avisado pela solicitação ${f.request?.protocol || ''}`, 409);
  const name = txt(b.customer_name ?? f.customer_name, 160);
  const phone = normPhone(b.phone ?? f.phone);
  const doc = digits(b.doc ?? f.doc);
  if (!name || !phone || !doc) throw fail('DADOS_CLIENTE', 'Para avisar, preencha nome, WhatsApp e CPF/CNPJ do cliente que estava com o carro');
  const r = await portalCreate(companyId, actor, {
    type: 'multa', name, phone, doc, plate: f.plate, ait: f.ait || '', infraction_date: f.infraction_date,
    action: 'Indicar o condutor', details: fineText(f), assign_me: '1', notify: b.notify === false || b.notify === '0' ? '0' : '1',
  }, []);
  db.prepare("UPDATE fleet_fines SET portal_request_id = ?, customer_name = ?, phone = ?, doc = ?, status = CASE WHEN status = 'recebida' THEN 'aguardando_condutor' ELSE status END, updated_at = ? WHERE id = ?")
    .run(r.id, name, phone, doc, now(), f.id);
  audit(companyId, { type: 'user', id: actor?.user?.id }, 'frota.multa_cliente_avisado', 'fleet_fine', f.id, { request: r.protocol });
  return { fine: getFine(companyId, f.id), protocol: r.protocol, key: r.key, notified: r.notified };
}

/** Multas da placa (para o detalhe do veículo). */
export const finesOfPlate = (companyId, plate) => db.prepare('SELECT * FROM fleet_fines WHERE company_id = ? AND plate = ? ORDER BY infraction_date DESC LIMIT 50').all(companyId, plate).map(row);

/** Multas com prazo chegando que ainda esperam o cliente (para o aviso automático). */
export const finesAwaitingCustomer = (day = today()) => db.prepare(`SELECT f.*, r.protocol FROM fleet_fines f LEFT JOIN portal_requests r ON r.id = f.portal_request_id
  WHERE f.company_id = 1 AND f.status = 'aguardando_condutor' AND f.phone IS NOT NULL AND f.indication_due IS NOT NULL AND f.indication_due >= ?`).all(day);
