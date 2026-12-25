// ---------------------------------------------------------------------------
// SAL FINANCE — Cobrança (migração 088). Documentação: docs/COBRANCA.md
//
// 1) Encargos por atraso (multa e juros) CONFIGURÁVEIS por empresa, sem percentual padrão: enquanto o
//    responsável não informar os valores do contrato (e a cláusula de onde vieram), nada é calculado.
//    Aviso (não bloqueia) quando a multa passa de 2% para pessoa física: Lei 8.078/1990 (CDC), art. 52, § 1º
//    — "As multas de mora decorrentes do inadimplemento de obrigações no seu termo não poderão ser superiores
//    a dois por cento do valor da prestação." Fonte: https://www.planalto.gov.br/ccivil_03/leis/l8078compilado.htm
// 2) Acordos de dívida com parcelamento: a equipe PROPÕE (financeiro.editar) e uma PESSOA com
//    financeiro.negociar aprova, cancela ou registra a quebra. O Lion nunca (HUMAN_ONLY). Na aprovação as
//    cobranças originais ficam canceladas com a marca do acordo (nada é apagado) e as parcelas viram cobranças
//    novas (source 'acordo'); cancelar um acordo sem parcela paga reabre as originais.
// 3) Régua de cobrança configurável (D-3, D0, D+3, D+10…) por canal (WhatsApp/e-mail) com histórico por
//    cobrança. Desligada por padrão; ligada, substitui os lembretes de cobrança antigos dos Avisos.
//    Cada etapa vai no máximo uma vez por cobrança e vencimento; cobrança pode ser pausada.
// 4) Aging de recebíveis (e de contas a pagar) por cliente/fornecedor e faixa de atraso, com CSV.
// 5) (125, P-53) Cobrança ligada a FATURA EMITIDA que entra em acordo: opção da empresa (company_settings
//    'cobranca_acordo_fatura') com 3 modos — "avisar" (padrão: aviso na proposta e na aprovação + anotação no
//    histórico da fatura; a fatura continua emitida), "bloquear" (proposta e aprovação recusadas, 409) e
//    "cancelar" (na APROVAÇÃO a fatura é cancelada com motivo e auditoria; nunca apagada; recibo ativo = 409).
//    Quem muda: financeiro.negociar (pessoa). A decisão da regra é do dono (P-53).
// ---------------------------------------------------------------------------
import { db } from './db.js';
import { comTeto, levarTeto, comLista, tetoDe } from './core/lista-teto.js'; // 221 (P-219a): listas com teto informam o total
import { migration, hasColumn } from './core/migrate.js';
import { audit, companySetting, setCompanySetting } from './core/tenancy.js';
import { PermissionError, requirePerm, can } from './core/permissions.js';
import { cancelInvoiceByAgreement, invoiceNote } from './faturamento.js'; // 125 (P-53): acordo × fatura emitida
import { unitClause } from './core/escopo.js';
import * as fin from './financeiro.js';
import { adminSo229, pessoaCom229 } from './core/autor-229.js'; // 229 (P-228a)

migration('088_fin_cobranca', (d) => {
  if (!hasColumn('fin_entries', 'agreement_id')) d.exec('ALTER TABLE fin_entries ADD COLUMN agreement_id INTEGER');
  if (!hasColumn('fin_entries', 'dunning_paused')) d.exec('ALTER TABLE fin_entries ADD COLUMN dunning_paused INTEGER NOT NULL DEFAULT 0');
  d.exec(`CREATE TABLE IF NOT EXISTS fin_late_rules (
    company_id INTEGER PRIMARY KEY,
    multa_bp INTEGER,                 -- multa em centésimos de ponto percentual (200 = 2,00%); NULL = não configurada
    juros_mes_bp INTEGER,             -- juros de mora ao mês, simples, pró-rata por dia (100 = 1,00% a.m.); NULL = não configurado
    carencia_dias INTEGER NOT NULL DEFAULT 0,
    fonte TEXT,                       -- de onde vieram os percentuais (ex.: "Contrato padrão, cláusula 9ª")
    updated_by INTEGER, updated_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS fin_agreements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    number TEXT NOT NULL,
    doc TEXT NOT NULL, name TEXT, customer_id INTEGER,
    status TEXT NOT NULL DEFAULT 'proposta',   -- proposta | ativo | quitado | quebrado | cancelado
    original_cents INTEGER NOT NULL, encargos_cents INTEGER NOT NULL DEFAULT 0, desconto_cents INTEGER NOT NULL DEFAULT 0,
    total_cents INTEGER NOT NULL, entrada_cents INTEGER NOT NULL DEFAULT 0, parcelas INTEGER NOT NULL,
    first_due TEXT NOT NULL, entrada_due TEXT, notes TEXT, reason TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL,
    approved_by INTEGER, approved_at INTEGER, closed_by INTEGER, closed_at INTEGER, saldo_entry_id INTEGER,
    updated_at INTEGER NOT NULL,
    UNIQUE (company_id, number)
  );
  CREATE TABLE IF NOT EXISTS fin_agreement_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    agreement_id INTEGER NOT NULL, fin_entry_id INTEGER NOT NULL,
    amount_cents INTEGER NOT NULL, encargos_cents INTEGER NOT NULL DEFAULT 0, dias_atraso INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_fin_agr_items ON fin_agreement_items(agreement_id);
  CREATE INDEX IF NOT EXISTS idx_fin_agr_items_entry ON fin_agreement_items(fin_entry_id);
  CREATE TABLE IF NOT EXISTS fin_agreement_installments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    agreement_id INTEGER NOT NULL, n INTEGER NOT NULL,      -- 0 = entrada
    due_date TEXT NOT NULL, amount_cents INTEGER NOT NULL, fin_entry_id INTEGER,
    UNIQUE (agreement_id, n)
  );
  CREATE TABLE IF NOT EXISTS fin_dunning_config (
    company_id INTEGER PRIMARY KEY,
    enabled INTEGER NOT NULL DEFAULT 0,
    hour_start INTEGER NOT NULL DEFAULT 9, hour_end INTEGER NOT NULL DEFAULT 18,
    updated_by INTEGER, updated_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS fin_dunning_steps (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    offset_days INTEGER NOT NULL,              -- negativo = antes do vencimento; 0 = no dia; positivo = depois
    channel TEXT NOT NULL,                     -- whatsapp | email
    label TEXT, subject TEXT, message TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_fin_dun_steps ON fin_dunning_steps(company_id, active);
  CREATE TABLE IF NOT EXISTS fin_dunning_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL, step_id INTEGER NOT NULL, fin_entry_id INTEGER NOT NULL, due_date TEXT NOT NULL,
    offset_days INTEGER NOT NULL, channel TEXT NOT NULL, destination TEXT,
    status TEXT NOT NULL,                      -- enviando | enviado | falhou | pulado
    error TEXT, body TEXT, created_at INTEGER NOT NULL,
    UNIQUE (step_id, fin_entry_id, due_date)
  );
  CREATE INDEX IF NOT EXISTS idx_fin_dun_log_entry ON fin_dunning_log(company_id, fin_entry_id);`);
});

// 124: acordo sobre cobrança com recibo parcial de fatura (received_cents, 122) negocia só o SALDO; guarda o já recebido.
migration('124_acordo_saldo', (d) => {
  if (!hasColumn('fin_agreement_items', 'received_cents')) d.exec('ALTER TABLE fin_agreement_items ADD COLUMN received_cents INTEGER NOT NULL DEFAULT 0');
});

const now = () => Math.floor(Date.now() / 1000);
const today = (t = now()) => new Date((t - 4 * 3600) * 1000).toISOString().slice(0, 10); // Cuiabá (UTC-4)
const hourNow = (t = now()) => new Date((t - 4 * 3600) * 1000).getUTCHours();
const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const by = (actor) => actor?.user?.id || null;
const who = (actor) => ({ type: actor?.type === 'user' ? 'user' : (actor?.type || 'system'), id: by(actor) });
// 214 (P-210d): encargos e régua de cobrança são decisão de pessoa com "negociar acordos". A rota já confere; a função
// confere de novo por dentro, para valer também quando o código (Lion, rotina, gateway) a chama sem passar pela rota.
function soQuemNegocia(actor, oQue) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError(`Só uma pessoa ${oQue}. O Lion e as rotinas automáticas não.`);
  requirePerm(actor, 'financeiro.negociar', `Sem permissão: ${oQue} (precisa de "negociar acordos")`);
}
const brl = (c) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const br = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const first = (name) => { const n = String(name || '').trim().split(/\s+/)[0] || ''; return n ? n[0].toUpperCase() + n.slice(1).toLowerCase() : ''; };
const isoOk = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(Date.parse(`${v}T12:00:00Z`));

/** "2,5" / "2.5" / 2.5 → 250 (centésimos de ponto percentual). Vazio = null. */
export function pctToBp(v, label) {
  if (v === '' || v == null) return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace('%', '').trim().replace(',', '.'));
  if (!Number.isFinite(n) || n < 0 || n > 100) throw fail('PERCENTUAL_INVALIDO', `${label}: percentual inválido`);
  return Math.round(n * 100);
}
const bpToPct = (bp) => (bp == null ? null : bp / 100);

// ======================================================================= 1) encargos por atraso

export function lateRules(cid) {
  const r = db.prepare('SELECT * FROM fin_late_rules WHERE company_id = ?').get(cid) || {};
  const configured = r.multa_bp != null || r.juros_mes_bp != null;
  return {
    configured, multa_pct: bpToPct(r.multa_bp ?? null), juros_mes_pct: bpToPct(r.juros_mes_bp ?? null), carencia_dias: r.carencia_dias ?? 0,
    fonte: r.fonte || null, updated_at: r.updated_at || null,
    // 172 (P-25): padrão de 21/12/2026 (multa 2%, juros 1% a.m.) gravado e AGUARDANDO o jurídico conferir a cláusula:
    // enquanto isso nada é calculado. Quem salva os encargos (financeiro.negociar) confirma; vale para cobranças criadas dali em diante.
    pendente_juridico: !!r.pendente_juridico, vigente_desde: r.vigente_desde || null,
    aviso_cdc: r.multa_bp != null && r.multa_bp > 200
      ? 'Multa acima de 2%: para cliente pessoa física (consumidor), o CDC (Lei 8.078/1990, art. 52, § 1º) limita a multa de mora a 2% do valor da prestação. O cálculo aplica no máximo 2% para CPF.' : null,
  };
}

export function saveLateRules(cid, actor, b = {}) {
  soQuemNegocia(actor, 'muda os encargos por atraso');
  const multa = pctToBp(b.multa_pct, 'Multa');
  const juros = pctToBp(b.juros_mes_pct, 'Juros ao mês');
  if (juros != null && juros > 1000) throw fail('PERCENTUAL_INVALIDO', 'Juros ao mês acima de 10%: confira o valor do contrato');
  const car = b.carencia_dias === '' || b.carencia_dias == null ? 0 : Number(b.carencia_dias);
  if (!Number.isInteger(car) || car < 0 || car > 60) throw fail('CARENCIA_INVALIDA', 'Carência entre 0 e 60 dias');
  const fonte = txt(b.fonte, 300);
  if ((multa != null || juros != null) && !fonte) throw fail('SEM_FONTE', 'Informe de onde vêm os percentuais (ex.: "Contrato de locação, cláusula 9ª"). O sistema não usa percentual padrão.');
  db.prepare(`INSERT INTO fin_late_rules (company_id, multa_bp, juros_mes_bp, carencia_dias, fonte, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(company_id) DO UPDATE SET multa_bp = excluded.multa_bp, juros_mes_bp = excluded.juros_mes_bp, carencia_dias = excluded.carencia_dias,
      fonte = excluded.fonte, updated_by = excluded.updated_by, updated_at = excluded.updated_at`).run(cid, multa, juros, car, fonte, by(actor), now());
  // 172 (P-25): salvar por uma pessoa confirma o padrão que aguardava o jurídico; os encargos valem para cobranças criadas daqui em diante
  if (hasColumn('fin_late_rules', 'pendente_juridico')) db.prepare('UPDATE fin_late_rules SET vigente_desde = CASE WHEN pendente_juridico = 1 THEN ? ELSE vigente_desde END, pendente_juridico = 0 WHERE company_id = ?').run(now(), cid);
  audit(cid, who(actor), 'financeiro.encargos_config', 'fin_late_rules', cid, { multa_bp: multa, juros_mes_bp: juros, carencia_dias: car, fonte });
  return lateRules(cid);
}

/**
 * Multa e juros de uma cobrança vencida na data `day`, pelas regras da empresa. Sem regra = zero.
 * Juros simples pró-rata por dia (mês de 30 dias), contados do dia seguinte ao vencimento; a carência só
 * decide SE cobra (passou da carência, conta desde o vencimento). Pessoa física: multa limitada a 2% (CDC art. 52 § 1º).
 */
export function encargosOf(cid, e, day = today(), rules = null) {
  const r = rules || db.prepare('SELECT * FROM fin_late_rules WHERE company_id = ?').get(cid) || {};
  const base = fin.openCents(e); // 124: com recibo parcial de fatura, os encargos incidem só sobre o saldo
  const out = { dias_atraso: 0, multa_cents: 0, juros_cents: 0, encargos_cents: 0, atualizado_cents: base };
  if (e.status !== 'aberto' || !e.due_date || e.audience !== 'cliente') return out;
  const dias = daysBetween(e.due_date, day);
  if (dias <= 0) return out;
  out.dias_atraso = dias;
  if (dias <= (r.carencia_dias || 0)) return out;
  if (r.pendente_juridico) return out; // 172 (P-25): padrão aguardando o jurídico conferir a cláusula
  if (r.vigente_desde && Number(e.created_at || 0) < r.vigente_desde) return out; // 172: só cobranças criadas depois da confirmação
  let multaBp = r.multa_bp ?? 0;
  if (String(e.doc || '').length === 11 && multaBp > 200) multaBp = 200;
  out.multa_cents = Math.round(base * multaBp / 10000);
  out.juros_cents = Math.round(base * (r.juros_mes_bp ?? 0) / 10000 * dias / 30);
  out.encargos_cents = out.multa_cents + out.juros_cents;
  out.atualizado_cents = base + out.encargos_cents;
  return out;
}

// ======================================================================= 2) acordos

export const AGR_STATUS = { proposta: 'Proposta (aguardando aprovação)', ativo: 'Ativo', quitado: 'Quitado', quebrado: 'Quebrado', cancelado: 'Cancelado' };
const BLOCKED_SOURCES = {
  faturamento: 'Cobrança de fatura: renegocie pela fatura (Faturamento), para fatura e Financeiro não ficarem diferentes',
  acordo: 'Parcela de outro acordo: registre a quebra daquele acordo primeiro (o saldo vira uma cobrança nova, que pode ser negociada)',
};

// ======================================================================= 5) acordo × fatura emitida (125, P-53)
export const ACORDO_FATURA_MODOS = {
  avisar: 'Avisar (padrão): mostra o aviso na proposta e na aprovação e anota no histórico da fatura; a fatura continua emitida',
  bloquear: 'Bloquear: cobrança com fatura emitida não entra em acordo (cancele a fatura antes)',
  cancelar: 'Cancelar a fatura: na aprovação do acordo a fatura é cancelada (com motivo e auditoria; nada é apagado)',
  // 172 (decisão delegada de 21/12/2026, P-53 — padrão gravado pela migração 172_decisoes_padrao):
  em_acordo: 'Em acordo: a fatura NÃO é cancelada e fica marcada "em acordo" (sem cobrança nova enquanto o acordo estiver em dia); acordo quebrado ou cancelado → a fatura volta a vencer. O lançamento contábil é decisão do contador',
};
const ACORDO_FATURA_KEY = 'cobranca_acordo_fatura';
export function acordoFaturaModo(cid) {
  const v = companySetting(cid, ACORDO_FATURA_KEY, 'avisar');
  return Object.hasOwn(ACORDO_FATURA_MODOS, v) ? v : 'avisar';
}
export function acordoFaturaConfig(cid) { return { modo: acordoFaturaModo(cid), modos: ACORDO_FATURA_MODOS }; }
/** Muda o modo (pessoa com financeiro.negociar; o Lion nunca). Auditado. */
export function setAcordoFaturaModo(cid, actor, modo) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só uma pessoa muda esta opção. O Lion não.');
  requirePerm(actor, 'financeiro.negociar', 'Sem permissão: mudar a regra de acordo com fatura (precisa de "negociar acordos")');
  const m = String(modo || '');
  if (!Object.hasOwn(ACORDO_FATURA_MODOS, m)) throw fail('MODO_INVALIDO', 'Modo inválido (avisar, bloquear ou cancelar)');
  const antes = acordoFaturaModo(cid);
  setCompanySetting(cid, ACORDO_FATURA_KEY, m);
  if (antes !== m) audit(cid, who(actor), 'financeiro.acordo_fatura_opcao', 'company_setting', null, { de: antes, para: m });
  return acordoFaturaConfig(cid);
}
/** 172 (P-53): tira a marca "em acordo" das faturas deste acordo (quebrado/cancelado) e anota no histórico. */
function sairDoAcordo(cid, a, texto, actor) {
  let invs = [];
  try { invs = db.prepare('SELECT id FROM invoices WHERE company_id = ? AND em_acordo_id = ?').all(cid, a.id); } catch { return; }
  for (const x of invs) {
    db.prepare('UPDATE invoices SET em_acordo_id = NULL WHERE id = ?').run(x.id);
    invoiceNote(cid, x.id, texto, by(actor));
  }
}
/** Faturas EMITIDAS ligadas às cobranças (invoices.fin_entry_id). Sem o módulo de faturamento: []. */
function emittedInvoices(cid, entryIds) {
  const ids = [...new Set(entryIds.map(Number).filter((x) => x > 0))];
  if (!ids.length) return [];
  try {
    return db.prepare(`SELECT id, number, fin_entry_id, total_cents FROM invoices WHERE company_id = ? AND status = 'emitida' AND fin_entry_id IN (${ids.map(() => '?').join(',')}) ORDER BY id`).all(cid, ...ids);
  } catch { return []; }
}
function faturaAviso(faturas, modo) {
  if (!faturas.length) return null;
  const nums = faturas.map((x) => `nº ${x.number}`).join(', ');
  if (modo === 'cancelar') return `Cobrança com fatura emitida (${nums}): na aprovação do acordo a fatura será CANCELADA (com motivo e auditoria).`;
  if (modo === 'em_acordo') return `Cobrança com fatura emitida (${nums}): aprovado o acordo, a fatura fica EM ACORDO (não é cancelada; volta a vencer se o acordo for quebrado).`;
  if (modo === 'bloquear') return `Cobrança com fatura emitida (${nums}): pela regra da empresa, ela não pode entrar em acordo. Cancele a fatura no 🧾 Faturamento antes.`;
  return `Atenção: cobrança com fatura emitida (${nums}). Aprovado o acordo, a cobrança é cancelada no Financeiro, mas a fatura continua emitida — confira no 🧾 Faturamento.`;
}
function checkFaturas(cid, entryIds) {
  const modo = acordoFaturaModo(cid);
  const faturas = emittedInvoices(cid, entryIds);
  if (faturas.length && modo === 'bloquear') throw fail('FATURA_EMITIDA', faturaAviso(faturas, modo), 409);
  return { modo_fatura: modo, faturas, aviso_fatura: faturaAviso(faturas, modo) };
}

/** Divide `total` em `n` parcelas iguais (centavos que sobram vão para a última) com vencimento mensal. */
export function schedule(total, n, firstDue) {
  if (!(n >= 1)) return [];
  const base = Math.floor(total / n);
  const [y, m, d] = firstDue.split('-').map(Number);
  return Array.from({ length: n }, (_, i) => {
    const mm = m - 1 + i;
    const yy = y + Math.floor(mm / 12), mo = ((mm % 12) + 12) % 12;
    const last = new Date(Date.UTC(yy, mo + 1, 0)).getUTCDate();
    const due = `${yy}-${String(mo + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
    return { n: i + 1, due_date: due, amount_cents: i === n - 1 ? total - base * (n - 1) : base };
  });
}

function nextNumber(cid) {
  const year = today().slice(0, 4);
  const last = db.prepare("SELECT number FROM fin_agreements WHERE company_id = ? AND number LIKE ? ORDER BY id DESC LIMIT 1").get(cid, `AC-${year}-%`);
  const seq = last ? Number(last.number.split('-')[2]) + 1 : 1;
  return `AC-${year}-${String(seq).padStart(4, '0')}`;
}

/** Simula (sem gravar) ou valida a proposta: cobranças escolhidas, encargos, desconto, entrada e parcelas. */
export function simulate(cid, b = {}, day = today()) {
  const ids = [...new Set((Array.isArray(b.entry_ids) ? b.entry_ids : String(b.entry_ids || '').split(',')).map(Number).filter((x) => x > 0))];
  if (!ids.length) throw fail('SEM_COBRANCAS', 'Escolha as cobranças em aberto do cliente que entram no acordo');
  const rules = db.prepare('SELECT * FROM fin_late_rules WHERE company_id = ?').get(cid) || {};
  const entries = ids.map((id) => fin.getEntry(cid, id));
  const doc = entries[0].doc;
  for (const e of entries) {
    if (e.audience !== 'cliente') throw fail('SO_CLIENTE', 'Acordo é só para cobranças de clientes (a receber)');
    if (e.status !== 'aberto') throw fail('NAO_ABERTA', `"${e.description}" não está em aberto`);
    if (e.doc !== doc) throw fail('DOCS_DIFERENTES', 'Todas as cobranças do acordo têm de ser do mesmo CPF/CNPJ');
    if (BLOCKED_SOURCES[e.source]) throw fail('ORIGEM_BLOQUEADA', `"${e.description}": ${BLOCKED_SOURCES[e.source]}`);
    if (fin.openCents(e) <= 0) throw fail('SEM_SALDO', `"${e.description}" não tem saldo a negociar (já recebido em recibo da fatura)`);
    const busy = db.prepare("SELECT a.number FROM fin_agreement_items i JOIN fin_agreements a ON a.id = i.agreement_id WHERE i.fin_entry_id = ? AND a.status = 'proposta' AND a.id != ?").get(e.id, Number(b._self || 0));
    if (busy) throw fail('EM_PROPOSTA', `"${e.description}" já está na proposta ${busy.number}`);
  }
  const incluir = b.incluir_encargos === true || b.incluir_encargos === 1 || b.incluir_encargos === '1' || b.incluir_encargos === 'true';
  const items = entries.map((e) => {
    const enc = encargosOf(cid, e, day, rules);
    // 124: o que entra no acordo é o SALDO (valor − recibo parcial da fatura), não o valor cheio
    const received = Math.min(Number(e.received_cents || 0), e.amount_cents);
    return { fin_entry_id: e.id, description: e.description, ref: e.ref, due_date: e.due_date, amount_cents: fin.openCents(e), valor_cents: e.amount_cents, received_cents: received, dias_atraso: enc.dias_atraso, encargos_cents: incluir ? enc.encargos_cents : 0 };
  });
  const original = items.reduce((s, i) => s + i.amount_cents, 0);
  const encargos = items.reduce((s, i) => s + i.encargos_cents, 0);
  const desconto = fin.cents(b.desconto, 'Desconto') ?? 0;
  if (desconto > original + encargos) throw fail('DESCONTO_INVALIDO', 'Desconto maior que a dívida');
  const total = original + encargos - desconto;
  if (total <= 0) throw fail('TOTAL_INVALIDO', 'O total do acordo tem de ser maior que zero');
  const entrada = fin.cents(b.entrada, 'Entrada') ?? 0;
  if (entrada >= total && entrada > 0) throw fail('ENTRADA_INVALIDA', 'A entrada tem de ser menor que o total (para quitar à vista, dê baixa nas cobranças)');
  const n = Number(b.parcelas);
  if (!Number.isInteger(n) || n < 1 || n > 60) throw fail('PARCELAS_INVALIDAS', 'Número de parcelas entre 1 e 60');
  if (!isoOk(b.first_due)) throw fail('DATA_INVALIDA', 'Informe o vencimento da 1ª parcela');
  if (b.first_due < day) throw fail('DATA_INVALIDA', 'A 1ª parcela não pode vencer no passado');
  let entradaDue = null;
  if (entrada > 0) {
    entradaDue = isoOk(b.entrada_due) ? b.entrada_due : day;
    if (entradaDue < day || entradaDue > b.first_due) throw fail('DATA_INVALIDA', 'A entrada vence entre hoje e a 1ª parcela');
  }
  const parcelas = schedule(total - entrada, n, b.first_due);
  if (parcelas.some((p) => p.amount_cents <= 0)) throw fail('PARCELAS_INVALIDAS', 'Parcelas demais para esse valor');
  const fat = checkFaturas(cid, ids); // 125 (P-53)
  return {
    ...fat,
    doc, name: entries[0].name, customer_id: entries[0].customer_id, items, incluir_encargos: incluir,
    original_cents: original, encargos_cents: encargos, desconto_cents: desconto, total_cents: total, entrada_cents: entrada, entrada_due: entradaDue,
    parcelas: n, first_due: b.first_due,
    installments: [...(entrada > 0 ? [{ n: 0, due_date: entradaDue, amount_cents: entrada }] : []), ...parcelas],
    regras: lateRules(cid),
  };
}

function agrRow(a) {
  const items = db.prepare(`SELECT i.*, e.description, e.ref, e.due_date, e.status AS entry_status FROM fin_agreement_items i
    LEFT JOIN fin_entries e ON e.id = i.fin_entry_id WHERE i.agreement_id = ? ORDER BY i.id`).all(a.id);
  const inst = db.prepare(`SELECT p.*, e.status AS entry_status, e.paid_at FROM fin_agreement_installments p
    LEFT JOIN fin_entries e ON e.id = p.fin_entry_id WHERE p.agreement_id = ? ORDER BY p.n`).all(a.id);
  const pago = inst.filter((p) => p.entry_status === 'pago').reduce((s, p) => s + p.amount_cents, 0);
  // 125: faturas ainda emitidas ligadas às cobranças do acordo (aviso na tela da proposta/aprovação)
  const fat = a.status === 'proposta' ? (() => { const modo = acordoFaturaModo(a.company_id); const f = emittedInvoices(a.company_id, items.map((i) => i.fin_entry_id)); return { modo_fatura: modo, faturas: f, aviso_fatura: faturaAviso(f, modo) }; })() : {};
  return { ...a, ...fat, status_label: AGR_STATUS[a.status] || a.status, items, installments: inst, pago_cents: pago, saldo_cents: a.status === 'ativo' ? a.total_cents - pago : 0 };
}

/** Acordo ativo cujas parcelas foram todas pagas vira "quitado". */
function refreshStatus(cid, a) {
  if (a.status !== 'ativo') return a;
  const open = db.prepare(`SELECT COUNT(*) n FROM fin_agreement_installments p JOIN fin_entries e ON e.id = p.fin_entry_id WHERE p.agreement_id = ? AND e.status != 'pago'`).get(a.id).n;
  if (open) return a;
  db.prepare("UPDATE fin_agreements SET status = 'quitado', closed_at = ?, updated_at = ? WHERE id = ? AND status = 'ativo'").run(now(), now(), a.id);
  audit(cid, { type: 'system', id: null }, 'financeiro.acordo_quitado', 'fin_agreement', a.id, { numero: a.number });
  return db.prepare('SELECT * FROM fin_agreements WHERE id = ?').get(a.id);
}

export function getAgreement(cid, id) {
  const a = db.prepare('SELECT * FROM fin_agreements WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!a) throw fail('NAO_ENCONTRADO', 'Acordo não encontrado', 404);
  return agrRow(refreshStatus(cid, a));
}

export function listAgreements(cid, { status = '', doc = '' } = {}) {
  const d = String(doc || '').replace(/\D/g, '');
  return ((brutas) => levarTeto(brutas, brutas.map((a) => agrRow(refreshStatus(cid, a)))))(comTeto('SELECT * FROM fin_agreements WHERE company_id = ? AND (? = \'\' OR status = ?) AND (? = \'\' OR doc = ?) ORDER BY id DESC', [cid, status, status, d, d], 500));
}

export function proposeAgreement(cid, actor, b = {}) {
  pessoaCom229(actor, 'financeiro.editar', 'propõe acordo'); // 229 (P-228a): antes só a rota conferia
  const sim = simulate(cid, b);
  const t = now();
  const run = db.transaction(() => {
    const number = nextNumber(cid);
    const id = Number(db.prepare(`INSERT INTO fin_agreements (company_id, number, doc, name, customer_id, status, original_cents, encargos_cents, desconto_cents, total_cents,
      entrada_cents, parcelas, first_due, entrada_due, notes, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'proposta', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(cid, number, sim.doc, sim.name, sim.customer_id, sim.original_cents, sim.encargos_cents, sim.desconto_cents, sim.total_cents, sim.entrada_cents, sim.parcelas,
        sim.first_due, sim.entrada_due, txt(b.notes, 1000), by(actor), t, t).lastInsertRowid);
    for (const i of sim.items) db.prepare('INSERT INTO fin_agreement_items (agreement_id, fin_entry_id, amount_cents, encargos_cents, dias_atraso, received_cents) VALUES (?, ?, ?, ?, ?, ?)').run(id, i.fin_entry_id, i.amount_cents, i.encargos_cents, i.dias_atraso, i.received_cents || 0);
    for (const p of sim.installments) db.prepare('INSERT INTO fin_agreement_installments (agreement_id, n, due_date, amount_cents) VALUES (?, ?, ?, ?)').run(id, p.n, p.due_date, p.amount_cents);
    audit(cid, who(actor), 'financeiro.acordo_proposto', 'fin_agreement', id, { numero: number, total_cents: sim.total_cents, parcelas: sim.parcelas, cobrancas: sim.items.map((i) => i.fin_entry_id), ...(sim.faturas.length ? { faturas: sim.faturas.map((x) => x.id), modo_fatura: sim.modo_fatura } : {}) });
    for (const x of sim.faturas) invoiceNote(cid, x.id, `A cobrança desta fatura entrou na proposta de acordo ${number}${sim.modo_fatura === 'cancelar' ? ' (aprovado o acordo, a fatura será cancelada)' : ' (a fatura continua emitida)'}`, by(actor)); // 125
    return id;
  });
  return getAgreement(cid, run());
}

/** Aprovação HUMANA (financeiro.negociar): cancela as originais com a marca do acordo e cria as parcelas. */
export function approveAgreement(cid, actor, id) {
  pessoaCom229(actor, 'financeiro.negociar', 'aprova acordo'); // 229 (P-228a): antes só a rota conferia
  const a = getAgreement(cid, id);
  if (a.status !== 'proposta') throw fail('SITUACAO', 'Só uma proposta pode ser aprovada', 409);
  const fat = checkFaturas(cid, a.items.map((i) => i.fin_entry_id)); // 125 (P-53): bloquear = 409 aqui também
  const canceladas = [];
  const run = db.transaction(() => {
    const units = new Set();
    for (const i of a.items) {
      const e = fin.getEntry(cid, i.fin_entry_id);
      if (e.status !== 'aberto') throw fail('MUDOU', `"${e.description}" não está mais em aberto (alguém deu baixa ou cancelou). Cancele esta proposta e faça outra.`, 409);
      if (fin.openCents(e) !== i.amount_cents) throw fail('MUDOU', `"${e.description}": o saldo mudou desde a proposta (recibo da fatura emitido ou cancelado). Cancele esta proposta e faça outra.`, 409); // 124
      units.add(e.unit_id ?? null);
    }
    const unit = units.size === 1 ? [...units][0] : null;
    const total = a.installments.length;
    const parc = a.installments.filter((p) => p.n > 0).length;
    for (const p of a.installments) {
      const e = fin.createEntry(cid, actor, {
        audience: 'cliente', doc: a.doc, name: a.name || undefined,
        description: p.n === 0 ? `Acordo ${a.number} — entrada` : `Acordo ${a.number} — parcela ${p.n}/${parc}`,
        ref: a.number, amount: p.amount_cents / 100, due_date: p.due_date, visible: 1,
        source: 'acordo', source_ref: `${a.id}:${p.n}`, ...(unit != null ? { unit_id: unit } : {}),
      });
      db.prepare('UPDATE fin_entries SET agreement_id = ? WHERE id = ?').run(a.id, e.id);
      db.prepare('UPDATE fin_agreement_installments SET fin_entry_id = ? WHERE id = ?').run(e.id, p.id);
    }
    for (const i of a.items) {
      fin.updateEntry(cid, actor, i.fin_entry_id, { status: 'cancelado' });
      db.prepare("UPDATE fin_entries SET agreement_id = ?, notes = TRIM(COALESCE(notes, '') || ? ) WHERE id = ?").run(a.id, `\nRenegociado no acordo ${a.number}.`, i.fin_entry_id);
    }
    // 125: fatura emitida ligada — cancelar (modo "cancelar") ou só anotar no histórico (modo "avisar")
    for (const x of fat.faturas) {
      if (fat.modo_fatura === 'cancelar') {
        const c = cancelInvoiceByAgreement(cid, actor, x.id, a.number);
        if (c) { canceladas.push(c); invoiceNote(cid, x.id, `Fatura cancelada na aprovação do acordo ${a.number} (a cobrança foi renegociada)`, by(actor)); }
      } else if (fat.modo_fatura === 'em_acordo') { // 172 (P-53)
        db.prepare('UPDATE invoices SET em_acordo_id = ? WHERE id = ? AND company_id = ?').run(a.id, x.id, cid);
        invoiceNote(cid, x.id, `Fatura EM ACORDO (${a.number}): não é cancelada e não gera cobrança nova enquanto o acordo estiver em dia; se o acordo for quebrado, volta a vencer`, by(actor));
      } else invoiceNote(cid, x.id, `Acordo ${a.number} aprovado: a cobrança desta fatura foi cancelada no Financeiro (renegociada), mas a FATURA CONTINUA EMITIDA — confira`, by(actor));
    }
    db.prepare("UPDATE fin_agreements SET status = 'ativo', approved_by = ?, approved_at = ?, updated_at = ? WHERE id = ?").run(by(actor), now(), now(), a.id);
    audit(cid, who(actor), 'financeiro.acordo_aprovado', 'fin_agreement', a.id, { numero: a.number, total_cents: a.total_cents, parcelas: total, ...(fat.faturas.length ? { modo_fatura: fat.modo_fatura, faturas: fat.faturas.map((x) => x.id), faturas_canceladas: canceladas.map((x) => x.id) } : {}) });
  });
  run();
  return { ...getAgreement(cid, a.id), modo_fatura: fat.modo_fatura, faturas: fat.faturas, faturas_canceladas: canceladas, aviso_fatura: fat.faturas.length ? (fat.modo_fatura === 'cancelar' ? `Fatura(s) cancelada(s): ${canceladas.map((x) => `nº ${x.number}`).join(', ')}` : fat.aviso_fatura) : null };
}

/** Cancela: proposta (quem propôs ou negociador) ou acordo ativo sem parcela paga (reabre as originais). */
export function cancelAgreement(cid, actor, id, reason) {
  pessoaCom229(actor, 'financeiro.editar', 'cancela acordo'); // 229 (P-228a): antes só a rota conferia
  const a = getAgreement(cid, id);
  // 229 (P-228a): a mesma regra da rota — proposta: quem propôs ou quem negocia; acordo aprovado: só quem negocia
  if (actor != null && !(can(actor, 'financeiro.negociar') || (a.status === 'proposta' && a.created_by === actor.user.id))) throw new PermissionError('Só quem pode negociar cancela este acordo');
  const why = txt(reason, 500);
  if (!why) throw fail('SEM_MOTIVO', 'Informe o motivo');
  if (!['proposta', 'ativo'].includes(a.status)) throw fail('SITUACAO', 'Este acordo já está encerrado', 409);
  if (a.status === 'ativo' && a.installments.some((p) => p.entry_status === 'pago')) throw fail('TEM_PAGAMENTO', 'Já há parcela paga: registre a QUEBRA do acordo (o saldo vira uma cobrança nova)', 409);
  db.transaction(() => {
    if (a.status === 'ativo') {
      for (const p of a.installments) if (p.fin_entry_id && p.entry_status === 'aberto') fin.updateEntry(cid, actor, p.fin_entry_id, { status: 'cancelado' });
      for (const i of a.items) {
        fin.updateEntry(cid, actor, i.fin_entry_id, { status: 'aberto' });
        db.prepare("UPDATE fin_entries SET notes = TRIM(COALESCE(notes, '') || ?) WHERE id = ?").run(`\nAcordo ${a.number} cancelado: cobrança reaberta.`, i.fin_entry_id);
        // 125: anota na fatura ligada (a fatura cancelada pelo acordo NÃO volta sozinha: emita outra se precisar)
        let invs = [];
        try { invs = db.prepare('SELECT id, status FROM invoices WHERE company_id = ? AND fin_entry_id = ?').all(cid, i.fin_entry_id); } catch { /* sem faturamento */ }
        for (const x of invs) invoiceNote(cid, x.id, `Acordo ${a.number} cancelado: a cobrança foi reaberta no Financeiro${x.status === 'cancelada' ? '; esta fatura continua cancelada (emita outra se precisar)' : ''}`, by(actor));
        sairDoAcordo(cid, a, `Acordo ${a.number} cancelado: a fatura deixa de estar em acordo e volta a vencer`, actor); // 172 (P-53)
      }
    }
    db.prepare("UPDATE fin_agreements SET status = 'cancelado', reason = ?, closed_by = ?, closed_at = ?, updated_at = ? WHERE id = ?").run(why, by(actor), now(), now(), a.id);
    audit(cid, who(actor), 'financeiro.acordo_cancelado', 'fin_agreement', a.id, { numero: a.number, motivo: why, era: a.status });
  })();
  return getAgreement(cid, a.id);
}

/** Quebra (acordo ativo com parcela paga): parcelas em aberto canceladas e o saldo vira UMA cobrança nova. */
export function breakAgreement(cid, actor, id, reason) {
  pessoaCom229(actor, 'financeiro.negociar', 'quebra acordo'); // 229 (P-228a): antes só a rota conferia
  const a = getAgreement(cid, id);
  const why = txt(reason, 500);
  if (!why) throw fail('SEM_MOTIVO', 'Informe o motivo');
  if (a.status !== 'ativo') throw fail('SITUACAO', 'Só acordo ativo pode ser quebrado', 409);
  const open = a.installments.filter((p) => p.entry_status === 'aberto');
  if (!open.length) throw fail('SITUACAO', 'Não há parcela em aberto', 409);
  let saldoId = null;
  db.transaction(() => {
    for (const p of open) fin.updateEntry(cid, actor, p.fin_entry_id, { status: 'cancelado' });
    const saldo = open.reduce((s, p) => s + p.amount_cents, 0);
    const e = fin.createEntry(cid, actor, {
      audience: 'cliente', doc: a.doc, name: a.name || undefined, description: `Saldo do acordo ${a.number} (quebrado)`, ref: a.number,
      amount: saldo / 100, due_date: today(), visible: 1, source: 'acordo_saldo', source_ref: String(a.id),
    });
    saldoId = e.id;
    db.prepare("UPDATE fin_agreements SET status = 'quebrado', reason = ?, closed_by = ?, closed_at = ?, saldo_entry_id = ?, updated_at = ? WHERE id = ?").run(why, by(actor), now(), saldoId, now(), a.id);
    sairDoAcordo(cid, a, `Acordo ${a.number} quebrado: a fatura volta a vencer (o saldo em aberto virou a cobrança nº ${saldoId} no Financeiro)`, actor); // 172 (P-53)
    audit(cid, who(actor), 'financeiro.acordo_quebrado', 'fin_agreement', a.id, { numero: a.number, motivo: why, saldo_cents: saldo, cobranca_saldo: saldoId });
  })();
  return getAgreement(cid, a.id);
}

/** Termo do acordo (texto simples para imprimir/enviar), com a soma total (CDC art. 52, V). */
export function agreementText(a) {
  const lines = [
    `TERMO DE ACORDO ${a.number}`, '',
    `Devedor: ${a.name || ''} — ${a.doc.length === 11 ? 'CPF' : 'CNPJ'} ${a.doc}`, '',
    'Débitos renegociados:',
    ...a.items.map((i) => `• ${i.description}${i.ref ? ` (${i.ref})` : ''}, venc. ${br(i.due_date)}: ${brl(i.amount_cents)}${i.received_cents ? ` (saldo: valor ${brl(i.amount_cents + i.received_cents)} − ${brl(i.received_cents)} já recebidos)` : ''}${i.encargos_cents ? ` + encargos ${brl(i.encargos_cents)}` : ''}`),
    '', `Valor original: ${brl(a.original_cents)}`,
    a.encargos_cents ? `Encargos por atraso: ${brl(a.encargos_cents)}` : null,
    a.desconto_cents ? `Desconto: ${brl(a.desconto_cents)}` : null,
    `Total do acordo: ${brl(a.total_cents)}`, '',
    'Pagamentos:',
    ...a.installments.map((p) => `• ${p.n === 0 ? 'Entrada' : `Parcela ${p.n}`}: ${brl(p.amount_cents)} — vence em ${br(p.due_date)}`),
    '', `Soma total a pagar: ${brl(a.installments.reduce((s, p) => s + p.amount_cents, 0))}`,
  ];
  return lines.filter((l) => l != null).join('\n');
}

// ======================================================================= 3) régua de cobrança

export const CHANNELS = { whatsapp: 'WhatsApp', email: 'E-mail' };
export const VARS = ['{nome}', '{descricao}', '{valor}', '{valor_atualizado}', '{data}', '{dias}', '{pix}', '{link}'];
/** Régua sugerida (o texto não traz percentual nem valor inventado; a equipe edita antes de ligar). */
export const SUGERIDA = [
  { offset_days: -3, channel: 'whatsapp', label: 'Lembrete antes do vencimento', message: 'Olá, {nome}! Aqui é da SAL Locadora. Lembrete: *{descricao}* no valor de *{valor}* vence em *{data}*.{pix}{link}\nSe já pagou, desconsidere.' },
  { offset_days: 0, channel: 'whatsapp', label: 'Vence hoje', message: 'Olá, {nome}! *{descricao}* ({valor}) vence hoje, {data}.{pix}{link}\nQualquer dúvida, responda esta mensagem.' },
  { offset_days: 3, channel: 'whatsapp', label: 'Vencida há 3 dias', message: 'Olá, {nome}! Não identificamos o pagamento de *{descricao}* ({valor}), vencido em {data}.{pix}{link}\nSe já pagou, responda com o comprovante que damos baixa.' },
  { offset_days: 10, channel: 'whatsapp', label: 'Vencida há 10 dias', message: 'Olá, {nome}. *{descricao}* está em aberto há {dias} dias (vencimento {data}). Valor atualizado: {valor_atualizado}.\nResponda esta mensagem para combinarmos o pagamento ou um acordo.' },
];

export function dunningConfig(cid) {
  const c = db.prepare('SELECT * FROM fin_dunning_config WHERE company_id = ?').get(cid) || { enabled: 0, hour_start: 9, hour_end: 18 };
  const steps = db.prepare('SELECT * FROM fin_dunning_steps WHERE company_id = ? ORDER BY offset_days, id').all(cid)
    .map((s) => ({ ...s, channel_label: CHANNELS[s.channel] || s.channel, when: s.offset_days < 0 ? `D${s.offset_days} (${-s.offset_days} dia(s) antes)` : s.offset_days === 0 ? 'D0 (no vencimento)' : `D+${s.offset_days} (${s.offset_days} dia(s) depois)` }));
  return { enabled: !!c.enabled, hour_start: c.hour_start, hour_end: c.hour_end, steps, vars: VARS, channels: CHANNELS };
}

export function saveDunningConfig(cid, actor, b = {}) {
  soQuemNegocia(actor, 'muda a régua de cobrança');
  const cur = dunningConfig(cid);
  const hs = b.hour_start !== undefined ? Number(b.hour_start) : cur.hour_start;
  const he = b.hour_end !== undefined ? Number(b.hour_end) : cur.hour_end;
  if (!(hs >= 6 && hs <= 21 && he >= 7 && he <= 22 && hs < he)) throw fail('HORARIO_INVALIDO', 'Horário de envio inválido (início 6–21 h, fim 7–22 h, fim depois do início)');
  const enabled = b.enabled !== undefined ? (b.enabled === true || b.enabled === 1 || b.enabled === '1' || b.enabled === 'true') : cur.enabled;
  if (enabled && !cur.steps.some((s) => s.active)) throw fail('SEM_ETAPAS', 'Cadastre ao menos uma etapa ativa antes de ligar a régua');
  db.prepare(`INSERT INTO fin_dunning_config (company_id, enabled, hour_start, hour_end, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(company_id) DO UPDATE SET enabled = excluded.enabled, hour_start = excluded.hour_start, hour_end = excluded.hour_end, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
    .run(cid, enabled ? 1 : 0, hs, he, by(actor), now());
  if (enabled !== cur.enabled || hs !== cur.hour_start || he !== cur.hour_end) audit(cid, who(actor), 'financeiro.regua_config', 'fin_dunning_config', cid, { ligada: enabled, hour_start: hs, hour_end: he });
  return dunningConfig(cid);
}

function cleanStep(b, cur = {}) {
  const off = b.offset_days !== undefined ? Number(b.offset_days) : cur.offset_days;
  if (!Number.isInteger(off) || off < -30 || off > 180) throw fail('DIA_INVALIDO', 'Dia da etapa entre D-30 e D+180');
  const channel = b.channel !== undefined ? String(b.channel) : cur.channel;
  if (!CHANNELS[channel]) throw fail('CANAL_INVALIDO', 'Canal: WhatsApp ou e-mail');
  const message = b.message !== undefined ? String(b.message || '').trim().slice(0, 1500) : cur.message;
  if (!message) throw fail('SEM_TEXTO', 'Escreva o texto da mensagem');
  const active = b.active !== undefined ? (b.active === true || b.active === 1 || b.active === '1' || b.active === 'true' ? 1 : 0) : (cur.active ?? 1);
  return { offset_days: off, channel, message, active, label: b.label !== undefined ? txt(b.label, 80) : (cur.label ?? null), subject: b.subject !== undefined ? txt(b.subject, 150) : (cur.subject ?? null) };
}

export function createStep(cid, actor, b = {}) {
  pessoaCom229(actor, 'financeiro.negociar', 'configura a régua de cobrança'); // 229 (P-228a): antes só a rota conferia
  const v = cleanStep(b);
  const dup = db.prepare('SELECT 1 FROM fin_dunning_steps WHERE company_id = ? AND offset_days = ? AND channel = ? AND active = 1').get(cid, v.offset_days, v.channel);
  if (dup && v.active) throw fail('ETAPA_REPETIDA', 'Já existe etapa ativa nesse dia e canal');
  const t = now();
  const id = Number(db.prepare('INSERT INTO fin_dunning_steps (company_id, offset_days, channel, label, subject, message, active, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(cid, v.offset_days, v.channel, v.label, v.subject, v.message, v.active, by(actor), t, t).lastInsertRowid);
  audit(cid, who(actor), 'financeiro.regua_etapa_criada', 'fin_dunning_step', id, { offset_days: v.offset_days, channel: v.channel });
  return dunningConfig(cid);
}

export function updateStep(cid, actor, id, b = {}) {
  pessoaCom229(actor, 'financeiro.negociar', 'configura a régua de cobrança'); // 229 (P-228a): antes só a rota conferia
  const cur = db.prepare('SELECT * FROM fin_dunning_steps WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!cur) throw fail('NAO_ENCONTRADO', 'Etapa não encontrada', 404);
  const v = cleanStep(b, cur);
  if (v.active) {
    const dup = db.prepare('SELECT 1 FROM fin_dunning_steps WHERE company_id = ? AND offset_days = ? AND channel = ? AND active = 1 AND id != ?').get(cid, v.offset_days, v.channel, cur.id);
    if (dup) throw fail('ETAPA_REPETIDA', 'Já existe etapa ativa nesse dia e canal');
  }
  db.prepare('UPDATE fin_dunning_steps SET offset_days = ?, channel = ?, label = ?, subject = ?, message = ?, active = ?, updated_at = ? WHERE id = ?')
    .run(v.offset_days, v.channel, v.label, v.subject, v.message, v.active, now(), cur.id);
  audit(cid, who(actor), 'financeiro.regua_etapa_alterada', 'fin_dunning_step', cur.id, { offset_days: v.offset_days, channel: v.channel, ativa: !!v.active });
  // sem etapa ativa, a régua desliga (evita "ligada" sem efeito e os lembretes antigos parados)
  if (!db.prepare('SELECT 1 FROM fin_dunning_steps WHERE company_id = ? AND active = 1').get(cid)) db.prepare('UPDATE fin_dunning_config SET enabled = 0 WHERE company_id = ?').run(cid);
  return dunningConfig(cid);
}

/** Cria as etapas sugeridas (D-3, D0, D+3, D+10) que ainda não existem; ficam ATIVAS mas a régua continua desligada. */
export function createSuggested(cid, actor) {
  soQuemNegocia(actor, 'cria as etapas sugeridas da régua de cobrança');
  for (const s of SUGERIDA) {
    if (db.prepare('SELECT 1 FROM fin_dunning_steps WHERE company_id = ? AND offset_days = ? AND channel = ?').get(cid, s.offset_days, s.channel)) continue;
    createStep(cid, actor, s);
  }
  return dunningConfig(cid);
}

/** Pausa (ou retoma) a régua para uma cobrança (ex.: cliente negociando). */
export function setPaused(cid, actor, entryId, paused) {
  pessoaCom229(actor, 'financeiro.editar', 'pausa ou retoma a régua de uma cobrança'); // 229 (P-228a): antes só a rota conferia
  const e = fin.getEntry(cid, entryId);
  db.prepare('UPDATE fin_entries SET dunning_paused = ? WHERE id = ?').run(paused ? 1 : 0, e.id);
  audit(cid, who(actor), paused ? 'financeiro.regua_pausada' : 'financeiro.regua_retomada', 'fin_entry', e.id, {});
  return { id: e.id, dunning_paused: paused ? 1 : 0 };
}

export function history(cid, { entry_id = null, limit = 200 } = {}) {
  const rows = entry_id
    ? db.prepare('SELECT l.*, e.description, e.name FROM fin_dunning_log l LEFT JOIN fin_entries e ON e.id = l.fin_entry_id WHERE l.company_id = ? AND l.fin_entry_id = ? ORDER BY l.id DESC').all(cid, Number(entry_id))
    : db.prepare('SELECT l.*, e.description, e.name FROM fin_dunning_log l LEFT JOIN fin_entries e ON e.id = l.fin_entry_id WHERE l.company_id = ? ORDER BY l.id DESC LIMIT ?').all(cid, Math.min(1000, Number(limit) || 200));
  return rows.map((r) => ({ ...r, channel_label: CHANNELS[r.channel] || r.channel }));
}

function emailOf(e) {
  let m = e.customer_id ? db.prepare('SELECT email FROM customers WHERE id = ?').get(e.customer_id)?.email : null;
  if (!m) m = db.prepare('SELECT email FROM portal_accounts WHERE company_id = ? AND audience = ? AND doc = ? AND email IS NOT NULL LIMIT 1').get(e.company_id, e.audience, e.doc)?.email;
  return m ? String(m).trim().toLowerCase() : null;
}
const fill = (tpl, vars) => String(tpl).replace(/\{(\w+)\}/g, (m, k) => (vars[k] != null ? String(vars[k]) : m)).replace(/Olá, !/g, 'Olá!');

/** Etapas devidas no dia: etapa ativa cujo dia (vencimento + deslocamento) foi hoje ou até 2 dias atrás (recupera dias sem envio), ainda não enviada, e sem etapa POSTERIOR já enviada. */
export function dueSteps(cid, day = today()) {
  const steps = db.prepare('SELECT * FROM fin_dunning_steps WHERE company_id = ? AND active = 1 ORDER BY offset_days').all(cid);
  if (!steps.length) return [];
  const minOff = steps[0].offset_days, maxOff = steps[steps.length - 1].offset_days;
  const entries = db.prepare(`SELECT * FROM fin_entries WHERE company_id = ? AND audience = 'cliente' AND status = 'aberto' AND due_date IS NOT NULL
    AND dunning_paused = 0 AND due_date BETWEEN ? AND ?`).all(cid, addDays(day, -maxOff - 2), addDays(day, -minOff));
  const rules = db.prepare('SELECT * FROM fin_late_rules WHERE company_id = ?').get(cid) || {};
  const logged = db.prepare('SELECT MAX(offset_days) m, COUNT(*) n FROM fin_dunning_log WHERE fin_entry_id = ? AND due_date = ?');
  const sent = db.prepare('SELECT 1 FROM fin_dunning_log WHERE step_id = ? AND fin_entry_id = ? AND due_date = ?');
  const out = [];
  for (const e of entries) {
    const l = logged.get(e.id, e.due_date);
    // a etapa mais recente devida (se o sistema ficou parado, não manda as anteriores em sequência)
    const inWindow = steps.filter((s) => { const diff = daysBetween(addDays(e.due_date, s.offset_days), day); return diff >= 0 && diff <= 2; });
    if (!inWindow.length) continue;
    const lastOff = inWindow[inWindow.length - 1].offset_days;
    if (l.n && l.m > lastOff) continue;
    const todo = inWindow.filter((s) => s.offset_days === lastOff && !sent.get(s.id, e.id, e.due_date)); // mesmo dia: um por canal
    if (!todo.length) continue;
    const enc = encargosOf(cid, e, day, rules);
    const vars = {
      nome: first(e.name), descricao: e.description + (e.ref ? ` (${e.ref})` : ''), valor: brl(fin.openCents(e)), valor_atualizado: brl(enc.atualizado_cents),
      data: br(e.due_date), dias: Math.max(0, daysBetween(e.due_date, day)),
      pix: e.pix_code ? `\n\nPix copia e cola:\n${e.pix_code}` : '', link: e.pay_link ? `\n\nPagar pelo link: ${e.pay_link}` : '',
    };
    for (const due of todo) out.push({ step: due, entry: e, body: fill(due.message, vars), subject: fill(due.subject || 'Cobrança: {descricao}', vars).replace(/\*/g, '') });
  }
  return out;
}

let running = false;
/**
 * Envia as etapas devidas de todas as empresas com a régua ligada, no horário configurado.
 * deps.whatsapp: { connected(), check(phone), send(jid, text), optedOut(jid), sendFile? } — o WhatsApp do sistema atende só a empresa 1;
 * deps.mail: { configured(), send({ to, subject, text }) } — o e-mail do sistema, também só da empresa 1.
 * Nas demais empresas a etapa fica registrada como "pulado" com o motivo (nada sai em nome de outra empresa).
 */
export async function runRegua({ deps = {}, t = now(), force = false, max = 40 } = {}) {
  if (running) return { skipped: 'ocupado' };
  running = true;
  const res = { enviados: 0, falhas: 0, pulados: 0 };
  try {
    const day = today(t);
    for (const c of db.prepare('SELECT * FROM fin_dunning_config WHERE enabled = 1').all()) {
      const h = hourNow(t);
      if (!force && (h < c.hour_start || h >= c.hour_end)) continue;
      for (const p of dueSteps(c.company_id, day).slice(0, max)) {
        const e = p.entry, s = p.step;
        const dest = s.channel === 'whatsapp' ? (fin.phoneOf(e) || '').replace(/\D/g, '') || null : emailOf(e);
        const ins = db.prepare("INSERT OR IGNORE INTO fin_dunning_log (company_id, step_id, fin_entry_id, due_date, offset_days, channel, destination, status, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'enviando', ?, ?)")
          .run(c.company_id, s.id, e.id, e.due_date, s.offset_days, s.channel, dest, p.body, now());
        if (!ins.changes) continue;
        const logId = ins.lastInsertRowid;
        const mark = (status, error = null) => { db.prepare('UPDATE fin_dunning_log SET status = ?, error = ? WHERE id = ?').run(status, error, logId); res[status === 'enviado' ? 'enviados' : status === 'falhou' ? 'falhas' : 'pulados'] += 1; };
        try {
          if (c.company_id !== 1) { mark('pulado', 'o WhatsApp e o e-mail do sistema só enviam pela empresa principal'); continue; }
          if (!dest) { mark('pulado', s.channel === 'whatsapp' ? 'sem WhatsApp no cadastro' : 'sem e-mail no cadastro'); continue; }
          if (s.channel === 'whatsapp') {
            const wa = deps.whatsapp;
            if (!wa || !wa.connected()) { mark('pulado', 'WhatsApp desconectado'); continue; }
            const jid = await wa.check(dest);
            if (!jid) { mark('pulado', 'número sem WhatsApp'); continue; }
            if (wa.optedOut?.(jid)) { mark('pulado', 'pediu para não receber mensagens'); continue; }
            await wa.send(jid, p.body);
          } else {
            const ml = deps.mail;
            if (!ml || !ml.configured()) { mark('pulado', 'e-mail do sistema não configurado'); continue; }
            await ml.send({ to: dest, subject: p.subject, text: p.body.replace(/\*/g, '') });
          }
          mark('enviado');
        } catch (err) { mark('falhou', String(err.message || err).slice(0, 200)); }
      }
    }
  } finally { running = false; }
  return res;
}

// ======================================================================= 4) aging

export const FAIXAS = [
  { key: 'a_vencer', label: 'A vencer', min: -Infinity, max: 0 },
  { key: 'd1_30', label: '1–30 dias', min: 1, max: 30 },
  { key: 'd31_60', label: '31–60 dias', min: 31, max: 60 },
  { key: 'd61_90', label: '61–90 dias', min: 61, max: 90 },
  { key: 'd91_180', label: '91–180 dias', min: 91, max: 180 },
  { key: 'd180', label: 'Mais de 180 dias', min: 181, max: Infinity },
];

/** Aging na data `ref`: em aberto por CPF/CNPJ e faixa de atraso (sem vencimento entra em "a vencer"). */
export function aging(cid, { audience = 'cliente', ref = today(), scope = null } = {}) {
  const aud = audience === 'fornecedor' ? 'fornecedor' : 'cliente';
  const day = isoOk(ref) ? ref : today();
  const uc = unitClause(scope, fin.ENTRY_UNIT_SQL());
  // 122: saldo em aberto (o recibo parcial da fatura abate o valor da cobrança ligada)
  const rows = db.prepare(`SELECT * FROM fin_entries WHERE company_id = ? AND audience = ? AND status = 'aberto'${uc.sql}`).all(cid, aud, ...uc.args).map((e) => ({ ...e, amount_cents: fin.openCents(e) }));
  const rules = db.prepare('SELECT * FROM fin_late_rules WHERE company_id = ?').get(cid) || {};
  const empty = () => Object.fromEntries(FAIXAS.map((f) => [f.key, 0]));
  const byDoc = new Map();
  const totals = { ...empty(), total: 0, encargos: 0, qtd: 0 };
  for (const e of rows) {
    const dias = e.due_date ? daysBetween(e.due_date, day) : 0;
    const f = FAIXAS.find((x) => dias >= x.min && dias <= x.max);
    const g = byDoc.get(e.doc) || { doc: e.doc, name: e.name, ...empty(), total: 0, encargos: 0, qtd: 0, maior_atraso: 0, em_acordo: false };
    g[f.key] += e.amount_cents; g.total += e.amount_cents; g.qtd += 1; g.maior_atraso = Math.max(g.maior_atraso, dias);
    if (!g.name && e.name) g.name = e.name;
    if (e.source === 'acordo') g.em_acordo = true;
    const enc = aud === 'cliente' ? encargosOf(cid, e, day, rules).encargos_cents : 0;
    g.encargos += enc;
    totals[f.key] += e.amount_cents; totals.total += e.amount_cents; totals.encargos += enc; totals.qtd += 1;
    byDoc.set(e.doc, g);
  }
  const list = [...byDoc.values()].sort((a, b) => (b.total - b.a_vencer) - (a.total - a.a_vencer) || b.total - a.total);
  const vencido = totals.total - totals.a_vencer;
  return { audience: aud, ref: day, faixas: FAIXAS.map(({ key, label }) => ({ key, label })), list, totals, vencido_cents: vencido, pct_vencido: totals.total ? Math.round(vencido / totals.total * 1000) / 10 : null, encargos_configurados: lateRules(cid).configured };
}

export function agingCsv(d) {
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const n2 = (c) => (c / 100).toFixed(2).replace('.', ',');
  const head = ['CPF/CNPJ', 'Nome', ...d.faixas.map((f) => f.label), 'Total em aberto', 'Encargos estimados', 'Qtd', 'Maior atraso (dias)', 'Em acordo'];
  const lines = d.list.map((g) => [g.doc, g.name || '', ...d.faixas.map((f) => n2(g[f.key])), n2(g.total), n2(g.encargos), g.qtd, Math.max(0, g.maior_atraso), g.em_acordo ? 'sim' : 'não']);
  lines.push(['TOTAL', '', ...d.faixas.map((f) => n2(d.totals[f.key])), n2(d.totals.total), n2(d.totals.encargos), d.totals.qtd, '', '']);
  return `\uFEFF${[head, ...lines].map((l) => l.map(q).join(';')).join('\r\n')}\r\n`;
}

/** Pessoas que podem negociar (para o administrador liberar sem sair do Financeiro). */
export function negotiators(cid) {
  return db.prepare("SELECT id, name, username, role, permissions FROM users WHERE company_id = ? AND COALESCE(active, 1) = 1 ORDER BY name").all(cid)
    .map((u) => { let p = []; try { p = JSON.parse(u.permissions || '[]'); } catch { /* vazio */ } return { id: u.id, name: u.name, role: u.role, negociar: u.role === 'admin' || p.includes('financeiro.negociar') }; });
}

export function setNegotiator(cid, actor, userId, on) {
  adminSo229(actor, 'libera quem negocia acordos'); // 229 (P-228a): antes só a rota conferia
  const u = db.prepare('SELECT id, permissions, role FROM users WHERE id = ? AND company_id = ?').get(Number(userId), cid);
  if (!u) throw fail('NAO_ENCONTRADO', 'Usuário não encontrado', 404);
  let p = []; try { p = JSON.parse(u.permissions || '[]'); } catch { /* vazio */ }
  const next = on ? [...new Set([...p, 'financeiro.ver', 'financeiro.negociar'])] : p.filter((x) => x !== 'financeiro.negociar');
  db.prepare('UPDATE users SET permissions = ? WHERE id = ?').run(JSON.stringify(next), u.id);
  audit(cid, who(actor), 'usuario.permissoes', 'user', u.id, { permissions: next, alteracao: on ? '+financeiro.negociar' : '-financeiro.negociar' });
  return negotiators(cid);
}
