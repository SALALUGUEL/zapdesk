// Rotas do Contrato Master Fleet/CaaS (frente 167), montadas em /api/fleet-master (src/server.js).
// Tudo exige sessão de pessoa (auth) e as permissões fleet.* verificadas em src/fleet-master/store.js.
import express from 'express';
import multer from 'multer';
import { companyOf } from '../core/tenancy.js';
import * as S from './store.js';
import { comLista } from '../core/lista-teto.js'; // 219 (P-215a)
import { masterLinkOfInvoice } from './substituicao-175.js'; // 175: fatura substituída herda o vínculo

export function fleetMasterRouter({ auth }) {
  S.loadFrota().catch((err) => console.error('Fleet master: módulo de frota indisponível', err));
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const b = (req) => req.body || {};
  const q = (req) => req.query || {};
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Fleet master:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const fail = (res, err) => res.status(err.status || 400).json({ error: err.message, code: err.code || null });
  const html = (fn) => (req, res) => {
    try { res.set('Cache-Control', 'private, no-store'); res.type('html').send(fn(req)); } catch (err) { fail(res, err); }
  };
  const csv = (name, fn) => (req, res) => {
    try { res.setHeader('Content-Type', 'text/csv; charset=utf-8'); res.setHeader('Content-Disposition', `attachment; filename="${name}"`); res.send(fn(req)); } catch (err) { fail(res, err); }
  };
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1 } });
  const up = (req, res, next) => upload.single('file')(req, res, (err) => (err ? res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'O arquivo passa de 10 MB' : 'Falha no envio do arquivo', code: 'UPLOAD' }) : next()));

  r.get('/meta', auth, wrap((req) => S.meta(cid(req), actor(req))));
  r.put('/config', auth, wrap((req) => S.setConfig(cid(req), actor(req), b(req))));
  // inadimplência (decisão do dono, 21/12/2026): bloqueado para novo contrato/ciclo; só o administrador desbloqueia
  r.get('/bloqueio', auth, wrap((req) => S.blockView(cid(req), actor(req), String(q(req).doc || ''))));
  r.post('/desbloqueios', auth, wrap((req) => S.unblockCustomer(cid(req), actor(req), b(req))));
  r.post('/desbloqueios/:id/encerrar', auth, wrap((req) => S.revokeUnblock(cid(req), actor(req), req.params.id, b(req))));

  // contrato master
  r.get('/masters', auth, wrap((req) => comLista(S.listMasters(cid(req), actor(req), q(req))))); // 219: { list, total, limite, cortada }
  r.post('/masters', auth, wrap((req) => S.createMaster(cid(req), actor(req), b(req))));
  r.get('/masters/:id', auth, wrap((req) => S.masterDetail(cid(req), actor(req), req.params.id)));
  r.put('/masters/:id', auth, wrap((req) => S.updateMaster(cid(req), actor(req), req.params.id, b(req))));
  r.delete('/masters/:id', auth, wrap((req) => S.deleteMaster(cid(req), actor(req), req.params.id)));
  r.post('/masters/:id/situacao', auth, wrap((req) => S.setMasterStatus(cid(req), actor(req), req.params.id, b(req))));
  r.post('/masters/:id/gerar-contratos', auth, wrap((req) => S.generateContracts(cid(req), actor(req), req.params.id, b(req))));
  r.post('/masters/:id/primeira-cobranca', auth, wrap((req) => S.firstCharge(cid(req), actor(req), req.params.id, b(req))));
  r.post('/masters/:id/anexos', auth, up, wrap((req) => S.addAttachment(cid(req), actor(req), req.params.id, req.file)));
  r.post('/masters/:id/email', auth, wrap((req) => S.sendDocEmail(cid(req), actor(req), 'master', req.params.id, b(req))));
  r.get('/masters/:id/imprimir', auth, html((req) => S.masterPrintPage(cid(req), actor(req), req.params.id)));
  r.get('/anexos/:id', auth, (req, res) => {
    try {
      const f = S.readAttachment(cid(req), actor(req), req.params.id);
      res.set('Cache-Control', 'private, no-store');
      res.setHeader('Content-Type', f.mime || 'application/octet-stream');
      res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(f.name)}"`);
      res.send(f.buffer);
    } catch (err) { fail(res, err); }
  });
  // abas filhas: pessoas, grupo, impostos, pagamentos, itens (pai = master) e servicos, veiculos (pai = item)
  r.post('/filhos/:kind/:parent', auth, wrap((req) => S.addChild(cid(req), actor(req), req.params.kind, req.params.parent, b(req))));
  r.put('/filhos/:kind/item/:id', auth, wrap((req) => S.updateChild(cid(req), actor(req), req.params.kind, req.params.id, b(req))));
  r.delete('/filhos/:kind/item/:id', auth, wrap((req) => S.removeChild(cid(req), actor(req), req.params.kind, req.params.id)));

  // contratinhos
  r.get('/contratos', auth, wrap((req) => comLista(S.listContracts(cid(req), actor(req), q(req))))); // 219
  r.get('/contratos.csv', auth, csv('contratos-master.csv', (req) => S.exportContractsCsv(cid(req), actor(req), q(req))));
  r.get('/contratos/:id', auth, wrap((req) => S.contractDetail(cid(req), actor(req), req.params.id)));
  r.put('/contratos/:id', auth, wrap((req) => S.updateContract(cid(req), actor(req), req.params.id, b(req))));
  r.get('/contratos/:id/imprimir', auth, html((req) => S.contractPrintPage(cid(req), actor(req), req.params.id)));
  r.post('/contratos/:id/email', auth, wrap((req) => S.sendDocEmail(cid(req), actor(req), 'contrato', req.params.id, b(req))));
  r.post('/contratos/:id/movimentar', auth, wrap((req) => S.moveVehicle(cid(req), actor(req), req.params.id, b(req))));
  r.post('/contratos/:id/combustivel', auth, wrap((req) => S.setFuelPrice(cid(req), actor(req), req.params.id, b(req))));
  r.post('/contratos/:id/substituir', auth, wrap((req) => S.substituteVehicle(cid(req), actor(req), req.params.id, b(req))));
  r.post('/contratos/:id/cancelar', auth, wrap((req) => S.cancelContract(cid(req), actor(req), req.params.id, b(req))));
  r.post('/contratos/:id/encerrar/simular', auth, wrap((req) => S.simulateClose(cid(req), actor(req), req.params.id, b(req))));
  r.post('/contratos/:id/encerrar', auth, wrap((req) => S.closeContract(cid(req), actor(req), req.params.id, b(req))));
  r.post('/contratos/:id/reabrir', auth, wrap((req) => S.reopenContract(cid(req), actor(req), req.params.id)));
  r.post('/contratos/:id/renovar', auth, wrap((req) => S.renewManual(cid(req), actor(req), req.params.id)));

  // Faturar Contrato Master: Calcular → Fechar → Faturar (rascunho) → Aprovar (pessoa)
  r.post('/calcular', auth, wrap((req) => S.calculate(cid(req), actor(req), b(req))));
  r.post('/fechar', auth, wrap((req) => S.closeCycle(cid(req), actor(req), b(req), false)));
  r.post('/reabrir', auth, wrap((req) => S.closeCycle(cid(req), actor(req), b(req), true)));
  r.post('/faturar', auth, wrap((req) => S.createDrafts(cid(req), actor(req), b(req))));
  r.post('/faturar-antecipado', auth, wrap((req) => S.createAdvanceDrafts(cid(req), actor(req), b(req))));
  r.get('/faturas', auth, wrap((req) => comLista(S.listBillings(cid(req), actor(req), q(req))))); // 219
  r.get('/faturas/:id', auth, wrap((req) => S.billingDetail(cid(req), actor(req), req.params.id)));
  r.get('/faturas/:id/documento', auth, html((req) => S.billingDocPage(cid(req), actor(req), req.params.id)));
  r.post('/faturas/:id/aprovar', auth, wrap((req) => S.approveDraft(cid(req), actor(req), req.params.id, b(req))));
  r.post('/faturas/:id/enviar-faturamento', auth, wrap((req) => S.sendToBilling168(cid(req), actor(req), req.params.id, b(req)))); // 171: rascunho pela 168 (createDraft)
  r.get('/fatura-faturamento/:invoiceId/vinculo', auth, wrap((req) => masterLinkOfInvoice(cid(req), actor(req), req.params.invoiceId))); // 175: a fatura do Faturamento é de um master? (vigente/substituídas)
  r.post('/faturas/:id/descartar', auth, wrap((req) => S.discardDraft(cid(req), actor(req), req.params.id, b(req))));

  // medição
  r.get('/medicoes', auth, wrap((req) => comLista(S.listMeasurements(cid(req), actor(req), q(req))))); // 219
  r.post('/medicoes', auth, wrap((req) => S.generateMeasurement(cid(req), actor(req), b(req))));
  r.get('/medicoes/:id', auth, wrap((req) => S.measurementDetail(cid(req), actor(req), req.params.id)));
  r.get('/medicoes/:id/pdf', auth, async (req, res) => {
    try {
      const pdf = await S.measurementPdf(cid(req), actor(req), req.params.id);
      res.set('Cache-Control', 'private, no-store');
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="medicao-${Number(req.params.id)}.pdf"`);
      res.send(pdf);
    } catch (err) { fail(res, err); }
  });
  r.post('/medicoes/:id/decidir', auth, wrap((req) => S.decideMeasurement(cid(req), actor(req), req.params.id, b(req))));
  r.post('/medicoes/:id/enviar', auth, wrap((req) => S.sendMeasurement(cid(req), actor(req), req.params.id, b(req))));

  // tarifas CaaS
  r.get('/tarifas', auth, wrap((req) => ({ list: S.listTariffs(cid(req), actor(req), q(req)) })));
  r.get('/tarifas.csv', auth, csv('tarifas-caas.csv', (req) => S.exportTariffsCsv(cid(req), actor(req), q(req))));
  r.post('/tarifas/importar', auth, up, wrap((req) => S.importTariffsCsv(cid(req), actor(req), req.file?.buffer?.toString('utf8') || b(req).csv || '')));
  r.post('/tarifas', auth, wrap((req) => S.saveTariff(cid(req), actor(req), null, b(req))));
  r.put('/tarifas/:id', auth, wrap((req) => S.saveTariff(cid(req), actor(req), req.params.id, b(req))));
  r.delete('/tarifas/:id', auth, wrap((req) => S.deleteTariff(cid(req), actor(req), req.params.id)));
  return r;
}
