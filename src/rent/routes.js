// API do SAL RENT (/api/rent): mapa de disponibilidade, bloqueios, regras de devolução,
// prorrogação, fechamento da locação e lista de espera. Documentação: docs/LOCACOES.md.
import express from 'express';
import { companyOf } from '../core/tenancy.js';
import { requirePerm, can } from '../core/permissions.js';
import * as L from './locacoes.js';
import * as F from './fechamento.js';
import * as T from './troca.js'; // 102: troca de categoria
import * as C from './config.js'; // 102: opções, mapa pela Frota/unidade, unidade do pedido
import { db } from '../db.js';
import { levarTeto, comLista, tetoDe } from '../core/lista-teto.js'; // 221 (P-219a): listas com teto informam o total
import { unitScope, keepReservationsInScope, reservationGuard } from '../core/escopo.js'; // 138: pedidos por unidade (restrito)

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
  // 221 (P-219a): o escopo de unidade vai na consulta (corte e total só do que a pessoa enxerga); a conferência em JavaScript continua
  const noEscopo = (req, lista, rid) => levarTeto(lista, keepReservationsInScope(cid(req), sc(req), lista, rid));

  r.get('/meta', auth, ver, wrap((req) => {
    const a = actor(req);
    return {
      perms: { gerenciar: can(a, 'locacoes.gerenciar'), fechar: can(a, 'locacoes.fechar'), aprovar: can(a, 'reservas.aprovar'), criar: can(a, 'reservas.criar'),
        regras: can(a, 'precos.gerenciar'), contratos: can(a, 'contratos.emitir'), financeiro: can(a, 'financeiro.editar') },
      ext_status: L.EXT_STATUS, wait_status: L.WAIT_STATUS, rule_fields: L.RULE_FIELDS,
      categories: L.listRules(cid(req)).categories.map((c) => ({ id: c.id, name: c.name })),
      change_status: T.CHANGE_STATUS, change_kind: T.CHANGE_KIND, options: C.getOptions(cid(req)), units: C.selectableUnits(cid(req), a),
    };
  }));
  // 102: opção "Mapa pela Frota" desligada (padrão) = mapa de sempre; ligada, aceita ?unit_id=
  r.get('/disponibilidade', auth, ver, wrap((req) => C.mapFor(cid(req), actor(req), { from: req.query.from, days: req.query.days, unit_id: req.query.unit_id })));

  // 102: opções da empresa (todas desligadas por padrão; a decisão de ligar é do dono)
  r.get('/opcoes', auth, ver, wrap((req) => C.getOptions(cid(req))));
  r.put('/opcoes/:key', auth, wrap((req) => C.setOption(cid(req), actor(req), req.params.key, b(req).on)));

  // 102: troca de categoria (upgrade/downgrade) com decisão humana
  // 138: restrito às suas unidades — pedido de outra unidade some das listas e responde 404 (antes das rotas com :id)
  const sc = (req) => unitScope(req.user, cid(req));
  const resvOf = (table) => (c, id) => db.prepare(`SELECT reservation_id FROM ${table} WHERE id = ? AND company_id = ?`).pluck().get(id, c);
  r.use('/reservas/:id', reservationGuard(auth, 'reserva'));
  r.use('/trocas/:id', reservationGuard(auth, resvOf('rent_category_changes')));
  r.use('/prorrogacoes/:id', reservationGuard(auth, resvOf('rent_extensions')));
  r.use('/fechamentos/:id', reservationGuard(auth, resvOf('rent_closings')));
  r.get('/trocas', auth, ver, wrap((req) => comLista(noEscopo(req, T.listChanges(cid(req), { status: String(req.query.status || ''), scope: sc(req) })))));
  r.get('/reservas/:id/trocas', auth, ver, wrap((req) => ({ list: T.listChanges(cid(req), { reservationId: Number(req.params.id) }) })));
  r.post('/reservas/:id/trocas/simular', auth, wrap((req) => T.requestChange(cid(req), actor(req), req.params.id, b(req), { simulate: true })));
  r.post('/reservas/:id/trocas', auth, wrap((req) => T.requestChange(cid(req), actor(req), req.params.id, b(req))));
  r.post('/trocas/:id/decidir', auth, wrap((req) => T.decideChange(cid(req), actor(req), req.params.id, b(req))));
  r.post('/trocas/:id/cancelar', auth, wrap((req) => T.cancelChange(cid(req), actor(req), req.params.id, b(req).reason)));

  // 102: unidade do pedido (e do contrato ativo), para os filtros por unidade
  r.get('/reservas/:id/unidade', auth, ver, wrap((req) => C.reservationUnit(cid(req), req.params.id)));
  r.put('/reservas/:id/unidade', auth, wrap((req) => C.setReservationUnit(cid(req), actor(req), req.params.id, b(req).unit_id)));

  r.get('/regras', auth, ver, wrap((req) => L.listRules(cid(req))));
  r.put('/regras/:categoryId', auth, wrap((req) => L.saveRule(cid(req), actor(req), req.params.categoryId, b(req))));

  r.get('/bloqueios', auth, ver, wrap((req) => comLista(L.listBlocks(cid(req), { all: req.query.all === '1' }))));
  r.post('/bloqueios', auth, wrap((req) => L.createBlock(cid(req), actor(req), b(req))));
  r.post('/bloqueios/:id/remover', auth, wrap((req) => L.removeBlock(cid(req), actor(req), req.params.id, b(req).reason)));

  r.get('/prorrogacoes', auth, ver, wrap((req) => comLista(noEscopo(req, L.listExtensions(cid(req), { status: String(req.query.status || ''), scope: sc(req) })))));
  r.get('/reservas/:id/prorrogacoes', auth, ver, wrap((req) => ({ list: L.listExtensions(cid(req), { reservationId: Number(req.params.id) }) })));
  r.post('/reservas/:id/prorrogacoes/simular', auth, wrap((req) => L.requestExtension(cid(req), actor(req), req.params.id, b(req), { simulate: true })));
  r.post('/reservas/:id/prorrogacoes', auth, wrap((req) => L.requestExtension(cid(req), actor(req), req.params.id, b(req))));
  r.post('/prorrogacoes/:id/decidir', auth, wrap((req) => L.decideExtension(cid(req), actor(req), req.params.id, b(req))));
  r.post('/prorrogacoes/:id/cancelar', auth, wrap((req) => L.cancelExtension(cid(req), actor(req), req.params.id, b(req).reason)));

  r.get('/fechamentos', auth, ver, wrap((req) => {
    const list = noEscopo(req, F.listClosings(cid(req), { status: String(req.query.status || ''), scope: sc(req) }));
    const aFechar = noEscopo(req, F.toClose(cid(req), { scope: sc(req) }), (x) => x.id);
    return { ...comLista(list), a_fechar: aFechar, a_fechar_teto: tetoDe(aFechar) }; // 221: `a_fechar_teto` = { total, limite, cortada } da fila "A fechar"
  }));
  r.get('/fechamentos/:id', auth, ver, wrap((req) => F.closingDetail(cid(req), req.params.id)));
  r.post('/fechamentos/:id/cancelar', auth, wrap((req) => F.cancelClosing(cid(req), actor(req), req.params.id, b(req).reason)));
  r.post('/reservas/:id/fechamento/simular', auth, ver, wrap((req) => F.previewClosing(cid(req), req.params.id, b(req))));
  r.post('/reservas/:id/fechamento', auth, wrap((req) => F.confirmClosing(cid(req), actor(req), req.params.id, b(req))));

  r.get('/espera', auth, ver, wrap((req) => comLista(L.listWaitlist(cid(req), { status: String(req.query.status ?? 'abertos') }))));
  r.post('/espera', auth, wrap((req) => L.addWaitlist(cid(req), actor(req), b(req))));
  r.post('/espera/:id/situacao', auth, wrap((req) => L.setWaitStatus(cid(req), actor(req), req.params.id, b(req).status, b(req).notes)));
  r.post('/espera/:id/converter', auth, wrap((req) => L.convertWaitlist(cid(req), actor(req), req.params.id, b(req))));
  return r;
}
