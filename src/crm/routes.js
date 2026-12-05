import express from 'express';
import { db } from '../db.js';
import { companyOf } from '../core/tenancy.js';
import { requirePerm } from '../core/permissions.js';
import * as crm from './customers.js';

// ---------------------------------------------------------------------------
// API do CRM. Todas as rotas exigem login e usam a empresa do usuário logado.
// Documentação: docs/API.md
// ---------------------------------------------------------------------------

export function crmRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('CRM:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const perm = (p) => (req, res, next) => { try { requirePerm(actor(req), p); next(); } catch (err) { res.status(403).json({ error: err.message, code: err.code }); } };
  const ver = perm('crm.ver'); const editar = perm('crm.editar');

  r.get('/meta', auth, ver, wrap(() => ({ stages: crm.STAGES, opp_stages: crm.OPP_STAGES })));
  r.get('/customers', auth, ver, wrap((req) => ({ list: crm.listCustomers(cid(req), { q: String(req.query.q || ''), stage: String(req.query.stage || ''), type: String(req.query.type || '') }) })));
  r.post('/customers', auth, editar, wrap((req) => crm.createCustomer(cid(req), actor(req), req.body || {})));
  r.get('/customers/:id', auth, ver, wrap((req) => crm.customerDetail(cid(req), req.params.id)));
  r.put('/customers/:id', auth, editar, wrap((req) => crm.updateCustomer(cid(req), actor(req), req.params.id, req.body || {})));
  r.post('/customers/:id/merge', auth, editar, wrap((req) => crm.mergeCustomers(cid(req), actor(req), req.params.id, req.body?.from_id)));
  r.post('/customers/:id/anonymize', auth, wrap((req) => crm.anonymizeCustomer(cid(req), actor(req), req.params.id, req.body?.reason)));
  r.post('/customers/:id/notes', auth, editar, wrap((req) => { crm.getCustomer(cid(req), req.params.id); crm.addNote(cid(req), actor(req), Number(req.params.id), req.body?.text); return { ok: true }; }));
  r.post('/customers/:id/drivers', auth, editar, wrap((req) => ({ id: crm.saveDriver(cid(req), Number(req.params.id), null, req.body || {}) })));
  r.put('/customers/:id/drivers/:did', auth, editar, wrap((req) => ({ id: crm.saveDriver(cid(req), Number(req.params.id), req.params.did, req.body || {}) })));

  // Cliente da conversa (acha ou cria, sem duplicar)
  r.post('/from-chat', auth, editar, wrap((req) => {
    const chat = db.prepare('SELECT * FROM chats WHERE id = ?').get(String(req.body?.chat_id || ''));
    if (!chat) throw Object.assign(new Error('Conversa não encontrada'), { code: 'NAO_ENCONTRADO' });
    return crm.customerForChat(cid(req), actor(req), chat);
  }));
  r.post('/import-chats', auth, wrap((req) => {
    if (req.user.role !== 'admin') throw Object.assign(new Error('Apenas administradores'), { status: 403 });
    return { created: crm.importFromChats(cid(req), actor(req)) };
  }));

  r.get('/pipeline', auth, ver, wrap((req) => ({ list: crm.pipeline(cid(req), { owner: req.query.mine ? req.user.id : null }), stages: crm.OPP_STAGES })));
  r.post('/opportunities', auth, editar, wrap((req) => ({ id: crm.saveOpportunity(cid(req), actor(req), null, req.body || {}) })));
  r.put('/opportunities/:id', auth, editar, wrap((req) => ({ id: crm.saveOpportunity(cid(req), actor(req), req.params.id, req.body || {}) })));

  r.get('/reminders', auth, ver, wrap((req) => ({ list: crm.myReminders(cid(req), req.user.id) })));
  r.post('/reminders', auth, editar, wrap((req) => ({ id: crm.addReminder(cid(req), actor(req), req.body || {}) })));
  r.post('/reminders/:id/done', auth, ver, wrap((req) => { crm.doneReminder(cid(req), req.user.id, req.params.id); return { ok: true }; }));
  return r;
}
