// ---------------------------------------------------------------------------
// Vistoria com fotos: checklist, combustível, km e fotos por posição na saída e na
// devolução do carro. Compara a devolução com a saída (avarias novas, combustível, km)
// e pode mandar o resumo com as fotos no WhatsApp do cliente. Documentação: docs/VISTORIA.md
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, DATA_DIR } from '../db.js';
import { migration } from '../core/migrate.js';
import { audit } from '../core/tenancy.js';
import { normPhone } from '../core/validate.js';
import { encrypt, decrypt, sniffMime } from '../crm/documents.js';
import { bumpKm, today } from './store.js';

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

export const KINDS = { saida: 'Saída', devolucao: 'Devolução', avulsa: 'Vistoria avulsa' };
export const ITEMS = {
  lataria: 'Lataria (amassados, riscos)', vidros: 'Para-brisa e vidros', farois: 'Faróis e lanternas', retrovisores: 'Retrovisores',
  pneus: 'Pneus e rodas', estepe: 'Estepe', ferramentas: 'Macaco, chave de roda e triângulo', bancos: 'Bancos e forros', tapetes: 'Tapetes',
  painel: 'Painel e luzes de alerta', ar: 'Ar-condicionado', som: 'Rádio / multimídia', documento: 'Documento (CRLV)', limpeza: 'Limpeza',
};
export const ITEM_STATUS = { ok: 'OK', avaria: 'Avaria', falta: 'Falta' };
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

function cleanItems(raw) {
  const out = {};
  for (const [k, v] of Object.entries(parse(raw, {}) || {})) {
    if (!ITEMS[k]) continue;
    const s = typeof v === 'string' ? v : v?.s;
    if (!ITEM_STATUS[s]) continue;
    out[k] = { s, n: txt(typeof v === 'object' ? v.n : '', 200) };
  }
  return out;
}

/** Cria a vistoria (com as fotos enviadas). body: kind, use_id, km, fuel, items (JSON), notes, customer_name, positions (JSON), photo_notes (JSON). */
export function createInspection(companyId, actor, vehicleId, b = {}, files = []) {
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
  const items = cleanItems(b.items);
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
  const i = rawInspection(companyId, id);
  if (!files.length) throw fail('SEM_FOTO', 'Envie ao menos uma foto');
  savePhotos(i.id, files, parse(b.positions, []), parse(b.photo_notes, []));
  return getInspection(companyId, i.id);
}

function rawInspection(companyId, id) {
  const i = db.prepare('SELECT * FROM fleet_inspections WHERE id = ? AND company_id = ?').get(Number(id), companyId);
  if (!i) throw fail('NAO_ENCONTRADA', 'Vistoria não encontrada', 404);
  return i;
}

const photosOf = (id) => db.prepare('SELECT id, position, note, mime, size, created_at FROM fleet_inspection_photos WHERE inspection_id = ? ORDER BY id').all(id)
  .map((p) => ({ ...p, position_label: POSITIONS[p.position] || p.position }));

function view(i) {
  const items = parse(i.items, {});
  return {
    id: i.id, vehicle_id: i.vehicle_id, use_id: i.use_id, kind: i.kind, kind_label: KINDS[i.kind] || i.kind, km: i.km, fuel: i.fuel, fuel_label: i.fuel == null ? null : FUEL[i.fuel],
    items: Object.entries(items).map(([k, x]) => ({ k, label: ITEMS[k] || k, s: x.s, s_label: ITEM_STATUS[x.s], n: x.n })),
    notes: i.notes, customer_name: i.customer_name, sent_at: i.sent_at, created_at: i.created_at,
    created_by_name: i.created_by ? db.prepare('SELECT name FROM users WHERE id = ?').pluck().get(i.created_by) : null,
    photos: photosOf(i.id),
  };
}

/** Vistoria anterior para comparar: na devolução, a da saída da mesma locação; senão, a última do carro. */
function previousOf(i) {
  if (i.kind === 'devolucao' && i.use_id) {
    const s = db.prepare("SELECT * FROM fleet_inspections WHERE use_id = ? AND kind = 'saida' AND id <> ? ORDER BY created_at DESC, id DESC LIMIT 1").get(i.use_id, i.id);
    if (s) return s;
  }
  return db.prepare('SELECT * FROM fleet_inspections WHERE vehicle_id = ? AND (created_at < ? OR (created_at = ? AND id < ?)) ORDER BY created_at DESC, id DESC LIMIT 1').get(i.vehicle_id, i.created_at, i.created_at, i.id) || null;
}

/** O que mudou da vistoria anterior para esta. */
export function compare(prev, cur) {
  if (!prev) return null;
  const a = parse(prev.items, {}); const b = parse(cur.items, {});
  const changes = [];
  for (const k of Object.keys(ITEMS)) {
    const before = a[k]?.s; const after = b[k]?.s;
    if (!after || before === after) continue;
    if (after === 'ok' && !before) continue;
    changes.push({ k, label: ITEMS[k], before: before ? ITEM_STATUS[before] : '—', after: ITEM_STATUS[after], worse: after !== 'ok', note: b[k]?.n || null });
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
    problems: Object.values(parse(i.items, {})).filter((x) => x.s !== 'ok').length, sent_at: i.sent_at, use_id: i.use_id }));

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
  const x = getInspection(companyId, id);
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

export { today };
