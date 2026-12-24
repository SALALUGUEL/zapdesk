import express from 'express';
import multer from 'multer';
import { companyOf } from '../core/tenancy.js';
import { requirePerm, can } from '../core/permissions.js';
import * as f from './store.js';
import * as m from './multas.js';
import * as vi from './vistoria.js';
import { vistoria184Router } from './vistoria-184.js'; // 184: assinatura do cliente, laudo em PDF e rascunho de cobrança de avaria
import * as rent from './rentabilidade.js';
import * as ck from './checkout.js'; // 070: saída/devolução ligada à reserva e ao contrato
import { caucaoRouter } from './caucao.js'; // 085: caução no cartão (pré-autorização Asaas) e manual
import { gestaoRouter } from './gestao.js'; // 087: plano preventivo, documentos do carro, chaves e linha do tempo
import { vendaRouter } from './desmobilizacao.js'; // 087: TCO, renovação e desmobilização/venda
import { pneusRouter } from './pneus.js'; // 101: pneus por posição, sulco, rodízio, recapagem e custo por km
import { recallRouter } from './recall.js'; // 101: campanhas de recall e situação por carro
import { garantiaRouter } from './garantia.js'; // 101: garantia de peças/serviços por OS e defeito que volta
import { fichaLoteRouter } from './ficha-lote.js'; // 141: foto própria do carro e ações em lote na lista
import { apoliceColetivaRouter } from './apolice-coletiva.js'; // 150: divisão do prêmio da apólice entre os carros e documento ligado à apólice
import { custoCarroRouter } from './custo-carro.js'; // 149: seguro e IPVA no custo do carro (documentos), revisão do custo fixo e conta a pagar ligada
import { revisaoLoteRouter } from './revisao-lote.js'; // 173: revisão em lote (P-65, P-69, P-72) — reaproveita as ações individuais
import { apolicePagamentosRouter } from './apolice-pagamentos.js'; // 156: parcela do prêmio lançada no Financeiro ligada à apólice e lista geral de duplicados
import { fleetCalendar, rescheduleService } from './calendario.js'; // 141: calendário de disponibilidade futura por carro e por categoria; 146: remarcar manutenção agendada
import './combustivel.js'; // M12: migração 054 (tanque, abastecimentos, pedágios, logística)
import { staffCreateRequest } from '../portal/store.js';
import { db } from '../db.js';
import { limiteDoPlano, mensagemLimiteLote, auditLimiteLote } from '../licenciamento-regras.js'; // 127: limite do plano dentro da mesma planilha
import { unitScope, scopeGuard, denyRestricted, keepInScope, visibleVehicleIds, vehicleIdByPlate, vehicleInScope, outOfScope } from '../core/escopo.js';
import { reservationGuard } from '../core/escopo.js'; // 138: saídas do pedido/contrato de outra unidade = 404 para o restrito
import { nomeDaEmpresa } from '../core/email-empresa-203.js'; // 205 (P-204b)
import { fichaVersionada } from '../core/trava-otimista.js'; // 212: aviso de "alterado por outra pessoa"
import { comTotal, soTotal } from '../core/lista-teto.js'; // 215 (P-212c): total do filtro nas listas com teto

// ---------------------------------------------------------------------------
// API da frota (/api/frota). Documentação: docs/FROTA.md
// ---------------------------------------------------------------------------

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024, files: 1 } });
const photos = multer({ storage: multer.memoryStorage(), limits: { fileSize: vi.MAX_PHOTO_BYTES, files: vi.MAX_PHOTOS } });

export function frotaRouter({ auth, inspectionSender = null }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Frota:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const perm = (p) => (req, res, next) => { try { requirePerm(actor(req), p); next(); } catch (err) { res.status(403).json({ error: err.message, code: err.code }); } };
  const ver = perm('frota.ver');
  const editar = perm('frota.editar');
  // ---- escopo por unidade (M07): funcionário restrito só vê/edita carros das suas unidades (src/core/escopo.js)
  const scope = (req) => unitScope(req.user, cid(req));
  const one = (sql) => (c, id) => db.prepare(sql).pluck().get(id, c) ?? undefined;
  const fineVehicle = (c, id) => { const x = db.prepare('SELECT vehicle_id, plate FROM fleet_fines WHERE id = ? AND company_id = ?').get(id, c); return x ? (x.vehicle_id ?? vehicleIdByPlate(c, x.plate) ?? []) : undefined; };
  const unitChoices = (req) => {
    const sc = scope(req);
    const units = db.prepare('SELECT id, name, code FROM units WHERE company_id = ? AND active = 1 ORDER BY name').all(cid(req)).filter((u) => !sc || sc.includes(u.id));
    return { units, restricted: !!sc };
  };
  r.use('/veiculos/:id', scopeGuard(auth, one('SELECT id FROM fleet_vehicles WHERE id = ? AND company_id = ?')));
  r.use('/veiculos/:id', fichaVersionada(auth, { tabela: 'fleet_vehicles', rotulo: 'a ficha deste veículo', entidades: ['fleet_vehicle'], perms: ['frota.editar'], // 212
    ignorar: ['photo_file', 'photo_mime', 'photo_size', 'photo_at', 'photo_by', 'depreciation_monthly_cents', 'depreciation_daily_cents'] }));
  r.use('/servicos/:id', scopeGuard(auth, one('SELECT vehicle_id FROM fleet_services WHERE id = ? AND company_id = ?')));
  r.use('/usos/:id', scopeGuard(auth, one('SELECT vehicle_id FROM fleet_uses WHERE id = ? AND company_id = ?')));
  r.use('/vistorias/:id', scopeGuard(auth, one('SELECT vehicle_id FROM fleet_inspections WHERE id = ? AND company_id = ?')));
  r.use('/fotos/:id', scopeGuard(auth, one('SELECT i.vehicle_id FROM fleet_inspection_photos p JOIN fleet_inspections i ON i.id = p.inspection_id WHERE p.id = ? AND i.company_id = ?')));
  r.use('/multas/:id', scopeGuard(auth, fineVehicle));

  r.get('/meta', auth, ver, wrap((req) => ({
    status: f.STATUS, service_kinds: f.SERVICE_KINDS, service_status: f.SERVICE_STATUS, use_kinds: f.USE_KINDS,
    default_rev: f.DEFAULT_REV, warn: f.WARN, today: f.today(), can_edit: can(actor(req), 'frota.editar'),
    can_lote: can(actor(req), 'frota.lote'), // 141: ações em lote na lista de veículos
    company_name: nomeDaEmpresa(cid(req)) || null, // 141: cabeçalho do CSV e da ficha impressa (205: nome fantasia do CNPJ, nunca o nome técnico)
    can_profit: ['painel.ver', 'financeiro.ver'].some((p) => can(actor(req), p)),
    can_os: can(actor(req), 'manutencao.ver'), // aba 🔧 Ordens de serviço (M09)
    can_sin: can(actor(req), 'sinistros.ver'), // aba 🛡️ Sinistros e seguros (M10)
    can_log: can(actor(req), 'logistica.ver'), // aba 🚚 Entregas e retiradas (M12); ⛽ Combustível e pedágio usa frota.ver
    can_ass: can(actor(req), 'assistencia.ver') || can(actor(req), 'assistencia.atender'), // aba 🆘 Assistência 24h (073)
    ...unitChoices(req), // M07: unidades que pode escolher para o carro; restrito = só as dele
  })));
  r.get('/resumo', auth, ver, wrap((req) => f.fleetSummary(cid(req), scope(req))));
  // receita e resultado por carro: só quem vê o painel executivo ou o financeiro (administrador sempre)
  const verRent = (req, res, next) => (['painel.ver', 'financeiro.ver'].some((p) => can(actor(req), p)) ? next() : res.status(403).json({ error: 'Sem permissão para ver a rentabilidade (precisa do painel executivo ou do financeiro)', code: 'SEM_PERMISSAO' }));
  r.get('/rentabilidade', auth, ver, verRent, wrap((req) => rent.profitability(cid(req), { preset: String(req.query.periodo || '90'), from: req.query.de || undefined, to: req.query.ate || undefined, only: visibleVehicleIds(cid(req), scope(req)), units: scope(req) || undefined })));
  r.get('/veiculos', auth, ver, wrap((req) => ({ list: f.listVehicles(cid(req), { q: String(req.query.q || ''), status: String(req.query.status || ''), alert: String(req.query.alert || ''), scope: scope(req) }) })));
  r.post('/veiculos', auth, editar, wrap((req) => f.createVehicle(cid(req), actor(req), req.body || {})));
  r.get('/veiculos/:id', auth, ver, wrap((req) => f.vehicleDetail(cid(req), req.params.id)));
  r.put('/veiculos/:id', auth, editar, wrap((req) => f.updateVehicle(cid(req), actor(req), req.params.id, req.body || {})));
  r.post('/veiculos/:id/servicos', auth, editar, wrap((req) => f.addService(cid(req), actor(req), req.params.id, req.body || {})));
  r.put('/servicos/:id', auth, editar, wrap((req) => f.updateService(cid(req), actor(req), req.params.id, req.body || {})));
  r.post('/veiculos/:id/saida', auth, editar, wrap((req) => ck.startLinkedUse(cid(req), actor(req), req.params.id, req.body || {})));
  // ---- saída ligada à reserva/contrato (docs/FROTA.md › "Saída ligada à reserva")
  r.get('/checkout/config', auth, ver, wrap((req) => ck.checkoutConfig(cid(req))));
  r.put('/checkout/config', auth, editar, wrap((req) => ck.saveCheckoutConfig(cid(req), actor(req), req.body || {})));
  r.get('/checkout/candidatos', auth, editar, wrap((req) => {
    const vid = Number(req.query.vehicle_id) || null;
    if (vid && !vehicleInScope(cid(req), scope(req), vid)) throw outOfScope('Este carro não é das suas unidades');
    return { list: ck.candidates(cid(req), { vehicleId: vid }), trocas: ck.swapCandidates(cid(req), { vehicleId: vid }), config: ck.checkoutConfig(cid(req)) };
  }));
  // da reserva / do contrato: quem vê o pedido ou o contrato vê a retirada e a devolução (carros fora das unidades do restrito ficam de fora)
  const verLoc = (req, res, next) => (['frota.ver', 'reservas.ver', 'contratos.ver'].some((p) => can(actor(req), p)) ? next() : res.status(403).json({ error: 'Sem permissão', code: 'SEM_PERMISSAO' }));
  r.get('/checkout/reserva/:id', reservationGuard(auth, 'reserva'), auth, verLoc, wrap((req) => { const x = ck.reservationCheckouts(cid(req), req.params.id); return { ...x, uses: keepInScope(cid(req), scope(req), x.uses) }; }));
  r.get('/checkout/contrato/:id', reservationGuard(auth, 'contrato'), auth, verLoc, wrap((req) => { const x = ck.contractCheckouts(cid(req), req.params.id); return { ...x, uses: keepInScope(cid(req), scope(req), x.uses) }; }));
  r.post('/usos/:id/devolucao', auth, editar, wrap((req) => f.endUse(cid(req), actor(req), req.params.id, req.body || {})));
  r.use(gestaoRouter({ auth })); // 087: permissões e escopo de unidade conferidos no próprio módulo
  r.use(vendaRouter({ auth })); // 087
  r.use(pneusRouter({ auth })); // 101: permissões e escopo de unidade conferidos no próprio módulo
  r.use(recallRouter({ auth })); // 101
  r.use(garantiaRouter({ auth })); // 101 (manutencao.ver / manutencao.editar)
  r.use(fichaLoteRouter({ auth })); // 141: foto (frota.ver / frota.editar) e lote (frota.lote), conferidos no próprio módulo
  r.use(custoCarroRouter({ auth })); // 149: permissões e escopo conferidos no próprio módulo
  r.use(apoliceColetivaRouter({ auth })); // 150: permissões e escopo conferidos no próprio módulo
  r.use(apolicePagamentosRouter({ auth })); // 156: permissões e escopo conferidos no próprio módulo
  r.use(revisaoLoteRouter({ auth })); // 173: permissões e escopo conferidos item a item pelas funções de cada ação
  r.use(vistoria184Router({ auth, sender: inspectionSender })); // 184: /vistorias/:id/... passa pela guarda de escopo acima; permissões no próprio módulo
  r.get('/calendario', auth, ver, wrap((req) => fleetCalendar(cid(req), actor(req), req.query || {}))); // 141
  r.put('/servicos/:id/remarcar', auth, editar, wrap((req) => rescheduleService(cid(req), actor(req), req.params.id, req.body || {}))); // 146: escopo pela guarda de /servicos/:id
  r.use('/caucao', caucaoRouter({ auth })); // 085: permissões e escopo de unidade conferidos no próprio módulo
  r.get('/agenda', auth, ver, wrap((req) => { const a = f.agenda(cid(req), { from: req.query.from, days: req.query.days }); return { ...a, items: keepInScope(cid(req), scope(req), a.items) }; }));
  // a planilha mexe na frota inteira: restrito não importa
  r.post('/importar', auth, editar, denyRestricted(auth, 'Funcionário restrito às suas unidades não importa a planilha da frota inteira'), upload.single('file'), wrap((req, res) => {
    if (!req.file) throw Object.assign(new Error('Envie a planilha (.xlsx)'), { code: 'SEM_ARQUIVO' });
    const dry = req.body?.dry_run === '1';
    const limite = limiteDoPlano(cid(req), 'vehicles'); // 127: null na empresa 1, nas não licenciadas e sem limite no plano (nada muda)
    const out = f.importVehicles(cid(req), actor(req), req.file.buffer, { dryRun: dry, limite });
    const msg = mensagemLimiteLote(limite, { acima: out.limite_acima, recusados: out.limite_recusados });
    if (msg) {
      out.limite_plano = msg;
      if (!dry) { auditLimiteLote(limite, req.user, { rota: 'POST /api/frota/importar', acima: out.limite_acima, recusados: out.limite_recusados }); res.set('X-Licenciamento-Aviso', encodeURIComponent(msg)); }
    }
    return out;
  }));
  // ---- vistoria com fotos (docs/VISTORIA.md)
  r.get('/vistoria/meta', auth, ver, wrap((req) => ({ kinds: vi.KINDS, items: vi.activeItems(cid(req)), checklist: vi.checklistOf(cid(req)).items.filter((i) => i.active), item_status: vi.ITEM_STATUS, positions: vi.POSITIONS, fuel: vi.FUEL, max_photos: vi.MAX_PHOTOS }))); // 101: itens = checklist da empresa
  // 101: checklist configurável por empresa e conferência do checklist de retirada enviado pelo motorista (docs/VISTORIA.md)
  r.get('/checklist', auth, ver, wrap((req) => ({ ...vi.checklistOf(cid(req)), can_config: can(actor(req), 'frota.checklist'), can_review: can(actor(req), 'frota.editar') })));
  r.put('/checklist', auth, wrap((req) => vi.saveChecklist(cid(req), actor(req), req.body?.items)));
  r.get('/checklist/pendentes', auth, ver, wrap((req) => ({ list: keepInScope(cid(req), scope(req), vi.pendingDriverInspections(cid(req))) })));
  r.post('/vistorias/:id/conferir', auth, editar, wrap((req) => vi.reviewDriverInspection(cid(req), actor(req), req.params.id, req.body || {})));
  r.get('/veiculos/:id/vistorias', auth, ver, wrap((req) => ({ list: vi.listInspections(cid(req), req.params.id) })));
  r.post('/veiculos/:id/vistorias', auth, editar, photos.array('photos', vi.MAX_PHOTOS), wrap((req) => vi.createInspection(cid(req), actor(req), req.params.id, req.body || {}, req.files || [])));
  r.get('/vistorias/:id', auth, ver, wrap((req) => vi.getInspection(cid(req), req.params.id)));
  r.post('/vistorias/:id/fotos', auth, editar, photos.array('photos', vi.MAX_PHOTOS), wrap((req) => vi.addPhotos(cid(req), actor(req), req.params.id, req.files || [], req.body || {})));
  r.post('/vistorias/:id/enviar', auth, editar, wrap((req) => {
    if (!inspectionSender || !inspectionSender.connected()) throw Object.assign(new Error('O WhatsApp não está conectado'), { code: 'WHATSAPP' });
    return vi.sendToCustomer(cid(req), actor(req), req.params.id, inspectionSender, req.body || {});
  }));
  r.get('/fotos/:id', auth, ver, (req, res) => {
    try {
      const f = vi.photo(cid(req), req.params.id);
      res.set({ 'Content-Type': f.mime, 'Content-Disposition': `${req.query.download === '1' ? 'attachment' : 'inline'}; filename="${f.name}"`, 'Cache-Control': 'private, max-age=3600', 'Content-Security-Policy': "default-src 'none'; img-src 'self'; sandbox" });
      res.send(f.buffer);
    } catch (err) { res.status(err.status || 400).json({ error: err.message }); }
  });

  // ---- multas (docs/MULTAS.md)
  r.get('/multas', auth, ver, wrap((req) => {
    const c = cid(req); const sc = scope(req);
    const info = m.listFinesInfo(c, { q: String(req.query.q || ''), status: String(req.query.status || ''), alert: String(req.query.alert || ''), scope: sc });
    const list = keepInScope(c, sc, info.list, (x) => x.vehicle_id ?? vehicleIdByPlate(c, x.plate));
    // 215 (P-212c): total do filtro para a tela avisar "Mostrando X de Y". 219 (P-215b): o filtro de unidade já vai na
    // consulta (corte e total só do que a pessoa enxerga); o filtro em JavaScript fica como segunda conferência.
    const corte = soTotal(comTotal({ brutas: info.brutas, visiveis: list, teto: info.limite, contar: info.contar }));
    return { list, ...corte, summary: m.finesSummary(c, sc ? new Set(f.listVehicles(c, { scope: sc }).map((v) => v.plate)) : null), status: m.FINE_STATUS, charge: m.CHARGE, default_days: m.DEFAULT_DAYS };
  }));
  r.get('/multas/quem', auth, ver, wrap((req) => {
    const plate = f.normPlate(req.query.plate); const date = String(req.query.date || '');
    if (!vehicleInScope(cid(req), scope(req), vehicleIdByPlate(cid(req), plate))) return { use: null };
    return { use: f.isPlate(plate) && /^\d{4}-\d{2}-\d{2}$/.test(date) ? m.whoHadIt(cid(req), plate, date) : null };
  }));
  r.post('/multas', auth, editar, wrap((req) => {
    if (!vehicleInScope(cid(req), scope(req), vehicleIdByPlate(cid(req), f.normPlate(req.body?.plate)))) throw outOfScope('Esta placa não é de um carro das suas unidades');
    return m.createFine(cid(req), actor(req), req.body || {});
  }));
  r.get('/multas/:id', auth, ver, wrap((req) => m.getFine(cid(req), req.params.id)));
  r.put('/multas/:id', auth, editar, wrap((req) => m.updateFine(cid(req), actor(req), req.params.id, req.body || {})));
  r.post('/multas/:id/avisar', auth, editar, wrap((req) => m.askCustomer(cid(req), actor(req), req.params.id, staffCreateRequest, req.body || {})));
  return r;
}
