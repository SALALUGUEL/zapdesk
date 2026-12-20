// ---------------------------------------------------------------------------
// Frota › frente 141 (SAL FLEET r2, migração 141_frota_foto):
//  1. FOTO PRÓPRIA DO VEÍCULO: uma foto por carro (JPG, PNG ou WEBP conferidos pelo conteúdo, até 5 MB), gravada
//     CIFRADA em DATA_DIR/frota-fotos como os outros arquivos do sistema (entra no backup dos arquivos,
//     src/backup-arquivos.js). Trocar a foto não apaga o arquivo antigo (fica para auditoria); remover só desliga.
//     A ficha usa a foto própria e, sem ela, a da última vistoria (public/frota-r2.js).
//  2. AÇÕES EM LOTE na lista de veículos: mudar a UNIDADE ou a SITUAÇÃO de vários carros de uma vez. Só pessoas com
//     a permissão frota.lote (nunca o Lion), com motivo obrigatório e um registro de auditoria por carro. Restrito
//     às suas unidades: só carros e unidades dele (carro fora = 404, sem dizer qual). Situações permitidas em lote:
//     Disponível, Em manutenção e Inativo; carros com saída em aberto, vendidos, sinistrados ou inativos (voltar a
//     operar conta no limite do plano) ficam de fora com o motivo, para tratar um a um na ficha.
// Documentação: docs/FROTA.md › "Foto, calendário, exportação e ações em lote (141)".
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import multer from 'multer';
import { db, DATA_DIR } from '../db.js';
import { migration, hasColumn } from '../core/migrate.js';
import { audit, companyOf } from '../core/tenancy.js';
import { requirePerm, PermissionError } from '../core/permissions.js';
import { encrypt, decrypt, sniffMime } from '../crm/documents.js';
import { scopeOf, assertVehicleInScope, vehicleUnitFor, visibleVehicleIds, notFound } from '../core/escopo.js';
import { STATUS } from './store.js';

migration('141_frota_foto', (d) => {
  for (const [c, t] of [['photo_file', 'TEXT'], ['photo_mime', 'TEXT'], ['photo_size', 'INTEGER'], ['photo_at', 'INTEGER'], ['photo_by', 'INTEGER']]) {
    if (!hasColumn('fleet_vehicles', c)) d.exec(`ALTER TABLE fleet_vehicles ADD COLUMN ${c} ${t}`);
  }
});

export const MAX_VEHICLE_PHOTO = 5 * 1024 * 1024;
const PHOTO_MIMES = ['image/jpeg', 'image/png', 'image/webp'];
export const PHOTO_DIR_NAME = 'frota-fotos';
/** Situações que podem ser aplicadas em lote. */
export const BULK_STATUS = ['disponivel', 'manutencao', 'inativo'];
export const MAX_BULK = 500;

const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const txt = (v, max = 300) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const who = (actor) => ({ type: 'user', id: actor.user.id });

function person(actor, perm, msg) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError(msg);
  requirePerm(actor, perm);
  return actor.user;
}
function vehicleOf(cid, actor, id) {
  const v = db.prepare('SELECT * FROM fleet_vehicles WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!v) throw fail('NAO_ENCONTRADO', 'Veículo não encontrado', 404);
  assertVehicleInScope(cid, scopeOf(actor, cid), v.id);
  return v;
}

// =========================================================================== 1. foto própria

// 148: as três funções abaixo também guardam a foto do MODELO de veículo do Comercial (src/lion/modelo-foto.js)
/** Confere a foto enviada (JPG/PNG/WEBP pelo CONTEÚDO, até 5 MB) e devolve o tipo. */
export function checkPhoto(file, vazio = 'Escolha a foto') {
  if (!file?.buffer?.length) throw fail('FOTO_OBRIGATORIA', vazio);
  if (file.buffer.length > MAX_VEHICLE_PHOTO) throw fail('FOTO_GRANDE', 'A foto passa de 5 MB: reduza o tamanho e envie de novo');
  const mime = sniffMime(file.buffer);
  if (!PHOTO_MIMES.includes(mime)) throw fail('FOTO_INVALIDA', 'Envie uma foto JPG, PNG ou WEBP');
  return mime;
}
/** Grava a foto CIFRADA em DATA_DIR/<dirName> com nome aleatório (o prefixo entra na chave da cifra). Devolve o nome. */
export function writeEncryptedPhoto(dirName, prefix, buffer) {
  const dir = path.join(DATA_DIR, dirName);
  fs.mkdirSync(dir, { recursive: true });
  const name = `${crypto.randomBytes(12).toString('hex')}.bin`;
  fs.writeFileSync(path.join(dir, name), encrypt(buffer, `${prefix}:${name}`));
  return name;
}
/** Lê e decifra a foto gravada por writeEncryptedPhoto (404 se o arquivo sumiu). */
export function readEncryptedPhoto(dirName, prefix, file) {
  const name = path.basename(String(file || ''));
  const full = path.join(DATA_DIR, dirName, name);
  if (!name || !fs.existsSync(full)) throw fail('NAO_ENCONTRADO', 'Arquivo da foto não encontrado', 404);
  return decrypt(fs.readFileSync(full), `${prefix}:${name}`);
}

export function savePhoto(cid, actor, vehicleId, file) {
  person(actor, 'frota.editar', 'Só pessoas da equipe trocam a foto do carro (o Lion não)');
  const v = vehicleOf(cid, actor, vehicleId);
  const mime = checkPhoto(file, 'Escolha a foto do carro');
  const name = writeEncryptedPhoto(PHOTO_DIR_NAME, 'frota-foto', file.buffer);
  const t = now();
  db.prepare('UPDATE fleet_vehicles SET photo_file = ?, photo_mime = ?, photo_size = ?, photo_at = ?, photo_by = ?, updated_at = ? WHERE id = ?').run(name, mime, file.buffer.length, t, actor.user.id, t, v.id);
  audit(cid, who(actor), 'frota.foto_veiculo', 'fleet_vehicle', v.id, { plate: v.plate, tamanho: file.buffer.length, tipo: mime, substituiu: !!v.photo_file });
  return { photo_at: t, photo_size: file.buffer.length, photo_mime: mime };
}

export function removePhoto(cid, actor, vehicleId) {
  person(actor, 'frota.editar', 'Só pessoas da equipe removem a foto do carro (o Lion não)');
  const v = vehicleOf(cid, actor, vehicleId);
  if (!v.photo_file) throw fail('SEM_FOTO', 'O carro não tem foto própria');
  db.prepare('UPDATE fleet_vehicles SET photo_file = NULL, photo_mime = NULL, photo_size = NULL, photo_at = NULL, photo_by = NULL, updated_at = ? WHERE id = ?').run(now(), v.id);
  audit(cid, who(actor), 'frota.foto_veiculo_removida', 'fleet_vehicle', v.id, { plate: v.plate });
  return { photo_at: null };
}

export function readPhoto(cid, actor, vehicleId) {
  person(actor, 'frota.ver', 'Só pessoas da equipe veem a foto do carro');
  const v = vehicleOf(cid, actor, vehicleId);
  if (!v.photo_file) throw fail('SEM_FOTO', 'O carro não tem foto própria', 404);
  return { buffer: readEncryptedPhoto(PHOTO_DIR_NAME, 'frota-foto', v.photo_file), mime: v.photo_mime, plate: v.plate };
}

// =========================================================================== 2. ações em lote

/**
 * Muda a unidade e/ou a situação de vários carros. b = { ids: [..], unit_id?, status?, reason }.
 * Devolve { lote, alterados: [{id, plate, campos}], ignorados: [{id, plate, motivo}] }.
 */
export function bulkUpdate(cid, actor, b = {}) {
  const u = person(actor, 'frota.lote', 'Só pessoas com a permissão "ações em lote na frota" mudam vários carros de uma vez (o Lion não)');
  const ids = [...new Set((Array.isArray(b.ids) ? b.ids : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  if (!ids.length) throw fail('SEM_CARROS', 'Marque os carros na lista');
  if (ids.length > MAX_BULK) throw fail('LOTE_GRANDE', `No máximo ${MAX_BULK} carros por vez`);
  const reason = txt(b.reason, 300);
  if (!reason || reason.length < 5) throw fail('MOTIVO_OBRIGATORIO', 'Escreva o motivo da mudança (mínimo 5 letras)');
  const wantUnit = b.unit_id !== undefined && b.unit_id !== '__manter__';
  const wantStatus = b.status !== undefined && b.status !== '' && b.status !== '__manter__';
  if (!wantUnit && !wantStatus) throw fail('NADA_A_MUDAR', 'Escolha a nova unidade ou a nova situação');
  if (wantStatus && !BULK_STATUS.includes(b.status)) throw fail('STATUS_INVALIDO', `Em lote só dá para mudar para: ${BULK_STATUS.map((s) => STATUS[s]).join(', ')}`);
  const unitId = wantUnit ? vehicleUnitFor(cid, actor, b.unit_id) : undefined; // valida a unidade (restrito: só as dele)
  if (wantUnit && unitId === undefined) throw fail('UNIDADE_INVALIDA', 'Unidades não estão ativas nesta empresa');
  // todos os carros têm de ser da empresa e (restrito) das unidades dele; senão 404 sem dizer qual
  const cars = db.prepare(`SELECT * FROM fleet_vehicles WHERE company_id = ? AND id IN (SELECT value FROM json_each(?))`).all(cid, JSON.stringify(ids));
  const vis = visibleVehicleIds(cid, scopeOf(actor, cid));
  if (cars.length !== ids.length || (vis && cars.some((v) => !vis.has(v.id)))) throw notFound();
  const open = new Set(db.prepare(`SELECT DISTINCT vehicle_id FROM fleet_uses WHERE returned_at IS NULL AND kind <> 'reserva' AND vehicle_id IN (SELECT value FROM json_each(?))`).pluck().all(JSON.stringify(ids)));
  const lote = `L${now().toString(36)}${crypto.randomBytes(2).toString('hex')}`.toUpperCase();
  const out = { lote, alterados: [], ignorados: [] };
  const t = now();
  db.transaction(() => {
    for (const v of cars.sort((a, c) => (a.plate < c.plate ? -1 : 1))) {
      const set = {};
      const skip = [];
      if (wantStatus && v.status !== b.status) {
        if (v.status === 'vendido') skip.push('carro vendido');
        else if (v.status === 'sinistrado') skip.push('sinistrado: a situação segue o sinistro');
        else if (v.status === 'inativo' && b.status !== 'inativo') skip.push('inativo: reative pela ficha do carro (conta no limite do plano)');
        else if (open.has(v.id)) skip.push('saída em aberto: registre a devolução antes');
        else set.status = b.status;
      }
      if (wantUnit && (v.unit_id ?? null) !== (unitId ?? null)) set.unit_id = unitId;
      if (skip.length && wantStatus && !wantUnit) { out.ignorados.push({ id: v.id, plate: v.plate, motivo: skip.join('; ') }); continue; }
      if (!Object.keys(set).length) {
        out.ignorados.push({ id: v.id, plate: v.plate, motivo: skip.join('; ') || 'já estava assim' });
        continue;
      }
      db.prepare(`UPDATE fleet_vehicles SET ${Object.keys(set).map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...Object.values(set), t, v.id);
      const antes = Object.fromEntries(Object.keys(set).map((k) => [k, v[k] ?? null]));
      audit(cid, who(actor), 'frota.lote', 'fleet_vehicle', v.id, { lote, plate: v.plate, motivo: reason, antes, depois: set, ...(skip.length ? { situacao_nao_mudou: skip.join('; ') } : {}) });
      out.alterados.push({ id: v.id, plate: v.plate, campos: Object.keys(set), ...(skip.length ? { aviso: skip.join('; ') } : {}) });
    }
  })();
  audit(cid, who(actor), 'frota.lote_resumo', 'fleet_vehicle', null, { lote, motivo: reason, carros: ids.length, alterados: out.alterados.length, ignorados: out.ignorados.length, unidade: wantUnit ? unitId : undefined, situacao: wantStatus ? b.status : undefined, por: u.id });
  return out;
}

// =========================================================================== rotas (montadas em /api/frota)

const photoUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_VEHICLE_PHOTO, files: 1 } });

export function fichaLoteRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Frota/141:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  // escopo de unidade: o guarda de /veiculos/:id do routes.js já cobre /veiculos/:id/foto (e a função confere de novo)
  r.get('/veiculos/:id/foto', auth, (req, res) => {
    try {
      const x = readPhoto(cid(req), actor(req), req.params.id);
      res.set({ 'Content-Type': x.mime, 'Cache-Control': 'private, max-age=86400', 'Content-Security-Policy': "default-src 'none'; sandbox", 'X-Content-Type-Options': 'nosniff' });
      res.send(x.buffer);
    } catch (err) { res.status(err.status || 400).json({ error: err.message, code: err.code || null }); }
  });
  r.post('/veiculos/:id/foto', auth, (req, res, next) => photoUpload.single('file')(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'A foto passa de 5 MB: reduza o tamanho e envie de novo' : 'Envio inválido', code: err.code === 'LIMIT_FILE_SIZE' ? 'FOTO_GRANDE' : 'ENVIO_INVALIDO' });
    return next();
  }), wrap((req) => savePhoto(cid(req), actor(req), req.params.id, req.file || null)));
  r.delete('/veiculos/:id/foto', auth, wrap((req) => removePhoto(cid(req), actor(req), req.params.id)));
  r.post('/veiculos-lote', auth, wrap((req) => bulkUpdate(cid(req), actor(req), req.body || {})));
  return r;
}
