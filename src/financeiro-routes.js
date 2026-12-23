import express from 'express';
import multer from 'multer';
import { companyOf, audit } from './core/tenancy.js';
import { requirePerm, can } from './core/permissions.js';
import * as s from './financeiro.js';
import { payEntry } from './caixa.js';
import * as rot from './fin-rotinas.js'; // 114: baixa parcial e recorrentes
import * as rj from './fin-reajuste.js'; // 125: reajuste de recorrentes por índice (opção desligada por padrão)
import { scopeOf, denyRestricted, selectableUnits } from './core/escopo.js'; // 072: restrito às suas unidades
import { exportarLancamentos } from './financeiro-exportar-214.js'; // 214 (P-209e): exportação completa da lista

// ---------------------------------------------------------------------------
// API do financeiro (/api/financeiro). Documentação: docs/FINANCEIRO.md
// Funcionário restrito às suas unidades (072): lista, resumo e lançamentos só das suas unidades; lançamento de
// fora responde 404; não importa planilha (ela traz a empresa inteira).
// ---------------------------------------------------------------------------

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1 } });

export function financeiroRouter({ auth, sender = null }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Financeiro:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const perm = (p) => (req, res, next) => { try { requirePerm(actor(req), p); next(); } catch (err) { res.status(403).json({ error: err.message, code: err.code }); } };
  const ver = perm('financeiro.ver');
  const editar = perm('financeiro.editar');
  const scope = (req) => scopeOf(actor(req), cid(req));
  // lançamento fora das unidades do restrito: 404 (não revela que existe)
  const inScope = (req, res, next) => {
    const sc = scope(req);
    if (!sc) return next();
    let e;
    try { e = s.getEntry(cid(req), req.params.id); } catch { return next(); }
    if (!s.entryInScope(cid(req), sc, e)) return res.status(404).json({ error: 'Lançamento não encontrado', code: 'NAO_ENCONTRADO' });
    return next();
  };

  r.get('/meta', auth, ver, wrap((req) => ({ ...s.META(), can_edit: can(actor(req), 'financeiro.editar'), units: selectableUnits(cid(req), actor(req)), restricted: !!scope(req) })));
  r.get('/resumo', auth, ver, wrap((req) => s.summary(cid(req), { scope: scope(req) })));
  r.get('/busca', auth, ver, wrap((req) => s.lookup(cid(req), String(req.query.audience || 'cliente'), String(req.query.doc || ''))));
  // 214 (P-209e): além da lista (até 1.000), o total do filtro e o aviso de corte; a exportação leva todos
  const filtroLista = (req) => ({ status: String(req.query.status ?? 'aberto'), audience: String(req.query.audience || ''), q: String(req.query.q || ''), doc: String(req.query.doc || '') });
  r.get('/lancamentos', auth, ver, wrap((req) => s.listEntriesInfo(cid(req), filtroLista(req), { scope: scope(req) })));
  r.get('/lancamentos-exportar', auth, ver, (req, res) => {
    try {
      const x = exportarLancamentos(cid(req), actor(req), filtroLista(req), String(req.query.formato || 'csv'), { scope: scope(req) });
      res.set({ 'Content-Type': x.mime, 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename="${x.filename}"` }).send(x.content);
    } catch (err) { res.status(err.name === 'PermissionError' ? 403 : (err.status || 400)).json({ error: err.message, code: err.code || null }); }
  });
  // 212: CSV completo (mantido ao lado da exportação da 214, que também gera Excel e registra na auditoria)
  const filtroLanc = (req) => ({ status: String(req.query.status ?? 'aberto'), audience: String(req.query.audience || ''), q: String(req.query.q || ''), doc: String(req.query.doc || '') });
  r.get('/lancamentos.csv', auth, ver, (req, res) => {
    try {
      const f = filtroLanc(req);
      const csv = s.entriesCsv(cid(req), f, { scope: scope(req) });
      // 215 (P-212d): a exportação completa fica registrada na auditoria, com a mesma ação e os mesmos campos da rota irmã da 214
      audit(cid(req), { type: 'user', id: req.user.id }, 'financeiro.lancamentos_exportados', 'fin_entry', null, {
        formato: 'csv', linhas: s.entriesPage(cid(req), f, { scope: scope(req), limit: 1 }).total, situacao: f.status || 'todas', tipo: f.audience || 'todos', com_busca: !!f.q.trim(),
      });
      res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="financeiro-lancamentos.csv"', 'Cache-Control': 'private, no-store' });
      res.send(csv);
    } catch (err) { res.status(err.status || 400).json({ error: err.message }); }
  });
  r.post('/lancamentos', auth, editar, upload.single('file'), wrap((req) => {
    const b = { ...(req.body || {}) };
    if (scope(req) && b.unit_id === undefined) b.unit_id = ''; // restrito: a unidade é conferida (com uma só, ela é usada)
    return s.createEntry(cid(req), actor(req), b, req.file || null);
  }));
  r.put('/lancamentos/:id', auth, editar, inScope, upload.single('file'), wrap((req) => {
    const b = req.body || {};
    // Baixa escolhendo a conta (Contas e caixa): baixa + movimentação na mesma transação. Sem conta, segue como antes.
    if (b.status === 'pago' && b.account_id && !req.file) return payEntry(cid(req), actor(req), req.params.id, b).entry;
    return s.updateEntry(cid(req), actor(req), req.params.id, b, req.file || null);
  }));
  // 114: baixa parcial (saldo vira cobrança nova) e lançamentos recorrentes (contas fixas e mensalidades)
  r.post('/lancamentos/:id/parcial', auth, editar, inScope, wrap((req) => rot.partialPay(cid(req), actor(req), req.params.id, req.body || {})));
  r.get('/recorrentes', auth, ver, wrap((req) => rot.listRecurring(cid(req), actor(req), { all: String(req.query.all || '') })));
  r.post('/recorrentes', auth, editar, wrap((req) => rot.createRecurring(cid(req), actor(req), req.body || {})));
  r.post('/recorrentes/gerar', auth, editar, wrap((req) => rot.generateRecurring(cid(req), actor(req), req.body || {})));
  r.put('/recorrentes/:id', auth, editar, wrap((req) => rot.updateRecurring(cid(req), actor(req), req.params.id, req.body || {})));
  // 125: reajuste por índice (percentual informado por pessoa; aplica só com aprovação de financeiro.reajustar)
  r.get('/reajustes', auth, ver, wrap((req) => rj.overview(cid(req), actor(req))));
  r.put('/reajustes/opcao', auth, wrap((req) => rj.setOption(cid(req), actor(req), req.body?.on)));
  r.put('/recorrentes/:id/indice', auth, editar, wrap((req) => rj.setIndex(cid(req), actor(req), req.params.id, req.body || {})));
  r.post('/reajustes', auth, editar, wrap((req) => rj.propose(cid(req), actor(req), req.body || {})));
  r.post('/reajustes/:id/aprovar', auth, wrap((req) => rj.approve(cid(req), actor(req), req.params.id, req.body || {})));
  r.post('/reajustes/:id/recusar', auth, wrap((req) => rj.reject(cid(req), actor(req), req.params.id, req.body || {})));
  r.post('/reajustes/:id/cancelar', auth, editar, wrap((req) => rj.cancel(cid(req), actor(req), req.params.id, req.body || {})));
  r.post('/lancamentos/:id/avisar', auth, editar, inScope, wrap((req) => s.notifyEntry(cid(req), actor(req), req.params.id, sender, req.body || {})));
  r.get('/lancamentos/:id/arquivo', auth, ver, inScope, (req, res) => {
    try {
      const f = s.entryFile(cid(req), req.params.id);
      res.set({ 'Content-Type': f.mime, 'Content-Disposition': `${req.query.view === '1' ? 'inline' : 'attachment'}; filename="${encodeURIComponent(f.name)}"`, 'Cache-Control': 'private, no-store', 'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox" });
      res.send(f.buffer);
    } catch (err) { res.status(err.status || 400).json({ error: err.message }); }
  });
  r.post('/importar', auth, editar, denyRestricted(auth, 'Funcionário restrito às suas unidades não importa planilhas (elas trazem lançamentos de todas as unidades)'), upload.single('file'), wrap((req) => {
    if (!req.file) throw Object.assign(new Error('Envie a planilha (.xlsx)'), { code: 'SEM_ARQUIVO' });
    const b = req.body || {};
    return s.importEntries(cid(req), actor(req), req.file.buffer, { audience: b.audience, dryRun: b.dry_run === '1' || b.dry_run === 'true' });
  }));
  return r;
}
