// API do SAL RENT (/api/rent): mapa de disponibilidade, bloqueios, regras de devolução,
// prorrogação, fechamento da locação e lista de espera. Documentação: docs/LOCACOES.md.
import express from 'express';
import { companyOf } from '../core/tenancy.js';
import { requirePerm, can } from '../core/permissions.js';
import * as L from './locacoes.js';
import * as F from './fechamento.js';

export function rentRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const b = (req) => req.body || {};
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Locações:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null, availability: err.availability, missing: err.missing });
    }
  };
  const perm = (p) => (req, res, next) => { try { requirePerm(actor(req), p); next(); } catch (err) { res.status(403).json({ error: err.message, code: err.code }); } };
  const ver = perm('reservas.ver');

  r.get('/meta', auth, ver, wrap((req) => {
    const a = actor(req);
    return {
      perms: { gerenciar: can(a, 'locacoes.gerenciar'), fechar: can(a, 'locacoes.fechar'), aprovar: can(a, 'reservas.aprovar'), criar: can(a, 'reservas.criar'),
        regras: can(a, 'precos.gerenciar'), contratos: can(a, 'contratos.emitir'), financeiro: can(a, 'financeiro.editar') },
      ext_status: L.EXT_STATUS, wait_status: L.WAIT_STATUS, rule_fields: L.RULE_FIELDS,
      categories: L.listRules(cid(req)).categories.map((c) => ({ id: c.id, name: c.name })),
    };
  }));
  r.get('/disponibilidade', auth, ver, wrap((req) => L.availabilityMap(cid(req), { from: req.query.from, days: req.query.days })));

  r.get('/regras', auth, ver, wrap((req) => L.listRules(cid(req))));
  r.put('/regras/:categoryId', auth, wrap((req) => L.saveRule(cid(req), actor(req), req.params.categoryId, b(req))));

  r.get('/bloqueios', auth, ver, wrap((req) => ({ list: L.listBlocks(cid(req), { all: req.query.all === '1' }) })));
  r.post('/bloqueios', auth, wrap((req) => L.createBlock(cid(req), actor(req), b(req))));
  r.post('/bloqueios/:id/remover', auth, wrap((req) => L.removeBlock(cid(req), actor(req), req.params.id, b(req).reason)));

  r.get('/prorrogacoes', auth, ver, wrap((req) => ({ list: L.listExtensions(cid(req), { status: String(req.query.status || '') }) })));
  r.get('/reservas/:id/prorrogacoes', auth, ver, wrap((req) => ({ list: L.listExtensions(cid(req), { reservationId: Number(req.params.id) }) })));
  r.post('/reservas/:id/prorrogacoes/simular', auth, wrap((req) => L.requestExtension(cid(req), actor(req), req.params.id, b(req), { simulate: true })));
  r.post('/reservas/:id/prorrogacoes', auth, wrap((req) => L.requestExtension(cid(req), actor(req), req.params.id, b(req))));
  r.post('/prorrogacoes/:id/decidir', auth, wrap((req) => L.decideExtension(cid(req), actor(req), req.params.id, b(req))));
  r.post('/prorrogacoes/:id/cancelar', auth, wrap((req) => L.cancelExtension(cid(req), actor(req), req.params.id, b(req).reason)));

  r.get('/fechamentos', auth, ver, wrap((req) => ({ list: F.listClosings(cid(req), { status: String(req.query.status || '') }), a_fechar: F.toClose(cid(req)) })));
  r.get('/fechamentos/:id', auth, ver, wrap((req) => F.closingDetail(cid(req), req.params.id)));
  r.post('/fechamentos/:id/cancelar', auth, wrap((req) => F.cancelClosing(cid(req), actor(req), req.params.id, b(req).reason)));
  r.post('/reservas/:id/fechamento/simular', auth, ver, wrap((req) => F.previewClosing(cid(req), req.params.id, b(req))));
  r.post('/reservas/:id/fechamento', auth, wrap((req) => F.confirmClosing(cid(req), actor(req), req.params.id, b(req))));

  r.get('/espera', auth, ver, wrap((req) => ({ list: L.listWaitlist(cid(req), { status: String(req.query.status ?? 'abertos') }) })));
  r.post('/espera', auth, wrap((req) => L.addWaitlist(cid(req), actor(req), b(req))));
  r.post('/espera/:id/situacao', auth, wrap((req) => L.setWaitStatus(cid(req), actor(req), req.params.id, b(req).status, b(req).notes)));
  r.post('/espera/:id/converter', auth, wrap((req) => L.convertWaitlist(cid(req), actor(req), req.params.id, b(req))));
  return r;
}
