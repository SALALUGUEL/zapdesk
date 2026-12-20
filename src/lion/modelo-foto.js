// ---------------------------------------------------------------------------
// Comercial › Tabela de preços › frente 148 (migração 148_modelo_foto): FOTO DO MODELO de veículo por ARQUIVO.
//  - Antes a foto do modelo era só um ENDEREÇO (https://…) digitado pela equipe, de qualquer site — por isso o painel
//    tinha de aceitar imagem de qualquer https (img-src https: na CSP, src/core/csp.js).
//  - Agora quem edita preços (precos.gerenciar, só pessoas — nunca o Lion) envia a foto: JPG, PNG ou WEBP conferidos
//    pelo CONTEÚDO, até 5 MB, gravada CIFRADA em DATA_DIR/modelos-fotos com as mesmas funções da foto do carro da
//    frota (frente 141, src/frota/ficha-lote.js) e incluída no backup dos arquivos (src/backup-arquivos.js).
//  - Trocar não apaga o arquivo anterior (fica para auditoria); remover só desliga. O endereço antigo (coluna photo)
//    continua valendo para quem ainda não enviou arquivo: a foto enviada tem prioridade.
//  - Quem vê o catálogo (reservas.ver) vê a foto, sempre só da própria empresa (modelo de outra empresa = 404).
// Documentação: docs/LION-COTACAO.md › "Foto do modelo (148)" e docs/SEGURANCA.md (CSP do painel).
// ---------------------------------------------------------------------------
import express from 'express';
import multer from 'multer';
import { db } from '../db.js';
import { migration, hasColumn } from '../core/migrate.js';
import { audit, companyOf } from '../core/tenancy.js';
import { requirePerm, PermissionError } from '../core/permissions.js';
import { modelPhotoUrl } from './catalog.js';
import { MAX_VEHICLE_PHOTO, checkPhoto, writeEncryptedPhoto, readEncryptedPhoto } from '../frota/ficha-lote.js';

migration('148_modelo_foto', (d) => {
  for (const [c, t] of [['photo_file', 'TEXT'], ['photo_mime', 'TEXT'], ['photo_size', 'INTEGER'], ['photo_at', 'INTEGER'], ['photo_by', 'INTEGER']]) {
    if (!hasColumn('vehicle_models', c)) d.exec(`ALTER TABLE vehicle_models ADD COLUMN ${c} ${t}`);
  }
});

export const MODEL_PHOTO_DIR = 'modelos-fotos';
const PREFIXO = 'modelo-foto';
const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });


function person(actor, perm, msg) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError(msg);
  requirePerm(actor, perm);
  return actor.user;
}
function modelOf(cid, id) {
  const m = db.prepare('SELECT * FROM vehicle_models WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!m) throw fail('NAO_ENCONTRADO', 'Veículo não encontrado', 404);
  return m;
}

export function saveModelPhoto(cid, actor, modelId, file) {
  person(actor, 'precos.gerenciar', 'Só pessoas com a permissão de editar preços trocam a foto do modelo (o Lion não)');
  const m = modelOf(cid, modelId);
  const mime = checkPhoto(file, 'Escolha a foto do modelo');
  const name = writeEncryptedPhoto(MODEL_PHOTO_DIR, PREFIXO, file.buffer);
  const t = now();
  db.prepare('UPDATE vehicle_models SET photo_file = ?, photo_mime = ?, photo_size = ?, photo_at = ?, photo_by = ?, updated_at = ? WHERE id = ?').run(name, mime, file.buffer.length, t, actor.user.id, t, m.id);
  audit(cid, { type: 'user', id: actor.user.id }, 'precos.veiculo_foto', 'model', m.id, { modelo: `${m.brand} ${m.model}`, tamanho: file.buffer.length, tipo: mime, substituiu: !!m.photo_file, tinha_endereco: !!m.photo });
  return { photo_at: t, photo_size: file.buffer.length, photo_mime: mime, photo_url: modelPhotoUrl({ ...m, photo_file: name, photo_at: t }) };
}

export function removeModelPhoto(cid, actor, modelId) {
  person(actor, 'precos.gerenciar', 'Só pessoas com a permissão de editar preços removem a foto do modelo (o Lion não)');
  const m = modelOf(cid, modelId);
  if (!m.photo_file) throw fail('SEM_FOTO', 'O modelo não tem foto enviada');
  db.prepare('UPDATE vehicle_models SET photo_file = NULL, photo_mime = NULL, photo_size = NULL, photo_at = NULL, photo_by = NULL, updated_at = ? WHERE id = ?').run(now(), m.id);
  audit(cid, { type: 'user', id: actor.user.id }, 'precos.veiculo_foto_removida', 'model', m.id, { modelo: `${m.brand} ${m.model}` });
  return { photo_at: null, photo_url: m.photo || null };
}

export function readModelPhoto(cid, actor, modelId) {
  person(actor, 'reservas.ver', 'Só pessoas da equipe veem a foto do modelo');
  const m = modelOf(cid, modelId);
  if (!m.photo_file) throw fail('SEM_FOTO', 'O modelo não tem foto enviada', 404);
  return { buffer: readEncryptedPhoto(MODEL_PHOTO_DIR, PREFIXO, m.photo_file), mime: m.photo_mime };
}

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_VEHICLE_PHOTO, files: 1 } });

/** Rotas montadas em /api/lion (src/lion/routes.js). */
export function modeloFotoRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const erro = (res, err) => {
    const status = err.status || (err instanceof PermissionError || err.code === 'SEM_PERMISSAO' ? 403 : 400);
    if (status >= 500) console.error('Comercial/148:', err);
    res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
  };
  r.get('/models/:id/foto', auth, (req, res) => {
    try {
      const x = readModelPhoto(cid(req), actor(req), req.params.id);
      res.set({ 'Content-Type': x.mime, 'Cache-Control': 'private, max-age=86400', 'Content-Security-Policy': "default-src 'none'; sandbox", 'X-Content-Type-Options': 'nosniff' });
      res.send(x.buffer);
    } catch (err) { erro(res, err); }
  });
  r.post('/models/:id/foto', auth, (req, res, next) => upload.single('file')(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'A foto passa de 5 MB: reduza o tamanho e envie de novo' : 'Envio inválido', code: err.code === 'LIMIT_FILE_SIZE' ? 'FOTO_GRANDE' : 'ENVIO_INVALIDO' });
    return next();
  }), (req, res) => { try { res.json(saveModelPhoto(cid(req), actor(req), req.params.id, req.file || null)); } catch (err) { erro(res, err); } });
  r.delete('/models/:id/foto', auth, (req, res) => { try { res.json(removeModelPhoto(cid(req), actor(req), req.params.id)); } catch (err) { erro(res, err); } });
  return r;
}
