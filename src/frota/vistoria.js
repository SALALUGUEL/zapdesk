// ---------------------------------------------------------------------------
// Vistoria com fotos: checklist, combustível, km e fotos por posição na saída e na
// devolução do carro. Compara a devolução com a saída (avarias novas, combustível, km)
// e pode mandar o resumo com as fotos no WhatsApp do cliente. Documentação: docs/VISTORIA.md
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, DATA_DIR } from '../db.js';
import { migration, hasColumn } from '../core/migrate.js';
import { requirePerm, PermissionError } from '../core/permissions.js';
import { audit } from '../core/tenancy.js';
import { normPhone } from '../core/validate.js';
import { encrypt, decrypt, sniffMime } from '../crm/documents.js';
import { bumpKm, today, extraAlerts, batchRows, BATCH_IDS } from './store.js';
import { exigirWhatsappDaEmpresa } from '../core/canal-empresa.js'; // 172 (P-49)
import { pessoaCom229 } from '../core/autor-229.js'; // 229 (P-228a)

migration('033_vistoria', (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS fleet_inspections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    vehicle_id INTEGER NOT NULL REFERENCES fleet_vehicles(id) ON DELETE CASCADE,
    use_id INTEGER,
    kind TEXT NOT NULL,                 -- saida | devolucao | avulsa
    km INTEGER, fuel INTEGER,           -- combustível em oitavos (0 = vazio, 8 = cheio)
    items TEXT NOT NULL DEFAULT '{}',   -- { item: { s: ok|avaria|falta, n: observação } }
    notes TEXT,
    customer_name TEXT,                 -- quem acompanhou / conferiu
    sent_at INTEGER,                    -- enviada ao cliente no WhatsApp
    created_by INTEGER, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_insp_vehicle ON fleet_inspections(vehicle_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_insp_use ON fleet_inspections(use_id);
  CREATE TABLE IF NOT EXISTS fleet_inspection_photos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    inspection_id INTEGER NOT NULL REFERENCES fleet_inspections(id) ON DELETE CASCADE,
    position TEXT NOT NULL,
    note TEXT,
    file TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_insp_photos ON fleet_inspection_photos(inspection_id);`);
});

// 101: checklist configurável por empresa + vistoria de saída enviada pelo motorista (SAL DRIVER) para conferência.
// Sem itens cadastrados, a empresa usa o checklist padrão (ITEMS); os itens nunca são apagados (só inativados), e cada
// vistoria guarda o nome do item no momento ("l"), então as vistorias antigas continuam legíveis e comparáveis.
migration('101_frota_checklist', (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS fleet_checklist_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    k TEXT NOT NULL,                     -- chave gravada nas vistorias (os itens padrão mantêm a chave antiga)
    label TEXT NOT NULL,
    position INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    required INTEGER NOT NULL DEFAULT 0, -- precisa ser respondido para salvar a vistoria
    for_driver INTEGER NOT NULL DEFAULT 1, -- aparece no checklist de retirada do motorista (portal)
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    UNIQUE (company_id, k)
  );`);
  const add = (col, def) => { if (!hasColumn('fleet_inspections', col)) d.exec(`ALTER TABLE fleet_inspections ADD COLUMN ${col} ${def}`); };
  add('source', "TEXT NOT NULL DEFAULT 'equipe'"); // equipe | motorista
  add('driver_id', 'INTEGER');                     // customer_drivers.id (motorista autorizado que enviou)
  add('review_status', 'TEXT');                    // só motorista: pendente | conferida | divergente
  add('reviewed_by', 'INTEGER');
  add('reviewed_at', 'INTEGER');
  add('review_note', 'TEXT');
  d.exec("CREATE INDEX IF NOT EXISTS idx_insp_review ON fleet_inspections(company_id, review_status)");
});

// 184: assinatura do cliente na tela (ou a recusa), texto da declaração por empresa, registros feitos depois da assinatura
// (fotos e observações marcadas), envios do laudo em PDF e rascunho de cobrança de avaria. Regras em ./vistoria-184.js.
// As migrações ficam aqui porque as consultas deste arquivo (lista, fotos) já leem as colunas novas.
migration('184_vistoria_assinatura', (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS fleet_inspection_signatures (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    inspection_id INTEGER NOT NULL UNIQUE REFERENCES fleet_inspections(id) ON DELETE CASCADE,
    status TEXT NOT NULL,                -- assinada | recusada (o cliente não quis assinar)
    signer_name TEXT, signer_doc TEXT,   -- quem assinou e o CPF/documento informado (opcional)
    refusal_reason TEXT,
    statement TEXT,                      -- o texto da declaração mostrado na hora (não muda se a empresa trocar o texto depois)
    file TEXT, mime TEXT, size INTEGER, sha256 TEXT, -- imagem da assinatura, cifrada na pasta das fotos da vistoria
    created_by INTEGER NOT NULL, created_at INTEGER NOT NULL,
    anonymized_at INTEGER                -- LGPD: imagem apagada e nome/documento retirados
  );
  CREATE TABLE IF NOT EXISTS fleet_inspection_settings (
    company_id INTEGER PRIMARY KEY, statement TEXT, updated_by INTEGER, updated_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS fleet_inspection_addenda (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL,
    inspection_id INTEGER NOT NULL REFERENCES fleet_inspections(id) ON DELETE CASCADE,
    text TEXT NOT NULL, after_signature INTEGER NOT NULL DEFAULT 0,
    created_by INTEGER, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_insp_addenda ON fleet_inspection_addenda(inspection_id);
  CREATE TABLE IF NOT EXISTS fleet_inspection_pdf_sends (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL, inspection_id INTEGER NOT NULL,
    phone TEXT, jid TEXT, file_name TEXT NOT NULL, pdf_sha256 TEXT NOT NULL, pdf_size INTEGER NOT NULL,
    ok INTEGER NOT NULL, message_id TEXT, error TEXT, user_id INTEGER NOT NULL, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_insp_pdf_sends ON fleet_inspection_pdf_sends(company_id, inspection_id);
  CREATE TABLE IF NOT EXISTS fleet_inspection_charge_drafts (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL,
    inspection_id INTEGER NOT NULL, vehicle_id INTEGER NOT NULL, plate TEXT, use_id INTEGER,
    customer_id INTEGER, customer_name TEXT, customer_doc TEXT, contract_ref TEXT,
    status TEXT NOT NULL DEFAULT 'rascunho', -- rascunho | confirmado | descartado
    note TEXT,
    created_by INTEGER NOT NULL, created_at INTEGER NOT NULL, decided_by INTEGER, decided_at INTEGER
  );
  CREATE UNIQUE INDEX IF NOT EXISTS ux_insp_charge_draft ON fleet_inspection_charge_drafts(inspection_id) WHERE status <> 'descartado';
  CREATE INDEX IF NOT EXISTS idx_insp_charge_drafts ON fleet_inspection_charge_drafts(company_id, status);
  CREATE TABLE IF NOT EXISTS fleet_inspection_charge_lines (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    draft_id INTEGER NOT NULL REFERENCES fleet_inspection_charge_drafts(id) ON DELETE CASCADE,
    k TEXT NOT NULL, label TEXT NOT NULL, before_label TEXT, after_label TEXT, note TEXT,
    amount_cents INTEGER,                -- em branco até a pessoa do financeiro informar (0 = não cobrar)
    charge_id INTEGER                    -- cobrança avulsa criada no Faturamento (billing_charges) ao confirmar
  );
  CREATE INDEX IF NOT EXISTS idx_insp_charge_lines ON fleet_inspection_charge_lines(draft_id);`);
  if (!hasColumn('fleet_inspection_photos', 'after_signature')) d.exec('ALTER TABLE fleet_inspection_photos ADD COLUMN after_signature INTEGER NOT NULL DEFAULT 0');
});

export const KINDS = { saida: 'Saída', devolucao: 'Devolução', avulsa: 'Vistoria avulsa' };
export const ITEMS = {
  lataria: 'Lataria (amassados, riscos)', vidros: 'Para-brisa e vidros', farois: 'Faróis e lanternas', retrovisores: 'Retrovisores',
  pneus: 'Pneus e rodas', estepe: 'Estepe', ferramentas: 'Macaco, chave de roda e triângulo', bancos: 'Bancos e forros', tapetes: 'Tapetes',
  painel: 'Painel e luzes de alerta', ar: 'Ar-condicionado', som: 'Rádio / multimídia', documento: 'Documento (CRLV)', limpeza: 'Limpeza',
};
export const ITEM_STATUS = { ok: 'OK', avaria: 'Avaria', falta: 'Falta' };
export const REVIEW_STATUS = { pendente: 'Aguardando conferência da equipe', conferida: 'Conferida pela equipe', divergente: 'Conferida com divergência' };
export const SOURCES = { equipe: 'Equipe', motorista: 'Motorista (portal)' };
export const POSITIONS = {
  frente: 'Frente', traseira: 'Traseira', lateral_esq: 'Lateral esquerda', lateral_dir: 'Lateral direita',
  painel: 'Painel (km e combustível)', interno: 'Interior', pneus: 'Pneus', porta_malas: 'Porta-malas', avaria: 'Avaria (detalhe)', outro: 'Outra',
};
export const FUEL = ['Vazio', '1/8', '1/4', '3/8', '1/2', '5/8', '3/4', '7/8', 'Cheio'];
export const MAX_PHOTOS = 30;
export const MAX_PHOTO_BYTES = 12 * 1024 * 1024;

const DIR = path.join(DATA_DIR, 'vistorias');
const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const br = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
const parse = (v, fb) => { if (v && typeof v === 'object') return v; try { return JSON.parse(v || ''); } catch { return fb; } };

function savePhotos(inspectionId, files = [], positions = [], notes = []) {
  if (!files.length) return;
  const have = db.prepare('SELECT COUNT(*) FROM fleet_inspection_photos WHERE inspection_id = ?').pluck().get(inspectionId);
  if (have + files.length > MAX_PHOTOS) throw fail('MUITAS_FOTOS', `No máximo ${MAX_PHOTOS} fotos por vistoria`);
  for (const f of files) {
    if (f.buffer.length > MAX_PHOTO_BYTES) throw fail('FOTO_GRANDE', `"${String(f.originalname || 'foto').slice(0, 60)}" passa de 12 MB`);
    if (!/^image\/(jpeg|png|webp)$/.test(sniffMime(f.buffer) || '')) throw fail('FOTO_INVALIDA', `"${String(f.originalname || 'arquivo').slice(0, 60)}": envie foto JPG, PNG ou WEBP`);
  }
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
  files.forEach((f, i) => {
    const file = `${crypto.randomBytes(16).toString('hex')}.bin`;
    fs.writeFileSync(path.join(DIR, file), encrypt(f.buffer, `vistoria:${file}`), { mode: 0o600 });
    const pos = POSITIONS[positions[i]] ? positions[i] : 'outro';
    db.prepare('INSERT INTO fleet_inspection_photos (inspection_id, position, note, file, mime, size, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(inspectionId, pos, txt(notes[i], 200), file, sniffMime(f.buffer), f.buffer.length, now());
  });
}

// ---------------------------------------------------------------- checklist da empresa (101)

const slug = (t) => String(t || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'item';
const customRows = (companyId) => db.prepare('SELECT * FROM fleet_checklist_items WHERE company_id = ? ORDER BY position, id').all(companyId);
const defaultRows = () => Object.entries(ITEMS).map(([k, label], i) => ({ id: null, k, label, position: i, active: 1, required: 0, for_driver: 1 }));

/** Checklist da empresa (todos os itens, ativos primeiro na ordem). Sem configuração: o padrão. */
export function checklistOf(companyId) {
  const rows = customRows(companyId);
  return { custom: rows.length > 0, items: (rows.length ? rows : defaultRows()).map((r) => ({ k: r.k, label: r.label, position: r.position, active: !!r.active, required: !!r.required, for_driver: !!r.for_driver })) };
}
/** Itens ativos { k: label } (o formato que a tela da vistoria já usa). forDriver: só os do checklist do motorista. */
export function activeItems(companyId, { forDriver = false } = {}) {
  return Object.fromEntries(checklistOf(companyId).items.filter((i) => i.active && (!forDriver || i.for_driver)).map((i) => [i.k, i.label]));
}
const labelOf = (companyId, k) => db.prepare('SELECT label FROM fleet_checklist_items WHERE company_id = ? AND k = ?').pluck().get(companyId, k) || ITEMS[k] || k;

/**
 * Salva o checklist da empresa: items = [{ k?, label, active, required, for_driver }] na ordem desejada.
 * Item com k conhecido é alterado; sem k vira item novo; item que sumiu da lista fica INATIVO (nada é apagado).
 * Só pessoa com frota.checklist (o Lion nunca).
 */
export function saveChecklist(companyId, actor, items = []) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só pessoas da equipe configuram o checklist (o Lion não)');
  requirePerm(actor, 'frota.checklist');
  if (!Array.isArray(items) || !items.length) throw fail('SEM_ITENS', 'O checklist precisa de pelo menos um item');
  if (items.length > 80) throw fail('MUITOS_ITENS', 'No máximo 80 itens');
  const t = now();
  db.transaction(() => {
    if (!customRows(companyId).length) {
      // primeira configuração: grava o padrão como modelo inicial (mesmas chaves das vistorias já feitas)
      const ins = db.prepare('INSERT INTO fleet_checklist_items (company_id, k, label, position, active, required, for_driver, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, 1, 0, 1, ?, ?, ?)');
      defaultRows().forEach((r) => ins.run(companyId, r.k, r.label, r.position, actor.user.id, t, t));
    }
    const cur = new Map(customRows(companyId).map((r) => [r.k, r]));
    const seen = new Set(); const labels = new Set();
    items.forEach((raw, pos) => {
      const label = txt(raw?.label, 120);
      if (!label) throw fail('NOME_OBRIGATORIO', `Item ${pos + 1}: dê um nome`);
      if (labels.has(label.toLowerCase())) throw fail('ITEM_REPETIDO', `"${label}" aparece duas vezes`);
      labels.add(label.toLowerCase());
      const flags = [raw.active === false || raw.active === 0 || raw.active === '0' ? 0 : 1, raw.required ? 1 : 0, raw.for_driver === false || raw.for_driver === 0 || raw.for_driver === '0' ? 0 : 1];
      let k = raw.k && cur.has(String(raw.k)) ? String(raw.k) : null;
      if (k) {
        db.prepare('UPDATE fleet_checklist_items SET label = ?, position = ?, active = ?, required = ?, for_driver = ?, updated_at = ? WHERE company_id = ? AND k = ?').run(label, pos, ...flags, t, companyId, k);
      } else {
        const b = slug(label); k = b; let n = 2;
        while (cur.has(k) || seen.has(k)) k = `${b}_${n++}`;
        db.prepare('INSERT INTO fleet_checklist_items (company_id, k, label, position, active, required, for_driver, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(companyId, k, label, pos, ...flags, actor.user.id, t, t);
      }
      seen.add(k);
    });
    if (![...seen].some((k) => db.prepare('SELECT active FROM fleet_checklist_items WHERE company_id = ? AND k = ?').pluck().get(companyId, k))) throw fail('SEM_ITENS', 'Deixe pelo menos um item ativo');
    for (const k of cur.keys()) if (!seen.has(k)) db.prepare('UPDATE fleet_checklist_items SET active = 0, position = ?, updated_at = ? WHERE company_id = ? AND k = ?').run(1000 + cur.get(k).position, t, companyId, k);
  })();
  audit(companyId, { type: 'user', id: actor.user.id }, 'frota.checklist_configurado', 'fleet_checklist', companyId, { itens: items.length });
  return checklistOf(companyId);
}

/** Itens marcados: só os ativos do checklist da empresa; guarda o nome do item no momento ("l"). Itens obrigatórios precisam de resposta. */
function cleanItems(companyId, raw, { forDriver = false } = {}) {
  const allowed = activeItems(companyId, { forDriver });
  const out = {};
  for (const [k, v] of Object.entries(parse(raw, {}) || {})) {
    if (!allowed[k]) continue;
    const s = typeof v === 'string' ? v : v?.s;
    if (!ITEM_STATUS[s]) continue;
    out[k] = { s, n: txt(typeof v === 'object' ? v.n : '', 200), l: allowed[k] };
  }
  const missing = checklistOf(companyId).items.filter((i) => i.active && i.required && (!forDriver || i.for_driver) && !out[i.k]);
  if (missing.length) throw fail('ITEM_OBRIGATORIO', `Responda os itens obrigatórios: ${missing.map((i) => i.label).join(', ')}`);
  return out;
}

/** Cria a vistoria (com as fotos enviadas). body: kind, use_id, km, fuel, items (JSON), notes, customer_name, positions (JSON), photo_notes (JSON). */
export function createInspection(companyId, actor, vehicleId, b = {}, files = []) {
  pessoaCom229(actor, 'frota.editar', 'registra vistoria'); // 229 (P-228a): antes só a rota conferia
  const v = db.prepare('SELECT * FROM fleet_vehicles WHERE id = ? AND company_id = ?').get(Number(vehicleId), companyId);
  if (!v) throw fail('NAO_ENCONTRADO', 'Veículo não encontrado', 404);
  const kind = KINDS[b.kind] ? b.kind : 'avulsa';
  let useId = Number(b.use_id) || null;
  if (useId && !db.prepare('SELECT 1 FROM fleet_uses WHERE id = ? AND vehicle_id = ?').get(useId, v.id)) useId = null;
  if (!useId && kind !== 'avulsa') {
    // liga à saída em aberto do carro (ou à última devolvida, se for a vistoria da devolução)
    useId = db.prepare("SELECT id FROM fleet_uses WHERE vehicle_id = ? AND kind <> 'reserva' ORDER BY (returned_at IS NULL) DESC, start_date DESC, id DESC LIMIT 1").pluck().get(v.id) || null;
  }
  const km = b.km === '' || b.km == null ? null : Math.round(Number(String(b.km).replace(/\./g, '')));
  if (km != null && !(Number.isFinite(km) && km >= 0 && km < 10_000_000)) throw fail('KM_INVALIDO', 'Quilometragem inválida');
  const fuel = b.fuel === '' || b.fuel == null ? null : Number(b.fuel);
  if (fuel != null && !(Number.isInteger(fuel) && fuel >= 0 && fuel <= 8)) throw fail('COMBUSTIVEL_INVALIDO', 'Combustível inválido');
  const items = cleanItems(companyId, b.items);
  if (!files.length && !Object.keys(items).length) throw fail('VISTORIA_VAZIA', 'Marque o checklist ou tire ao menos uma foto');
  const positions = parse(b.positions, []); const photoNotes = parse(b.photo_notes, []);
  const id = db.transaction(() => {
    const newId = Number(db.prepare(`INSERT INTO fleet_inspections (company_id, vehicle_id, use_id, kind, km, fuel, items, notes, customer_name, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(companyId, v.id, useId, kind, km, fuel, JSON.stringify(items), txt(b.notes, 2000), txt(b.customer_name, 160), actor?.user?.id || null, now()).lastInsertRowid);
    savePhotos(newId, files, Array.isArray(positions) ? positions : [], Array.isArray(photoNotes) ? photoNotes : []);
    return newId;
  })();
  bumpKm(v, km);
  audit(companyId, { type: 'user', id: actor?.user?.id }, 'frota.vistoria', 'fleet_vehicle', v.id, { inspection: id, kind, fotos: files.length });
  return getInspection(companyId, id);
}

export function addPhotos(companyId, actor, id, files = [], b = {}) {
  pessoaCom229(actor, 'frota.editar', 'acrescenta fotos à vistoria'); // 229 (P-228a): antes só a rota conferia
  const i = rawInspection(companyId, id);
  if (!files.length) throw fail('SEM_FOTO', 'Envie ao menos uma foto');
  // 184: depois que o cliente assinou (ou se recusou), a vistoria não muda — foto nova entra marcada "após a assinatura"
  const closed = !!db.prepare('SELECT 1 FROM fleet_inspection_signatures WHERE inspection_id = ?').get(i.id);
  const last = db.prepare('SELECT COALESCE(MAX(id), 0) FROM fleet_inspection_photos WHERE inspection_id = ?').pluck().get(i.id);
  db.transaction(() => {
    savePhotos(i.id, files, parse(b.positions, []), parse(b.photo_notes, []));
    if (closed) db.prepare('UPDATE fleet_inspection_photos SET after_signature = 1 WHERE inspection_id = ? AND id > ?').run(i.id, last);
  })();
  if (closed) audit(companyId, { type: 'user', id: actor?.user?.id }, 'frota.vistoria_foto_apos_assinatura', 'fleet_inspection', i.id, { fotos: files.length });
  return getInspection(companyId, i.id);
}

function rawInspection(companyId, id) {
  const i = db.prepare('SELECT * FROM fleet_inspections WHERE id = ? AND company_id = ?').get(Number(id), companyId);
  if (!i) throw fail('NAO_ENCONTRADA', 'Vistoria não encontrada', 404);
  return i;
}

const photosOf = (id) => db.prepare('SELECT id, position, note, mime, size, created_at, after_signature FROM fleet_inspection_photos WHERE inspection_id = ? ORDER BY id').all(id)
  .map((p) => ({ ...p, position_label: POSITIONS[p.position] || p.position }));

function view(i) {
  const items = parse(i.items, {});
  return {
    id: i.id, vehicle_id: i.vehicle_id, use_id: i.use_id, kind: i.kind, kind_label: KINDS[i.kind] || i.kind, km: i.km, fuel: i.fuel, fuel_label: i.fuel == null ? null : FUEL[i.fuel],
    items: Object.entries(items).map(([k, x]) => ({ k, label: x.l || labelOf(i.company_id, k), s: x.s, s_label: ITEM_STATUS[x.s], n: x.n })),
    source: i.source || 'equipe', source_label: SOURCES[i.source || 'equipe'], driver_id: i.driver_id || null,
    review_status: i.review_status || null, review_label: i.review_status ? REVIEW_STATUS[i.review_status] : null, review_note: i.review_note || null, reviewed_at: i.reviewed_at || null,
    reviewed_by_name: i.reviewed_by ? db.prepare('SELECT name FROM users WHERE id = ?').pluck().get(i.reviewed_by) : null,
    notes: i.notes, customer_name: i.customer_name, sent_at: i.sent_at, created_at: i.created_at,
    created_by_name: i.created_by ? db.prepare('SELECT name FROM users WHERE id = ?').pluck().get(i.created_by) : null,
    photos: photosOf(i.id),
    signature: signatureBrief(i.id), // 184: assinada | recusada | null (os detalhes vêm de /vistorias/:id/extras)
  };
}
/** 184: situação da assinatura do cliente (sem a imagem). */
function signatureBrief(inspectionId) {
  const s = db.prepare('SELECT status, signer_name, created_at FROM fleet_inspection_signatures WHERE inspection_id = ?').get(inspectionId);
  return s ? { status: s.status, signer_name: s.signer_name || null, at: s.created_at } : null;
}

/** Vistoria anterior para comparar: na devolução, a da saída da mesma locação; senão, a última do carro. */
function previousOf(i) {
  if (i.kind === 'devolucao' && i.use_id) {
    // a da equipe (ou a do motorista já conferida) vence a do motorista ainda sem conferência
    const s = db.prepare("SELECT * FROM fleet_inspections WHERE use_id = ? AND kind = 'saida' AND id <> ? ORDER BY (COALESCE(review_status, 'conferida') IN ('conferida', 'divergente')) DESC, created_at DESC, id DESC LIMIT 1").get(i.use_id, i.id);
    if (s) return s;
  }
  return db.prepare('SELECT * FROM fleet_inspections WHERE vehicle_id = ? AND (created_at < ? OR (created_at = ? AND id < ?)) ORDER BY created_at DESC, id DESC LIMIT 1').get(i.vehicle_id, i.created_at, i.created_at, i.id) || null;
}

/** O que mudou da vistoria anterior para esta. */
export function compare(prev, cur) {
  if (!prev) return null;
  const a = parse(prev.items, {}); const b = parse(cur.items, {});
  const changes = [];
  for (const k of [...new Set([...Object.keys(ITEMS), ...Object.keys(a), ...Object.keys(b)])]) {
    const before = a[k]?.s; const after = b[k]?.s;
    if (!after || before === after) continue;
    if (after === 'ok' && !before) continue;
    changes.push({ k, label: b[k]?.l || a[k]?.l || labelOf(cur.company_id, k), before: before ? ITEM_STATUS[before] : '—', after: ITEM_STATUS[after], worse: after !== 'ok', note: b[k]?.n || null });
  }
  return {
    previous: { id: prev.id, kind: prev.kind, kind_label: KINDS[prev.kind], created_at: prev.created_at, km: prev.km, fuel: prev.fuel, fuel_label: prev.fuel == null ? null : FUEL[prev.fuel], photos: photosOf(prev.id) },
    km_driven: prev.km != null && cur.km != null ? cur.km - prev.km : null,
    fuel_diff: prev.fuel != null && cur.fuel != null ? cur.fuel - prev.fuel : null,
    changes,
    new_damages: changes.filter((c) => c.worse).length,
  };
}

export function getInspection(companyId, id) {
  const i = rawInspection(companyId, id);
  const v = db.prepare('SELECT id, plate, brand, model, year FROM fleet_vehicles WHERE id = ?').get(i.vehicle_id);
  const use = i.use_id ? db.prepare('SELECT id, customer_name, phone, start_date, end_date, returned_at FROM fleet_uses WHERE id = ?').get(i.use_id) : null;
  return { ...view(i), vehicle: v, use, comparison: compare(previousOf(i), i) };
}

export const listInspections = (companyId, vehicleId) => db.prepare('SELECT * FROM fleet_inspections WHERE company_id = ? AND vehicle_id = ? ORDER BY created_at DESC, id DESC LIMIT 100')
  .all(companyId, Number(vehicleId)).map((i) => ({ id: i.id, kind: i.kind, kind_label: KINDS[i.kind], km: i.km, fuel_label: i.fuel == null ? null : FUEL[i.fuel], created_at: i.created_at,
    photos: db.prepare('SELECT COUNT(*) FROM fleet_inspection_photos WHERE inspection_id = ?').pluck().get(i.id),
    problems: Object.values(parse(i.items, {})).filter((x) => x.s !== 'ok').length, sent_at: i.sent_at, use_id: i.use_id,
    source: i.source || 'equipe', review_status: i.review_status || null, review_label: i.review_status ? REVIEW_STATUS[i.review_status] : null,
    signature: db.prepare('SELECT status FROM fleet_inspection_signatures WHERE inspection_id = ?').pluck().get(i.id) || null })); // 184

export function photo(companyId, photoId) {
  const p = db.prepare(`SELECT p.* FROM fleet_inspection_photos p JOIN fleet_inspections i ON i.id = p.inspection_id WHERE p.id = ? AND i.company_id = ?`).get(Number(photoId), companyId);
  if (!p) throw fail('NAO_ENCONTRADA', 'Foto não encontrada', 404);
  const full = path.join(DIR, path.basename(p.file));
  if (!fs.existsSync(full)) throw fail('ARQUIVO_APAGADO', 'Arquivo não encontrado', 404);
  return { buffer: decrypt(fs.readFileSync(full), `vistoria:${p.file}`), mime: p.mime, name: `vistoria-${p.inspection_id}-${p.position}-${p.id}.${p.mime.split('/')[1].replace('jpeg', 'jpg')}` };
}

/** Texto da vistoria para o cliente. */
export function summaryText(x) {
  const car = [x.vehicle.brand, x.vehicle.model].filter(Boolean).join(' ');
  const d = new Date((x.created_at - 4 * 3600) * 1000).toISOString();
  const lines = [
    `📋 *Vistoria de ${x.kind_label.toLowerCase()}* — SAL Locadora`,
    `Veículo: ${car ? `${car} — ` : ''}placa ${x.vehicle.plate}`,
    `Data: ${br(d.slice(0, 10))} às ${d.slice(11, 16)}`,
    x.km != null ? `Km: ${x.km.toLocaleString('pt-BR')}` : null,
    x.fuel_label ? `Combustível: ${x.fuel_label}` : null,
  ];
  const bad = x.items.filter((i) => i.s !== 'ok');
  lines.push(bad.length ? `\nObservações:\n${bad.map((i) => `• ${i.label}: ${i.s_label}${i.n ? ` (${i.n})` : ''}`).join('\n')}` : '\nChecklist sem avarias.');
  if (x.kind === 'devolucao' && x.comparison) {
    const c = x.comparison;
    if (c.km_driven != null) lines.push(`Km rodados na locação: ${c.km_driven.toLocaleString('pt-BR')}`);
    if (c.fuel_diff) lines.push(`Combustível: saiu com ${c.previous.fuel_label}, voltou com ${x.fuel_label}`);
  }
  if (x.notes) lines.push(`\n${x.notes}`);
  if (x.photos.length) lines.push(`\nSeguem ${Math.min(x.photos.length, SEND_PHOTOS)} foto(s) da vistoria.`);
  lines.push('\nQualquer dúvida, é só responder esta mensagem.');
  return lines.filter((l) => l !== null).join('\n');
}
export const SEND_PHOTOS = 10;

/** Manda o resumo e as fotos no WhatsApp do cliente. sender: { check(phone), sendText(jid, text), sendImage(jid, buffer, mime, caption) } */
export async function sendToCustomer(companyId, actor, id, sender, b = {}) {
  pessoaCom229(actor, 'frota.editar', 'envia a vistoria ao cliente'); // 229 (P-228a): antes só a rota conferia
  const x = getInspection(companyId, id);
  exigirWhatsappDaEmpresa(companyId); // 172 (P-49): vistoria de outra empresa não sai pelo WhatsApp da SAL
  const phone = normPhone(b.phone || x.use?.phone);
  if (!phone) throw fail('SEM_WHATSAPP', 'Informe o WhatsApp do cliente');
  const jid = await sender.check(phone);
  if (!jid) throw fail('SEM_WHATSAPP', 'Esse número não tem WhatsApp');
  await sender.sendText(jid, summaryText(x));
  let sent = 0;
  for (const p of x.photos.slice(0, SEND_PHOTOS)) {
    const f = photo(companyId, p.id);
    await sender.sendImage(jid, f.buffer, f.mime, `${p.position_label}${p.note ? ` — ${p.note}` : ''}`);
    sent += 1;
  }
  db.prepare('UPDATE fleet_inspections SET sent_at = ? WHERE id = ?').run(now(), x.id);
  audit(companyId, { type: 'user', id: actor?.user?.id }, 'frota.vistoria_enviada', 'fleet_inspection', x.id, { fotos: sent });
  return { ok: true, photos: sent, inspection: getInspection(companyId, x.id) };
}

// ---------------------------------------------------------------- checklist de retirada pelo motorista (SAL DRIVER, 101)

export const DRIVER_MAX_PHOTOS = 12;

/**
 * Vistoria de SAÍDA enviada pelo motorista autorizado no portal (src/portal/portais.js confere quem é e qual carro).
 * Fica "pendente" até a equipe conferir: não muda o km do carro, não fecha saída, não gera cobrança nem sinistro.
 * who: { vehicleId, useId, driverId, name }
 */
export function createDriverInspection(companyId, who, b = {}, files = []) {
  const v = db.prepare('SELECT * FROM fleet_vehicles WHERE id = ? AND company_id = ?').get(Number(who.vehicleId), companyId);
  if (!v) throw fail('NAO_ENCONTRADO', 'Veículo não encontrado', 404);
  if (files.length > DRIVER_MAX_PHOTOS) throw fail('MUITAS_FOTOS', `No máximo ${DRIVER_MAX_PHOTOS} fotos`);
  if (db.prepare("SELECT 1 FROM fleet_inspections WHERE company_id = ? AND use_id = ? AND driver_id = ? AND source = 'motorista' AND review_status = 'pendente'").get(companyId, who.useId, who.driverId)) {
    throw fail('JA_ENVIADO', 'Você já enviou o checklist desta retirada. Aguarde a conferência da equipe.', 409);
  }
  const km = b.km === '' || b.km == null ? null : Math.round(Number(String(b.km).replace(/\./g, '')));
  if (km == null || !(Number.isFinite(km) && km >= 0 && km < 10_000_000)) throw fail('KM_INVALIDO', 'Informe o km do painel');
  const fuel = b.fuel === '' || b.fuel == null ? null : Number(b.fuel);
  if (fuel == null || !(Number.isInteger(fuel) && fuel >= 0 && fuel <= 8)) throw fail('COMBUSTIVEL_INVALIDO', 'Informe o nível de combustível');
  const items = cleanItems(companyId, b.items, { forDriver: true });
  const expected = Object.keys(activeItems(companyId, { forDriver: true }));
  if (expected.some((k) => !items[k])) throw fail('CHECKLIST_INCOMPLETO', 'Marque todos os itens do checklist (OK, avaria ou falta)');
  const positions = parse(b.positions, []);
  const id = db.transaction(() => {
    const newId = Number(db.prepare(`INSERT INTO fleet_inspections (company_id, vehicle_id, use_id, kind, km, fuel, items, notes, customer_name, created_by, created_at, source, driver_id, review_status)
      VALUES (?, ?, ?, 'saida', ?, ?, ?, ?, ?, NULL, ?, 'motorista', ?, 'pendente')`).run(companyId, v.id, who.useId || null, km, fuel, JSON.stringify(items), txt(b.notes, 2000), txt(who.name, 160), now(), who.driverId).lastInsertRowid);
    savePhotos(newId, files, Array.isArray(positions) ? positions : [], []);
    return newId;
  })();
  return getInspection(companyId, id);
}

/** Vistorias do motorista esperando conferência (escopo de unidade filtrado na rota). */
export function pendingDriverInspections(companyId) {
  return db.prepare(`SELECT i.*, v.plate, v.brand, v.model, d.name AS driver_name, c.name AS client_name, c.trade_name AS client_trade
      FROM fleet_inspections i JOIN fleet_vehicles v ON v.id = i.vehicle_id
      LEFT JOIN customer_drivers d ON d.id = i.driver_id LEFT JOIN customers c ON c.id = d.customer_id
    WHERE i.company_id = ? AND i.source = 'motorista' AND i.review_status = 'pendente' ORDER BY i.created_at`).all(companyId)
    .map((i) => ({ id: i.id, vehicle_id: i.vehicle_id, plate: i.plate, car: [i.brand, i.model].filter(Boolean).join(' '), driver_name: i.driver_name || i.customer_name, client: i.client_trade || i.client_name || null,
      km: i.km, fuel_label: i.fuel == null ? null : FUEL[i.fuel], created_at: i.created_at,
      problems: Object.values(parse(i.items, {})).filter((x) => x.s !== 'ok').length,
      photos: db.prepare('SELECT COUNT(*) FROM fleet_inspection_photos WHERE inspection_id = ?').pluck().get(i.id) }));
}

/** A equipe confere a vistoria enviada pelo motorista: conferida (o km passa a valer no carro) ou divergente (com o que divergiu). */
export function reviewDriverInspection(companyId, actor, id, b = {}) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só pessoas da equipe conferem a vistoria do motorista (o Lion não)');
  requirePerm(actor, 'frota.editar');
  const i = rawInspection(companyId, id);
  if (i.source !== 'motorista') throw fail('NAO_E_DO_MOTORISTA', 'Esta vistoria foi feita pela equipe');
  if (i.review_status !== 'pendente') throw fail('JA_CONFERIDA', 'Esta vistoria já foi conferida', 409);
  const result = b.result === 'divergente' ? 'divergente' : b.result === 'conferida' ? 'conferida' : null;
  if (!result) throw fail('RESULTADO_INVALIDO', 'Escolha: conferida ou com divergência');
  const note = txt(b.note, 1000);
  if (result === 'divergente' && !note) throw fail('MOTIVO_OBRIGATORIO', 'Diga o que divergiu');
  db.prepare('UPDATE fleet_inspections SET review_status = ?, review_note = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?').run(result, note, actor.user.id, now(), i.id);
  if (result === 'conferida') bumpKm(db.prepare('SELECT * FROM fleet_vehicles WHERE id = ?').get(i.vehicle_id), i.km);
  audit(companyId, { type: 'user', id: actor.user.id }, 'frota.vistoria_motorista_conferida', 'fleet_inspection', i.id, { resultado: result });
  return getInspection(companyId, i.id);
}

// pendência do carro: checklist do motorista esperando a equipe conferir
extraAlerts.push((v) => {
  if (!v.company_id) return [];
  const b = batchRows('insp_pend', v.id, (j) => db.prepare(`SELECT vehicle_id, COUNT(*) AS n FROM fleet_inspections WHERE vehicle_id IN ${BATCH_IDS} AND source = 'motorista' AND review_status = 'pendente' GROUP BY vehicle_id`).all(j)); // 141
  const n = b ? (b[0]?.n || 0) : db.prepare("SELECT COUNT(*) FROM fleet_inspections WHERE vehicle_id = ? AND source = 'motorista' AND review_status = 'pendente'").pluck().get(v.id);
  return n ? [{ kind: 'vistoria', level: 'proximo', text: `Checklist de retirada do motorista aguardando conferência${n > 1 ? ` (${n})` : ''}` }] : [];
});

export { today };
