import express from 'express';
import multer from 'multer';
import { companyOf } from '../core/tenancy.js';
import { requirePerm, can } from '../core/permissions.js';
import * as f from './store.js';
import * as m from './multas.js';
import * as vi from './vistoria.js';
import * as rent from './rentabilidade.js';
import './combustivel.js'; // M12: migração 054 (tanque, abastecimentos, pedágios, logística)
import { staffCreateRequest } from '../portal/store.js';

// ---------------------------------------------------------------------------
// API da frota (/api/frota). Documentação: docs/FROTA.md
// ---------------------------------------------------------------------------

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024, files: 1 } });
const photos = multer({ storage: multer.memoryStorage(), limits: { fileSize: vi.MAX_PHOTO_BYTES, files: vi.MAX_PHOTOS } });

export function frotaRouter({ auth, inspectionSender = null }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Frota:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const perm = (p) => (req, res, next) => { try { requirePerm(actor(req), p); next(); } catch (err) { res.status(403).json({ error: err.message, code: err.code }); } };
  const ver = perm('frota.ver');
  const editar = perm('frota.editar');

  r.get('/meta', auth, ver, wrap((req) => ({
    status: f.STATUS, service_kinds: f.SERVICE_KINDS, service_status: f.SERVICE_STATUS, use_kinds: f.USE_KINDS,
    default_rev: f.DEFAULT_REV, warn: f.WARN, today: f.today(), can_edit: can(actor(req), 'frota.editar'),
    can_profit: ['painel.ver', 'financeiro.ver'].some((p) => can(actor(req), p)),
    can_os: can(actor(req), 'manutencao.ver'), // aba 🔧 Ordens de serviço (M09)
    can_sin: can(actor(req), 'sinistros.ver'), // aba 🛡️ Sinistros e seguros (M10)
    can_log: can(actor(req), 'logistica.ver'), // aba 🚚 Entregas e retiradas (M12); ⛽ Combustível e pedágio usa frota.ver
  })));
  r.get('/resumo', auth, ver, wrap((req) => f.fleetSummary(cid(req))));
  // receita e resultado por carro: só quem vê o painel executivo ou o financeiro (administrador sempre)
  const verRent = (req, res, next) => (['painel.ver', 'financeiro.ver'].some((p) => can(actor(req), p)) ? next() : res.status(403).json({ error: 'Sem permissão para ver a rentabilidade (precisa do painel executivo ou do financeiro)', code: 'SEM_PERMISSAO' }));
  r.get('/rentabilidade', auth, ver, verRent, wrap((req) => rent.profitability(cid(req), { preset: String(req.query.periodo || '90'), from: req.query.de || undefined, to: req.query.ate || undefined })));
  r.get('/veiculos', auth, ver, wrap((req) => ({ list: f.listVehicles(cid(req), { q: String(req.query.q || ''), status: String(req.query.status || ''), alert: String(req.query.alert || '') }) })));
  r.post('/veiculos', auth, editar, wrap((req) => f.createVehicle(cid(req), actor(req), req.body || {})));
  r.get('/veiculos/:id', auth, ver, wrap((req) => f.vehicleDetail(cid(req), req.params.id)));
  r.put('/veiculos/:id', auth, editar, wrap((req) => f.updateVehicle(cid(req), actor(req), req.params.id, req.body || {})));
  r.post('/veiculos/:id/servicos', auth, editar, wrap((req) => f.addService(cid(req), actor(req), req.params.id, req.body || {})));
  r.put('/servicos/:id', auth, editar, wrap((req) => f.updateService(cid(req), actor(req), req.params.id, req.body || {})));
  r.post('/veiculos/:id/saida', auth, editar, wrap((req) => f.startUse(cid(req), actor(req), req.params.id, req.body || {})));
  r.post('/usos/:id/devolucao', auth, editar, wrap((req) => f.endUse(cid(req), actor(req), req.params.id, req.body || {})));
  r.get('/agenda', auth, ver, wrap((req) => f.agenda(cid(req), { from: req.query.from, days: req.query.days })));
  r.post('/importar', auth, editar, upload.single('file'), wrap((req) => {
    if (!req.file) throw Object.assign(new Error('Envie a planilha (.xlsx)'), { code: 'SEM_ARQUIVO' });
    return f.importVehicles(cid(req), actor(req), req.file.buffer, { dryRun: req.body?.dry_run === '1' });
  }));
  // ---- vistoria com fotos (docs/VISTORIA.md)
  r.get('/vistoria/meta', auth, ver, wrap(() => ({ kinds: vi.KINDS, items: vi.ITEMS, item_status: vi.ITEM_STATUS, positions: vi.POSITIONS, fuel: vi.FUEL, max_photos: vi.MAX_PHOTOS })));
  r.get('/veiculos/:id/vistorias', auth, ver, wrap((req) => ({ list: vi.listInspections(cid(req), req.params.id) })));
  r.post('/veiculos/:id/vistorias', auth, editar, photos.array('photos', vi.MAX_PHOTOS), wrap((req) => vi.createInspection(cid(req), actor(req), req.params.id, req.body || {}, req.files || [])));
  r.get('/vistorias/:id', auth, ver, wrap((req) => vi.getInspection(cid(req), req.params.id)));
  r.post('/vistorias/:id/fotos', auth, editar, photos.array('photos', vi.MAX_PHOTOS), wrap((req) => vi.addPhotos(cid(req), actor(req), req.params.id, req.files || [], req.body || {})));
  r.post('/vistorias/:id/enviar', auth, editar, wrap((req) => {
    if (!inspectionSender || !inspectionSender.connected()) throw Object.assign(new Error('O WhatsApp não está conectado'), { code: 'WHATSAPP' });
    return vi.sendToCustomer(cid(req), actor(req), req.params.id, inspectionSender, req.body || {});
  }));
  r.get('/fotos/:id', auth, ver, (req, res) => {
    try {
      const f = vi.photo(cid(req), req.params.id);
      res.set({ 'Content-Type': f.mime, 'Content-Disposition': `${req.query.download === '1' ? 'attachment' : 'inline'}; filename="${f.name}"`, 'Cache-Control': 'private, max-age=3600', 'Content-Security-Policy': "default-src 'none'; img-src 'self'; sandbox" });
      res.send(f.buffer);
    } catch (err) { res.status(err.status || 400).json({ error: err.message }); }
  });

  // ---- multas (docs/MULTAS.md)
  r.get('/multas', auth, ver, wrap((req) => ({ list: m.listFines(cid(req), { q: String(req.query.q || ''), status: String(req.query.status || ''), alert: String(req.query.alert || '') }), summary: m.finesSummary(cid(req)), status: m.FINE_STATUS, charge: m.CHARGE, default_days: m.DEFAULT_DAYS })));
  r.get('/multas/quem', auth, ver, wrap((req) => {
    const plate = f.normPlate(req.query.plate); const date = String(req.query.date || '');
    return { use: f.isPlate(plate) && /^\d{4}-\d{2}-\d{2}$/.test(date) ? m.whoHadIt(cid(req), plate, date) : null };
  }));
  r.post('/multas', auth, editar, wrap((req) => m.createFine(cid(req), actor(req), req.body || {})));
  r.get('/multas/:id', auth, ver, wrap((req) => m.getFine(cid(req), req.params.id)));
  r.put('/multas/:id', auth, editar, wrap((req) => m.updateFine(cid(req), actor(req), req.params.id, req.body || {})));
  r.post('/multas/:id/avisar', auth, editar, wrap((req) => m.askCustomer(cid(req), actor(req), req.params.id, staffCreateRequest, req.body || {})));
  return r;
}
