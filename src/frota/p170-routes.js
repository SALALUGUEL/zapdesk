// ---------------------------------------------------------------------------
// FRENTE 170 — rotas do patrimônio da frota, OS e compras com os campos do LOCAVIA. Montado em /api/frota-patrimonio.
// Todas exigem login (auth) e conferem permissão e escopo de unidade dentro de cada função; escritas são auditadas.
// Documentação: docs/PATRIMONIO-FROTA-170.md
// ---------------------------------------------------------------------------
import express from 'express';
import { comLista } from '../core/lista-teto.js'; // 221 (P-219a)
import multer from 'multer';
import { companyOf } from '../core/tenancy.js';
import { can, requirePerm, PermissionError } from '../core/permissions.js';
import * as B from './p170-base.js';
import * as AL from './alienacao.js';
import * as IM from './implementos.js';
import * as O from './os-170.js';
import * as PL from './plano-170.js';
import * as DS from './desmob-170.js';
import * as SN from './sinistros-170.js';
import * as CP from '../compras-170.js';
import * as G from './gestao.js';

const multerUp = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1 } });
// 180: erro do envio (arquivo grande demais) responde 400 em português, não 500
const upload = { single: (field) => (req, res, next) => multerUp.single(field)(req, res, (err) => (err ? res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'Arquivo acima de 10 MB' : 'Falha no envio do arquivo', code: 'UPLOAD' }) : next())) };
const HTML_HEADERS = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:" };

// Quem vê / quem anexa em cada tipo de anexo genérico (p170_files). `see` confere também empresa e escopo.
const FILE_RULES = {
  desmobilizacao: { see: (c, a, id) => DS.detail(c, a, id), edit: 'frota.editar' },
  venda: { see: (c, a, id) => DS.saleDetail(c, a, id), edit: 'frota.editar' },
  nf_entrada: { see: (c, a, id) => CP.nfDetail(c, a, id), edit: 'compras.nf_entrada' },
  ordem_compra: { see: (c, a, id) => CP.purchaseExtra(c, a, id), edit: 'compras.gerenciar' },
};

export function frotaPatrimonioRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const body = (req) => req.body || {};
  const wrap = (fn) => async (req, res) => {
    try {
      const out = await fn(req, res);
      if (res.headersSent) return;
      if (out && out.__html) { res.set(HTML_HEADERS).send(out.__html); return; }
      if (out && out.__csv) { res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${out.name}"`, 'Cache-Control': 'private, no-store' }).send(out.__csv); return; }
      res.json(out);
    } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Patrimônio 170:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null, ...(err.pendencias ? { pendencias: err.pendencias } : {}), ...(err.entries ? { entries: err.entries } : {}) });
    }
  };
  const sendFile = (res, x, view) => res.set({ 'Content-Type': x.mime, 'Content-Disposition': `${view ? 'inline' : 'attachment'}; filename="${encodeURIComponent(x.name)}"`, 'Cache-Control': 'private, no-store', 'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox" }).send(x.buffer);
  const person = (a) => { if (a?.type !== 'user' || !a.user?.id) throw new PermissionError('Só pessoas da equipe'); };

  r.get('/meta', auth, wrap((req) => {
    const a = actor(req); person(a);
    return {
      today: B.today(), origins: B.ORIGINS, draft_status: B.DRAFT_STATUS, weekend: B.WEEKEND, methods: B.METHODS,
      os: { maint_types: O.MAINT_TYPES, approval: O.APPROVAL, service_kinds: O.SERVICE_KINDS, product_types: O.PRODUCT_TYPES, service_classes: O.SERVICE_CLASSES, exit_motives: O.EXIT_MOTIVES },
      plano: { item_types: PL.ITEM_TYPES }, desmob: { checks: DS.CHECKS, sale_status: DS.SALE_STATUS, roles: DS.SALE_ROLES, media: DS.MEDIA },
      sinistros: { person_types: SN.PERSON_TYPES, sex: SN.SEX, marital: SN.MARITAL, bill_targets: SN.BILL_TARGETS },
      compras: { purchase_types: CP.PURCHASE_TYPES, freight: CP.FREIGHT, nf_status: CP.NF_STATUS, product_types: CP.PRODUCT_TYPES, nf_models: CP.NF_MODELS, taxes: CP.TAXES, tax_modes: CP.TAX_MODES },
      is_admin: a.user?.role === 'admin' || !!a.user?.is_superadmin, // 182: botão "Desfazer quitação"
      can: Object.fromEntries(['frota.ver', 'frota.editar', 'frota.vender', 'frota.alienacao', 'manutencao.ver', 'manutencao.editar', 'manutencao.aprovar', 'compras.gerenciar', 'compras.nf_entrada', 'sinistros.ver', 'sinistros.editar', 'sinistros.decidir', 'financeiro.ver', 'financeiro.aprovar_rascunhos'].map((p) => [p, can(a, p)])),
    };
  }));

  // ---- tabelas auxiliares: grupos de despesa e tipos de documento
  r.get('/aux/:kind', auth, wrap((req) => { person(actor(req)); return B.listAux(cid(req), req.params.kind); }));
  r.post('/aux/:kind', auth, wrap((req) => B.saveAux(cid(req), actor(req), req.params.kind, null, body(req))));
  r.put('/aux/:kind/:id', auth, wrap((req) => B.saveAux(cid(req), actor(req), req.params.kind, req.params.id, body(req))));

  // ---- rascunhos financeiros (aprovação humana)
  r.get('/rascunhos', auth, wrap((req) => B.listDrafts(cid(req), actor(req), { status: String(req.query.status ?? 'rascunho'), origin: String(req.query.origin || '') })));
  r.post('/rascunhos/aprovar', auth, wrap((req) => B.approveDrafts(cid(req), actor(req), body(req).ids, body(req).note)));
  r.post('/rascunhos/descartar', auth, wrap((req) => B.discardDrafts(cid(req), actor(req), body(req).ids, body(req).reason)));

  // ---- alienação / financiamento
  r.get('/alienacao/tipos', auth, wrap((req) => AL.listTypes(cid(req), actor(req))));
  r.post('/alienacao/tipos', auth, wrap((req) => AL.saveType(cid(req), actor(req), null, body(req))));
  r.put('/alienacao/tipos/:id', auth, wrap((req) => AL.saveType(cid(req), actor(req), req.params.id, body(req))));
  r.get('/alienacao/relatorio', auth, wrap((req) => AL.debtReport(cid(req), actor(req))));
  r.get('/alienacao', auth, wrap((req) => { const list = AL.listContracts(cid(req), actor(req), { status: String(req.query.status || ''), q: String(req.query.q || '') }); return req.query.com_total === '1' ? comLista(list) : list; })); // 222 (P-221a): ?com_total=1 → { list, total, limite, cortada }
  r.post('/alienacao', auth, wrap((req) => AL.createContract(cid(req), actor(req), body(req))));
  r.get('/alienacao/:id', auth, wrap((req) => AL.contractDetail(cid(req), actor(req), req.params.id)));
  r.put('/alienacao/:id', auth, wrap((req) => AL.updateContract(cid(req), actor(req), req.params.id, body(req))));
  r.put('/alienacao/:id/baloes', auth, wrap((req) => AL.setBalloons(cid(req), actor(req), req.params.id, body(req).balloons)));
  r.post('/alienacao/:id/veiculos', auth, wrap((req) => AL.addVehicles(cid(req), actor(req), req.params.id, body(req))));
  r.delete('/alienacao/:id/veiculos/:row', auth, wrap((req) => AL.removeVehicle(cid(req), actor(req), req.params.id, req.params.row)));
  r.post('/alienacao/:id/gerar-pagamentos', auth, wrap((req) => AL.generatePayments(cid(req), actor(req), req.params.id)));
  r.post('/alienacao/:id/reabrir', auth, wrap((req) => AL.reopen(cid(req), actor(req), req.params.id, body(req))));
  r.post('/alienacao/:id/quitar', auth, wrap((req) => AL.payoff(cid(req), actor(req), req.params.id, body(req))));
  r.post('/alienacao/:id/desfazer-quitacao', auth, wrap((req) => AL.undoPayoff(cid(req), actor(req), req.params.id, body(req)))); // 182: só o administrador, com motivo
  r.post('/alienacao/:id/cancelar', auth, wrap((req) => AL.cancelContract(cid(req), actor(req), req.params.id, body(req))));
  r.post('/alienacao/:id/encerrar', auth, wrap((req) => AL.closeContract(cid(req), actor(req), req.params.id)));
  r.post('/alienacao/:id/anexos', auth, upload.single('file'), wrap((req) => AL.addFile(cid(req), actor(req), req.params.id, req.file)));
  r.get('/alienacao/:id/anexos/:fid', auth, (req, res) => { try { sendFile(res, AL.readFile(cid(req), actor(req), req.params.id, req.params.fid), req.query.view === '1'); } catch (err) { res.status(err.status || 400).json({ error: err.message, code: err.code || null }); } });
  r.get('/veiculos/:id/alienacao', auth, wrap((req) => AL.vehicleAlienation(cid(req), actor(req), req.params.id)));

  // ---- implementos / classificação de veículos
  r.get('/classificacoes', auth, wrap((req) => IM.listClasses(cid(req), actor(req))));
  r.post('/classificacoes', auth, wrap((req) => IM.saveClass(cid(req), actor(req), null, body(req))));
  r.put('/classificacoes/:id', auth, wrap((req) => IM.saveClass(cid(req), actor(req), req.params.id, body(req))));
  r.put('/veiculos/:id/classificacao', auth, wrap((req) => IM.setVehicleClass(cid(req), actor(req), req.params.id, body(req).class_id)));
  r.get('/veiculos/:id/implementos', auth, wrap((req) => IM.vehicleImplements(cid(req), actor(req), req.params.id)));
  r.post('/veiculos/:id/implementos', auth, wrap((req) => IM.couple(cid(req), actor(req), req.params.id, body(req))));
  r.post('/veiculos/:id/implementos/sincronizar', auth, wrap((req) => IM.syncFromTractor(cid(req), actor(req), req.params.id)));
  r.post('/implementos/:link/desengatar', auth, wrap((req) => IM.uncouple(cid(req), actor(req), req.params.link, body(req))));

  // ---- OS: catálogo, campos LOCAVIA, financeiro, compra, reembolsáveis
  r.get('/servicos', auth, wrap((req) => O.listServices(cid(req), actor(req))));
  r.post('/servicos', auth, wrap((req) => O.saveService(cid(req), actor(req), null, body(req))));
  r.put('/servicos/:id', auth, wrap((req) => O.saveService(cid(req), actor(req), req.params.id, body(req))));
  r.get('/unidades-medida', auth, wrap((req) => O.listUnits(cid(req), actor(req))));
  r.post('/unidades-medida', auth, wrap((req) => O.saveUnit(cid(req), actor(req), null, body(req))));
  r.put('/unidades-medida/:id', auth, wrap((req) => O.saveUnit(cid(req), actor(req), req.params.id, body(req))));
  r.get('/materiais/:id', auth, wrap((req) => O.materialExtra(cid(req), actor(req), req.params.id)));
  r.put('/materiais/:id', auth, wrap((req) => O.setMaterialExtra(cid(req), actor(req), req.params.id, body(req))));
  r.get('/os-reembolsaveis', auth, wrap((req) => O.reimbursables(cid(req), actor(req), { released: String(req.query.released ?? '1') })));
  r.get('/os-relatorio.csv', auth, wrap((req) => ({ __csv: O.reportCsv(cid(req), actor(req), { from: String(req.query.from || ''), to: String(req.query.to || '') }), name: 'ordens-de-servico.csv' })));
  r.get('/autorizacoes-saida', auth, wrap((req) => { const list = O.listExitAuths(cid(req), actor(req), { vehicle_id: String(req.query.vehicle_id || '') }); return req.query.com_total === '1' ? comLista(list) : list; })); // 222 (P-221a)
  r.post('/autorizacoes-saida', auth, wrap((req) => O.createExitAuth(cid(req), actor(req), body(req))));
  r.get('/os-busca', auth, wrap((req) => O.searchOs(cid(req), actor(req), String(req.query.q || '')))); // 195 (P-192e): pelo número da OS ou pela placa
  r.get('/os/:id', auth, wrap((req) => O.osExtra(cid(req), actor(req), req.params.id)));
  r.put('/os/:id', auth, wrap((req) => O.updateOsExtra(cid(req), actor(req), req.params.id, body(req))));
  r.put('/os/:id/itens', auth, wrap((req) => O.setItemsFull(cid(req), actor(req), req.params.id, body(req).items)));
  r.post('/os/:id/itens-preventiva', auth, wrap((req) => O.addPmItems(cid(req), actor(req), req.params.id, body(req).item_ids)));
  r.put('/os/:id/pagamentos', auth, wrap((req) => O.setPayments(cid(req), actor(req), req.params.id, body(req))));
  r.post('/os/:id/gerar-pagamentos', auth, wrap((req) => O.generatePayables(cid(req), actor(req), req.params.id)));
  r.post('/os/:id/gerar-compra', auth, wrap((req) => O.generatePurchase(cid(req), actor(req), req.params.id, body(req))));
  r.post('/os/:id/liberar-faturamento', auth, wrap((req) => O.releaseBilling(cid(req), actor(req), req.params.id)));
  r.post('/os/:id/replicar', auth, wrap((req) => O.replicate(cid(req), actor(req), req.params.id)));

  // ---- plano de manutenção
  r.get('/planos', auth, wrap((req) => G.listPlans(cid(req), actor(req))));
  r.get('/planos/:id', auth, wrap((req) => PL.planFull(cid(req), actor(req), req.params.id)));
  r.post('/planos', auth, wrap((req) => PL.savePlanFull(cid(req), actor(req), null, body(req))));
  r.put('/planos/:id', auth, wrap((req) => PL.savePlanFull(cid(req), actor(req), req.params.id, body(req))));
  r.put('/planos/:id/modelos', auth, wrap((req) => PL.setModels(cid(req), actor(req), req.params.id, body(req).models)));
  r.post('/planos/:id/aplicar', auth, wrap((req) => ({ applied: PL.applyModels(cid(req), actor(req), req.params.id) })));
  r.get('/preventiva/agenda.csv', auth, wrap((req) => ({ __csv: PL.agendaCsv(cid(req), actor(req), { days: req.query.days }), name: 'agenda-preventiva.csv' })));
  r.post('/veiculos/:id/preventiva/desprezar', auth, wrap((req) => PL.dismiss(cid(req), actor(req), req.params.id, body(req))));
  r.get('/veiculos/:id/preventiva/desprezadas', auth, wrap((req) => { G.vehiclePm(cid(req), actor(req), req.params.id); return PL.dismissalsOf(cid(req), req.params.id); }));
  r.post('/veiculos/:id/preventiva/gerar-os', auth, wrap((req) => PL.generateOrder(cid(req), actor(req), req.params.id, body(req))));

  // ---- desmobilização (pré-venda) e venda de veículos
  r.get('/tipos-venda', auth, wrap((req) => { requirePerm(actor(req), 'frota.ver'); return DS.listSaleTypes(cid(req)); }));
  r.post('/tipos-venda', auth, wrap((req) => DS.saveSaleType(cid(req), actor(req), null, body(req))));
  r.put('/tipos-venda/:id', auth, wrap((req) => DS.saveSaleType(cid(req), actor(req), req.params.id, body(req))));
  r.get('/checklist-modelos', auth, wrap((req) => { requirePerm(actor(req), 'frota.ver'); return DS.listTemplates(cid(req)); }));
  r.post('/checklist-modelos', auth, wrap((req) => DS.saveTemplate(cid(req), actor(req), null, body(req))));
  r.put('/checklist-modelos/:id', auth, wrap((req) => DS.saveTemplate(cid(req), actor(req), req.params.id, body(req))));
  r.get('/a-venda', auth, wrap((req) => DS.forSale(cid(req), actor(req))));
  r.get('/desmobilizacao/:id', auth, wrap((req) => DS.detail(cid(req), actor(req), req.params.id)));
  r.put('/desmobilizacao/:id', auth, wrap((req) => DS.updateDisposal(cid(req), actor(req), req.params.id, body(req))));
  r.put('/desmobilizacao/:id/descontos', auth, wrap((req) => DS.setDiscounts(cid(req), actor(req), req.params.id, body(req).discounts)));
  r.put('/desmobilizacao/:id/checklist', auth, wrap((req) => DS.setChecklist(cid(req), actor(req), req.params.id, body(req))));
  r.post('/desmobilizacao/:id/aprovacoes', auth, wrap((req) => DS.addApproval(cid(req), actor(req), req.params.id, body(req))));
  r.post('/desmobilizacao/:id/ordens', auth, wrap((req) => DS.linkOrder(cid(req), actor(req), req.params.id, body(req))));
  r.post('/desmobilizacao/:id/liberar-venda', auth, wrap((req) => DS.releaseForSale(cid(req), actor(req), req.params.id, body(req))));
  r.post('/desmobilizacao/:id/reabrir', auth, wrap((req) => DS.reopen(cid(req), actor(req), req.params.id, body(req))));
  r.get('/vendas', auth, wrap((req) => DS.listSales(cid(req), actor(req), { status: String(req.query.status || '') })));
  r.post('/vendas', auth, wrap((req) => DS.createSale(cid(req), actor(req), body(req))));
  r.get('/vendas/:id', auth, wrap((req) => DS.saleDetail(cid(req), actor(req), req.params.id)));
  r.put('/vendas/:id', auth, wrap((req) => DS.updateSale(cid(req), actor(req), req.params.id, body(req))));
  r.post('/vendas/:id/aprovar', auth, wrap((req) => DS.approveSale(cid(req), actor(req), req.params.id, body(req))));
  r.post('/vendas/:id/cancelar', auth, wrap((req) => DS.cancelSale(cid(req), actor(req), req.params.id, body(req))));
  r.post('/vendas/:id/devolucao', auth, wrap((req) => DS.returnSale(cid(req), actor(req), req.params.id, body(req))));
  r.get('/vendas/:id/imprimir', auth, wrap((req) => ({ __html: DS.saleHtml(cid(req), actor(req), req.params.id) })));

  // ---- sinistros
  r.get('/sinistro-tipos', auth, wrap((req) => { requirePerm(actor(req), 'sinistros.ver'); return SN.listTypes(cid(req)); }));
  r.post('/sinistro-tipos', auth, wrap((req) => SN.saveType(cid(req), actor(req), null, body(req))));
  r.put('/sinistro-tipos/:id', auth, wrap((req) => SN.saveType(cid(req), actor(req), req.params.id, body(req))));
  r.get('/sinistros/:id', auth, wrap((req) => SN.detail(cid(req), actor(req), req.params.id)));
  r.put('/sinistros/:id', auth, wrap((req) => SN.updateExtra(cid(req), actor(req), req.params.id, body(req))));
  r.put('/sinistros/:id/terceiros', auth, wrap((req) => SN.setPeople(cid(req), actor(req), req.params.id, 'terceiro', body(req).people)));
  r.put('/sinistros/:id/testemunhas', auth, wrap((req) => SN.setPeople(cid(req), actor(req), req.params.id, 'testemunha', body(req).people)));
  r.post('/sinistros/:id/faturamento', auth, wrap((req) => SN.addBilling(cid(req), actor(req), req.params.id, body(req))));
  r.post('/sinistros/:id/faturamento/:bid/cancelar', auth, wrap((req) => SN.cancelBilling(cid(req), actor(req), req.params.id, req.params.bid, body(req))));
  r.post('/sinistros/:id/reabrir', auth, wrap((req) => SN.reopen(cid(req), actor(req), req.params.id, body(req))));
  r.post('/sinistros/:id/recuperar', auth, wrap((req) => SN.recoverVehicle(cid(req), actor(req), req.params.id, body(req))));
  r.get('/sinistros/:id/imprimir', auth, wrap((req) => ({ __html: SN.claimHtml(cid(req), actor(req), req.params.id) })));

  // ---- compras (requisição/OC) e NF de entrada
  r.get('/compras/:id', auth, wrap((req) => CP.purchaseExtra(cid(req), actor(req), req.params.id)));
  r.put('/compras/:id', auth, wrap((req) => CP.updatePurchaseExtra(cid(req), actor(req), req.params.id, body(req))));
  r.put('/compras/:id/cotacoes/:qid', auth, wrap((req) => CP.updateQuoteExtra(cid(req), actor(req), req.params.id, req.params.qid, body(req))));
  r.put('/compras/:id/pagamentos', auth, wrap((req) => CP.setPoPayments(cid(req), actor(req), req.params.id, body(req))));
  r.post('/compras/:id/gerar-pagamentos', auth, wrap((req) => CP.generatePoPayables(cid(req), actor(req), req.params.id)));
  r.post('/compras/:id/estornar', auth, wrap((req) => CP.reversePoPayables(cid(req), actor(req), req.params.id, body(req))));
  r.post('/compras/:id/replicar', auth, wrap((req) => CP.replicatePurchase(cid(req), actor(req), req.params.id)));
  r.get('/compras/:id/imprimir', auth, wrap((req) => ({ __html: CP.purchaseHtml(cid(req), actor(req), req.params.id) })));
  r.get('/naturezas', auth, wrap((req) => { person(actor(req)); return CP.listNatures(cid(req)); }));
  r.post('/naturezas', auth, wrap((req) => CP.saveNature(cid(req), actor(req), null, body(req))));
  r.put('/naturezas/:id', auth, wrap((req) => CP.saveNature(cid(req), actor(req), req.params.id, body(req))));
  // 221 (P-219a): a rota devolve a lista pura (como sempre); com ?com_total=1 devolve { list, total, limite, cortada } para a tela avisar o corte
  r.get('/nf-entrada', auth, wrap((req) => { const list = CP.listNf(cid(req), actor(req), { status: String(req.query.status || ''), q: String(req.query.q || ''), from: String(req.query.from || ''), to: String(req.query.to || '') }); return req.query.com_total === '1' ? comLista(list) : list; }));
  r.post('/nf-entrada', auth, wrap((req) => CP.createNf(cid(req), actor(req), body(req))));
  r.post('/nf-entrada/xml', auth, upload.single('file'), wrap((req) => CP.importXml(cid(req), actor(req), req.file, body(req))));
  r.get('/nf-entrada/:id', auth, wrap((req) => CP.nfDetail(cid(req), actor(req), req.params.id)));
  r.put('/nf-entrada/:id', auth, wrap((req) => CP.updateNf(cid(req), actor(req), req.params.id, body(req))));
  r.post('/nf-entrada/:id/itens-oc', auth, wrap((req) => CP.addItemsFromPurchase(cid(req), actor(req), req.params.id, body(req))));
  r.post('/nf-entrada/:id/gerar-pagamentos', auth, wrap((req) => CP.generateNfPayables(cid(req), actor(req), req.params.id)));
  r.post('/nf-entrada/:id/estornar', auth, wrap((req) => CP.reverseNfPayables(cid(req), actor(req), req.params.id, body(req))));
  r.post('/nf-entrada/:id/cancelar', auth, wrap((req) => CP.cancelNf(cid(req), actor(req), req.params.id, body(req))));

  // ---- anexos genéricos (desmobilização, venda, NF de entrada, OC)
  r.post('/anexos/:kind/:id', auth, upload.single('file'), wrap((req) => {
    const rule = FILE_RULES[req.params.kind]; if (!rule) throw Object.assign(new Error('Tipo de anexo inválido'), { status: 404, code: 'NAO_ENCONTRADO' });
    rule.see(cid(req), actor(req), req.params.id); requirePerm(actor(req), rule.edit);
    return B.addFile(cid(req), actor(req), req.params.kind, req.params.id, req.file);
  }));
  r.get('/anexos/:kind/:id/:fid', auth, (req, res) => {
    try {
      const rule = FILE_RULES[req.params.kind]; if (!rule) throw Object.assign(new Error('Tipo de anexo inválido'), { status: 404, code: 'NAO_ENCONTRADO' });
      rule.see(cid(req), actor(req), req.params.id);
      sendFile(res, B.readFile(cid(req), req.params.kind, req.params.id, req.params.fid), req.query.view === '1');
    } catch (err) { res.status(err.status || 400).json({ error: err.message, code: err.code || null }); }
  });
  return r;
}
