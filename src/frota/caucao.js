// ---------------------------------------------------------------------------
// CAUÇÃO da locação (085): pré-autorização no cartão pelo Asaas, ligada à saída do carro, e caução manual
// (dinheiro, Pix ou depósito recebido no balcão). Documentação: docs/PAGAMENTOS.md (seção "Caução no cartão") e
// docs/FROTA.md / docs/CONTRATOS.md. Chamadas ao Asaas: src/pagamentos/preautorizacao.js (endpoints conferidos).
//
// FLUXO DO CARTÃO
//   1) Carro saiu (fleet_uses aberto, locação/substituto): "Caução no cartão" → valor (padrão = regra "caucao" do
//      contrato, Comercial › Contratos › Dados da empresa) → a SAL cria a pré-autorização no Asaas e mostra o LINK
//      para o cliente digitar o cartão na página do Asaas (nenhum dado de cartão passa pela SAL). Situação:
//      "aguardando autorização".
//   2) Webhook PAYMENT_AUTHORIZED (ou "Atualizar", que consulta o Asaas) → "autorizada", com a data PREVISTA de
//      expiração (autorizada em + prazo em dias configurado na empresa; o Asaas reverte sozinho no fim do prazo).
//   3) Na devolução, uma PESSOA decide: "Liberar caução" (remove a pré-autorização) ou "Capturar" o total ou uma
//      parte, com motivo (avaria, multa, combustível, km, limpeza, atraso, outro). Captura parcial = o Asaas captura
//      o valor inteiro e a SAL estorna a diferença na mesma hora (a API não documenta captura parcial).
//   4) Passou a data prevista sem decisão → "expirada". Alerta quando faltar pouco para expirar com o carro fora.
// QUEM FAZ O QUÊ
//   - Gerar o link / registrar caução manual: pessoa com "frota.editar" ou "financeiro.editar".
//   - CAPTURAR, LIBERAR, DEVOLVER e RETER: decisão HUMANA, só com "financeiro.editar" (HUMAN_ONLY). O Lion nunca.
//   - Prazo da pré-autorização (empresa) e "Aplicar no Asaas": administrador ou "integracoes.gerenciar".
//   - Ver: "frota.ver" ou "financeiro.ver", sempre dentro do escopo de unidade do carro.
//   Tudo auditado (audit_log) e com histórico próprio (fleet_deposit_events); chamadas externas no log de integração.
// SEM CHAVE DO ASAAS: a opção aparece "aguardando P-05", nada é gerado nem simulado; a caução manual continua.
// Webhook: o mesmo das faturas (/webhooks/pagamentos/asaas/:empresa), idempotente pelo id do evento (gateway_events);
//   src/pagamentos/index.js entrega aqui o evento de uma cobrança que for caução (setCaucaoHandler).
// A caução manual só REGISTRA o que aconteceu no balcão: nenhum dinheiro é movimentado pelo sistema.
// ---------------------------------------------------------------------------
import express from 'express';
import { db } from '../db.js';
import { migration } from '../core/migrate.js';
import { audit, companyOf, companySetting, setCompanySetting } from '../core/tenancy.js';
import { PermissionError, can } from '../core/permissions.js';
import { logIntegration } from '../core/integracoes-log.js';
import { scopeOf, assertVehicleInScope, keepInScope, reservationGuard } from '../core/escopo.js';
import { readCredential } from '../integracoes.js';
import { contractRules } from '../contracts/store.js';
import { KEY, estado as gatewayEstado, ambienteOf, setCaucaoHandler } from '../pagamentos/index.js';
import { GatewayError } from '../pagamentos/adaptador.js';
import * as pre from '../pagamentos/preautorizacao.js';
import './checkout.js'; // 070 (fleet_uses.reservation_id/contract_id) antes da 085
import { exclusivo } from '../core/exclusivo.js'; // 212

migration('085_caucao_cartao', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS fleet_deposits (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    use_id INTEGER NOT NULL,                    -- saída do carro (fleet_uses)
    vehicle_id INTEGER NOT NULL,
    reservation_id INTEGER, contract_id INTEGER,
    method TEXT NOT NULL,                       -- cartao | dinheiro | pix | deposito
    status TEXT NOT NULL,                       -- cartão: preparando | aguardando | autorizada | capturada | capturada_parcial | liberada | cancelada | expirada | falhou
                                                -- manual: recebida | devolvida | retida | retida_parcial
    amount_cents INTEGER NOT NULL,
    customer_name TEXT, customer_doc TEXT,
    provider TEXT, environment TEXT,            -- asaas | sandbox/producao (cartão)
    provider_ref TEXT, provider_customer TEXT, link_url TEXT,
    prazo_dias INTEGER,                         -- prazo configurado quando a pré-autorização foi criada
    authorized_at INTEGER, expires_at INTEGER,  -- expires_at = PREVISÃO (autorizada em + prazo)
    captured_cents INTEGER,                     -- capturado / retido
    reason_kind TEXT, reason TEXT,              -- motivo da captura/retenção (ou da liberação)
    decided_by INTEGER, decided_at INTEGER,
    note TEXT,                                  -- avisos (falha, estorno da diferença pendente…), sem segredo
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_fdep_use ON fleet_deposits(company_id, use_id);
  CREATE INDEX IF NOT EXISTS idx_fdep_status ON fleet_deposits(company_id, status);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_fdep_ref ON fleet_deposits(company_id, provider, provider_ref) WHERE provider_ref IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS idx_fdep_open ON fleet_deposits(use_id) WHERE status IN ('preparando', 'aguardando', 'autorizada', 'recebida');
  CREATE TABLE IF NOT EXISTS fleet_deposit_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    deposit_id INTEGER NOT NULL,
    kind TEXT NOT NULL,
    detail TEXT,
    user_id INTEGER,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_fdep_ev ON fleet_deposit_events(deposit_id, id);`);
});

export const STATUS = {
  preparando: 'Sendo gerada', aguardando: 'Aguardando o cliente autorizar no cartão', autorizada: 'Autorizada (valor reservado no cartão)',
  capturada: 'Capturada (total)', capturada_parcial: 'Capturada em parte (diferença estornada)', liberada: 'Liberada', cancelada: 'Link cancelado',
  expirada: 'Expirada (reserva desfeita pelo prazo)', falhou: 'Falhou ao gerar',
  recebida: 'Recebida no balcão', devolvida: 'Devolvida ao cliente', retida: 'Retida (total)', retida_parcial: 'Retida em parte',
};
export const METODOS = { cartao: 'Cartão (pré-autorização no Asaas)', dinheiro: 'Dinheiro', pix: 'Pix', deposito: 'Depósito / transferência' };
export const MOTIVOS = { avaria: 'Avaria', multa: 'Multa de trânsito', combustivel: 'Combustível', km: 'Km excedente', limpeza: 'Limpeza', atraso: 'Atraso na devolução', chave: 'Chave/documento', outro: 'Outro' };
const OPEN = ['preparando', 'aguardando', 'autorizada', 'recebida'];
const PRAZO_KEY = 'caucao_prazo_dias';
export const ALERTA_HORAS = 48; // avisa quando faltar isto (ou menos) para expirar com o carro fora
const PROVIDER = 'asaas';
const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const txt = (v, max = 300) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const brl = (c) => `R$ ${(Number(c || 0) / 100).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
const isoDay = (ts = Date.now() / 1000) => new Date((ts - 4 * 3600) * 1000).toISOString().slice(0, 10); // Cuiabá
const brDate = (ts) => (ts ? isoDay(ts).split('-').reverse().join('/') : '');
/** "1.234,56" / "1234.56" / 123456 (centavos, número) → centavos. */
function cents(v) {
  if (typeof v === 'number') return Number.isInteger(v) ? v : NaN;
  const s = String(v ?? '').replace(/[R$\s]/g, '');
  if (!s) return null;
  const n = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s);
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
}

// ---------- fetch (os testes trocam por um falso, sem rede) ----------
let fetchImpl = null;
export function setFetch(fn) { fetchImpl = typeof fn === 'function' ? fn : null; }
function cfgOf(cid, ambiente = null) {
  const sys = { type: 'system' };
  return { apiKey: readCredential(cid, KEY, 'api_key', sys), ambiente: ambiente || ambienteOf(cid), fetch: fetchImpl || undefined, userAgent: 'SAL-Plataforma' };
}

// ---------- quem pode ----------
function human(actor, msg = 'Somente pessoas da equipe mexem na caução. O Lion não gera, não captura e não libera caução.') {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError(msg);
  return actor.user;
}
function operador(actor) {
  const u = human(actor);
  if (!can(actor, 'frota.editar') && !can(actor, 'financeiro.editar')) throw new PermissionError('Sem permissão: registrar caução (Frota: editar ou Financeiro: editar)');
  return u;
}
function decisor(actor) {
  const u = human(actor, 'Capturar, liberar, devolver ou reter caução é decisão de uma PESSOA do financeiro. O Lion nunca faz isso.');
  if (!can(actor, 'financeiro.editar')) throw new PermissionError('Sem permissão: capturar ou liberar caução é do financeiro ("Financeiro: editar")');
  return u;
}
function gestor(actor) {
  const u = human(actor);
  if (u.role !== 'admin' && !can(actor, 'integracoes.gerenciar')) throw new PermissionError('Sem permissão: só administrador ou quem tiver "Integrações: gerenciar"');
  return u;
}
function leitor(actor) {
  human(actor, 'O Lion não consulta caução.');
  if (!can(actor, 'frota.ver') && !can(actor, 'financeiro.ver')) throw new PermissionError('Sem permissão: ver caução (Frota: ver ou Financeiro: ver)');
}
const who = (u) => ({ type: 'user', id: u.id });

// ---------- configuração ----------
export const prazoDias = (cid) => {
  const n = Number(companySetting(cid, PRAZO_KEY, String(pre.PRAZO.padrao)));
  return Number.isInteger(n) && n >= pre.PRAZO.min && n <= pre.PRAZO.max_locadora ? n : pre.PRAZO.padrao;
};
export function config(cid, actor) {
  leitor(actor);
  const g = gatewayEstado(cid);
  return {
    gateway: { situacao: g.situacao, pronto: g.pronto, baixa_automatica: g.baixa_automatica, ambiente: g.ambiente, ambiente_label: g.ambiente_label },
    cartao_disponivel: g.pronto,
    aviso_cartao: g.pronto ? (g.ambiente === 'sandbox' ? 'Ambiente de TESTES (sandbox): a pré-autorização não vale de verdade.' : null)
      : 'Caução no cartão aguardando a integração de pagamento (falta a chave do Asaas na Central de integrações). Nada é gerado nem simulado; a caução manual (dinheiro/Pix/depósito) continua.',
    valor_padrao_cents: Number(contractRules(cid).caucao) || 0,
    valor_padrao_origem: 'Comercial › Contratos › Dados da empresa › "Caução (pré-autorização no cartão)"',
    prazo_dias: prazoDias(cid), prazo: pre.PRAZO, alerta_horas: ALERTA_HORAS,
    status: STATUS, metodos: METODOS, motivos: MOTIVOS,
    pode_gerar: can(actor, 'frota.editar') || can(actor, 'financeiro.editar'), pode_decidir: can(actor, 'financeiro.editar'),
    pode_configurar: actor.user.role === 'admin' || can(actor, 'integracoes.gerenciar'),
  };
}
export function salvarConfig(cid, actor, b = {}) {
  const u = gestor(actor);
  const n = Number(b.prazo_dias);
  if (!Number.isInteger(n) || n < pre.PRAZO.min || n > pre.PRAZO.max_locadora) throw fail('PRAZO', `Prazo inválido: de ${pre.PRAZO.min} a ${pre.PRAZO.max_locadora} dias (acima de ${pre.PRAZO.max_comum} só para conta enquadrada como locadora, MCC 7512)`);
  const antes = prazoDias(cid);
  setCompanySetting(cid, PRAZO_KEY, String(n));
  audit(cid, who(u), 'caucao.prazo', 'company', cid, { de: antes, para: n });
  return config(cid, actor);
}
/** Grava o prazo também na conta do Asaas (POST /creditCard/preAuthorization/config). */
export async function aplicarPrazoNoAsaas(cid, actor) {
  const u = gestor(actor);
  const cfg = cfgOf(cid);
  if (!cfg.apiKey) throw fail('SEM_CHAVE', gatewayEstado(cid).aviso, 409);
  const dias = prazoDias(cid);
  try {
    await pre.configurarPrazo(cfg, dias);
  } catch (err) {
    logIntegration(cid, KEY, false, `Prazo da pré-autorização (${dias} dias) recusado pelo Asaas: ${String(err?.message || err).slice(0, 200)}`, { dedupe: 0, actor: 'pessoa' });
    throw err;
  }
  audit(cid, who(u), 'caucao.prazo_asaas', 'company', cid, { dias, ambiente: cfg.ambiente });
  logIntegration(cid, KEY, true, `Prazo da pré-autorização gravado no Asaas: ${dias} dias (${cfg.ambiente})`, { dedupe: 0, actor: 'pessoa' });
  return { ok: true, ...config(cid, actor) };
}

// ---------- leitura ----------
function evento(cid, depId, kind, detail, userId = null) {
  db.prepare('INSERT INTO fleet_deposit_events (company_id, deposit_id, kind, detail, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(cid, depId, kind, String(detail || '').slice(0, 600), userId, now());
}
/** Autorizadas cujo prazo previsto passou → "expirada" (o Asaas reverte a reserva sozinho no fim do prazo). */
export function marcarExpiradas(cid) {
  const t = now();
  const rows = db.prepare("SELECT id FROM fleet_deposits WHERE company_id = ? AND status = 'autorizada' AND expires_at IS NOT NULL AND expires_at < ?").all(cid, t);
  for (const r of rows) {
    const upd = db.prepare("UPDATE fleet_deposits SET status = 'expirada', updated_at = ? WHERE id = ? AND status = 'autorizada'").run(t, r.id);
    if (upd.changes) {
      evento(cid, r.id, 'expirada', 'Prazo da pré-autorização acabou sem captura nem liberação: a reserva no cartão é desfeita pelo Asaas.');
      audit(cid, { type: 'system', id: 'caucao' }, 'caucao.expirada', 'fleet_deposit', r.id, null);
    }
  }
  return rows.length;
}
function out(d) {
  const use = db.prepare('SELECT returned_at, end_date FROM fleet_uses WHERE id = ?').get(d.use_id) || {};
  const t = now();
  const restante = d.status === 'autorizada' && d.expires_at ? d.expires_at - t : null;
  const alerta = d.status === 'autorizada' && !use.returned_at && restante != null && restante <= ALERTA_HORAS * 3600
    ? `A autorização expira em ${brDate(d.expires_at)} e o carro ainda está fora: decida (capturar ou liberar) ou gere nova caução.`
    : d.status === 'expirada' && !use.returned_at ? 'A caução expirou com o carro ainda fora: gere uma nova caução.' : null;
  return {
    ...d, status_label: STATUS[d.status] || d.status, method_label: METODOS[d.method] || d.method, reason_kind_label: MOTIVOS[d.reason_kind] || null,
    expires_date: d.expires_at ? isoDay(d.expires_at) : null, carro_devolvido: !!use.returned_at, alerta,
    events: db.prepare('SELECT kind, detail, user_id, created_at FROM fleet_deposit_events WHERE deposit_id = ? ORDER BY id').all(d.id),
  };
}
function useRow(cid, actor, useId) {
  const u = db.prepare('SELECT * FROM fleet_uses WHERE id = ? AND company_id = ?').get(Number(useId) || 0, cid);
  if (!u) throw fail('NAO_ENCONTRADO', 'Saída do carro não encontrada', 404);
  assertVehicleInScope(cid, scopeOf(actor, cid), u.vehicle_id);
  return u;
}
function depRow(cid, actor, id) {
  const d = db.prepare('SELECT * FROM fleet_deposits WHERE id = ? AND company_id = ?').get(Number(id) || 0, cid);
  if (!d) throw fail('NAO_ENCONTRADO', 'Caução não encontrada', 404);
  assertVehicleInScope(cid, scopeOf(actor, cid), d.vehicle_id);
  return d;
}
/** Cauções de uma saída do carro (com padrão de valor e situação do gateway). */
export function daSaida(cid, actor, useId) {
  leitor(actor);
  const u = useRow(cid, actor, useId);
  marcarExpiradas(cid);
  const list = db.prepare('SELECT * FROM fleet_deposits WHERE company_id = ? AND use_id = ? ORDER BY id DESC').all(cid, u.id).map(out);
  return { use_id: u.id, carro_devolvido: !!u.returned_at, list, aberta: list.find((d) => OPEN.includes(d.status)) || null, config: config(cid, actor) };
}
/** Cauções de um pedido de reserva ou contrato (saídas ligadas a ele). */
export function doVinculo(cid, actor, { reservationId = null, contractId = null }) {
  leitor(actor);
  marcarExpiradas(cid);
  const rows = reservationId
    ? db.prepare('SELECT * FROM fleet_deposits WHERE company_id = ? AND reservation_id = ? ORDER BY id DESC').all(cid, Number(reservationId) || 0)
    : db.prepare('SELECT * FROM fleet_deposits WHERE company_id = ? AND contract_id = ? ORDER BY id DESC').all(cid, Number(contractId) || 0);
  return { list: keepInScope(cid, scopeOf(actor, cid), rows).map(out) };
}
/** Alertas: autorização perto de expirar (ou expirada) com o carro ainda fora. */
export function alertas(cid, actor) {
  leitor(actor);
  marcarExpiradas(cid);
  const lim = now() + ALERTA_HORAS * 3600;
  const rows = db.prepare(`SELECT d.*, v.plate FROM fleet_deposits d JOIN fleet_uses u ON u.id = d.use_id JOIN fleet_vehicles v ON v.id = d.vehicle_id
    WHERE d.company_id = ? AND u.returned_at IS NULL AND ((d.status = 'autorizada' AND d.expires_at IS NOT NULL AND d.expires_at <= ?) OR d.status = 'expirada')
    ORDER BY d.expires_at`).all(cid, lim);
  return { list: keepInScope(cid, scopeOf(actor, cid), rows).map((d) => ({ ...out(d), plate: d.plate })) };
}

// ---------- cartão: gerar / atualizar ----------
function valorDe(cid, b) {
  const v = b.valor === undefined || b.valor === '' || b.valor === null ? Number(contractRules(cid).caucao) || 0 : cents(b.valor);
  if (!Number.isInteger(v) || v <= 0) throw fail('VALOR', 'Informe o valor da caução (maior que zero)');
  if (v > 100000000) throw fail('VALOR', 'Valor da caução alto demais');
  return v;
}
function prepararSaida(cid, actor, useId) {
  const u = useRow(cid, actor, useId);
  if (u.returned_at) throw fail('JA_DEVOLVIDO', 'O carro já foi devolvido: não se gera caução nova para esta saída');
  if (u.kind === 'reserva' || u.kind === 'uso_interno') throw fail('TIPO_SAIDA', 'Caução é só para saída de locação ou carro substituto');
  const aberta = db.prepare(`SELECT id, status FROM fleet_deposits WHERE use_id = ? AND status IN (${OPEN.map(() => '?').join(',')})`).get(u.id, ...OPEN);
  if (aberta) throw fail('CAUCAO_ABERTA', `Esta saída já tem uma caução em aberto (${STATUS[aberta.status]}). Resolva-a antes de registrar outra.`, 409);
  return u;
}

/** Gera a pré-autorização no Asaas e devolve o link para o cliente. */
export async function gerarCartao(cid, actor, useId, b = {}) {
  const user = operador(actor);
  const u = prepararSaida(cid, actor, useId);
  const valor = valorDe(cid, b);
  const st = gatewayEstado(cid);
  if (!st.pronto) throw fail('SEM_CHAVE', 'Caução no cartão aguardando a integração de pagamento: falta a chave do Asaas na Central de integrações. Nada foi gerado. Use a caução manual (dinheiro/Pix/depósito) se for o caso.', 409);
  const doc = String(u.doc || '').replace(/\D/g, '');
  if (doc.length !== 11 && doc.length !== 14) throw fail('DOCUMENTO', 'A saída está sem CPF/CNPJ válido do cliente: corrija a saída antes de gerar a caução no cartão');
  const cust = u.customer_id ? db.prepare('SELECT email FROM customers WHERE id = ? AND company_id = ?').get(u.customer_id, cid) : null;
  const cfg = cfgOf(cid);
  const prazo = prazoDias(cid);
  const t = now();
  let id;
  try {
    id = Number(db.prepare(`INSERT INTO fleet_deposits (company_id, use_id, vehicle_id, reservation_id, contract_id, method, status, amount_cents, customer_name, customer_doc, provider, environment, prazo_dias, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'cartao', 'preparando', ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(cid, u.id, u.vehicle_id, u.reservation_id || null, u.contract_id || null, valor, u.customer_name || null, doc, PROVIDER, cfg.ambiente, prazo, user.id, t, t).lastInsertRowid);
  } catch { throw fail('CAUCAO_ABERTA', 'Esta saída já tem uma caução em aberto.', 409); }
  let r;
  try {
    r = await pre.criarPreAutorizacao(cfg, {
      valorCents: valor, vencimento: isoDay(), descricao: `Caução da locação${u.contract_ref ? ` — contrato/reserva ${u.contract_ref}` : ''} (pré-autorização: o valor fica reservado no cartão e só é cobrado se houver débito na devolução)`,
      referencia: `sal:${cid}:caucao:${id}`, cliente: { nome: u.customer_name, doc, email: cust?.email || null, telefone: u.phone },
    });
  } catch (err) {
    const msg = String(err?.message || err).slice(0, 300);
    db.prepare("UPDATE fleet_deposits SET status = 'falhou', note = ?, updated_at = ? WHERE id = ?").run(msg, now(), id);
    evento(cid, id, 'falhou', msg, user.id);
    logIntegration(cid, KEY, false, `Falha ao gerar caução no cartão (saída ${u.id}): ${msg}`, { dedupe: 0, actor: 'pessoa' });
    audit(cid, who(user), 'caucao.falhou', 'fleet_deposit', id, { use: u.id, valor_cents: valor });
    throw err instanceof GatewayError ? err : new GatewayError(msg);
  }
  const autorizada = r.status === 'AUTHORIZED';
  db.transaction(() => {
    db.prepare(`UPDATE fleet_deposits SET status = ?, provider_ref = ?, provider_customer = ?, link_url = ?, authorized_at = ?, expires_at = ?, updated_at = ? WHERE id = ?`)
      .run(autorizada ? 'autorizada' : 'aguardando', r.ref, r.clienteRef || null, /^https:\/\//.test(String(r.linkUrl || '')) ? r.linkUrl : null,
        autorizada ? now() : null, autorizada ? now() + prazo * 86400 : null, now(), id);
    evento(cid, id, 'gerada', `Pré-autorização de ${brl(valor)} criada no Asaas${cfg.ambiente === 'sandbox' ? ' (SANDBOX — testes)' : ''}; link enviado ao cliente para autorizar no cartão. Prazo: ${prazo} dia(s) depois de autorizada.`, user.id);
    audit(cid, who(user), 'caucao.gerada', 'fleet_deposit', id, { use: u.id, valor_cents: valor, ambiente: cfg.ambiente, ref: r.ref });
  })();
  logIntegration(cid, KEY, true, `Caução no cartão gerada (saída ${u.id}, ${cfg.ambiente})`, { dedupe: 0, actor: 'pessoa' });
  return daSaida(cid, actor, u.id);
}

/** Consulta a pré-autorização no Asaas (se o webhook não chegou). */
// 215 (P-212d): mesma trava da captura e da liberação. "Atualizar" lê a caução, ESPERA o gateway e só depois grava a
// situação nova a partir do que leu antes; com dois cliques (ou junto com uma captura/liberação) gravava por cima de uma
// leitura velha. Agora o segundo pedido sobre a MESMA caução recebe 409 "em andamento".
export function atualizar(cid, actor, id) { return exclusivo(`caucao:${cid}:${Number(id)}`, () => atualizarUmaVez(cid, actor, id)); }
async function atualizarUmaVez(cid, actor, id) {
  operador(actor);
  const d = depRow(cid, actor, id);
  if (d.method !== 'cartao' || !d.provider_ref) throw fail('SITUACAO', 'Esta caução não tem pré-autorização no Asaas', 409);
  const cfg = cfgOf(cid, d.environment);
  if (!cfg.apiKey) throw fail('SEM_CHAVE', gatewayEstado(cid).aviso, 409);
  const s = await pre.consultar(cfg, d.provider_ref);
  const tipo = s.deleted ? 'PAYMENT_DELETED' : { AUTHORIZED: 'PAYMENT_AUTHORIZED', CONFIRMED: 'PAYMENT_CONFIRMED', RECEIVED: 'PAYMENT_RECEIVED', REFUNDED: 'PAYMENT_REFUNDED' }[s.status] || null;
  let resultado = 'sem_mudanca';
  if (tipo) resultado = aplicarEvento(cid, d, { tipo, valorCents: s.valorCents, origem: 'consulta' });
  return { ...daSaida(cid, actor, d.use_id), consulta: { status_asaas: s.status, resultado } };
}

/** Aplica um evento (webhook ou consulta) na caução. Devolve o resultado (texto curto). Nunca lança. */
function aplicarEvento(cid, d, { tipo, valorCents = null, origem = 'webhook' }) {
  const t = now();
  const sys = { type: 'gateway', id: PROVIDER };
  const set = (status, extra = {}) => {
    const cols = Object.keys(extra);
    db.prepare(`UPDATE fleet_deposits SET status = ?, ${cols.map((c) => `${c} = ?, `).join('')}updated_at = ? WHERE id = ?`).run(status, ...cols.map((c) => extra[c]), t, d.id);
  };
  let r = 'caucao_ignorado';
  if (tipo === 'PAYMENT_AUTHORIZED') {
    if (d.status === 'aguardando' || d.status === 'preparando') {
      const prazo = d.prazo_dias || prazoDias(cid);
      set('autorizada', { authorized_at: t, expires_at: t + prazo * 86400 });
      evento(cid, d.id, 'autorizada', `Cliente autorizou ${brl(d.amount_cents)} no cartão (${origem}). Expiração prevista: ${brDate(t + prazo * 86400)}.`);
      r = 'caucao_autorizada';
    } else r = 'caucao_ja_registrada';
  } else if (tipo === 'PAYMENT_CONFIRMED' || tipo === 'PAYMENT_RECEIVED') {
    if (d.status === 'autorizada' || d.status === 'aguardando') {
      // capturada FORA da SAL (painel do Asaas): registra o fato, sem decidir nada
      set('capturada', { captured_cents: valorCents ?? d.amount_cents, note: 'Capturada fora da SAL (painel do Asaas): confira o motivo.' });
      evento(cid, d.id, 'capturada_fora', `O Asaas informou captura de ${brl(valorCents ?? d.amount_cents)} feita fora da SAL (${origem}). Registre o motivo com o financeiro.`);
      r = 'caucao_capturada_fora';
      logIntegration(cid, KEY, false, `Caução ${d.id} capturada fora da SAL (painel do Asaas): conferir`, { dedupe: 0 });
    } else r = 'caucao_ja_registrada';
  } else if (tipo === 'PAYMENT_CREDIT_CARD_CAPTURE_REFUSED') {
    db.prepare('UPDATE fleet_deposits SET note = ?, updated_at = ? WHERE id = ?').run('O Asaas recusou a captura no cartão: confira no painel do Asaas e cobre o débito de outra forma.', t, d.id);
    evento(cid, d.id, 'captura_recusada', 'O Asaas recusou a captura no cartão.');
    logIntegration(cid, KEY, false, `Captura recusada pelo Asaas na caução ${d.id}`, { dedupe: 0 });
    r = 'caucao_captura_recusada';
  } else if (tipo === 'PAYMENT_DELETED') {
    if (d.status === 'aguardando' || d.status === 'autorizada') {
      set(d.status === 'aguardando' ? 'cancelada' : 'liberada', { note: d.status === 'aguardando' ? 'Removida no Asaas antes de autorizar' : 'Removida no Asaas (reserva desfeita)' });
      evento(cid, d.id, 'removida', `Pré-autorização removida no Asaas (${origem}).`);
      r = 'caucao_removida';
    } else r = 'caucao_ja_registrada';
  } else if (tipo === 'PAYMENT_REFUNDED') {
    if (d.status === 'autorizada') {
      set('liberada', { note: 'Estornada no Asaas' });
      evento(cid, d.id, 'liberada', `Estornada no Asaas (${origem}).`);
      r = 'caucao_liberada';
    } else if (d.status === 'capturada' || d.status === 'capturada_parcial') {
      db.prepare('UPDATE fleet_deposits SET note = ?, updated_at = ? WHERE id = ?').run('ATENÇÃO: o valor capturado foi estornado INTEIRO no Asaas. Confira com o financeiro.', t, d.id);
      evento(cid, d.id, 'estornada', `O Asaas informou estorno total do valor capturado (${origem}).`);
      logIntegration(cid, KEY, false, `Caução ${d.id}: valor capturado estornado no Asaas — conferir`, { dedupe: 0 });
      r = 'caucao_estornada';
    } else r = 'caucao_ja_registrada';
  } else if (tipo === 'PAYMENT_PARTIALLY_REFUNDED' || tipo === 'PAYMENT_REFUND_DENIED' || tipo === 'PAYMENT_REPROVED_BY_RISK_ANALYSIS') {
    const msg = { PAYMENT_PARTIALLY_REFUNDED: 'Estorno parcial confirmado pelo Asaas.', PAYMENT_REFUND_DENIED: 'ATENÇÃO: o Asaas NEGOU o estorno da diferença. Confira no painel do Asaas.', PAYMENT_REPROVED_BY_RISK_ANALYSIS: 'O cartão foi reprovado na análise de risco do Asaas: peça outro cartão ou caução manual.' }[tipo];
    evento(cid, d.id, tipo.toLowerCase(), msg);
    if (tipo !== 'PAYMENT_PARTIALLY_REFUNDED') {
      db.prepare('UPDATE fleet_deposits SET note = ?, updated_at = ? WHERE id = ?').run(msg, t, d.id);
      logIntegration(cid, KEY, false, `Caução ${d.id}: ${msg}`, { dedupe: 0 });
    }
    r = `caucao_${tipo.replace(/^PAYMENT_/, '').toLowerCase()}`;
  }
  if (r !== 'caucao_ignorado' && r !== 'caucao_ja_registrada') audit(cid, sys, `caucao.evento_${r.replace(/^caucao_/, '')}`, 'fleet_deposit', d.id, { tipo, origem });
  return r;
}

/** Tratador do webhook (chamado por src/pagamentos/index.js dentro da transação do evento). null = não é caução. */
export function tratarWebhook(cid, provider, ev) {
  const d = db.prepare('SELECT * FROM fleet_deposits WHERE company_id = ? AND provider = ? AND provider_ref = ?').get(cid, provider, ev.ref);
  if (!d) return null;
  return aplicarEvento(cid, d, { tipo: ev.tipo, valorCents: ev.valorCents, origem: 'webhook' });
}
setCaucaoHandler(tratarWebhook);

// ---------- decisões humanas ----------
function motivoDe(b, obrigatorio = true) {
  const kind = String(b.motivo_tipo || '');
  const reason = txt(b.motivo, 300);
  if (obrigatorio && !MOTIVOS[kind]) throw fail('MOTIVO', 'Escolha o motivo (avaria, multa, combustível, km, limpeza, atraso, chave ou outro)');
  if (obrigatorio && reason.length < 5) throw fail('MOTIVO', 'Descreva o motivo (pelo menos 5 letras): ex. "risco na porta traseira, orçamento 123"');
  return { kind: MOTIVOS[kind] ? kind : null, reason: reason || null };
}

/** Captura o total ou uma parte (com motivo). Cartão: Asaas; manual: só registra a retenção. */
export function capturar(cid, actor, id, b = {}) { return exclusivo(`caucao:${cid}:${Number(id)}`, () => capturarUmaVez(cid, actor, id, b)); } // 212: captura e liberação da MESMA caução, uma por vez
async function capturarUmaVez(cid, actor, id, b = {}) {
  const user = decisor(actor);
  marcarExpiradas(cid);
  const d = depRow(cid, actor, id);
  const m = motivoDe(b);
  const valor = b.valor === undefined || b.valor === '' || b.valor === null ? d.amount_cents : cents(b.valor);
  if (!Number.isInteger(valor) || valor <= 0) throw fail('VALOR', 'Valor a capturar inválido');
  if (valor > d.amount_cents) throw fail('VALOR', `Não dá para capturar mais que a caução (${brl(d.amount_cents)}). O excedente se cobra por fatura.`);
  const parcial = valor < d.amount_cents;
  if (d.method !== 'cartao') {
    if (d.status !== 'recebida') throw fail('SITUACAO', `Esta caução está: ${STATUS[d.status] || d.status}`, 409);
    const st = parcial ? 'retida_parcial' : 'retida';
    db.transaction(() => {
      db.prepare('UPDATE fleet_deposits SET status = ?, captured_cents = ?, reason_kind = ?, reason = ?, decided_by = ?, decided_at = ?, updated_at = ? WHERE id = ? AND status = ?').run(st, valor, m.kind, m.reason, user.id, now(), now(), d.id, 'recebida');
      evento(cid, d.id, st, `Retido ${brl(valor)} de ${brl(d.amount_cents)} (${MOTIVOS[m.kind]}: ${m.reason})${parcial ? `; devolver ${brl(d.amount_cents - valor)} ao cliente` : ''}.`, user.id);
      audit(cid, who(user), 'caucao.retida', 'fleet_deposit', d.id, { valor_cents: valor, de_cents: d.amount_cents, motivo: m.kind, detalhe: m.reason });
    })();
    return daSaida(cid, actor, d.use_id);
  }
  if (d.status === 'expirada') throw fail('EXPIRADA', 'A pré-autorização expirou: o Asaas já desfez a reserva. Cobre o débito por fatura.', 409);
  if (d.status !== 'autorizada') throw fail('SITUACAO', `Só se captura caução AUTORIZADA (esta está: ${STATUS[d.status] || d.status}). Use "Atualizar" se o cliente já autorizou.`, 409);
  const cfg = cfgOf(cid, d.environment);
  if (!cfg.apiKey) throw fail('SEM_CHAVE', gatewayEstado(cid).aviso, 409);
  try { await pre.capturar(cfg, d.provider_ref); } catch (err) {
    logIntegration(cid, KEY, false, `Falha ao capturar caução ${d.id}: ${String(err?.message || err).slice(0, 200)}`, { dedupe: 0, actor: 'pessoa' });
    evento(cid, d.id, 'captura_falhou', String(err?.message || err).slice(0, 300), user.id);
    throw err;
  }
  let status = 'capturada'; let note = null;
  if (parcial) {
    const diff = d.amount_cents - valor;
    try {
      await pre.estornar(cfg, d.provider_ref, diff, `Caução: devolução da diferença (capturado ${brl(valor)} por ${MOTIVOS[m.kind]})`);
      status = 'capturada_parcial';
    } catch (err) {
      note = `ATENÇÃO: o Asaas capturou ${brl(d.amount_cents)} (o total) e RECUSOU o estorno da diferença de ${brl(diff)}: estorne no painel do Asaas. (${String(err?.message || err).slice(0, 160)})`;
      logIntegration(cid, KEY, false, `Caução ${d.id}: estorno da diferença (${brl(diff)}) falhou — estornar no painel do Asaas`, { dedupe: 0, actor: 'pessoa' });
    }
  }
  const capt = status === 'capturada' && note ? d.amount_cents : valor;
  db.transaction(() => {
    db.prepare("UPDATE fleet_deposits SET status = ?, captured_cents = ?, reason_kind = ?, reason = ?, decided_by = ?, decided_at = ?, note = ?, updated_at = ? WHERE id = ? AND status = 'autorizada'")
      .run(status, capt, m.kind, m.reason, user.id, now(), note, now(), d.id);
    evento(cid, d.id, status, `${parcial ? `Capturado ${brl(valor)} de ${brl(d.amount_cents)}` : `Capturado o total de ${brl(d.amount_cents)}`} (${MOTIVOS[m.kind]}: ${m.reason})${note ? ` — ${note}` : parcial ? `; diferença de ${brl(d.amount_cents - valor)} estornada ao cliente` : ''}.`, user.id);
    audit(cid, who(user), parcial ? 'caucao.captura_parcial' : 'caucao.captura_total', 'fleet_deposit', d.id, { valor_cents: valor, de_cents: d.amount_cents, motivo: m.kind, detalhe: m.reason, estorno_falhou: !!note });
  })();
  logIntegration(cid, KEY, !note, `Caução ${d.id} capturada: ${brl(valor)} de ${brl(d.amount_cents)}`, { dedupe: 0, actor: 'pessoa' });
  return daSaida(cid, actor, d.use_id);
}

/** Libera a caução: cartão → remove a pré-autorização (ou cancela o link); manual → registra a devolução ao cliente. */
export function liberar(cid, actor, id, b = {}) { return exclusivo(`caucao:${cid}:${Number(id)}`, () => liberarUmaVez(cid, actor, id, b)); } // 212
async function liberarUmaVez(cid, actor, id, b = {}) {
  const user = decisor(actor);
  marcarExpiradas(cid);
  const d = depRow(cid, actor, id);
  const m = motivoDe(b, false);
  if (d.method !== 'cartao') {
    if (d.status !== 'recebida') throw fail('SITUACAO', `Esta caução está: ${STATUS[d.status] || d.status}`, 409);
    db.transaction(() => {
      db.prepare("UPDATE fleet_deposits SET status = 'devolvida', reason = ?, decided_by = ?, decided_at = ?, updated_at = ? WHERE id = ? AND status = 'recebida'").run(m.reason, user.id, now(), now(), d.id);
      evento(cid, d.id, 'devolvida', `Caução de ${brl(d.amount_cents)} devolvida ao cliente (${METODOS[d.method]})${m.reason ? `: ${m.reason}` : ''}.`, user.id);
      audit(cid, who(user), 'caucao.devolvida', 'fleet_deposit', d.id, { valor_cents: d.amount_cents, detalhe: m.reason });
    })();
    return daSaida(cid, actor, d.use_id);
  }
  if (d.status === 'expirada') throw fail('EXPIRADA', 'A pré-autorização já expirou: a reserva no cartão foi desfeita pelo Asaas. Nada a liberar.', 409);
  if (d.status !== 'autorizada' && d.status !== 'aguardando') throw fail('SITUACAO', `Só se libera caução aguardando ou autorizada (esta está: ${STATUS[d.status] || d.status})`, 409);
  const cfg = cfgOf(cid, d.environment);
  if (!cfg.apiKey) throw fail('SEM_CHAVE', gatewayEstado(cid).aviso, 409);
  try { await pre.remover(cfg, d.provider_ref); } catch (err) {
    const msg = String(err?.message || err).slice(0, 200);
    logIntegration(cid, KEY, false, `Falha ao liberar caução ${d.id}: ${msg}`, { dedupe: 0, actor: 'pessoa' });
    evento(cid, d.id, 'liberacao_falhou', `${msg}${d.expires_at ? ` — sem a liberação, a reserva cai sozinha em ${brDate(d.expires_at)}` : ''}`, user.id);
    throw err;
  }
  const st = d.status === 'aguardando' ? 'cancelada' : 'liberada';
  db.transaction(() => {
    db.prepare("UPDATE fleet_deposits SET status = ?, reason = ?, decided_by = ?, decided_at = ?, updated_at = ? WHERE id = ? AND status IN ('aguardando', 'autorizada')").run(st, m.reason, user.id, now(), now(), d.id);
    evento(cid, d.id, st, `${st === 'liberada' ? `Caução de ${brl(d.amount_cents)} liberada (pré-autorização removida no Asaas; o limite volta conforme a administradora do cartão)` : 'Link de pré-autorização cancelado antes de o cliente autorizar'}${m.reason ? `: ${m.reason}` : ''}.`, user.id);
    audit(cid, who(user), st === 'liberada' ? 'caucao.liberada' : 'caucao.cancelada', 'fleet_deposit', d.id, { valor_cents: d.amount_cents, detalhe: m.reason });
  })();
  logIntegration(cid, KEY, true, `Caução ${d.id} ${st}`, { dedupe: 0, actor: 'pessoa' });
  return daSaida(cid, actor, d.use_id);
}

// ---------- caução manual (dinheiro / Pix / depósito recebido no balcão) ----------
export function registrarManual(cid, actor, useId, b = {}) {
  const user = operador(actor);
  const u = prepararSaida(cid, actor, useId);
  const metodo = String(b.forma || b.metodo || '');
  if (!METODOS[metodo] || metodo === 'cartao') throw fail('FORMA', 'Escolha como a caução foi recebida: dinheiro, Pix ou depósito');
  const valor = valorDe(cid, b);
  const obs = txt(b.observacao, 300) || null;
  const t = now();
  const id = db.transaction(() => {
    const novo = Number(db.prepare(`INSERT INTO fleet_deposits (company_id, use_id, vehicle_id, reservation_id, contract_id, method, status, amount_cents, customer_name, customer_doc, note, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 'recebida', ?, ?, ?, ?, ?, ?, ?)`).run(cid, u.id, u.vehicle_id, u.reservation_id || null, u.contract_id || null, metodo, valor, u.customer_name || null, String(u.doc || '').replace(/\D/g, '') || null, obs, user.id, t, t).lastInsertRowid);
    evento(cid, novo, 'recebida', `Caução de ${brl(valor)} recebida no balcão (${METODOS[metodo]})${obs ? `: ${obs}` : ''}.`, user.id);
    audit(cid, who(user), 'caucao.manual', 'fleet_deposit', novo, { use: u.id, valor_cents: valor, forma: metodo });
    return novo;
  })();
  return { id, ...daSaida(cid, actor, u.id) };
}

// ---------- rotas (montadas em /api/frota/caucao por src/frota/routes.js) ----------
export function caucaoRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const b = (req) => req.body || {};
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || (err instanceof PermissionError ? 403 : 400);
      if (status >= 500 && !(err instanceof GatewayError)) console.error('Caução:', err.message);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  r.get('/config', auth, wrap((req) => config(cid(req), actor(req))));
  r.put('/config', auth, wrap((req) => salvarConfig(cid(req), actor(req), b(req))));
  r.post('/config/aplicar-asaas', auth, wrap((req) => aplicarPrazoNoAsaas(cid(req), actor(req))));
  r.get('/alertas', auth, wrap((req) => alertas(cid(req), actor(req))));
  r.get('/reserva/:id', reservationGuard(auth, 'reserva'), auth, wrap((req) => doVinculo(cid(req), actor(req), { reservationId: req.params.id })));
  r.get('/contrato/:id', reservationGuard(auth, 'contrato'), auth, wrap((req) => doVinculo(cid(req), actor(req), { contractId: req.params.id })));
  r.get('/saida/:useId', auth, wrap((req) => daSaida(cid(req), actor(req), req.params.useId)));
  r.post('/saida/:useId/cartao', auth, wrap((req) => gerarCartao(cid(req), actor(req), req.params.useId, b(req))));
  r.post('/saida/:useId/manual', auth, wrap((req) => registrarManual(cid(req), actor(req), req.params.useId, b(req))));
  r.post('/:id/atualizar', auth, wrap((req) => atualizar(cid(req), actor(req), req.params.id)));
  r.post('/:id/capturar', auth, wrap((req) => capturar(cid(req), actor(req), req.params.id, b(req))));
  r.post('/:id/liberar', auth, wrap((req) => liberar(cid(req), actor(req), req.params.id, b(req))));
  return r;
}
