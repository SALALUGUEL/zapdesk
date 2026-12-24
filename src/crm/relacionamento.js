// ---------------------------------------------------------------------------
// CRM — Relacionamento (migração 092): classificação interna, restrições, NPS, fidelidade e mesclagens.
//
//  • CLASSIFICAÇÃO INTERNA (score): indicador de 0 a 100 calculado na hora a partir do histórico do cliente na empresa
//    (faturas pagas com atraso, faturas/cobranças vencidas em aberto, multas atribuídas, sinistros/avarias ligados ao
//    cliente e locações concluídas). Os pontos de cada critério, a janela de meses e as faixas (A/B/C/D) ficam em
//    crm_settings e são configuráveis pelo administrador. A ficha mostra a CONTA inteira (cada critério, quantas
//    ocorrências, quantos pontos), para ninguém depender de "caixa-preta". É SÓ INFORMATIVO: nada no sistema nega,
//    bloqueia ou muda preço sozinho por causa da classificação.
//  • RESTRIÇÃO INTERNA: alguém da equipe PROPÕE (motivo obrigatório, categoria); OUTRA pessoa, com a permissão
//    "crm.restricao.aprovar" (só pessoas, nunca o Lion), aprova ou recusa; encerrar também exige essa permissão e
//    motivo. Restrição ativa aparece como AVISO para a equipe (ficha do cliente; restrictionAlert() para outros
//    módulos). Não bloqueia nada sozinha: quem decide atender ou não é sempre uma pessoa.
//  • NPS PÓS-LOCAÇÃO: nota de 0 a 10 por contrato (uma por contrato), respondida pelo cliente na Minha conta do site
//    (src/portal/cliente.js) ou registrada pela equipe (ex.: por telefone). Relatório: promotores (9–10), neutros
//    (7–8), detratores (0–6) e NPS = % promotores − % detratores.
//  • FIDELIDADE: níveis por número de locações concluídas (contratos aceitos/assinados), com o benefício em texto.
//    NÃO existe nível nem benefício padrão: enquanto o administrador não cadastrar, o programa fica desligado.
//  • MESCLAGENS: cada "Unir cadastros" (src/crm/customers.js) guarda em crm_merges a cópia do cadastro que deixou de
//    existir e quantos registros de cada tabela foram transferidos. Lista de possíveis duplicados da empresa inteira.
//
// Isolamento: tudo por company_id de quem pede. audit() em configurar, propor/decidir/encerrar restrição e NPS.
// Documentação: docs/CRM.md (seção "Relacionamento").
// ---------------------------------------------------------------------------
import { db } from '../db.js';
import { comTeto, levarTeto, comLista, tetoDe } from '../core/lista-teto.js'; // 221 (P-219a): listas com teto informam o total
import { migration } from '../core/migrate.js';
import { audit } from '../core/tenancy.js';
import { ValidationError } from '../core/validate.js';
import { can, PermissionError } from '../core/permissions.js';
import { getCustomer } from './customers.js';
import { carteiraDe, sqlCarteira } from './carteira-197.js'; // 197: restrito à própria carteira não vê cliente de outra
import { anonymizeHooks } from './hooks.js';
import { clausulaP55 } from '../core/escopo-p55.js'; // 172 (P-55)

migration('092_crm_relacionamento', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS crm_settings (
    company_id INTEGER PRIMARY KEY,
    score_json TEXT,                          -- pesos/janela/faixas da classificação (null = sugestão inicial)
    loyalty_json TEXT,                        -- níveis do programa de fidelidade (null = desligado)
    updated_by INTEGER, updated_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS crm_restrictions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    customer_id INTEGER NOT NULL,
    category TEXT NOT NULL,
    reason TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'proposta',  -- proposta | ativa | recusada | encerrada
    proposed_by INTEGER NOT NULL, proposed_at INTEGER NOT NULL,
    decided_by INTEGER, decided_at INTEGER, decision_note TEXT,
    lifted_by INTEGER, lifted_at INTEGER, lift_reason TEXT,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_crm_restrictions ON crm_restrictions(company_id, customer_id, status);
  CREATE TABLE IF NOT EXISTS crm_nps (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    customer_id INTEGER,
    contract_id INTEGER,
    score INTEGER NOT NULL CHECK (score BETWEEN 0 AND 10),
    comment TEXT,
    channel TEXT NOT NULL,                    -- portal | equipe
    account_id INTEGER,                       -- conta do site (channel = portal)
    created_by INTEGER,                       -- pessoa da equipe (channel = equipe)
    answered_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS ux_crm_nps_contract ON crm_nps(company_id, contract_id) WHERE contract_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_crm_nps ON crm_nps(company_id, answered_at);
  CREATE TABLE IF NOT EXISTS crm_merges (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    into_id INTEGER NOT NULL,
    from_id INTEGER NOT NULL,
    from_snapshot TEXT NOT NULL,              -- cópia do cadastro que deixou de existir (JSON)
    moved_json TEXT NOT NULL,                 -- { tabela: registros transferidos }
    actor_type TEXT, actor_id INTEGER,
    at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_crm_merges ON crm_merges(company_id, into_id);`);
});

const now = () => Math.floor(Date.now() / 1000);
const DAY = 86400;
const today = (ts = Date.now()) => new Date(ts - 4 * 3600 * 1000).toISOString().slice(0, 10);
const hasTable = (n) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(n);
const hasCol = (t, c) => hasTable(t) && db.prepare(`PRAGMA table_info(${t})`).all().some((x) => x.name === c);
const fail = (code, msg, status = 400) => Object.assign(new ValidationError(code, msg), { status });
const txt = (v, max = 500) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : ''; };
const json = (s, def) => { try { return s ? JSON.parse(s) : def; } catch { return def; } };
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

function human(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Somente uma pessoa da equipe pode fazer isto (o Lion e as automações não podem).');
  return actor.user;
}
const need = (actor, perm, msg) => { human(actor); if (!can(actor, perm)) throw new PermissionError(msg); };
const viewer = (a) => need(a, 'crm.ver', 'Sem permissão: ver clientes (precisa de "CRM: ver")');
const editor = (a) => need(a, 'crm.editar', 'Sem permissão: editar clientes (precisa de "CRM: editar")');
const approver = (a) => need(a, 'crm.restricao.aprovar', 'Sem permissão: decidir restrições de clientes (precisa de "CRM: aprovar/encerrar restrição")');
const adminOnly = (a) => { const u = human(a); if (u.role !== 'admin' && !u.is_superadmin) throw new PermissionError('Apenas administradores configuram a classificação e a fidelidade.'); return u; };

// ===================================================================== CLASSIFICAÇÃO (score)

/** Critérios da classificação: rótulo e explicação (aparecem na tela e na documentação). */
export const SCORE_CRITERIA = {
  fatura_paga_atraso: { label: 'Fatura paga depois do vencimento', sign: -1, help: 'Faturas da empresa pagas (recibo/baixa) depois da data de vencimento, dentro da janela.' },
  vencida_aberta: { label: 'Fatura ou cobrança vencida em aberto', sign: -1, help: 'Faturas emitidas e cobranças avulsas (Financeiro) vencidas e ainda não pagas, hoje.' },
  multa: { label: 'Multa de trânsito atribuída ao cliente', sign: -1, help: 'Multas da Frota ligadas ao cliente (exceto canceladas/anuladas), pela data da infração.' },
  sinistro: { label: 'Sinistro ou avaria ligado ao cliente', sign: -1, help: 'Sinistros/avarias da Frota ligados ao cliente (exceto cancelados), pela data da ocorrência.' },
  locacao_concluida: { label: 'Locação concluída', sign: 1, help: 'Contratos aceitos ou assinados (conta a favor, até o limite configurado).' },
};
/**
 * Sugestão inicial dos pontos (a SAL ajusta em Clientes › Relacionamento › Configurar). São só pesos de um indicador
 * interno: não é regra legal, preço nem decisão automática.
 */
export const SCORE_SUGGESTED = {
  base: 100, janela_meses: 24,
  pontos: { fatura_paga_atraso: 5, vencida_aberta: 15, multa: 3, sinistro: 10, locacao_concluida: 2 },
  limite_bonus: 20,
  faixas: [{ min: 90, code: 'A', label: 'Excelente' }, { min: 70, code: 'B', label: 'Bom' }, { min: 50, code: 'C', label: 'Atenção' }, { min: 0, code: 'D', label: 'Crítico' }],
};

let emAcordoOk = false; // 172
const emAcordoCol = () => emAcordoOk || (emAcordoOk = db.prepare('PRAGMA table_info(invoices)').all().some((c) => c.name === 'em_acordo_id'));
function settingsRow(cid) { return db.prepare('SELECT * FROM crm_settings WHERE company_id = ?').get(cid) || null; }
export function scoreConfig(cid) {
  const s = json(settingsRow(cid)?.score_json, null);
  return s ? { ...SCORE_SUGGESTED, ...s, pontos: { ...SCORE_SUGGESTED.pontos, ...(s.pontos || {}) }, configured: true } : { ...SCORE_SUGGESTED, configured: false };
}

function cleanScoreConfig(b = {}) {
  const int = (v, lo, hi, label) => {
    const n = Math.round(Number(v));
    if (!Number.isFinite(n) || n < lo || n > hi) throw fail('VALOR_INVALIDO', `${label}: use um número de ${lo} a ${hi}`);
    return n;
  };
  const out = { base: int(b.base ?? SCORE_SUGGESTED.base, 0, 100, 'Pontuação inicial'), janela_meses: int(b.janela_meses ?? SCORE_SUGGESTED.janela_meses, 1, 120, 'Janela (meses)') };
  out.pontos = {};
  for (const k of Object.keys(SCORE_CRITERIA)) out.pontos[k] = int(b.pontos?.[k] ?? SCORE_SUGGESTED.pontos[k], 0, 100, `Pontos — ${SCORE_CRITERIA[k].label}`);
  out.limite_bonus = int(b.limite_bonus ?? SCORE_SUGGESTED.limite_bonus, 0, 100, 'Limite de pontos a favor');
  const faixas = Array.isArray(b.faixas) && b.faixas.length ? b.faixas : SCORE_SUGGESTED.faixas;
  if (faixas.length > 6) throw fail('FAIXAS_INVALIDAS', 'No máximo 6 faixas');
  out.faixas = faixas.map((f, i) => ({ min: int(f.min, 0, 100, `Faixa ${i + 1} (mínimo)`), code: txt(f.code, 3).toUpperCase() || String.fromCharCode(65 + i), label: txt(f.label, 40) || `Faixa ${i + 1}` }))
    .sort((a, b2) => b2.min - a.min);
  if (out.faixas[out.faixas.length - 1].min !== 0) throw fail('FAIXAS_INVALIDAS', 'A última faixa precisa começar em 0 (todo cliente cai em alguma faixa)');
  if (new Set(out.faixas.map((f) => f.min)).size !== out.faixas.length) throw fail('FAIXAS_INVALIDAS', 'Duas faixas com o mesmo mínimo');
  return out;
}

export function saveScoreConfig(cid, actor, b = {}) {
  const u = adminOnly(actor);
  const cfg = cleanScoreConfig(b);
  db.prepare(`INSERT INTO crm_settings (company_id, score_json, updated_by, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(company_id) DO UPDATE SET score_json = excluded.score_json, updated_by = excluded.updated_by, updated_at = excluded.updated_at`).run(cid, JSON.stringify(cfg), u.id, now());
  audit(cid, { type: 'user', id: u.id }, 'crm.classificacao_configurada', 'crm_settings', cid, cfg);
  return scoreConfig(cid);
}

/** Contratos concluídos (aceitos/assinados) do cliente, pelo cadastro ou pelas reservas dele. */
function concludedContracts(cid, c, since = 0) {
  if (!hasTable('contracts')) return 0;
  return db.prepare(`SELECT COUNT(*) FROM contracts k WHERE k.company_id = ? AND k.status IN ('aceito','assinado') AND k.created_at >= ?
    AND (k.customer_id = ? OR k.reservation_id IN (SELECT id FROM reservation_requests WHERE company_id = ? AND customer_id = ?))`).pluck().get(cid, since, c.id, cid, c.id);
}

/** Ocorrências de cada critério (só contagens; nenhum valor em R$). */
function scoreFacts(cid, c, cfg) {
  const since = now() - cfg.janela_meses * 30 * DAY;
  const sinceDay = today(since * 1000);
  const day = today();
  const doc = c.doc || null;
  const f = { fatura_paga_atraso: 0, vencida_aberta: 0, multa: 0, sinistro: 0, locacao_concluida: 0 };
  if (hasTable('invoices')) {
    const own = `(customer_id = @cid ${doc ? 'OR customer_doc = @doc' : ''})`;
    f.fatura_paga_atraso = db.prepare(`SELECT COUNT(*) FROM invoices WHERE company_id = @co AND ${own} AND status = 'paga' AND paid_at IS NOT NULL
      AND substr(paid_at, 1, 10) > due_date AND due_date >= @since`).pluck().get({ co: cid, cid: c.id, doc, since: sinceDay });
    f.vencida_aberta += db.prepare(`SELECT COUNT(*) FROM invoices WHERE company_id = @co AND ${own} AND status = 'emitida' AND due_date < @day${emAcordoCol() ? ' AND em_acordo_id IS NULL' : ''}`).pluck().get({ co: cid, cid: c.id, doc, day }); // 172 (P-53): fatura em acordo em dia não conta
  }
  if (hasTable('fin_entries')) {
    const linked = hasCol('invoices', 'fin_entry_id') ? 'AND id NOT IN (SELECT fin_entry_id FROM invoices WHERE company_id = @co AND fin_entry_id IS NOT NULL)' : '';
    f.vencida_aberta += db.prepare(`SELECT COUNT(*) FROM fin_entries WHERE company_id = @co AND audience = 'cliente' AND (customer_id = @cid ${doc ? 'OR doc = @doc' : ''})
      AND status = 'aberto' AND due_date IS NOT NULL AND due_date < @day ${linked}`).pluck().get({ co: cid, cid: c.id, doc, day });
  }
  if (hasTable('fleet_fines')) {
    f.multa = db.prepare(`SELECT COUNT(*) FROM fleet_fines WHERE company_id = @co AND (customer_id = @cid ${doc ? 'OR doc = @doc' : ''}) AND status != 'cancelada'
      AND infraction_date >= @since`).pluck().get({ co: cid, cid: c.id, doc, since: sinceDay });
  }
  if (hasTable('fleet_claims')) {
    f.sinistro = db.prepare(`SELECT COUNT(*) FROM fleet_claims WHERE company_id = ? AND customer_id = ? AND status != 'cancelado' AND occurred_date >= ?`).pluck().get(cid, c.id, sinceDay);
  }
  f.locacao_concluida = concludedContracts(cid, c, since);
  return f;
}

/** Classificação de um cliente com a conta aberta (critério, ocorrências, pontos). Só informativo. */
export function customerScore(cid, actor, customerId) {
  viewer(actor);
  const c = getCustomer(cid, customerId);
  const cfg = scoreConfig(cid);
  const facts = scoreFacts(cid, c, cfg);
  const items = Object.entries(SCORE_CRITERIA).map(([k, cr]) => {
    let pts = cr.sign * facts[k] * cfg.pontos[k];
    if (k === 'locacao_concluida') pts = Math.min(pts, cfg.limite_bonus);
    return { key: k, label: cr.label, help: cr.help, count: facts[k], points_each: cfg.pontos[k] * cr.sign, points: pts };
  });
  const raw = cfg.base + items.reduce((s, x) => s + x.points, 0);
  const score = Math.max(0, Math.min(100, raw));
  const noHistory = items.every((x) => x.count === 0);
  const band = cfg.faixas.find((b) => score >= b.min) || cfg.faixas[cfg.faixas.length - 1];
  return {
    customer_id: c.id, score, band: noHistory ? { code: '—', label: 'Sem histórico' } : band, no_history: noHistory, items,
    window_months: cfg.janela_meses, base: cfg.base, configured: cfg.configured,
    note: 'Indicador interno e informativo. Não bloqueia, não nega e não muda preço: a decisão é sempre de uma pessoa da equipe.',
  };
}

// ===================================================================== RESTRIÇÃO INTERNA

export const RESTRICTION_CATEGORIES = {
  inadimplencia: 'Inadimplência',
  avaria_sinistro: 'Avaria ou sinistro',
  multas: 'Multas',
  documentacao: 'Documentação irregular ou suspeita',
  conduta: 'Conduta com a equipe ou com o veículo',
  outro: 'Outro motivo',
};
export const RESTRICTION_STATUS = { proposta: 'Proposta (aguardando decisão)', ativa: 'Ativa', recusada: 'Recusada', encerrada: 'Encerrada' };

const userName = (id) => (id ? db.prepare('SELECT name FROM users WHERE id = ?').pluck().get(id) || `#${id}` : null);
const restrictionView = (r) => ({
  ...r, category_label: RESTRICTION_CATEGORIES[r.category] || r.category, status_label: RESTRICTION_STATUS[r.status] || r.status,
  proposed_by_name: userName(r.proposed_by), decided_by_name: userName(r.decided_by), lifted_by_name: userName(r.lifted_by),
});
function restrictionRow(cid, id) {
  const r = db.prepare('SELECT * FROM crm_restrictions WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!r) throw fail('NAO_ENCONTRADO', 'Restrição não encontrada', 404);
  return r;
}

export function listRestrictions(cid, actor, { customer_id = null, status = '' } = {}) {
  viewer(actor);
  const st = RESTRICTION_STATUS[status] ? status : '';
  return ((brutas) => levarTeto(brutas, brutas.map(restrictionView)))(comTeto(`SELECT r.*, c.name AS customer_name, c.doc AS customer_doc FROM crm_restrictions r JOIN customers c ON c.id = r.customer_id AND c.company_id = r.company_id
    WHERE r.company_id = ? AND (? IS NULL OR r.customer_id = ?) AND (? = '' OR r.status = ?)${sqlCarteira(carteiraDe(cid, actor), 'c.owner_id')} ORDER BY CASE r.status WHEN 'proposta' THEN 0 WHEN 'ativa' THEN 1 ELSE 2 END, r.id DESC`, [cid, customer_id ? Number(customer_id) : null, customer_id ? Number(customer_id) : null, st, st], 300));
}

export function proposeRestriction(cid, actor, customerId, b = {}) {
  editor(actor);
  const u = actor.user;
  const c = getCustomer(cid, customerId);
  if (c.anonymized_at) throw fail('ANONIMIZADO', 'Cliente anonimizado (LGPD)');
  const category = String(b.category || '');
  if (!RESTRICTION_CATEGORIES[category]) throw fail('CATEGORIA_INVALIDA', 'Escolha a categoria da restrição');
  const reason = txt(b.reason, 1000);
  if (reason.length < 10) throw fail('MOTIVO_OBRIGATORIO', 'Descreva o motivo com fatos (ao menos 10 caracteres): datas, contrato, valores. O cliente pode pedir para ver (LGPD).');
  const open = db.prepare("SELECT id FROM crm_restrictions WHERE company_id = ? AND customer_id = ? AND category = ? AND status IN ('proposta','ativa')").get(cid, c.id, category);
  if (open) throw fail('JA_EXISTE', 'Já existe uma restrição desta categoria proposta ou ativa para este cliente');
  const t = now();
  const id = Number(db.prepare(`INSERT INTO crm_restrictions (company_id, customer_id, category, reason, status, proposed_by, proposed_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'proposta', ?, ?, ?, ?)`).run(cid, c.id, category, reason, u.id, t, t, t).lastInsertRowid);
  audit(cid, { type: 'user', id: u.id }, 'crm.restricao_proposta', 'customer', c.id, { restricao: id, category });
  return restrictionView(restrictionRow(cid, id));
}

/** Aprovar (ativar) ou recusar uma proposta. Quem propôs não decide a própria proposta. */
export function decideRestriction(cid, actor, id, { approve, note } = {}) {
  approver(actor);
  const u = actor.user;
  const r = restrictionRow(cid, id);
  if (r.status !== 'proposta') throw fail('STATUS_INVALIDO', `Esta restrição já está ${RESTRICTION_STATUS[r.status].toLowerCase()}`);
  if (r.proposed_by === u.id) throw fail('MESMA_PESSOA', 'Quem propôs a restrição não pode decidir a própria proposta: peça a outra pessoa com a permissão.', 403);
  const ok = approve === true || approve === 'true' || approve === 1 || approve === '1';
  const why = txt(note, 500);
  if (!ok && why.length < 5) throw fail('MOTIVO_OBRIGATORIO', 'Escreva o motivo da recusa');
  const t = now();
  db.prepare('UPDATE crm_restrictions SET status = ?, decided_by = ?, decided_at = ?, decision_note = ?, updated_at = ? WHERE id = ? AND status = ?')
    .run(ok ? 'ativa' : 'recusada', u.id, t, why || null, t, r.id, 'proposta');
  audit(cid, { type: 'user', id: u.id }, ok ? 'crm.restricao_aprovada' : 'crm.restricao_recusada', 'customer', r.customer_id, { restricao: r.id });
  return restrictionView(restrictionRow(cid, r.id));
}

export function liftRestriction(cid, actor, id, reason) {
  approver(actor);
  const u = actor.user;
  const r = restrictionRow(cid, id);
  if (r.status !== 'ativa') throw fail('STATUS_INVALIDO', 'Só uma restrição ativa pode ser encerrada');
  const why = txt(reason, 500);
  if (why.length < 5) throw fail('MOTIVO_OBRIGATORIO', 'Escreva o motivo do encerramento (ex.: dívida quitada em 10/12)');
  const t = now();
  db.prepare("UPDATE crm_restrictions SET status = 'encerrada', lifted_by = ?, lifted_at = ?, lift_reason = ?, updated_at = ? WHERE id = ?").run(u.id, t, why, t, r.id);
  audit(cid, { type: 'user', id: u.id }, 'crm.restricao_encerrada', 'customer', r.customer_id, { restricao: r.id });
  return restrictionView(restrictionRow(cid, r.id));
}

/**
 * Aviso para outros módulos (reservas, contratos, balcão): restrições ATIVAS do cliente, pelo cadastro ou pelo CPF/CNPJ.
 * Só informa. Não lança erro e não bloqueia: quem decide é a pessoa que está atendendo.
 */
export function restrictionAlert(cid, { customerId = null, doc = null } = {}) {
  if (!hasTable('crm_restrictions')) return [];
  const d = String(doc || '').replace(/\D/g, '') || null;
  return db.prepare(`SELECT r.id, r.category, r.decided_at FROM crm_restrictions r JOIN customers c ON c.id = r.customer_id AND c.company_id = r.company_id
    WHERE r.company_id = ? AND r.status = 'ativa' AND (r.customer_id = ? OR (? IS NOT NULL AND c.doc = ?))`).all(cid, customerId ? Number(customerId) : null, d, d)
    .map((r) => ({ id: r.id, category: r.category, category_label: RESTRICTION_CATEGORIES[r.category] || r.category, since: r.decided_at }));
}

// ===================================================================== NPS

export const NPS_CHANNELS = { portal: 'Minha conta do site', equipe: 'Registrada pela equipe', whatsapp: 'Resposta no WhatsApp ao convite automático' }; // 109: whatsapp (src/marketing-crescimento.js)
export const npsGroup = (s) => (s >= 9 ? 'promotor' : s >= 7 ? 'neutro' : 'detrator');

/** Grava uma resposta. Usado pela equipe (channel equipe) e pelo portal (channel portal, já com a posse conferida). */
export function recordNps(cid, { customerId = null, contractId = null, score, comment, channel, accountId = null, userId = null }) {
  const s = Number(score);
  if (!Number.isInteger(s) || s < 0 || s > 10) throw fail('NOTA_INVALIDA', 'Escolha uma nota de 0 a 10');
  if (!NPS_CHANNELS[channel]) throw fail('CANAL_INVALIDO', 'Canal inválido');
  if (contractId && db.prepare('SELECT 1 FROM crm_nps WHERE company_id = ? AND contract_id = ?').get(cid, Number(contractId))) throw fail('JA_AVALIADA', 'Esta locação já foi avaliada. Obrigado!', 409);
  const id = Number(db.prepare(`INSERT INTO crm_nps (company_id, customer_id, contract_id, score, comment, channel, account_id, created_by, answered_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(cid, customerId, contractId ? Number(contractId) : null, s, txt(comment, 1000) || null, channel, accountId, userId, now()).lastInsertRowid);
  audit(cid, channel === 'equipe' ? { type: 'user', id: userId } : { type: 'portal', id: accountId }, 'crm.nps_registrado', 'customer', customerId, { nps: id, contrato: contractId, nota: s });
  return { id, score: s, group: npsGroup(s) };
}

export function staffRecordNps(cid, actor, customerId, b = {}) {
  editor(actor);
  const c = getCustomer(cid, customerId);
  let contractId = null;
  if (b.contract_id) {
    const k = db.prepare(`SELECT id FROM contracts WHERE id = ? AND company_id = ? AND (customer_id = ? OR reservation_id IN (SELECT id FROM reservation_requests WHERE company_id = ? AND customer_id = ?))`)
      .get(Number(b.contract_id), cid, c.id, cid, c.id);
    if (!k) throw fail('CONTRATO_INVALIDO', 'Contrato não encontrado para este cliente');
    contractId = k.id;
  }
  return recordNps(cid, { customerId: c.id, contractId, score: b.score, comment: b.comment, channel: 'equipe', userId: actor.user.id });
}

function npsSummary(rows) {
  const n = rows.length;
  const p = rows.filter((r) => r.score >= 9).length; const d = rows.filter((r) => r.score <= 6).length;
  return { total: n, promotores: p, neutros: n - p - d, detratores: d, nps: n ? Math.round(((p - d) / n) * 100) : null };
}

/** Relatório de NPS do período (de/até AAAA-MM-DD, horário de Cuiabá). */
export function npsReport(cid, actor, { de, ate } = {}) {
  viewer(actor);
  const iso = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : null);
  const from = iso(de) || today((now() - 90 * DAY) * 1000); const to = iso(ate) || today();
  if (from > to) throw fail('PERIODO_INVALIDO', 'A data inicial é depois da final');
  const fromTs = Math.floor(Date.parse(`${from}T00:00:00-04:00`) / 1000); const toTs = Math.floor(Date.parse(`${to}T23:59:59-04:00`) / 1000);
  const u55 = clausulaP55(actor, cid, '(SELECT COALESCE(k2.unit_id, r2.unit_id, r2.pickup_unit_id) FROM contracts k2 LEFT JOIN reservation_requests r2 ON r2.id = k2.reservation_id WHERE k2.id = n.contract_id)'); // 172 (P-55)
  const rows = db.prepare(`SELECT n.id, n.customer_id, n.contract_id, n.score, n.comment, n.channel, n.answered_at, c.name AS customer_name, k.number AS contract_number
    FROM crm_nps n LEFT JOIN customers c ON c.id = n.customer_id AND c.company_id = n.company_id LEFT JOIN contracts k ON k.id = n.contract_id AND k.company_id = n.company_id
    WHERE n.company_id = ? AND n.answered_at BETWEEN ? AND ?${u55.sql}${sqlCarteira(carteiraDe(cid, actor), 'c.owner_id')} ORDER BY n.answered_at DESC`).all(cid, fromTs, toTs, ...u55.args);
  return { from, to, ...npsSummary(rows), list: rows.slice(0, 300).map((r) => ({ ...r, group: npsGroup(r.score), channel_label: NPS_CHANNELS[r.channel] || r.channel })) };
}

export function customerNps(cid, customerId) {
  const rows = db.prepare(`SELECT n.id, n.contract_id, n.score, n.comment, n.channel, n.answered_at, k.number AS contract_number FROM crm_nps n
    LEFT JOIN contracts k ON k.id = n.contract_id AND k.company_id = n.company_id WHERE n.company_id = ? AND n.customer_id = ? ORDER BY n.answered_at DESC LIMIT 50`).all(cid, Number(customerId));
  return { ...npsSummary(rows), list: rows.map((r) => ({ ...r, group: npsGroup(r.score), channel_label: NPS_CHANNELS[r.channel] || r.channel })) };
}

// ===================================================================== FIDELIDADE

export function loyaltyConfig(cid) {
  const l = json(settingsRow(cid)?.loyalty_json, null);
  return l && Array.isArray(l.levels) && l.levels.length ? { enabled: l.enabled !== false, levels: l.levels } : { enabled: false, levels: [] };
}

export function saveLoyaltyConfig(cid, actor, b = {}) {
  const u = adminOnly(actor);
  const raw = Array.isArray(b.levels) ? b.levels : [];
  if (raw.length > 10) throw fail('NIVEIS_INVALIDOS', 'No máximo 10 níveis');
  const levels = raw.map((l, i) => {
    const name = txt(l.name, 40); const benefit = txt(l.benefit, 300);
    const min = Math.round(Number(l.min_rentals));
    if (!name) throw fail('NIVEIS_INVALIDOS', `Nível ${i + 1}: informe o nome`);
    if (!Number.isFinite(min) || min < 1 || min > 1000) throw fail('NIVEIS_INVALIDOS', `Nível ${i + 1}: locações concluídas de 1 a 1000`);
    return { name, min_rentals: min, benefit };
  }).sort((a, b2) => a.min_rentals - b2.min_rentals);
  if (new Set(levels.map((l) => l.min_rentals)).size !== levels.length) throw fail('NIVEIS_INVALIDOS', 'Dois níveis com o mesmo número de locações');
  const cfg = { enabled: levels.length ? b.enabled !== false && b.enabled !== 'false' : false, levels };
  db.prepare(`INSERT INTO crm_settings (company_id, loyalty_json, updated_by, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(company_id) DO UPDATE SET loyalty_json = excluded.loyalty_json, updated_by = excluded.updated_by, updated_at = excluded.updated_at`).run(cid, JSON.stringify(cfg), u.id, now());
  audit(cid, { type: 'user', id: u.id }, 'crm.fidelidade_configurada', 'crm_settings', cid, cfg);
  return loyaltyConfig(cid);
}

/** Nível do cliente (null se o programa está desligado). `rentals` = contratos aceitos/assinados (todo o histórico). */
export function loyaltyOf(cid, customer) {
  const cfg = loyaltyConfig(cid);
  if (!cfg.enabled || !customer) return null;
  const rentals = concludedContracts(cid, customer, 0);
  const level = [...cfg.levels].reverse().find((l) => rentals >= l.min_rentals) || null;
  const next = cfg.levels.find((l) => rentals < l.min_rentals) || null;
  return { rentals, level, next: next ? { name: next.name, missing: next.min_rentals - rentals } : null };
}

// ===================================================================== DUPLICADOS E MESCLAGENS

/** Grupos de possíveis duplicados da empresa: mesmo telefone, mesmo e-mail ou mesmo nome (sem acento/caixa). */
export function duplicateGroups(cid, actor) {
  viewer(actor);
  const rows = db.prepare(`SELECT id, name, type, doc, phone, email, city, created_at FROM customers WHERE company_id = ? AND anonymized_at IS NULL${sqlCarteira(carteiraDe(cid, actor))}`).all(cid);
  const groups = new Map();
  const add = (kind, key, r) => { if (!key) return; const k = `${kind}:${key}`; if (!groups.has(k)) groups.set(k, { kind, key, list: [] }); groups.get(k).list.push(r); };
  for (const r of rows) {
    add('telefone', r.phone ? String(r.phone).replace(/\D/g, '').slice(-10) : null, r);
    add('email', r.email ? String(r.email).toLowerCase().trim() : null, r);
    const n = norm(r.name); if (n.length > 3 && !/^visitante do site$/.test(n)) add('nome', n, r);
  }
  const seen = new Set();
  const out = [];
  for (const g of groups.values()) {
    if (g.list.length < 2) continue;
    // dois cadastros com CPF/CNPJ diferentes e preenchidos não são a mesma pessoa só por nome igual
    if (g.kind === 'nome' && new Set(g.list.map((x) => x.doc).filter(Boolean)).size > 1) continue;
    const sig = g.list.map((x) => x.id).sort((a, b) => a - b).join(',');
    if (seen.has(sig)) continue;
    seen.add(sig);
    out.push({ kind: { telefone: 'Mesmo telefone', email: 'Mesmo e-mail', nome: 'Mesmo nome' }[g.kind], list: g.list.sort((a, b) => a.id - b.id) });
    if (out.length >= 100) break;
  }
  return { groups: out };
}

export function listMerges(cid, actor, { customer_id = null } = {}) {
  viewer(actor);
  return ((brutas) => levarTeto(brutas, brutas
    .map((m) => {
      const s = json(m.from_snapshot, {});
      return { id: m.id, into_id: m.into_id, into_name: m.into_name, from_id: m.from_id, from_name: s.name || null, from_doc: s.doc || null, moved: json(m.moved_json, {}), by: m.actor_type === 'user' ? userName(m.actor_id) : m.actor_type, at: m.at };
    })))(comTeto(`SELECT m.*, c.name AS into_name FROM crm_merges m LEFT JOIN customers c ON c.id = m.into_id AND c.company_id = m.company_id
    WHERE m.company_id = ? AND (? IS NULL OR m.into_id = ?)${sqlCarteira(carteiraDe(cid, actor), 'c.owner_id')} ORDER BY m.id DESC`, [cid, customer_id ? Number(customer_id) : null, customer_id ? Number(customer_id) : null], 200));
}

// ===================================================================== META e ficha

export function meta(cid, actor) {
  viewer(actor);
  const u = actor.user;
  return {
    criteria: SCORE_CRITERIA, score: scoreConfig(cid), loyalty: loyaltyConfig(cid),
    restriction_categories: RESTRICTION_CATEGORIES, restriction_status: RESTRICTION_STATUS,
    allowed: { configurar: u.role === 'admin' || !!u.is_superadmin, propor: can(actor, 'crm.editar'), decidir: can(actor, 'crm.restricao.aprovar'), nps_registrar: can(actor, 'crm.editar') },
    pending_restrictions: db.prepare("SELECT COUNT(*) FROM crm_restrictions WHERE company_id = ? AND status = 'proposta'").pluck().get(cid),
  };
}

/** Bloco "Relacionamento" da ficha do cliente. */
export function customerPanel(cid, actor, customerId) {
  viewer(actor);
  const c = getCustomer(cid, customerId);
  const contracts = hasTable('contracts') ? db.prepare(`SELECT id, number, status FROM contracts WHERE company_id = ? AND status IN ('aceito','assinado')
    AND (customer_id = ? OR reservation_id IN (SELECT id FROM reservation_requests WHERE company_id = ? AND customer_id = ?)) ORDER BY id DESC LIMIT 50`).all(cid, c.id, cid, c.id) : [];
  return {
    score: customerScore(cid, actor, c.id),
    restrictions: listRestrictions(cid, actor, { customer_id: c.id }),
    nps: customerNps(cid, c.id),
    loyalty: loyaltyOf(cid, c),
    merges: listMerges(cid, actor, { customer_id: c.id }),
    contracts,
  };
}

// LGPD: na anonimização, o texto livre (motivo da restrição, comentário do NPS) é apagado; os registros ficam sem conteúdo pessoal.
anonymizeHooks.push((companyId, customerId) => {
  if (hasTable('crm_restrictions')) db.prepare("UPDATE crm_restrictions SET reason = '[apagado na anonimização (LGPD)]', decision_note = NULL, lift_reason = NULL, updated_at = ? WHERE company_id = ? AND customer_id = ?").run(now(), companyId, customerId);
  if (hasTable('crm_nps')) db.prepare('UPDATE crm_nps SET comment = NULL WHERE company_id = ? AND customer_id = ?').run(companyId, customerId);
});
