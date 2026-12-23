// ---------------------------------------------------------------------------
// Pagamentos (077): cobrança Pix / boleto / link a partir da FATURA, com baixa automática pelo webhook do gateway.
// Gateway escolhido: ASAAS (comparação e preços em sal/GATEWAY-PAGAMENTO.md). Passo a passo do dono: docs/PAGAMENTOS.md.
//
// CHAVES: ficam no cofre da Central de integrações (src/integracoes.js, integração "gateway_pagamento"), cifradas e
//   amarradas à empresa: "api_key" (chave de API do Asaas) e "webhook_secret" (token que o Asaas manda no webhook).
//   O dono cola na tela; o valor nunca volta pela API. Sem a chave, nada é gerado nem simulado: a integração aparece
//   "bloqueada — aguardando P-05" e o botão da fatura explica o que falta. O ambiente (sandbox ou produção) é um
//   ajuste da empresa (pagamentos_ambiente), padrão SANDBOX.
// QUEM FAZ O QUÊ:
//   - Gerar, atualizar e cancelar cobrança: só PESSOA com "faturamento.emitir" (HUMAN_ONLY; o Lion nunca), dentro
//     do escopo de unidade da fatura. Configurar ambiente/token: "integracoes.gerenciar".
//   - BAIXA AUTOMÁTICA: o webhook autenticado (token do Asaas, comparado em tempo constante) é registro de um fato
//     bancário, não aprovação. Pago o valor exato do saldo → registrarPagamentoGateway() do Faturamento: recibo com a
//     numeração normal do CNPJ, fatura paga, cobrança do Financeiro paga. Uma vez só: cada evento é gravado com
//     índice único (empresa, gateway, id do evento) e a cobrança só sai de "pendente" uma vez.
//   - Valor diferente → "divergente"; fatura já paga/cancelada ou cobrança cancelada → "paga_a_conciliar"; estorno
//     no gateway → "estornada". Nesses casos NADA é baixado nem desfeito sozinho: fica no histórico da fatura e no log
//     como erro para uma pessoa resolver (estorno da baixa é o fluxo já existente do Faturamento).
// Fatura, recibo e NF continuam documentos separados; a numeração não muda.
// ---------------------------------------------------------------------------
import express from 'express';
import { SCRIPT_IMPRIMIR } from '../core/csp.js'; // 147: copiar/selecionar o Pix sem handler inline
import crypto from 'node:crypto';
import { db } from '../db.js';
import { migration } from '../core/migrate.js';
import { audit, companyOf, companySetting, setCompanySetting } from '../core/tenancy.js';
import { ValidationError } from '../core/validate.js';
import { PermissionError, requirePerm, can } from '../core/permissions.js';
import { logIntegration } from '../core/integracoes-log.js';
import { cred } from '../core/segredos.js';
import { readCredential, saveCredential } from '../integracoes.js';
import { invoiceDetail, registrarPagamentoGateway, setPaymentBlock, today } from '../faturamento.js';
import { GATEWAYS, TIPOS, AMBIENTES, GatewayError, gatewayNamed } from './adaptador.js';
import { registrarEntradaGateway, registrarEstornoGateway, refFatura } from '../fin-gateway-conta.js'; // 121: conta do gateway no Caixa
import { exclusivo } from '../core/exclusivo.js'; // 212

migration('077_pagamentos_gateway', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS gateway_charges (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    provider TEXT NOT NULL,                     -- asaas
    environment TEXT NOT NULL,                  -- sandbox | producao (o da chave usada)
    invoice_id INTEGER NOT NULL REFERENCES invoices(id),
    fin_entry_id INTEGER,
    kind TEXT NOT NULL,                         -- pix | boleto | link
    status TEXT NOT NULL DEFAULT 'preparando',  -- preparando | pendente | paga | paga_a_conciliar | divergente | cancelada | estornada | falhou
    provider_ref TEXT,                          -- id da cobrança no gateway
    provider_customer TEXT,
    amount_cents INTEGER NOT NULL,
    due_date TEXT NOT NULL,
    link_url TEXT, boleto_url TEXT, boleto_line TEXT,
    pix_payload TEXT, pix_image TEXT, pix_expires TEXT,
    paid_at TEXT, paid_cents INTEGER, net_cents INTEGER, paid_method TEXT, receipt_id INTEGER,
    note TEXT,                                  -- motivo de divergência/conciliação/erro (sem segredo)
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    cancelled_by INTEGER, cancelled_at INTEGER, cancel_reason TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_gwc_invoice ON gateway_charges(company_id, invoice_id);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_gwc_ref ON gateway_charges(company_id, provider, provider_ref) WHERE provider_ref IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS idx_gwc_open ON gateway_charges(invoice_id) WHERE status IN ('preparando', 'pendente');
  CREATE TABLE IF NOT EXISTS gateway_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    provider TEXT NOT NULL,
    event_id TEXT NOT NULL,                     -- id do evento no gateway (ou "consulta:…" quando veio da consulta manual)
    event_type TEXT,
    charge_id INTEGER,
    result TEXT,
    received_at INTEGER NOT NULL,
    UNIQUE (company_id, provider, event_id)
  );
  CREATE INDEX IF NOT EXISTS idx_gwe_at ON gateway_events(company_id, received_at);`);
});

export const KEY = 'gateway_pagamento';
export const STATUS = {
  preparando: 'Sendo gerada', pendente: 'Aguardando pagamento', paga: 'Paga (baixa automática)', paga_a_conciliar: 'Paga — conciliar (fatura já não estava a receber)',
  divergente: 'Paga com valor diferente — conferir', cancelada: 'Cancelada', estornada: 'Estornada no gateway', falhou: 'Falhou ao gerar',
};
const PROVIDER = 'asaas';
const PUBLIC_DEFAULT = 'https://atendimento.aluguenasal.com.br';
const now = () => Math.floor(Date.now() / 1000);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const brl = (c) => `R$ ${(Number(c || 0) / 100).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
const brDate = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
const fail = (code, msg, status = 400) => Object.assign(new ValidationError(code, msg), { status });

// ---------- fetch (os testes trocam por um falso, sem rede) ----------
let fetchImpl = null;
export function setFetch(fn) { fetchImpl = typeof fn === 'function' ? fn : null; }

// ---------- configuração ----------
export const ambienteOf = (cid) => (companySetting(cid, 'pagamentos_ambiente', 'sandbox') === 'producao' ? 'producao' : 'sandbox');
const hasCred = (cid, field) => !!db.prepare('SELECT 1 FROM integration_credentials WHERE company_id = ? AND integration_key = ? AND field = ? AND value_enc IS NOT NULL').get(cid, KEY, field);
/** Configuração COM os segredos — só para uso interno deste módulo (nunca vai para a resposta). */
function cfgOf(cid, ambiente = null) {
  const sys = { type: 'system' };
  return {
    apiKey: readCredential(cid, KEY, 'api_key', sys), webhookToken: readCredential(cid, KEY, 'webhook_secret', sys),
    ambiente: ambiente || ambienteOf(cid), fetch: fetchImpl || undefined, userAgent: 'SAL-Plataforma',
  };
}
function baseUrl() { return String(cred('PUBLIC_URL') || process.env.PUBLIC_URL || PUBLIC_DEFAULT).replace(/\/+$/, ''); }
export const webhookUrl = (cid) => `${baseUrl()}/webhooks/pagamentos/${PROVIDER}/${Number(cid)}`;

/** Estado sem segredos (tela da fatura e Central de integrações). */
export function estado(cid) {
  const chave = hasCred(cid, 'api_key');
  const token = hasCred(cid, 'webhook_secret');
  const amb = ambienteOf(cid);
  return {
    provider: PROVIDER, label: GATEWAYS[PROVIDER].label, ambiente: amb, ambiente_label: AMBIENTES[amb],
    chave_configurada: chave, token_configurado: token, pronto: chave, baixa_automatica: chave && token,
    situacao: !chave ? 'bloqueada' : !token ? 'pendente' : 'ativa',
    aviso: !chave ? 'Bloqueada — falta a chave de API do Asaas. O dono cola a chave na Central de integrações; nada é gerado nem simulado.'
      : !token ? 'Chave guardada, mas falta o token do webhook: a cobrança é gerada, porém a baixa automática não acontece (use "Atualizar" na cobrança).'
        : amb === 'sandbox' ? 'Ambiente de TESTES (sandbox): as cobranças não valem de verdade.' : null,
    tipos: TIPOS,
  };
}

// ---------- quem pode ----------
function human(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Somente pessoas da equipe geram ou cancelam cobranças. O Lion não mexe em cobrança.');
  return actor.user;
}
function issuer(actor) {
  const u = human(actor);
  requirePerm(actor, 'faturamento.emitir', 'Sem permissão: gerar e cancelar cobranças (Faturamento: emitir)');
  return u;
}
function manager(actor) {
  const u = human(actor);
  if (!can(actor, 'integracoes.gerenciar')) throw new PermissionError('Sem permissão: configurar o gateway (só administrador, ou quem tiver "Integrações: gerenciar")');
  return u;
}
const who = (u) => ({ type: 'user', id: u.id });

// ---------- cobranças ----------
const chargeOut = (c) => ({ ...c, status_label: STATUS[c.status] || c.status, kind_label: TIPOS[c.kind] || c.kind, ambiente_label: AMBIENTES[c.environment] || c.environment });
function event(cid, invoiceId, detail, ok = 1, userId = null) {
  db.prepare("INSERT INTO invoice_events (company_id, invoice_id, kind, channel, destination, ok, detail, user_id, created_at) VALUES (?, ?, 'cobranca', NULL, NULL, ?, ?, ?, ?)")
    .run(cid, invoiceId, ok ? 1 : 0, String(detail).slice(0, 600), userId, now());
}
/** Cobranças da fatura (quem vê a fatura vê as cobranças; escopo de unidade conferido por invoiceDetail). */
export function cobrancasDaFatura(cid, actor, invoiceId) {
  const x = invoiceDetail(cid, actor, invoiceId);
  const list = db.prepare('SELECT * FROM gateway_charges WHERE company_id = ? AND invoice_id = ? ORDER BY id DESC').all(cid, x.id).map(chargeOut);
  return { invoice_id: x.id, invoice_status: x.status, balance_cents: x.balance_cents, gateway: estado(cid), list, can_emit: can(actor, 'faturamento.emitir') };
}
function chargeRow(cid, actor, id) {
  const c = db.prepare('SELECT * FROM gateway_charges WHERE id = ? AND company_id = ?').get(Number(id) || 0, cid);
  if (!c) throw fail('NAO_ENCONTRADO', 'Cobrança não encontrada', 404);
  invoiceDetail(cid, actor, c.invoice_id); // escopo de unidade
  return c;
}
const setFinPay = (cid, finId, pix, link) => { if (finId) db.prepare("UPDATE fin_entries SET pix_code = ?, pay_link = ?, updated_at = ? WHERE id = ? AND company_id = ? AND status = 'aberto'").run(pix, link, now(), finId, cid); };

/** Gera a cobrança (Pix, boleto ou link) do SALDO da fatura no gateway. Ação de pessoa com faturamento.emitir. */
export async function gerarCobranca(cid, actor, invoiceId, b = {}) {
  const u = issuer(actor);
  const x = invoiceDetail(cid, actor, invoiceId);
  const tipo = String(b.tipo || '');
  if (!TIPOS[tipo]) throw fail('TIPO', 'Escolha Pix, boleto ou link de pagamento');
  if (x.status !== 'emitida') throw fail('SITUACAO', x.status === 'paga' ? 'Esta fatura já está paga' : 'Fatura cancelada não recebe cobrança');
  if (!(x.balance_cents > 0)) throw fail('SEM_SALDO', 'A fatura não tem saldo a receber');
  const st = estado(cid);
  if (!st.pronto) throw fail('SEM_CHAVE', st.aviso, 409);
  const aberta = db.prepare("SELECT id, kind, status FROM gateway_charges WHERE invoice_id = ? AND status IN ('preparando', 'pendente')").get(x.id);
  if (aberta) throw fail('COBRANCA_ABERTA', aberta.status === 'preparando' ? 'Já há uma cobrança sendo gerada para esta fatura. Aguarde.' : `Já há uma cobrança em aberto (${TIPOS[aberta.kind]}). Cancele-a antes de gerar outra.`, 409);
  const cfg = cfgOf(cid);
  const venc = x.due_date >= today() ? x.due_date : today(); // o gateway não aceita vencimento no passado
  const t = now();
  let cidRow;
  try {
    cidRow = Number(db.prepare(`INSERT INTO gateway_charges (company_id, provider, environment, invoice_id, fin_entry_id, kind, status, amount_cents, due_date, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 'preparando', ?, ?, ?, ?, ?)`).run(cid, PROVIDER, cfg.ambiente, x.id, x.fin_entry_id || null, tipo, x.balance_cents, venc, u.id, t, t).lastInsertRowid);
  } catch { throw fail('COBRANCA_ABERTA', 'Já há uma cobrança em aberto para esta fatura.', 409); }
  let r;
  try {
    r = await GATEWAYS[PROVIDER].criarCobranca(cfg, {
      tipo, valorCents: x.balance_cents, vencimento: venc,
      descricao: `Fatura nº ${x.number} — ${x.entity_fantasia || x.entity_razao}`, referencia: `sal:${cid}:fatura:${x.id}:cobranca:${cidRow}`,
      cliente: { nome: x.customer_name, doc: x.customer_doc, email: x.customer_email, telefone: x.customer_phone },
    });
  } catch (err) {
    const msg = String(err?.message || err).slice(0, 300);
    db.prepare("UPDATE gateway_charges SET status = 'falhou', note = ?, updated_at = ? WHERE id = ?").run(msg, now(), cidRow);
    logIntegration(cid, KEY, false, `Falha ao gerar cobrança da fatura nº ${x.number}: ${msg}`, { dedupe: 0, actor: 'pessoa' });
    audit(cid, who(u), 'pagamentos.cobranca_falhou', 'gateway_charge', cidRow, { fatura: x.id, tipo, ambiente: cfg.ambiente });
    throw err instanceof GatewayError ? err : new GatewayError(msg);
  }
  db.transaction(() => {
    db.prepare(`UPDATE gateway_charges SET status = 'pendente', provider_ref = ?, provider_customer = ?, link_url = ?, boleto_url = ?, boleto_line = ?, pix_payload = ?, pix_image = ?, pix_expires = ?, updated_at = ? WHERE id = ?`)
      .run(r.ref, r.clienteRef || null, r.linkUrl, r.boletoUrl, r.boletoLinha, r.pixCopiaCola, r.pixImagem, r.pixExpira, now(), cidRow);
    setFinPay(cid, x.fin_entry_id, r.pixCopiaCola, r.linkUrl || r.boletoUrl); // aparece na Minha conta do site
    event(cid, x.id, `Cobrança ${TIPOS[tipo]} de ${brl(x.balance_cents)} gerada no ${GATEWAYS[PROVIDER].label}${cfg.ambiente === 'sandbox' ? ' (SANDBOX — testes)' : ''}, vencimento ${brDate(venc)}`, 1, u.id);
    audit(cid, who(u), 'pagamentos.cobranca_gerada', 'gateway_charge', cidRow, { fatura: x.id, numero: x.number, tipo, valor_cents: x.balance_cents, ambiente: cfg.ambiente, ref: r.ref });
  })();
  logIntegration(cid, KEY, true, `Cobrança ${tipo} da fatura nº ${x.number} gerada (${cfg.ambiente})`, { dedupe: 0, actor: 'pessoa' });
  return cobrancasDaFatura(cid, actor, x.id);
}

/** Cancela no gateway uma cobrança AINDA EM ABERTO (pessoa com faturamento.emitir, com motivo). Não mexe na fatura. */
export function cancelarCobranca(cid, actor, chargeId, b = {}) { return exclusivo(`cobranca:${cid}:${Number(chargeId)}`, () => cancelarCobrancaUmaVez(cid, actor, chargeId, b)); } // 212: o gateway recebe UM cancelamento
async function cancelarCobrancaUmaVez(cid, actor, chargeId, b = {}) {
  const u = issuer(actor);
  const c = chargeRow(cid, actor, chargeId);
  const motivo = String(b.motivo ?? b.reason ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
  if (motivo.length < 5) throw fail('MOTIVO', 'Informe o motivo do cancelamento (pelo menos 5 letras)');
  if (c.status !== 'pendente') throw fail('SITUACAO', `Só se cancela cobrança aguardando pagamento (esta está: ${STATUS[c.status] || c.status}). Estorno de cobrança paga se faz no painel do Asaas e a baixa se estorna no Faturamento.`, 409);
  const cfg = cfgOf(cid, c.environment);
  if (!cfg.apiKey) throw fail('SEM_CHAVE', estado(cid).aviso, 409);
  try { await GATEWAYS[c.provider].cancelar(cfg, c.provider_ref); } catch (err) {
    logIntegration(cid, KEY, false, `Falha ao cancelar cobrança ${c.id}: ${String(err?.message || err).slice(0, 200)}`, { dedupe: 0, actor: 'pessoa' });
    throw err;
  }
  db.transaction(() => {
    const upd = db.prepare("UPDATE gateway_charges SET status = 'cancelada', cancelled_by = ?, cancelled_at = ?, cancel_reason = ?, updated_at = ? WHERE id = ? AND status = 'pendente'").run(u.id, now(), motivo, now(), c.id);
    if (upd.changes) {
      setFinPay(cid, c.fin_entry_id, null, null);
      event(cid, c.invoice_id, `Cobrança ${TIPOS[c.kind]} cancelada no gateway: ${motivo}`, 1, u.id);
      audit(cid, who(u), 'pagamentos.cobranca_cancelada', 'gateway_charge', c.id, { fatura: c.invoice_id, motivo });
    }
  })();
  logIntegration(cid, KEY, true, `Cobrança ${c.id} cancelada`, { dedupe: 0, actor: 'pessoa' });
  return cobrancasDaFatura(cid, actor, c.invoice_id);
}

/** Consulta a cobrança no gateway (se o webhook falhou). Pagamento encontrado segue o MESMO caminho do webhook. */
export async function atualizarCobranca(cid, actor, chargeId) {
  issuer(actor);
  const c = chargeRow(cid, actor, chargeId);
  if (!c.provider_ref) throw fail('SITUACAO', 'Esta cobrança não chegou a ser criada no gateway', 409);
  const cfg = cfgOf(cid, c.environment);
  if (!cfg.apiKey) throw fail('SEM_CHAVE', estado(cid).aviso, 409);
  const s = await GATEWAYS[c.provider].consultar(cfg, c.provider_ref);
  const acao = { paga: 'paga', cancelada: 'cancelada', estornada: 'estornada' }[s.situacao] || null;
  let result = 'sem_mudanca';
  if (acao) {
    result = processarEvento(cid, c.provider, {
      eventoId: `consulta:${c.provider_ref}:${acao}`, tipo: `CONSULTA_${acao.toUpperCase()}`, acao, ref: c.provider_ref,
      valorCents: s.valorCents, liquidoCents: s.liquidoCents, pagoEm: s.pagoEm, forma: s.forma,
    }).result;
  }
  return { ...cobrancasDaFatura(cid, actor, c.invoice_id), consulta: { situacao: s.situacao, resultado: result } };
}

/**
 * Núcleo comum do webhook e da consulta. Idempotente: o evento é gravado com índice único; a cobrança só sai de
 * "pendente" uma vez. Devolve { result, duplicate }. Nunca lança por regra de negócio (o gateway precisa do 200).
 */
export function processarEvento(cid, provider, ev) {
  let out = { result: 'ignorado', duplicate: false };
  let log = null;
  db.transaction(() => {
    const ins = db.prepare('INSERT OR IGNORE INTO gateway_events (company_id, provider, event_id, event_type, received_at) VALUES (?, ?, ?, ?, ?)').run(cid, provider, ev.eventoId, ev.tipo || null, now());
    if (!ins.changes) {
      const seen = db.prepare('SELECT result FROM gateway_events WHERE company_id = ? AND provider = ? AND event_id = ?').get(cid, provider, ev.eventoId);
      out = { result: seen?.result || 'repetido', duplicate: true };
      return;
    }
    const evId = ins.lastInsertRowid;
    const c = ev.ref ? db.prepare('SELECT * FROM gateway_charges WHERE company_id = ? AND provider = ? AND provider_ref = ?').get(cid, provider, ev.ref) : null;
    const gw = { type: 'gateway', id: provider };
    let result = 'ignorado';
    const rsv = !c && ev.ref && reservaHandler ? reservaHandler(cid, provider, ev) : null; // cobrança de PEDIDO DE RESERVA (src/lion/payments.js)
    const cau = !c && !rsv && ev.ref && caucaoHandler ? caucaoHandler(cid, provider, ev) : null; // CAUÇÃO no cartão (src/frota/caucao.js, 085)
    if (rsv || cau) {
      result = rsv || cau;
    } else if (!c) {
      result = ev.acao ? 'cobranca_desconhecida' : 'ignorado'; // cobrança criada fora da SAL (ex.: no painel do Asaas)
    } else if (ev.acao === 'paga') {
      const t = now();
      if (['paga', 'paga_a_conciliar', 'divergente', 'estornada'].includes(c.status)) {
        result = 'ja_registrada';
      } else if (c.status === 'pendente' && ev.valorCents !== c.amount_cents) {
        db.prepare("UPDATE gateway_charges SET status = 'divergente', paid_at = ?, paid_cents = ?, net_cents = ?, paid_method = ?, note = ?, updated_at = ? WHERE id = ?")
          .run(ev.pagoEm || today(), ev.valorCents, ev.liquidoCents, ev.forma, `Pago ${brl(ev.valorCents)}; cobrança era de ${brl(c.amount_cents)}`, t, c.id);
        event(cid, c.invoice_id, `ATENÇÃO: o gateway confirmou pagamento de ${brl(ev.valorCents)}, mas a cobrança era de ${brl(c.amount_cents)}. Baixa NÃO feita: confira e dê a baixa à mão.`, 0);
        result = 'valor_divergente';
        log = [false, `Pagamento com valor diferente na cobrança ${c.id} (fatura ${c.invoice_id}): baixa não feita`];
      } else {
        const r = c.status === 'pendente'
          ? registrarPagamentoGateway(cid, c.invoice_id, { paidAt: ev.pagoEm, method: ev.forma, amountCents: ev.valorCents, gw: { provider, charge_id: c.id } })
          : { ok: false, motivo: `cobranca_${c.status}` };
        if (r.ok) {
          db.prepare("UPDATE gateway_charges SET status = 'paga', paid_at = ?, paid_cents = ?, net_cents = ?, paid_method = ?, receipt_id = ?, updated_at = ? WHERE id = ?")
            .run(ev.pagoEm || today(), ev.valorCents, ev.liquidoCents, ev.forma, r.receipt_id, t, c.id);
          setFinPay(cid, c.fin_entry_id, null, null);
          // 121: com conta "Gateway" no Caixa, a baixa entra nela (uma vez só); sem conta, nada muda
          registrarEntradaGateway({ cid, provider, ref: refFatura(c.id), finEntryId: c.fin_entry_id || db.prepare('SELECT fin_entry_id FROM invoices WHERE id = ?').pluck().get(c.invoice_id) || null,
            amountCents: ev.valorCents, paidAt: ev.pagoEm, netCents: ev.liquidoCents, description: `Fatura (cobrança ${c.id})` });
          event(cid, c.invoice_id, `Pagamento de ${brl(ev.valorCents)} confirmado pelo gateway (${c.kind}): baixa automática${r.receipt_id ? ' e recibo emitido' : ''}`, 1);
          result = 'baixa_registrada';
          log = [true, `Baixa automática da fatura ${c.invoice_id} (cobrança ${c.id})`];
        } else {
          db.prepare("UPDATE gateway_charges SET status = 'paga_a_conciliar', paid_at = ?, paid_cents = ?, net_cents = ?, paid_method = ?, note = ?, updated_at = ? WHERE id = ?")
            .run(ev.pagoEm || today(), ev.valorCents, ev.liquidoCents, ev.forma, r.motivo, t, c.id);
          event(cid, c.invoice_id, `ATENÇÃO: chegou pagamento de ${brl(ev.valorCents)} pelo gateway, mas a baixa automática não foi feita (${r.motivo.replace(/_/g, ' ')}). Concilie: confira se houve pagamento em dobro e devolva ou ajuste.`, 0);
          result = 'paga_a_conciliar';
          log = [false, `Pagamento a conciliar na cobrança ${c.id} (fatura ${c.invoice_id}): ${r.motivo}`];
        }
      }
    } else if (ev.acao === 'cancelada') {
      if (c.status === 'pendente') {
        db.prepare("UPDATE gateway_charges SET status = 'cancelada', cancelled_at = ?, cancel_reason = ?, updated_at = ? WHERE id = ?").run(now(), 'Removida no gateway', now(), c.id);
        setFinPay(cid, c.fin_entry_id, null, null);
        event(cid, c.invoice_id, 'Cobrança removida no painel do gateway', 1);
        result = 'cancelada';
      } else result = 'ja_registrada';
    } else if (ev.acao === 'estornada') {
      if (['paga', 'paga_a_conciliar', 'divergente'].includes(c.status)) {
        db.prepare("UPDATE gateway_charges SET status = 'estornada', note = ?, updated_at = ? WHERE id = ?").run(`Estornada no gateway (antes: ${c.status})`, now(), c.id);
        registrarEstornoGateway({ cid, provider, ref: refFatura(c.id) }); // 121: devolve na conta do gateway (a baixa da fatura continua com a pessoa)
        event(cid, c.invoice_id, 'ATENÇÃO: o pagamento foi ESTORNADO no gateway. A baixa da fatura NÃO foi desfeita sozinha: estorne a baixa no Faturamento (↩️ Estornar baixa).', 0);
        result = 'estornada';
        log = [false, `Pagamento estornado no gateway (cobrança ${c.id}, fatura ${c.invoice_id}): estornar a baixa à mão`];
      } else result = 'ja_registrada';
    } else if (ev.acao === 'vencida') {
      result = 'vencida_registrada'; // boleto/Pix pode ser pago depois do vencimento: a cobrança continua aberta
    }
    db.prepare('UPDATE gateway_events SET charge_id = ?, result = ? WHERE id = ?').run(c?.id ?? null, result, evId);
    if (!rsv && !cau) audit(cid, gw, `pagamentos.webhook_${result}`, 'gateway_charge', c?.id ?? null, { evento: ev.eventoId.slice(0, 60), tipo: ev.tipo }); // a reserva audita no próprio fluxo
    out = { result, duplicate: false };
  })();
  if (log) logIntegration(cid, KEY, log[0], log[1], { dedupe: 0 });
  return out;
}

// ---------- cobranças de PEDIDO DE RESERVA (Comercial; regras em src/lion/payments.js, provedor "asaas") ----------
// Mesma chave, mesmo cofre, mesmo ambiente e mesmo webhook das faturas. A cobrança da reserva fica na tabela
// "payments" do Comercial (não em gateway_charges); o webhook chega aqui, grava o evento em gateway_events
// (idempotência pela empresa + id do evento) e entrega ao Comercial, que confirma o pedido no fluxo de sempre.
let reservaHandler = null;
/** O Comercial registra quem trata o evento de uma cobrança de reserva: (cid, provider, ev) → resultado ou null. */
export function setReservaHandler(fn) { reservaHandler = typeof fn === 'function' ? fn : null; }
// CAUÇÃO no cartão (pré-autorização, 085): a cobrança fica em fleet_deposits; mesma idempotência (gateway_events).
let caucaoHandler = null;
/** A Frota registra quem trata o evento de uma caução: (cid, provider, ev) → resultado ou null. */
export function setCaucaoHandler(fn) { caucaoHandler = typeof fn === 'function' ? fn : null; }

/**
 * Cria no Asaas a cobrança de um pedido de reserva JÁ APROVADO (quem confere aprovação, vaga e permissão é o
 * Comercial, antes de chamar). Tipo "link" (o cliente escolhe Pix ou cartão na página do Asaas) e, quando o Asaas
 * devolve, o Pix copia e cola. Devolve só dados públicos da cobrança, nunca a chave.
 */
export async function cobrancaReserva(cid, { valorCents, vencimento, descricao, referencia, cliente }) {
  const st = estado(cid);
  if (!st.pronto) throw fail('SEM_CHAVE', st.aviso, 409);
  const cfg = cfgOf(cid);
  try {
    const r = await GATEWAYS[PROVIDER].criarCobranca(cfg, { tipo: 'link', comPix: true, valorCents, vencimento: vencimento >= today() ? vencimento : today(), descricao, referencia, cliente });
    logIntegration(cid, KEY, true, `Cobrança de reserva gerada (${cfg.ambiente})`, { dedupe: 0, actor: 'pessoa' });
    return { ref: r.ref, linkUrl: r.linkUrl, pixCopiaCola: r.pixCopiaCola, ambiente: cfg.ambiente, provider: PROVIDER };
  } catch (err) {
    logIntegration(cid, KEY, false, `Falha ao gerar cobrança de reserva: ${String(err?.message || err).slice(0, 200)}`, { dedupe: 0, actor: 'pessoa' });
    throw err;
  }
}

/** Webhook do gateway: empresa na URL, token conferido com o cofre DESSA empresa. */
export function receberWebhook(provider, empresa, headers, body) {
  const g = gatewayNamed(String(provider || ''));
  const cid = Number(empresa);
  if (!g || !Number.isInteger(cid) || cid < 1) return { status: 404, body: { error: 'não encontrado' } };
  if (!db.prepare('SELECT 1 FROM companies WHERE id = ?').get(cid)) return { status: 404, body: { error: 'não encontrado' } };
  const cfg = cfgOf(cid);
  if (!g.autenticarWebhook(cfg, headers || {})) {
    logIntegration(cid, KEY, false, cfg.webhookToken ? 'Webhook recusado: token inválido' : 'Webhook recusado: token do webhook não configurado na Central de integrações');
    return { status: 401, body: { error: 'não autorizado' } };
  }
  const ev = g.lerWebhook(body || {});
  if (!ev.eventoId) return { status: 400, body: { error: 'evento sem id' } };
  const r = processarEvento(cid, g.name, ev);
  return { status: 200, body: { ok: true, result: r.result, duplicate: r.duplicate } };
}

// ---------- configuração pela tela ----------
export function setAmbiente(cid, actor, b = {}) {
  const u = manager(actor);
  const amb = String(b.ambiente || '');
  if (!AMBIENTES[amb]) throw fail('AMBIENTE', 'Ambiente inválido (sandbox ou produção)');
  const antes = ambienteOf(cid);
  setCompanySetting(cid, 'pagamentos_ambiente', amb);
  audit(cid, who(u), 'pagamentos.ambiente', 'company', cid, { de: antes, para: amb });
  logIntegration(cid, KEY, true, `Ambiente do gateway: ${AMBIENTES[amb]}`, { dedupe: 0, actor: 'pessoa' });
  return configView(cid, actor);
}
/** Gera um token aleatório para o webhook, guarda no cofre e devolve UMA vez (o dono cola no painel do Asaas). */
export function gerarTokenWebhook(cid, actor) {
  manager(actor);
  const token = crypto.randomBytes(36).toString('base64url'); // 48 caracteres (o Asaas pede de 32 a 255)
  saveCredential(cid, actor, KEY, 'webhook_secret', { value: token });
  return { token, aviso: 'Copie agora e cole no painel do Asaas (Integrações › Webhooks › Token de autenticação). Ele não aparece de novo.', ...configView(cid, actor) };
}
export async function testarChave(cid, actor) {
  manager(actor);
  const cfg = cfgOf(cid);
  if (!cfg.apiKey) throw fail('SEM_CHAVE', estado(cid).aviso, 409);
  try {
    await GATEWAYS[PROVIDER].testar(cfg);
  } catch (err) {
    logIntegration(cid, KEY, false, `Teste da chave falhou (${cfg.ambiente}): ${String(err?.message || err).slice(0, 200)}`, { dedupe: 0, actor: 'pessoa' });
    throw err;
  }
  logIntegration(cid, KEY, true, `Chave do Asaas conferida (${cfg.ambiente})`, { dedupe: 0, actor: 'pessoa' });
  return { ok: true, ...configView(cid, actor) };
}
export function configView(cid, actor) {
  manager(actor);
  return { ...estado(cid), webhook_url: webhookUrl(cid), ambientes: AMBIENTES };
}

// ---------- página pública da fatura: bloco "Pague com Pix / boleto" ----------
setPaymentBlock((cid, invoiceId) => {
  const c = db.prepare("SELECT * FROM gateway_charges WHERE company_id = ? AND invoice_id = ? AND status = 'pendente' ORDER BY id DESC LIMIT 1").get(cid, invoiceId);
  if (!c) return '';
  const box = 'font-family:system-ui,sans-serif;background:#fff;max-width:760px;margin:12px auto;padding:14px 18px;border:2px solid #1f2937;border-radius:10px';
  const parts = [`<h3 style="margin:0 0 8px">Pagar ${esc(brl(c.amount_cents))} · vencimento ${esc(brDate(c.due_date))}</h3>`];
  if (c.environment === 'sandbox') parts.push('<p style="color:#b91c1c"><b>Ambiente de testes: esta cobrança não vale.</b></p>');
  if (c.pix_image) parts.push(`<img alt="QR Code Pix" src="data:image/png;base64,${esc(c.pix_image)}" style="width:200px;height:200px;display:block">`);
  if (c.pix_payload) parts.push(`<p><b>Pix copia e cola:</b><br><textarea id="pix-copia-cola" readonly rows="3" style="width:100%;font-size:12px" data-selecionar>${esc(c.pix_payload)}</textarea><button type="button" data-copiar="pix-copia-cola">Copiar código Pix</button></p>${SCRIPT_IMPRIMIR}`);
  if (c.boleto_line) parts.push(`<p><b>Linha digitável do boleto:</b><br><code style="font-size:13px;word-break:break-all">${esc(c.boleto_line)}</code></p>`);
  const safe = (u) => (/^https:\/\//.test(String(u || '')) ? u : null);
  if (safe(c.boleto_url)) parts.push(`<p><a href="${esc(c.boleto_url)}" target="_blank" rel="noopener noreferrer">Abrir o boleto (PDF)</a></p>`);
  if (safe(c.link_url)) parts.push(`<p><a href="${esc(c.link_url)}" target="_blank" rel="noopener noreferrer">${c.kind === 'link' ? 'Pagar com Pix, boleto ou cartão' : 'Página de pagamento'}</a></p>`);
  parts.push('<p style="font-size:12px;color:#555">Depois do pagamento, a baixa é automática. A fatura é um documento de cobrança: não é nota fiscal nem recibo.</p>');
  return `<div style="${box}">${parts.join('')}</div>`;
});

// ---------- rotas ----------
const wrapOf = (label) => (fn) => async (req, res) => {
  try { res.json(await fn(req, res)); } catch (err) {
    const status = err.status || 400;
    if (status >= 500 && !(err instanceof GatewayError)) console.error(`${label}:`, err.message);
    res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
  }
};
export function pagamentosRouter({ auth }) {
  const r = express.Router();
  const wrap = wrapOf('Pagamentos');
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const b = (req) => req.body || {};
  r.get('/config', auth, wrap((req) => configView(cid(req), actor(req))));
  r.put('/config', auth, wrap((req) => setAmbiente(cid(req), actor(req), b(req))));
  r.post('/config/token-webhook', auth, wrap((req) => gerarTokenWebhook(cid(req), actor(req))));
  r.post('/config/testar', auth, wrap((req) => testarChave(cid(req), actor(req))));
  r.get('/faturas/:id/cobrancas', auth, wrap((req) => cobrancasDaFatura(cid(req), actor(req), req.params.id)));
  r.post('/faturas/:id/cobrancas', auth, wrap((req) => gerarCobranca(cid(req), actor(req), req.params.id, b(req))));
  r.post('/cobrancas/:id/atualizar', auth, wrap((req) => atualizarCobranca(cid(req), actor(req), req.params.id)));
  r.post('/cobrancas/:id/cancelar', auth, wrap((req) => cancelarCobranca(cid(req), actor(req), req.params.id, b(req))));
  return r;
}
/** Webhook público (fora de /api, sem login e sem CSRF): autenticado pelo token do gateway. */
export function pagamentosWebhookRouter() {
  const r = express.Router();
  r.post('/:provider/:empresa', (req, res) => {
    let out;
    try { out = receberWebhook(req.params.provider, req.params.empresa, req.headers, req.body); } catch (err) {
      console.error('Webhook de pagamento:', err.message);
      out = { status: 500, body: { error: 'erro interno' } };
    }
    res.status(out.status).json(out.body);
  });
  return r;
}
