import express from 'express';
import { comLista, tetoDe } from './core/lista-teto.js'; // 221 (P-219a)
import { companyOf } from './core/tenancy.js';
import { requirePerm, can } from './core/permissions.js';
import { scopeOf, denyRestricted } from './core/escopo.js';
import * as c from './cobranca.js';

// ---------------------------------------------------------------------------
// API da cobrança (/api/cobranca): encargos, acordos, régua e aging. Documentação: docs/COBRANCA.md
// Permissões: financeiro.ver (ver), financeiro.editar (propor acordo, pausar a régua de uma cobrança),
// financeiro.negociar (aprovar/cancelar/quebrar acordo, configurar encargos e régua). Todas HUMAN_ONLY.
// Funcionário restrito às suas unidades: só o aging (das unidades dele); acordos e régua são da empresa toda (403).
// ---------------------------------------------------------------------------

export function cobrancaRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Cobrança:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const perm = (p) => (req, res, next) => { try { requirePerm(actor(req), p); next(); } catch (err) { res.status(403).json({ error: err.message, code: err.code }); } };
  const ver = perm('financeiro.ver');
  const editar = perm('financeiro.editar');
  const negociar = perm('financeiro.negociar');
  const todaEmpresa = denyRestricted(auth, 'Acordos e régua de cobrança são da empresa toda: funcionário restrito às suas unidades não usa');
  const admin = (req, res, next) => (req.user?.role === 'admin' ? next() : res.status(403).json({ error: 'Apenas administradores', code: 'SEM_PERMISSAO' }));

  r.get('/meta', auth, ver, wrap((req) => ({
    can_edit: can(actor(req), 'financeiro.editar'), can_negotiate: can(actor(req), 'financeiro.negociar'), is_admin: req.user.role === 'admin',
    restricted: !!scopeOf(actor(req), cid(req)), agreement_status: c.AGR_STATUS, channels: c.CHANNELS, vars: c.VARS,
  })));

  // aging
  r.get('/aging', auth, ver, wrap((req) => c.aging(cid(req), { audience: String(req.query.audience || 'cliente'), ref: String(req.query.ref || ''), scope: scopeOf(actor(req), cid(req)) })));
  r.get('/aging.csv', auth, ver, (req, res) => {
    try {
      const d = c.aging(cid(req), { audience: String(req.query.audience || 'cliente'), ref: String(req.query.ref || ''), scope: scopeOf(actor(req), cid(req)) });
      res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="aging-${d.audience}-${d.ref}.csv"`, 'Cache-Control': 'private, no-store' });
      res.send(c.agingCsv(d));
    } catch (err) { res.status(err.status || 400).json({ error: err.message }); }
  });

  // encargos por atraso
  r.get('/encargos', auth, ver, wrap((req) => c.lateRules(cid(req))));
  r.put('/encargos', auth, todaEmpresa, negociar, wrap((req) => c.saveLateRules(cid(req), actor(req), req.body || {})));

  // acordos
  r.get('/acordos', auth, todaEmpresa, ver, wrap((req) => comLista(c.listAgreements(cid(req), { status: String(req.query.status || ''), doc: String(req.query.doc || '') }))));
  r.post('/acordos/simular', auth, todaEmpresa, editar, wrap((req) => c.simulate(cid(req), req.body || {})));
  r.post('/acordos', auth, todaEmpresa, editar, wrap((req) => c.proposeAgreement(cid(req), actor(req), req.body || {})));
  r.get('/acordos/:id', auth, todaEmpresa, ver, wrap((req) => { const a = c.getAgreement(cid(req), req.params.id); return { ...a, termo: c.agreementText(a) }; }));
  r.post('/acordos/:id/aprovar', auth, todaEmpresa, negociar, wrap((req) => c.approveAgreement(cid(req), actor(req), req.params.id)));
  r.post('/acordos/:id/cancelar', auth, todaEmpresa, editar, wrap((req) => {
    const a = c.getAgreement(cid(req), req.params.id);
    // proposta: quem propôs ou quem negocia; acordo aprovado: só quem negocia
    if (!(can(actor(req), 'financeiro.negociar') || (a.status === 'proposta' && a.created_by === req.user.id))) throw Object.assign(new Error('Só quem pode negociar cancela este acordo'), { status: 403, code: 'SEM_PERMISSAO' });
    return c.cancelAgreement(cid(req), actor(req), req.params.id, req.body?.reason);
  }));
  // 125 (P-53): cobrança com fatura emitida que entra em acordo — avisar (padrão) | bloquear | cancelar
  r.get('/acordo-fatura', auth, ver, wrap((req) => ({ ...c.acordoFaturaConfig(cid(req)), can_change: can(actor(req), 'financeiro.negociar') })));
  r.put('/acordo-fatura', auth, todaEmpresa, negociar, wrap((req) => c.setAcordoFaturaModo(cid(req), actor(req), req.body?.modo)));
  r.post('/acordos/:id/quebrar', auth, todaEmpresa, negociar, wrap((req) => c.breakAgreement(cid(req), actor(req), req.params.id, req.body?.reason)));

  // régua
  r.get('/regua', auth, todaEmpresa, ver, wrap((req) => c.dunningConfig(cid(req))));
  r.put('/regua', auth, todaEmpresa, negociar, wrap((req) => c.saveDunningConfig(cid(req), actor(req), req.body || {})));
  r.post('/regua/etapas', auth, todaEmpresa, negociar, wrap((req) => c.createStep(cid(req), actor(req), req.body || {})));
  r.post('/regua/sugerida', auth, todaEmpresa, negociar, wrap((req) => c.createSuggested(cid(req), actor(req))));
  r.put('/regua/etapas/:id', auth, todaEmpresa, negociar, wrap((req) => c.updateStep(cid(req), actor(req), req.params.id, req.body || {})));
  r.get('/regua/previa', auth, todaEmpresa, ver, wrap((req) => ({ list: c.dueSteps(cid(req)).map((p) => ({ entry_id: p.entry.id, name: p.entry.name, description: p.entry.description, due_date: p.entry.due_date, offset_days: p.step.offset_days, channel: p.step.channel, body: p.body })) })));
  r.get('/regua/historico', auth, todaEmpresa, ver, wrap((req) => ({ list: c.history(cid(req), { entry_id: req.query.entry_id || null }) })));
  r.put('/lancamentos/:id/pausa', auth, todaEmpresa, editar, wrap((req) => c.setPaused(cid(req), actor(req), req.params.id, !!req.body?.paused)));

  // quem pode negociar (administrador libera aqui mesmo)
  r.get('/negociadores', auth, admin, wrap((req) => ({ list: c.negotiators(cid(req)) })));
  r.put('/negociadores/:id', auth, admin, wrap((req) => ({ list: c.setNegotiator(cid(req), actor(req), req.params.id, !!req.body?.on) })));
  return r;
}
