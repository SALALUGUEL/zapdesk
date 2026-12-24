import express from 'express';
import { comLista, tetoDe } from '../core/lista-teto.js'; // 221 (P-219a)
import multer from 'multer';
import { companyOf } from '../core/tenancy.js';
import { requirePerm, can } from '../core/permissions.js';
import * as s from './store.js';
import * as t from './tender.js';
import * as pncp from './pncp.js';
import * as rv from './reserva.js'; // 146: gerar pedido de reserva a partir do contrato público

// ---------------------------------------------------------------------------
// API de licitações e contratos públicos (/api/licitacoes). Documentação: docs/LICITACOES.md
// ---------------------------------------------------------------------------

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1 } });

export function licitacoesRouter({ auth, fetchImpl = null }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Licitações:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const perm = (p) => (req, res, next) => { try { requirePerm(actor(req), p); next(); } catch (err) { res.status(403).json({ error: err.message, code: err.code }); } };
  const ver = perm('licitacoes.ver');
  const editar = perm('licitacoes.editar');

  r.get('/meta', auth, ver, wrap((req) => ({ ...s.META(cid(req)), can_edit: can(actor(req), 'licitacoes.editar') })));
  r.get('/resumo', auth, ver, wrap((req) => s.summary(cid(req))));
  r.get('/pendencias', auth, ver, wrap((req) => ({ list: s.pendencias(cid(req)) })));

  // 143: órgão = cliente PJ do CRM — busca no cadastro central (só quem edita licitações; só PJ ativos da empresa)
  r.get('/orgaos', auth, editar, wrap((req) => ({ list: s.searchOrgaos(cid(req), String(req.query.q || ''), actor(req)) })));
  r.get('/por-cliente/:id', auth, ver, wrap((req) => s.byCustomer(cid(req), req.params.id, actor(req)))); // 143: bloco na ficha do cliente PJ
  r.get('/licitacoes', auth, ver, wrap((req) => comLista(s.listBids(cid(req), { q: String(req.query.q || ''), status: String(req.query.status ?? 'abertas') }))));
  r.post('/licitacoes', auth, editar, wrap((req) => s.createBid(cid(req), actor(req), req.body || {})));
  r.get('/licitacoes/:id', auth, ver, wrap((req) => s.getBid(cid(req), req.params.id)));
  r.put('/licitacoes/:id', auth, editar, wrap((req) => s.updateBid(cid(req), actor(req), req.params.id, req.body || {})));

  r.get('/contratos', auth, ver, wrap((req) => comLista(s.listContracts(cid(req), { q: String(req.query.q || ''), status: String(req.query.status ?? 'vigente') }))));
  r.post('/contratos', auth, editar, wrap((req) => s.createContract(cid(req), actor(req), req.body || {})));
  r.get('/contratos/:id', auth, ver, wrap((req) => s.getContract(cid(req), req.params.id)));
  r.put('/contratos/:id', auth, editar, wrap((req) => s.updateContract(cid(req), actor(req), req.params.id, req.body || {})));
  // 146: pedido de reserva (Aguardando análise) a partir do contrato vigente; licitacoes.editar + reservas.criar, só pessoas
  r.get('/contratos/:id/reserva', auth, editar, wrap((req) => rv.reservationOptions(cid(req), actor(req), req.params.id)));
  r.post('/contratos/:id/reserva', auth, editar, wrap((req) => rv.generateReservation(cid(req), actor(req), req.params.id, req.body || {})));
  r.post('/contratos/:id/eventos', auth, editar, wrap((req) => s.addEvent(cid(req), actor(req), req.params.id, req.body || {})));
  r.post('/contratos/:id/notas', auth, editar, wrap((req) => s.addInvoice(cid(req), actor(req), req.params.id, req.body || {})));
  r.put('/notas/:id', auth, editar, wrap((req) => s.updateInvoice(cid(req), actor(req), req.params.id, req.body || {})));

  r.get('/certidoes', auth, ver, wrap((req) => ({ list: s.listCertificates(cid(req)) })));
  r.post('/certidoes', auth, editar, upload.single('file'), wrap((req) => s.saveCertificate(cid(req), actor(req), null, req.body || {}, req.file || null)));
  r.put('/certidoes/:id', auth, editar, upload.single('file'), wrap((req) => s.saveCertificate(cid(req), actor(req), req.params.id, req.body || {}, req.file || null)));
  r.get('/certidoes/:id/arquivo', auth, ver, (req, res) => {
    try {
      const f = s.certificateFile(cid(req), req.params.id);
      res.set({ 'Content-Type': f.mime, 'Content-Disposition': `${req.query.view === '1' ? 'inline' : 'attachment'}; filename="${encodeURIComponent(f.name)}"`, 'Cache-Control': 'private, no-store', 'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox" });
      res.send(f.buffer);
    } catch (err) { res.status(err.status || 400).json({ error: err.message }); }
  });

  // ---- SAL TENDER (095): agenda, prazos sugeridos, habilitação, composição de preço, empenhos, medições, PNCP
  r.get('/calendario', auth, ver, wrap((req) => t.calendar(cid(req), { from: req.query.de || null, to: req.query.ate || null, dias: req.query.dias })));
  r.get('/calendario.ics', auth, ver, (req, res) => {
    try {
      res.set({ 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'attachment; filename="licitacoes.ics"', 'Cache-Control': 'private, no-store' });
      res.send(t.calendarIcs(cid(req), { dias: req.query.dias || 180 }));
    } catch (err) { res.status(err.status || 400).json({ error: err.message }); }
  });
  r.get('/licitacoes/:id/prazos-sugeridos', auth, ver, wrap((req) => t.suggestDeadlines(cid(req), req.params.id, { interposicao: req.query.interposicao || null })));

  r.get('/licitacoes/:id/habilitacao', auth, ver, wrap((req) => t.checklist(cid(req), req.params.id)));
  r.post('/licitacoes/:id/habilitacao', auth, editar, wrap((req) => t.addRequirement(cid(req), actor(req), req.params.id, req.body || {})));
  r.post('/licitacoes/:id/habilitacao/padrao', auth, editar, wrap((req) => t.addDefaultChecklist(cid(req), actor(req), req.params.id)));
  r.put('/habilitacao/:id', auth, editar, wrap((req) => t.updateRequirement(cid(req), actor(req), req.params.id, req.body || {})));
  r.delete('/habilitacao/:id', auth, editar, wrap((req) => t.removeRequirement(cid(req), actor(req), req.params.id)));

  r.get('/licitacoes/:id/composicao', auth, ver, wrap((req) => t.composition(cid(req), req.params.id)));
  r.post('/licitacoes/:id/composicao', auth, editar, wrap((req) => t.addCost(cid(req), actor(req), req.params.id, req.body || {})));
  r.post('/licitacoes/:id/composicao/aplicar', auth, editar, wrap((req) => t.applyComposition(cid(req), actor(req), req.params.id)));
  r.put('/composicao/:id', auth, editar, wrap((req) => t.updateCost(cid(req), actor(req), req.params.id, req.body || {})));
  r.delete('/composicao/:id', auth, editar, wrap((req) => t.removeCost(cid(req), actor(req), req.params.id)));

  r.post('/contratos/:id/empenhos', auth, editar, wrap((req) => t.addCommitment(cid(req), actor(req), req.params.id, req.body || {})));
  r.put('/empenhos/:id', auth, editar, wrap((req) => t.updateCommitment(cid(req), actor(req), req.params.id, req.body || {})));
  r.post('/contratos/:id/medicoes', auth, editar, wrap((req) => t.addMeasurement(cid(req), actor(req), req.params.id, req.body || {})));
  r.put('/medicoes/:id', auth, editar, wrap((req) => t.updateMeasurement(cid(req), actor(req), req.params.id, req.body || {})));
  r.post('/medicoes/:id/nota', auth, editar, wrap((req) => t.invoiceFromMeasurement(cid(req), actor(req), req.params.id, req.body || {})));

  const f = () => fetchImpl || globalThis.fetch;
  r.get('/pncp/buscar', auth, ver, wrap((req) => pncp.search(cid(req), { uf: req.query.uf, q: req.query.q, dias: req.query.dias }, f())));
  r.post('/pncp/importar', auth, editar, wrap((req) => pncp.importOne(cid(req), actor(req), (req.body || {}).pncp_id, f())));
  return r;
}
