import express from 'express';
import { db } from '../db.js';
import { companyOf, audit, setCompanySetting } from '../core/tenancy.js';
import { requirePerm, can, userPermissions, PERMISSIONS, HUMAN_ONLY } from '../core/permissions.js';
import * as catalog from './catalog.js';
import * as resv from './reservations.js';
import * as pay from './payments.js';
import { brl, calendarLabel183, composicaoDaCotacao, calendarAviso193 } from './pricing.js';
import { linkReservation } from '../crm/customers.js';
import { lionSettings } from './agent.js';
import { aiEnabled } from '../ai.js';
import { dashboard } from './dashboard.js';
import { unitScope, keepReservationsInScope, reservationGuard } from '../core/escopo.js'; // M07: Painel do gestor por unidade para o restrito; 138: pedidos por unidade
import { recordManualChange } from '../precificacao.js';
import { assistenteRouter } from './assistente.js'; // 132: Lion assistente interno
import { gestaoRouter } from './gestao.js'; // 140: setor de cada assunto, FAQ, feedback e indicadores do Lion
import { modeloFotoRouter } from './modelo-foto.js'; // 148: foto do modelo de veículo por arquivo
import { conferirPedidoNovo, conferirTrocaDeCliente } from '../crm/carteira-197.js'; // 197: restrição por carteira (pedido novo)
import { fichaVersionada } from '../core/trava-otimista.js'; // 212: aviso de "alterado por outra pessoa"
import { comTotal, soTotal } from '../core/lista-teto.js'; // 215 (P-212c): total do filtro nas listas com teto

// ---------------------------------------------------------------------------
// API do módulo comercial (LION PRICE + LION SALES + CHECKOUT).
// Todas as rotas exigem login (auth) e usam a empresa do usuário logado.
// Documentação: docs/API.md
// ---------------------------------------------------------------------------

export function lionRouter({ auth, sendText, recordOutgoing }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const out = errorPayload(err);
      if (out.status >= 500) console.error('Comercial:', err);
      res.status(out.status).json(out.body);
    }
  };
  const perm = (p) => (req, res, next) => { try { requirePerm(actor(req), p); next(); } catch (err) { res.status(403).json({ error: err.message, code: err.code }); } };

  r.use('/assistente', assistenteRouter({ auth })); // 132: painel interno do Lion (só texto; não executa nada)
  r.use('/gestao', gestaoRouter({ auth })); // 140: gestão do Lion (só pessoas)
  r.use(modeloFotoRouter({ auth })); // 148: /models/:id/foto (reservas.ver para ver; precos.gerenciar para enviar/remover)

  // ----- painel executivo (só leitura) -----
  // M07: o restrito às suas unidades vê os cartões com unidade só das unidades dele (src/lion/dashboard.js)
  r.get('/dashboard', auth, perm('painel.ver'), wrap((req) => dashboard(cid(req), { period: req.query.period, from: req.query.from, to: req.query.to, scope: unitScope(req.user, cid(req)), user_id: req.user.id })));

  // ----- catálogo e preços -----
  r.get('/catalog', auth, perm('reservas.ver'), wrap((req) => ({ ...catalogFor(cid(req), req.user), payments: pay.paymentStatus(cid(req)), lion: { ...lionSettings(cid(req)), ai: aiEnabled() }, my_permissions: [...userPermissions(req.user)] })));
  r.put('/categories/:id', auth, perm('precos.gerenciar'), wrap((req) => {
    const before = db.prepare('SELECT daily_cents FROM vehicle_categories WHERE id = ? AND company_id = ?').get(Number(req.params.id), cid(req));
    catalog.saveCategory(cid(req), req.params.id, req.body || {});
    const after = db.prepare('SELECT daily_cents FROM vehicle_categories WHERE id = ? AND company_id = ?').get(Number(req.params.id), cid(req));
    if (before && after) recordManualChange(cid(req), req.user.id, req.params.id, before.daily_cents, after.daily_cents); // M18: histórico da diária
    audit(cid(req), { type: 'user', id: req.user.id }, 'precos.categoria', 'category', req.params.id); return { ok: true }; }));
  r.post('/models', auth, perm('precos.gerenciar'), wrap((req) => { const id = catalog.saveModel(cid(req), null, req.body || {}); audit(cid(req), { type: 'user', id: req.user.id }, 'precos.veiculo_criado', 'model', id); return { id }; }));
  r.put('/models/:id', auth, perm('precos.gerenciar'), wrap((req) => { catalog.saveModel(cid(req), req.params.id, req.body || {}); audit(cid(req), { type: 'user', id: req.user.id }, 'precos.veiculo', 'model', req.params.id); return { ok: true }; }));
  r.put('/km-prices', auth, perm('precos.gerenciar'), wrap((req) => { const b = req.body || {}; catalog.saveKmPrices(cid(req), b.category_id, b.model_id, b.prices || {}); audit(cid(req), { type: 'user', id: req.user.id }, 'precos.km', 'category', b.category_id, { model_id: b.model_id || 0 }); return { ok: true }; }));
  r.put('/protections/:code', auth, perm('precos.gerenciar'), wrap((req) => { catalog.saveProtection(cid(req), req.params.code, req.body || {}); audit(cid(req), { type: 'user', id: req.user.id }, 'precos.protecao', 'protection', req.params.code, { rate_ppm: req.body?.rate_ppm }); return { ok: true }; }));
  r.put('/fees/:code', auth, perm('precos.gerenciar'), wrap((req) => { catalog.saveFee(cid(req), req.params.code, req.body || {}); audit(cid(req), { type: 'user', id: req.user.id }, 'precos.adicional', 'fee', req.params.code); return { ok: true }; }));
  r.put('/settings', auth, perm('precos.gerenciar'), wrap((req) => {
    const b = req.body || {};
    if (b.proposal_validity_hours != null) {
      const h = Math.round(Number(b.proposal_validity_hours));
      if (!(h >= 1 && h <= 720)) throw Object.assign(new Error('Validade da proposta: de 1 a 720 horas'), { code: 'VALOR_INVALIDO' });
      setCompanySetting(cid(req), 'proposal_validity_hours', h);
    }
    if (b.payment_provider != null) {
      if (req.user.role !== 'admin') throw Object.assign(new Error('Apenas administradores'), { status: 403 });
      const p = String(b.payment_provider);
      if (p !== 'desativado' && !Object.hasOwn(pay.ADAPTERS, p)) throw Object.assign(new Error('Gateway desconhecido'), { code: 'VALOR_INVALIDO' });
      setCompanySetting(cid(req), 'payment_provider', p);
    }
    if (b.lion_enabled != null || b.lion_department_id != null || b.lion_default_km != null) {
      if (req.user.role !== 'admin') throw Object.assign(new Error('Apenas administradores'), { status: 403 });
      if (b.lion_default_km != null) {
        if (!['1', '100', '300', '1000', 'livre'].includes(String(b.lion_default_km))) throw Object.assign(new Error('Pacote de km inválido'), { code: 'VALOR_INVALIDO' });
        setCompanySetting(cid(req), 'lion_default_km', String(b.lion_default_km));
      }
      if (b.lion_department_id != null) {
        const dep = db.prepare('SELECT id FROM departments WHERE id = ?').get(Number(b.lion_department_id));
        if (Number(b.lion_department_id) && !dep) throw Object.assign(new Error('Setor não encontrado'), { code: 'VALOR_INVALIDO' });
        setCompanySetting(cid(req), 'lion_department_id', Number(b.lion_department_id) || 0);
      }
      if (b.lion_enabled != null) {
        const on = !!b.lion_enabled;
        if (on && !aiEnabled()) throw Object.assign(new Error('Configure a chave da IA antes de ligar o Lion (Ajustes › IA)'), { code: 'IA_DESATIVADA' });
        if (on && !lionSettings(cid(req)).department_id) throw Object.assign(new Error('Escolha o setor em que o Lion vai cotar'), { code: 'VALOR_INVALIDO' });
        setCompanySetting(cid(req), 'lion_enabled', on ? '1' : '0');
      }
      audit(cid(req), { type: 'user', id: req.user.id }, 'lion.configuracoes', 'company', cid(req), { enabled: b.lion_enabled, department: b.lion_department_id, km: b.lion_default_km });
    }
    audit(cid(req), { type: 'user', id: req.user.id }, 'precos.configuracoes', 'company', cid(req), { validity: b.proposal_validity_hours, provider: b.payment_provider });
    return { ok: true };
  }));

  // ----- cotação (calculada SEMPRE no servidor) -----
  r.post('/quote', auth, wrap((req) => { const q = resv.quote(cid(req), actor(req), req.body || {}); return { ...q, composicao: composicaoDaCotacao(q) }; })); // 193 (P-183h): a composição acompanha a resposta (não entra na proposta gravada nem no hash)

  // ----- pedidos de reserva -----
  r.use('/reservations/:id', reservationGuard(auth, 'reserva')); // 138: restrito às suas unidades — pedido de outra unidade = 404
  r.get('/reservations', auth, perm('reservas.ver'), wrap((req) => {
    const sc = unitScope(req.user, cid(req));
    const info = resv.listRequestsInfo(cid(req), { status: String(req.query.status || ''), q: String(req.query.q || ''), scope: sc });
    const list = keepReservationsInScope(cid(req), sc, info.list, (x) => x.id);
    // 215 (P-212c): total do filtro para a tela avisar "Mostrando X de Y". 219 (P-215b): o filtro de unidade já vai na
    // consulta (corte e total só do que a pessoa enxerga); o filtro em JavaScript fica como segunda conferência.
    return { list, ...soTotal(comTotal({ brutas: info.brutas, visiveis: list, teto: info.limite, contar: info.contar })), statuses: resv.STATUS };
  }));
  r.post('/reservations', auth, wrap((req) => {
    conferirPedidoNovo(cid(req), actor(req), req.body || {}, 'abrir reserva nova para ele'); // 197: restrito à própria carteira
    const out = resv.createRequest(cid(req), actor(req), req.body || {});
    try { linkReservation(cid(req), actor(req), out.id); } catch (err) { console.error('CRM: vínculo da reserva falhou:', err.message); }
    return out;
  }));
  r.use('/reservations/:id', fichaVersionada(auth, { tabela: 'reservation_requests', rotulo: 'esta reserva', entidades: ['reservation'], perms: ['reservas.criar'], // 212
    ignorar: ['local_notes', 'local_updated_by', 'local_updated_at'] }));
  r.get('/reservations/:id', auth, perm('reservas.ver'), wrap((req) => resv.requestDetail(cid(req), req.params.id)));
  r.put('/reservations/:id', auth, wrap((req) => {
    // 199 (P-197b): trocar o cliente da reserva = pedido novo para o cliente de destino (só quem pode alterar a reserva chega a ser conferido)
    if (can(actor(req), 'reservas.criar')) conferirTrocaDeCliente(cid(req), actor(req), resv.getRequest(cid(req), req.params.id), req.body || {});
    return resv.updateProposal(cid(req), actor(req), req.params.id, req.body || {});
  }));
  r.post('/reservations/:id/decision', auth, wrap((req) => resv.decide(cid(req), actor(req), req.params.id, req.body?.decision, req.body?.justification)));
  // local de entrega/retirada (Missão 074): fora da proposta travada, não muda versão nem aprovação
  r.put('/reservations/:id/local', auth, perm('reservas.ver'), wrap((req) => resv.updateLocal(cid(req), actor(req), req.params.id, req.body || {})));
  r.post('/reservations/:id/cancel', auth, wrap((req) => resv.cancelRequest(cid(req), actor(req), req.params.id, req.body?.justification)));
  r.post('/reservations/:id/checkout', auth, wrap((req) => pay.createCheckout(cid(req), actor(req), req.params.id)));

  // ----- conciliação: dinheiro que chegou sem pedido ativo (ver docs/APROVACAO-E-PAGAMENTOS.md) -----
  r.get('/payments/conciliacao', auth, perm('pagamentos.liberar'), wrap((req) => pay.conciliacaoPendente(cid(req))));
  r.post('/payments/:id/conciliar', auth, wrap((req) => pay.resolverConciliacao(cid(req), actor(req), req.params.id, req.body?.justification)));

  // Envia a cotação (texto) para o cliente pelo WhatsApp da conversa ligada ao pedido
  r.post('/reservations/:id/send', auth, perm('reservas.criar'), wrap(async (req) => {
    const d = resv.requestDetail(cid(req), req.params.id);
    if (!d.chat_id || !resv.isIndividualChat(d.chat_id)) throw Object.assign(new Error('Este pedido não está ligado a uma conversa do WhatsApp'), { code: 'SEM_CONVERSA' });
    const text = proposalText(d);
    const sent = await sendText(d.chat_id, text);
    recordOutgoing(d.chat_id, sent, text, req.user);
    audit(cid(req), { type: 'user', id: req.user.id }, 'reserva.proposta_enviada', 'reservation', d.id, { version: d.version });
    return { ok: true };
  }));

  // ----- usuários: permissões avulsas (só administrador) -----
  r.get('/permissions', auth, wrap(() => ({ all: PERMISSIONS, human_only: [...HUMAN_ONLY] })));
  r.put('/users/:id/permissions', auth, wrap((req) => {
    if (req.user.role !== 'admin') throw Object.assign(new Error('Apenas administradores'), { status: 403 });
    const u = db.prepare('SELECT id FROM users WHERE id = ? AND company_id = ?').get(Number(req.params.id), cid(req));
    if (!u) throw Object.assign(new Error('Usuário não encontrado'), { status: 404 });
    const list = (Array.isArray(req.body?.permissions) ? req.body.permissions : []).filter((p) => PERMISSIONS[p]);
    db.prepare('UPDATE users SET permissions = ? WHERE id = ?').run(JSON.stringify([...new Set(list)]), u.id);
    audit(cid(req), { type: 'user', id: req.user.id }, 'usuario.permissoes', 'user', u.id, { permissions: list });
    return { ok: true };
  }));
  return r;
}

/**
 * Resposta de erro da API. Erro previsto (código de negócio ou 4xx) mostra a mensagem;
 * o resto vira "erro interno" sem detalhes para quem está do lado de fora.
 */
export function errorPayload(err) {
  const code = typeof err?.code === 'string' ? err.code : null;
  const status = Number(err?.status);
  const previsto = (code && /^[A-Z][A-Z0-9_]+$/.test(code) && !/^(SQLITE_|ERR_)/.test(code)) || (status >= 400 && status < 500);
  if (!previsto) return { status: 500, body: { error: 'Erro interno. Tente de novo; se continuar, fale com o suporte.', code: 'ERRO_INTERNO' } };
  return { status: status >= 400 ? status : 400, body: { error: err.message, code } };
}

const CUSTOS = ['acquisition_cents', 'monthly_cost_cents', 'market_value_cents'];
/** Catálogo para quem consulta preços: custos e valor de mercado do veículo só para quem edita preços. */
export function catalogFor(companyId, user) {
  const completo = catalog.getCatalog(companyId);
  if (userPermissions(user).has('precos.gerenciar')) return completo;
  return { ...completo, models: completo.models.map((m) => Object.fromEntries(Object.entries(m).filter(([k]) => !CUSTOS.includes(k)))) };
}

/** Webhook dos gateways: sem login, validado por assinatura. Precisa do corpo bruto (req.rawBody). */
export function paymentWebhookHandler(req, res) {
  const out = pay.handleWebhook(String(req.params.provider), req.rawBody, req.headers, req.body);
  res.status(out.status).json(out.body);
}

/** Texto da proposta para o WhatsApp. */
export function proposalText(d) {
  const q = d.quote; const v = q.vehicle;
  const fmtD = (s) => (s ? new Date(s * 1000).toLocaleString('pt-BR', { timeZone: 'America/Cuiaba', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : null);
  const lines = [
    `*Proposta ${d.code}* (versão ${d.version})`,
    `🚗 *${v.brand} ${v.model}${v.year ? ` ${v.year}` : ''}* — ${v.category} ou similar`,
    q.period?.start_at ? `📅 Retirada: ${fmtD(q.period.start_at)}\n📅 Devolução: ${fmtD(q.period.end_at)}` : null,
    `🗓️ ${q.days} diária${q.days > 1 ? 's' : ''}`,
    `🛣️ ${q.km.label}${q.km.franchiseKm ? ` (franquia total de ${q.km.franchiseKm.toLocaleString('pt-BR')} km)` : ''}`,
    '',
    `Locação${q.rental.calendar ? ` (diária base ${brl(q.rental.dailyCents)} × ${q.days})` : ''}: ${brl(q.rental.cents - (q.rental.calendar?.cents || 0))}`,
    q.rental.calendar ? `Acréscimo de calendário (${calendarLabel183(q.rental.calendar)}): ${brl(q.rental.calendar.cents)}` : null, // 183
    `Quilometragem: ${brl(q.km.cents)}`,
    q.discount.cents ? `Desconto (${q.discount.pct}%): −${brl(q.discount.cents)}` : null,
    q.protection ? `Proteção ${q.protection.name}: ${brl(q.protection.cents)}` : 'Proteção: não incluída',
    ...q.fees.map((f) => `${f.name}: ${brl(f.cents)}`),
    `*Total: ${brl(q.totalCents)}*`,
    ...(calendarAviso193(q) ? ['', `_${calendarAviso193(q)}_`] : []), // 193 (P-183h)
    '',
    `_Valores sujeitos à disponibilidade e à aprovação da reserva pela nossa equipe. Proposta válida por ${q.validity_hours} horas._`,
  ];
  return lines.filter((l) => l !== null).join('\n');
}
