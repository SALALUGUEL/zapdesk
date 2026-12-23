import express from 'express';
import { companyOf } from '../core/tenancy.js';
import * as store from './store.js';
import { startFlow, stepFlow, NODE_TYPES, SAVE_FIELDS, CHECKS } from './engine.js';
import { fraseLigue } from '../core/dados-empresa-214.js'; // 214 (P-211c)

// API do LION FLOW (só administradores). Documentação: docs/API.md
export function flowRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const ch = (req) => String(req.params.channel || 'whatsapp');
  const wrap = (fn) => async (req, res) => {
    if (req.user?.role !== 'admin') return res.status(403).json({ error: 'Apenas administradores', code: 'SEM_PERMISSAO' });
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('LION FLOW:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  r.get('/meta', auth, wrap(() => ({ types: NODE_TYPES, save_fields: SAVE_FIELDS, checks: CHECKS, channels: store.CHANNELS })));
  r.get('/:channel', auth, wrap((req) => ({ ...store.getFlow(cid(req), ch(req)), stats: store.stats(cid(req), ch(req)) })));
  r.put('/:channel/draft', auth, wrap((req) => store.saveDraft(cid(req), actor(req), ch(req), req.body?.flow)));
  r.post('/:channel/publish', auth, wrap((req) => store.publish(cid(req), actor(req), ch(req), req.body?.note)));
  r.post('/:channel/unpublish', auth, wrap((req) => store.unpublish(cid(req), actor(req), ch(req))));
  r.get('/:channel/versions', auth, wrap((req) => ({ list: store.listVersions(cid(req), ch(req)) })));
  r.post('/:channel/versions/:id/restore', auth, wrap((req) => store.restoreVersion(cid(req), actor(req), ch(req), req.params.id)));
  r.get('/:channel/template/:name', auth, wrap((req) => {
    if (req.params.name === 'atual') return { flow: store.templateCurrentMenu(), missing: [] };
    if (req.params.name === 'lion') return store.templateLionMenu();
    throw Object.assign(new Error('Modelo desconhecido'), { code: 'NAO_ENCONTRADO' });
  }));
  // Conferência ao vivo do editor (não salva nada)
  r.post('/:channel/validate', auth, wrap((req) => store.validateDraft(req.body?.flow)));
  // Simulador: roda o MESMO motor do WhatsApp com o fluxo do editor (sem enviar nada)
  r.post('/:channel/simulate', auth, wrap((req) => {
    const b = req.body || {};
    // 210: sem o fluxo (ou com algo que não é um fluxo) a resposta era o erro de programação cru ("Cannot read properties of undefined")
    if (!b.flow || typeof b.flow !== 'object' || Array.isArray(b.flow) || !b.flow.nodes || typeof b.flow.nodes !== 'object') throw Object.assign(new Error('Envie o fluxo para simular.'), { code: 'FLUXO_OBRIGATORIO' });
    const ctx = { isOpen: b.ctx?.isOpen !== false, isLunch: !!b.ctx?.isLunch, ligue: fraseLigue(1) }; // 214: mesma frase do robô de verdade
    const out = b.state ? stepFlow(b.flow, b.state, b.input, ctx) : startFlow(b.flow, ctx);
    return out;
  }));
  return r;
}
