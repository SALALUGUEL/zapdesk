import express from 'express';
import multer from 'multer';
import { companyOf } from './core/tenancy.js';
import { denyRestricted } from './core/escopo.js';
import * as g from './fin-gestao.js';
import * as d from './fin-despesas.js';

// ---------------------------------------------------------------------------
// API da SAL FINANCE rodada 2 (/api/financas), migração 103. Documentação: docs/FIN-GESTAO.md
//  /cenarios…        fluxo de caixa com cenários (financeiro.ver; premissas: financeiro.editar)
//  /regras…          regras de conciliação e sugestões (financeiro.ver; criar/confirmar: financeiro.editar)
//  /rateio…          rateio de movimentação entre centros de custo (financeiro.ver; gravar: financeiro.editar)
//  /despesas…        adiantamentos e reembolsos (qualquer funcionário para si; aprovar: financeiro.aprovar_despesas;
//                    pagar/devolução: financeiro.editar)
//  /cartoes…         cartões corporativos (financeiro.ver/editar; o portador vê o próprio cartão e lança/anexa)
// As permissões são conferidas nas funções (src/fin-gestao.js e src/fin-despesas.js); o Lion nunca passa (só ator "user").
// ---------------------------------------------------------------------------

export function finGestaoRouter({ auth }) {
  const r = express.Router();
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const b = (req) => ({ ...(req.body || {}) });
  const q = (req) => ({ ...(req.query || {}) });
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Finanças:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const sendFile = (fn) => async (req, res) => {
    try {
      const f = await fn(req);
      res.set({ 'Content-Type': f.mime, 'Content-Disposition': `inline; filename="${encodeURIComponent(f.name)}"`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
      res.send(f.buffer);
    } catch (err) { res.status(err.status || 400).json({ error: err.message, code: err.code || null }); }
  };
  const todaEmpresa = denyRestricted(auth, 'Regras de conciliação e premissas são da empresa toda: funcionário restrito às suas unidades não altera');
  const json = (v) => { if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch { return v; } };

  r.get('/meta', auth, wrap((req) => g.meta(cid(req), actor(req))));

  // 1) cenários
  r.get('/cenarios', auth, wrap((req) => ({ list: g.scenariosFor(cid(req), actor(req)) })));
  r.put('/cenarios', auth, todaEmpresa, wrap((req) => ({ list: g.saveScenarios(cid(req), actor(req), b(req)) })));
  r.get('/cenarios/historico', auth, wrap((req) => g.suggestFromHistory(cid(req), actor(req))));
  r.get('/cenarios/fluxo', auth, wrap((req) => g.scenarioFlow(cid(req), actor(req), q(req))));
  r.post('/cenarios/simular', auth, wrap((req) => g.scenarioFlow(cid(req), actor(req), { ...q(req), ...b(req) })));

  // 2) regras de conciliação
  r.get('/regras', auth, wrap((req) => ({ list: g.listRules(cid(req), actor(req), { all: q(req).todas === '1' }) })));
  r.post('/regras', auth, todaEmpresa, wrap((req) => g.createRule(cid(req), actor(req), b(req))));
  r.put('/regras/:id', auth, todaEmpresa, wrap((req) => g.updateRule(cid(req), actor(req), req.params.id, b(req))));
  r.get('/regras/sugestoes', auth, wrap((req) => g.ruleSuggestionList(cid(req), actor(req), q(req))));
  r.post('/regras/aplicar/:lineId', auth, wrap((req) => g.applySuggestion(cid(req), actor(req), req.params.lineId, b(req))));
  r.post('/regras/aplicar-lote', auth, wrap((req) => g.applyBatch(cid(req), actor(req), b(req))));

  // 3) rateio
  r.get('/rateio', auth, wrap((req) => g.listForSplit(cid(req), actor(req), q(req))));
  r.get('/rateio/:id', auth, wrap((req) => g.getSplits(cid(req), actor(req), req.params.id)));
  r.put('/rateio/:id', auth, wrap((req) => g.setSplits(cid(req), actor(req), req.params.id, b(req))));
  r.post('/rateio/:id/remover', auth, wrap((req) => g.clearSplits(cid(req), actor(req), req.params.id, b(req))));

  // 4) adiantamentos e reembolsos
  r.get('/despesas/meta', auth, wrap((req) => d.meta(cid(req), actor(req))));
  r.get('/despesas/resumo', auth, wrap((req) => d.summary(cid(req), actor(req))));
  r.get('/despesas', auth, wrap((req) => d.listRequests(cid(req), actor(req), q(req))));
  r.get('/despesas/aprovar', auth, wrap((req) => ({ list: d.approvalQueue(cid(req), actor(req)) })));
  r.post('/despesas', auth, wrap((req) => d.createRequest(cid(req), actor(req), b(req))));
  r.get('/despesas/:id', auth, wrap((req) => d.getRequest(cid(req), actor(req), req.params.id)));
  r.put('/despesas/:id', auth, wrap((req) => d.updateRequest(cid(req), actor(req), req.params.id, b(req))));
  r.post('/despesas/:id/itens', auth, upload.single('file'), wrap((req) => d.addItem(cid(req), actor(req), req.params.id, b(req), req.file)));
  r.post('/despesas/:id/itens/:item/remover', auth, wrap((req) => d.removeItem(cid(req), actor(req), req.params.id, req.params.item)));
  r.get('/despesas/:id/itens/:item/comprovante', auth, sendFile((req) => d.itemFile(cid(req), actor(req), req.params.id, req.params.item)));
  r.post('/despesas/:id/enviar', auth, wrap((req) => d.submit(cid(req), actor(req), req.params.id)));
  r.post('/despesas/:id/cancelar', auth, wrap((req) => d.cancelRequest(cid(req), actor(req), req.params.id, b(req))));
  r.post('/despesas/:id/aprovar', auth, wrap((req) => d.approve(cid(req), actor(req), req.params.id, b(req))));
  r.post('/despesas/:id/reprovar', auth, wrap((req) => d.reject(cid(req), actor(req), req.params.id, b(req))));
  r.post('/despesas/:id/pagar', auth, wrap((req) => d.pay(cid(req), actor(req), req.params.id, b(req))));
  r.post('/despesas/:id/devolucao', auth, wrap((req) => d.registerReturn(cid(req), actor(req), req.params.id, b(req))));

  // 5) cartões corporativos
  r.get('/cartoes', auth, wrap((req) => d.listCards(cid(req), actor(req), { all: q(req).todos === '1' })));
  r.post('/cartoes', auth, wrap((req) => d.createCard(cid(req), actor(req), b(req))));
  r.put('/cartoes/:id', auth, wrap((req) => d.updateCard(cid(req), actor(req), req.params.id, b(req))));
  r.get('/cartoes/:id/faturas', auth, wrap((req) => d.listInvoices(cid(req), actor(req), req.params.id)));
  r.post('/cartoes/:id/despesas', auth, upload.single('file'), wrap((req) => d.addExpense(cid(req), actor(req), req.params.id, b(req), req.file)));
  r.post('/cartoes/:id/importar', auth, upload.single('file'), wrap((req) => {
    if (!req.file) throw Object.assign(new Error('Envie a fatura (OFX, CSV ou XLSX)'), { status: 400, code: 'SEM_ARQUIVO' });
    const x = b(req);
    return d.importExpenses(cid(req), actor(req), req.params.id, req.file.buffer, { fileName: req.file.originalname, sinal: x.sinal === 'positivo' ? 'positivo' : 'negativo', dryRun: json(x.dry_run) === true || x.dry_run === '1' });
  }));
  r.get('/faturas/:id', auth, wrap((req) => d.invoiceDetail(cid(req), actor(req), req.params.id)));
  r.post('/faturas/:id/fechar', auth, wrap((req) => d.closeInvoice(cid(req), actor(req), req.params.id, b(req))));
  r.post('/faturas/:id/reabrir', auth, wrap((req) => d.reopenInvoice(cid(req), actor(req), req.params.id, b(req))));
  r.put('/cartoes/despesas/:id', auth, upload.single('file'), wrap((req) => d.updateExpense(cid(req), actor(req), req.params.id, b(req), req.file)));
  r.post('/cartoes/despesas/:id/conferir', auth, wrap((req) => d.checkExpense(cid(req), actor(req), req.params.id, b(req))));
  r.post('/cartoes/despesas/:id/remover', auth, wrap((req) => d.removeExpense(cid(req), actor(req), req.params.id, b(req))));
  r.get('/cartoes/despesas/:id/comprovante', auth, sendFile((req) => d.expenseFile(cid(req), actor(req), req.params.id)));
  return r;
}
