// Rotas do portal do cliente e do fornecedor. Regras em ./store.js. Documentação: docs/PORTAL.md
//
// Públicas (chamadas pelo site www.aluguenasal.com.br; liberadas só para os "sites autorizados" do chat do site):
//  GET  /portal/api/types                 formulários (campos, opções) e situações
//  POST /portal/api/requests              nova solicitação (multipart: campos + files[]) → { protocol, key }
//  POST /portal/api/track                 { protocol, key } → andamento (mensagens públicas)
//  POST /portal/api/reply                 { protocol, key, text } + files[] → andamento
//  GET  /portal/api/file/:id?p=&k=        baixar um anexo público
//
// Equipe (login do ZapDesk):  /api/portal/*  — ver portalRouter()
import express from 'express';
import multer from 'multer';
import * as store from './store.js';
import { allowedOrigins } from '../webchat.js';
import { companyOf } from '../core/tenancy.js';
import { requirePerm, can } from '../core/permissions.js';
import { db } from '../db.js';

const clientIp = (req) => String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket?.remoteAddress || '';
const files = multer({ storage: multer.memoryStorage(), limits: { fileSize: store.MAX_FILE_BYTES, files: store.MAX_FILES, fields: 80, fieldSize: 16 * 1024 } });

// Limite simples por chave (IP, protocolo) em memória
const hits = new Map();
export function limited(key, max, windowS) {
  const t = Date.now();
  const list = (hits.get(key) || []).filter((x) => t - x < windowS * 1000);
  list.push(t);
  hits.set(key, list);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.length || t - v[v.length - 1] > 3600 * 1000) hits.delete(k);
  return list.length > max;
}
export const _resetLimits = () => hits.clear();

function sendError(res, err) {
  const status = err.status || (err.code === 'LIMIT_FILE_SIZE' || err.code === 'LIMIT_FILE_COUNT' ? 400 : 500);
  if (status >= 500) console.error('Portal:', err);
  const msg = err.code === 'LIMIT_FILE_SIZE' ? `Cada arquivo pode ter até ${store.MAX_FILE_BYTES / 1024 / 1024} MB`
    : err.code === 'LIMIT_FILE_COUNT' ? `Envie no máximo ${store.MAX_FILES} arquivos`
      : status >= 500 ? 'Erro no servidor. Tente de novo em instantes.' : err.message;
  res.status(status).json({ error: msg, code: err.code || null, errors: err.errors || undefined });
}

/** Lê multipart (campos + arquivos) sem derrubar a rota quando o envio passa dos limites. */
const withFiles = (req, res, next) => files.array('files', store.MAX_FILES)(req, res, (err) => (err ? sendError(res, err) : next()));

// Campos de múltipla escolha chegam como "categories" repetido ou "categories[]"
function formBody(body = {}) {
  const out = {};
  for (const [k, v] of Object.entries(body)) out[k.replace(/\[\]$/, '')] = v;
  return out;
}

export function mountPortal(app) {
  const r = express.Router();
  // CORS: só os sites autorizados (os mesmos do chat do site, em Ajustes › Chat do site)
  r.use((req, res, next) => {
    const origin = req.get('origin');
    if (origin) {
      const ok = allowedOrigins().includes(origin.replace(/\/+$/, ''));
      if (ok) { res.set('Access-Control-Allow-Origin', origin); res.set('Vary', 'Origin'); }
      if (req.method === 'OPTIONS') {
        if (!ok) return res.status(403).end();
        res.set({ 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '600' });
        return res.status(204).end();
      }
      if (!ok && req.method !== 'GET') return res.status(403).json({ error: 'Envio permitido só pelo site oficial.' });
    }
    res.set('Cache-Control', 'no-store');
    next();
  });
  const send = (fn) => async (req, res) => { try { res.json(await fn(req, res)); } catch (err) { sendError(res, err); } };
  const tooMany = (res, msg) => res.status(429).json({ error: msg || 'Muitas tentativas. Aguarde alguns minutos e tente de novo.', code: 'LIMITE' });

  r.get('/api/types', send(() => store.publicTypes()));

  r.post('/api/requests', (req, res, next) => (limited(`new:${clientIp(req)}`, 6, 600) ? tooMany(res, 'Muitos envios seguidos. Aguarde 10 minutos ou fale conosco pelo WhatsApp.') : next()),
    withFiles, send((req) => store.createRequest(formBody(req.body), req.files || [], { ip: clientIp(req), ua: req.get('user-agent'), page: req.get('referer') })));

  const keyCheck = (req, res, next) => {
    const b = formBody(req.body || {});
    const p = String(b.protocol || req.query.p || '').toUpperCase().slice(0, 20);
    if (limited(`trk:${clientIp(req)}`, 40, 600) || limited(`trkp:${p}`, 15, 3600)) return tooMany(res);
    next();
  };
  r.post('/api/track', (req, res, next) => files.none()(req, res, (err) => (err ? sendError(res, err) : next())), keyCheck, send((req) => { const b = formBody(req.body); return store.trackRequest(b.protocol, b.key); }));
  r.post('/api/reply', withFiles, keyCheck, (req, res, next) => (limited(`rep:${clientIp(req)}`, 15, 600) ? tooMany(res) : next()),
    send((req) => { const b = formBody(req.body); return store.customerReply(b.protocol, b.key, b.text, req.files || []); }));
  r.get('/api/file/:id', keyCheck, (req, res) => {
    try {
      const f = store.publicAttachment(req.query.p, req.query.k, req.params.id);
      res.set({ 'Content-Type': f.mime, 'Content-Disposition': `attachment; filename="${encodeURIComponent(f.name)}"`, 'Cache-Control': 'private, no-store' });
      res.send(f.buffer);
    } catch (err) { sendError(res, err); }
  });
  app.use('/portal', r);
}

// ---------------------------------------------------------------- equipe

export function portalRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => { try { res.json(await fn(req, res)); } catch (err) { sendError(res, err); } };
  const perm = (p) => (req, res, next) => { try { requirePerm(actor(req), p); next(); } catch (err) { res.status(403).json({ error: err.message, code: err.code }); } };
  const ver = perm('solicitacoes.ver');
  const atender = perm('solicitacoes.atender');
  const admin = (req, res, next) => (req.user.role === 'admin' || req.user.is_superadmin ? next() : res.status(403).json({ error: 'Só administradores' }));

  r.get('/meta', auth, ver, wrap((req) => ({
    types: Object.fromEntries(Object.entries(store.TYPES).map(([k, t]) => [k, { label: t.label, icon: t.icon, audience: t.audience, sla: t.sla }])),
    statuses: store.STATUSES, open_statuses: store.OPEN_STATUSES, priorities: store.PRIORITIES,
    supplier_statuses: store.SUPPLIER_STATUSES, supplier_categories: store.SUPPLIER_CATEGORIES,
    users: db.prepare('SELECT id, name FROM users WHERE active = 1 AND company_id = ? ORDER BY name').all(cid(req)),
    can_attend: can(actor(req), 'solicitacoes.atender'), can_approve: can(actor(req), 'fornecedores.aprovar'),
    settings: store.settings(),
  })));
  r.get('/summary', auth, ver, wrap((req) => store.summary(cid(req), req.user.id)));
  r.get('/requests', auth, ver, wrap((req) => ({ list: store.listRequests(cid(req), req.user.id, req.query), summary: store.summary(cid(req), req.user.id) })));
  r.get('/requests/:id', auth, ver, wrap((req) => store.requestDetail(cid(req), req.params.id)));
  r.put('/requests/:id', auth, atender, wrap((req) => store.updateRequest(cid(req), actor(req), req.params.id, req.body || {})));
  r.post('/requests/:id/messages', auth, atender, withFiles, wrap((req) => store.staffMessage(cid(req), actor(req), req.params.id, formBody(req.body), req.files || [])));
  r.post('/requests/:id/link-customer', auth, atender, perm('crm.editar'), wrap((req) => store.linkCustomer(cid(req), actor(req), req.params.id)));
  r.post('/requests/:id/new-key', auth, atender, wrap((req) => store.regenerateKey(cid(req), actor(req), req.params.id)));
  r.get('/files/:id', auth, ver, (req, res) => {
    try {
      const f = store.staffAttachment(cid(req), req.params.id);
      const inline = req.query.view === '1' && /^image\/(jpeg|png|webp)$|^application\/pdf$/.test(f.mime);
      res.set({ 'Content-Type': f.mime, 'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${encodeURIComponent(f.name)}"`, 'Cache-Control': 'private, no-store', 'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox" });
      res.send(f.buffer);
    } catch (err) { sendError(res, err); }
  });
  r.get('/suppliers', auth, ver, wrap((req) => ({ list: store.listSuppliers(cid(req), req.query) })));
  r.get('/suppliers/:id', auth, ver, wrap((req) => store.supplierDetail(cid(req), req.params.id)));
  r.put('/suppliers/:id', auth, atender, wrap((req) => store.updateSupplier(cid(req), actor(req), req.params.id, req.body || {}, { canApprove: can(actor(req), 'fornecedores.aprovar') })));
  r.put('/settings', auth, admin, wrap((req) => store.saveSettings(req.body || {})));
  return r;
}
