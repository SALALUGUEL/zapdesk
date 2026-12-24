// ---------------------------------------------------------------------------
// Governança — APROVAÇÃO EM ALÇADAS (diretoria/controladoria).
//  NÍVEIS (alc_levels): nomes que a empresa escolhe (ex.: "Gestor do setor", "Controladoria", "Diretoria"), cada um
//    mapeado a USUÁRIOS escolhidos e/ou a uma PERMISSÃO (quem tem a permissão pertence ao nível).
//  REGRAS (alc_rules), por empresa: tipo de operação (só as que já têm passo de aprovação no código: OS de
//    manutenção, compra, orçamento anual e alteração de preço por sugestão), faixa de valor (de/até, em centavos;
//    "até" vazio = sem teto), 1 ou 2 aprovações (etapa 1 e, se houver, etapa 2, em ordem; podem ser o mesmo nível =
//    duas pessoas diferentes do nível) e se o solicitante pode aprovar a própria solicitação (padrão: NÃO).
//  APLICAÇÃO: checkAlcada(companyId, tipo, valorCents, actor, { requesterId, refId, versao, comentario }) é chamado
//    no ponto de aprovação que já existe em cada módulo, depois das validações do módulo e antes de gravar a
//    aprovação. SEM REGRA para o tipo/valor → devolve { regra: null, concluida: true } e nada muda (comportamento
//    de antes), EXCETO a segregação de funções abaixo (o solicitante não administrador não aprova o próprio). COM REGRA → confere a etapa, registra a decisão (alc_decisions: quem, nível, quando,
//    decisão, comentário) e só devolve concluida = true quando todas as etapas foram cumpridas; até lá o módulo
//    NÃO conclui a aprovação. Recusa autoaprovação quando a regra proíbe, pessoa fora do nível da etapa e a mesma
//    pessoa aprovando duas etapas. Aprovações de uma versão/valor anterior (o item mudou) deixam de contar.
//    Reprovação no módulo (registrarReprovacao) encerra a rodada; a próxima submissão recomeça da etapa 1.
//  O LION NUNCA APROVA: checkAlcada recusa o Lion sempre, com ou sem regra.
//  SEGREGAÇÃO DE FUNÇÕES (decisão do dono, dez/2026; migração 078):
//    - Quem NÃO é administrador nunca aprova a própria solicitação, em todos os tipos, MESMO SEM REGRA cadastrada
//      para a faixa. Sem regra, a aprovação passa para outra pessoa com a permissão do módulo; se não houver
//      nenhuma outra pessoa ativa com a permissão, vai para um administrador (aparece na fila dele).
//    - allow_self de uma regra continua liberando explicitamente (para não administradores) quando cadastrado
//      assim; o padrão é 0.
//    - ADMINISTRADOR pode aprovar a própria solicitação (o dono pode ser o único aprovador), mas a decisão fica
//      marcada "autoaprovada" (alc_decisions.autoaprovada + auditoria alcadas.autoaprovada) e aparece na lista
//      "Autoaprovações" do painel da Diretoria para conferência posterior (marcar como conferida).
//  PERMISSÃO: governanca.alcadas (cadastrar níveis e regras; HUMAN_ONLY). A fila "Aguardando minha aprovação"
//    e o histórico aparecem para quem tem a permissão de aprovar/ver do módulo. audit() em toda mudança.
// Documentação: docs/ALCADAS.md
// ---------------------------------------------------------------------------
import express from 'express';
import { db } from './db.js';
import { comTeto, levarTeto, comLista, ateTeto, observarCortes, marcarFila } from './core/lista-teto.js'; // 221 (P-219a): fila e histórico informam o corte
import { migration } from './core/migrate.js';
import { audit, companyOf } from './core/tenancy.js';
import { ValidationError } from './core/validate.js';
import { PERMISSIONS, PermissionError, can, requirePerm } from './core/permissions.js';

migration('067_alcadas', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS alc_levels (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    name TEXT NOT NULL,                         -- ex.: Gestor do setor, Controladoria, Diretoria
    perm TEXT,                                  -- quem tem esta permissão pertence ao nível (opcional)
    user_ids TEXT NOT NULL DEFAULT '[]',        -- usuários escolhidos (JSON), opcional
    active INTEGER NOT NULL DEFAULT 1,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_alc_levels ON alc_levels(company_id, active);
  CREATE TABLE IF NOT EXISTS alc_rules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    tipo TEXT NOT NULL,                         -- os | compra | orcamento | preco
    min_cents INTEGER NOT NULL DEFAULT 0,       -- faixa: de (inclusive)
    max_cents INTEGER,                          -- faixa: até (inclusive); NULL = sem teto
    level1_id INTEGER NOT NULL,                 -- etapa 1
    level2_id INTEGER,                          -- etapa 2 (opcional) = 2 aprovações
    allow_self INTEGER NOT NULL DEFAULT 0,      -- solicitante pode aprovar a própria solicitação?
    notes TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_alc_rules ON alc_rules(company_id, tipo, active);
  CREATE TABLE IF NOT EXISTS alc_decisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    tipo TEXT NOT NULL,
    ref_id INTEGER NOT NULL,                    -- id do item no módulo (OS, requisição, versão do orçamento, sugestão)
    versao TEXT NOT NULL DEFAULT '',            -- valor + versão do item na hora da decisão
    valor_cents INTEGER,
    rule_id INTEGER,
    step INTEGER,                               -- etapa (1 ou 2)
    level_id INTEGER, level_name TEXT,
    user_id INTEGER,
    decision TEXT NOT NULL,                     -- aprovado | reprovado
    comment TEXT,
    at INTEGER NOT NULL,
    closed_at INTEGER,                          -- rodada encerrada (concluída, reprovada ou item mudou)
    closed_reason TEXT                          -- concluida | reprovada | item_mudou
  );
  CREATE INDEX IF NOT EXISTS idx_alc_dec ON alc_decisions(company_id, tipo, ref_id);
  CREATE INDEX IF NOT EXISTS idx_alc_dec_user ON alc_decisions(company_id, user_id);`);
});

// 078 — segregação de funções: marca de autoaprovação nas decisões e conferência posterior pela Diretoria.
migration('078_alcadas_autoaprovacao', (d) => {
  const cols = d.prepare('PRAGMA table_info(alc_decisions)').all().map((c) => c.name);
  if (!cols.includes('autoaprovada')) d.exec('ALTER TABLE alc_decisions ADD COLUMN autoaprovada INTEGER NOT NULL DEFAULT 0');
  if (!cols.includes('auto_motivo')) d.exec('ALTER TABLE alc_decisions ADD COLUMN auto_motivo TEXT'); // administrador | regra_permite
  if (!cols.includes('conferida_by')) d.exec('ALTER TABLE alc_decisions ADD COLUMN conferida_by INTEGER');
  if (!cols.includes('conferida_at')) d.exec('ALTER TABLE alc_decisions ADD COLUMN conferida_at INTEGER');
  d.exec('CREATE INDEX IF NOT EXISTS idx_alc_dec_auto ON alc_decisions(company_id, autoaprovada, conferida_at)');
});

/** Tipos de operação que já têm passo de aprovação no código. Pagamentos/despesas e aditivos ainda não têm. */
export const TIPOS = {
  os: { label: 'OS de manutenção (orçamento)', perm: 'manutencao.aprovar', ver: ['manutencao.ver', 'manutencao.aprovar'], onde: 'Frota › Ordens de serviço', valor: 'total do orçamento' },
  compra: { label: 'Compra (requisição com cotação escolhida)', perm: 'compras.aprovar', ver: ['compras.aprovar', 'compras.gerenciar', 'compras.solicitar'], onde: '📦 Compras › Requisições', valor: 'total da requisição' },
  orcamento: { label: 'Orçamento anual (versão)', perm: 'orcamento.aprovar', ver: ['orcamento.ver', 'orcamento.aprovar'], onde: '📊 Orçamento e BI › Versões', valor: 'receitas + despesas orçadas' },
  preco: { label: 'Alteração de preço (aceite de sugestão)', perm: 'precos.aprovar', ver: ['precos.ver', 'precos.aprovar'], onde: '🦁 Comercial › 💡 Precificação', valor: 'variação da diária (|nova − atual|)' },
  inventario: { label: 'Ajuste de inventário do estoque (contagem)', perm: 'estoque.ajustar', ver: ['estoque.ver', 'estoque.ajustar'], onde: '📦 Compras › 📋 Inventário', valor: 'sobras + faltas pelo custo médio' }, // 094
};
// 103: despesas da equipe (adiantamento, reembolso e prestação de contas) — src/fin-despesas.js
TIPOS.despesa_equipe = { label: 'Despesa da equipe (adiantamento, reembolso, prestação de contas)', perm: 'financeiro.aprovar_despesas', ver: ['financeiro.ver', 'financeiro.aprovar_despesas'], onde: '🧾 Despesas da equipe › Para aprovar', valor: 'valor pedido (ou total gasto na prestação de contas)' };

const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new ValidationError(code, msg), { status });
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const truthy = (v) => v === true || v === 1 || v === '1' || v === 'true' || v === 'on' || v === 'sim';
const brl = (c) => (c == null ? 'sem teto' : (Number(c) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const who = (u) => ({ type: 'user', id: u.id });
const tableExists = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
const userName = (id) => (id ? db.prepare('SELECT name FROM users WHERE id = ?').pluck().get(id) || `usuário ${id}` : null);

/** Valor em reais (1.234,56 / 1234.56 / número) → centavos; vazio → null. */
function parseCents(v, label) {
  if (v === '' || v == null) return null;
  if (typeof v === 'number') { if (!Number.isFinite(v) || v < 0 || v >= 1e10) throw fail('VALOR_INVALIDO', `${label}: valor inválido`); return Math.round(v * 100); }
  const s = String(v).replace(/[R$\s]/g, '');
  const n = s.includes(',') ? Number(s.replace(/\./g, '').replace(',', '.')) : /^\d{1,3}(\.\d{3})+$/.test(s) ? Number(s.replace(/\./g, '')) : Number(s);
  if (!Number.isFinite(n) || n < 0 || n >= 1e10) throw fail('VALOR_INVALIDO', `${label}: valor inválido`);
  return Math.round(n * 100);
}

// ---------- quem pode ----------
function human(actor) {
  if (actor?.type === 'lion') throw new PermissionError('O Lion (IA) não aprova nem configura alçadas: só pessoas.');
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Somente funcionários aprovam e configuram alçadas.');
  return actor.user;
}
function manager(actor) { const u = human(actor); requirePerm(actor, 'governanca.alcadas', 'Sem permissão: gerenciar as alçadas de aprovação'); return u; }
const tiposVisiveis = (actor) => Object.keys(TIPOS).filter((t) => can(actor, 'governanca.alcadas') || TIPOS[t].ver.some((p) => can(actor, p)));

// ---------- níveis ----------
const idsOf = (json) => { try { return (JSON.parse(json || '[]') || []).map(Number).filter(Boolean); } catch { return []; } };
function levelOut(l) {
  const ids = idsOf(l.user_ids);
  return { ...l, user_ids: ids, users: ids.map((id) => ({ id, name: userName(id) })), perm_label: l.perm ? PERMISSIONS[l.perm] || l.perm : null };
}
function levelOf(cid, id) {
  const l = db.prepare('SELECT * FROM alc_levels WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!l) throw fail('NIVEL_INVALIDO', 'Nível de alçada não encontrado', 404);
  return l;
}
/** A pessoa pertence ao nível? (está na lista de usuários ou tem a permissão do nível) */
export function inLevel(level, actor) {
  if (actor?.type !== 'user' || !actor.user?.id) return false;
  if (idsOf(level.user_ids).includes(Number(actor.user.id))) return true;
  return !!(level.perm && can(actor, level.perm));
}
function cleanLevel(cid, b, cur = {}) {
  const name = b.name !== undefined ? txt(b.name, 80) : cur.name;
  if (!name) throw fail('SEM_NOME', 'Dê um nome ao nível (ex.: Controladoria, Diretoria)');
  const perm = b.perm !== undefined ? (txt(b.perm, 80) || null) : (cur.perm ?? null);
  if (perm && !PERMISSIONS[perm]) throw fail('PERMISSAO_INVALIDA', 'Permissão desconhecida');
  let ids = cur.user_ids !== undefined ? idsOf(cur.user_ids) : [];
  if (b.user_ids !== undefined) {
    const raw = Array.isArray(b.user_ids) ? b.user_ids : String(b.user_ids || '').split(/[,\s]+/);
    ids = [...new Set(raw.map(Number).filter((n) => Number.isInteger(n) && n > 0))];
    for (const id of ids) {
      const u = db.prepare('SELECT id, company_id FROM users WHERE id = ?').get(id);
      if (!u || Number(u.company_id || 1) !== cid) throw fail('USUARIO_INVALIDO', 'Escolha usuários desta empresa');
    }
  }
  if (!perm && !ids.length) throw fail('NIVEL_VAZIO', 'Escolha ao menos um usuário ou uma permissão para o nível');
  return { name, perm, user_ids: JSON.stringify(ids) };
}
export function listLevels(cid, actor) {
  human(actor);
  if (!can(actor, 'governanca.alcadas') && !tiposVisiveis(actor).length) throw new PermissionError('Sem permissão: ver as alçadas');
  return db.prepare('SELECT * FROM alc_levels WHERE company_id = ? ORDER BY active DESC, name').all(cid).map(levelOut);
}
export function createLevel(cid, actor, b = {}) {
  const u = manager(actor);
  const v = cleanLevel(cid, b);
  const t = now();
  const id = Number(db.prepare('INSERT INTO alc_levels (company_id, name, perm, user_ids, active, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?, ?)').run(cid, v.name, v.perm, v.user_ids, u.id, t, t).lastInsertRowid);
  audit(cid, who(u), 'alcadas.nivel_criado', 'alc_level', id, { name: v.name, perm: v.perm, user_ids: JSON.parse(v.user_ids) });
  return levelOut(levelOf(cid, id));
}
export function updateLevel(cid, actor, id, b = {}) {
  const u = manager(actor);
  const cur = levelOf(cid, id);
  const v = cleanLevel(cid, b, cur);
  const active = b.active !== undefined ? (truthy(b.active) ? 1 : 0) : cur.active;
  db.prepare('UPDATE alc_levels SET name = ?, perm = ?, user_ids = ?, active = ?, updated_at = ? WHERE id = ?').run(v.name, v.perm, v.user_ids, active, now(), cur.id);
  audit(cid, who(u), 'alcadas.nivel_alterado', 'alc_level', cur.id, { antes: { name: cur.name, perm: cur.perm, user_ids: idsOf(cur.user_ids), active: cur.active }, depois: { name: v.name, perm: v.perm, user_ids: JSON.parse(v.user_ids), active } });
  return levelOut(levelOf(cid, cur.id));
}

// ---------- regras ----------
function ruleOut(r) {
  const l1 = r.level1_id ? db.prepare('SELECT name FROM alc_levels WHERE id = ?').pluck().get(r.level1_id) : null;
  const l2 = r.level2_id ? db.prepare('SELECT name FROM alc_levels WHERE id = ?').pluck().get(r.level2_id) : null;
  return { ...r, tipo_label: TIPOS[r.tipo]?.label || r.tipo, level1_name: l1, level2_name: l2, etapas: r.level2_id ? 2 : 1, faixa: `${brl(r.min_cents)} a ${brl(r.max_cents)}` };
}
function ruleOf(cid, id) {
  const r = db.prepare('SELECT * FROM alc_rules WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!r) throw fail('NAO_ENCONTRADO', 'Regra de alçada não encontrada', 404);
  return r;
}
function cleanRule(cid, b, cur = {}) {
  const tipo = b.tipo !== undefined ? String(b.tipo || '') : cur.tipo;
  if (!TIPOS[tipo]) throw fail('TIPO_INVALIDO', `Tipo de operação inválido (use: ${Object.keys(TIPOS).join(', ')})`);
  const min = b.min !== undefined || b.min_cents !== undefined ? (b.min_cents !== undefined ? Number(b.min_cents) : parseCents(b.min, 'Valor "de"')) ?? 0 : (cur.min_cents ?? 0);
  const max = b.max !== undefined || b.max_cents !== undefined ? (b.max_cents !== undefined ? (b.max_cents === null || b.max_cents === '' ? null : Number(b.max_cents)) : parseCents(b.max, 'Valor "até"')) : (cur.max_cents ?? null);
  if (!Number.isInteger(min) || min < 0) throw fail('VALOR_INVALIDO', 'Valor "de" inválido');
  if (max != null && (!Number.isInteger(max) || max < min)) throw fail('FAIXA_INVALIDA', 'O valor "até" precisa ser maior ou igual ao "de" (ou vazio = sem teto)');
  const l1 = b.level1_id !== undefined ? Number(b.level1_id) : cur.level1_id;
  if (!l1) throw fail('SEM_NIVEL', 'Escolha o nível da 1ª aprovação');
  if (!levelOf(cid, l1).active) throw fail('NIVEL_INATIVO', 'O nível da 1ª aprovação está inativo');
  let l2 = b.level2_id !== undefined ? (b.level2_id === '' || b.level2_id == null ? null : Number(b.level2_id)) : (cur.level2_id ?? null);
  if (b.aprovacoes !== undefined && Number(b.aprovacoes) === 1) l2 = null;
  if (b.aprovacoes !== undefined && Number(b.aprovacoes) === 2 && !l2) throw fail('SEM_NIVEL', 'Com 2 aprovações, escolha o nível da 2ª (pode ser o mesmo: serão duas pessoas diferentes)');
  if (l2 && !levelOf(cid, l2).active) throw fail('NIVEL_INATIVO', 'O nível da 2ª aprovação está inativo');
  const allowSelf = b.allow_self !== undefined ? (truthy(b.allow_self) ? 1 : 0) : (cur.allow_self ?? 0);
  const notes = b.notes !== undefined ? txt(b.notes, 500) : (cur.notes ?? null);
  return { tipo, min_cents: min, max_cents: max, level1_id: l1, level2_id: l2, allow_self: allowSelf, notes };
}
/** Faixas de regras ativas do mesmo tipo não podem se sobrepor (uma regra por valor). */
function assertNoOverlap(cid, v, exceptId = 0) {
  const others = db.prepare('SELECT * FROM alc_rules WHERE company_id = ? AND tipo = ? AND active = 1 AND id != ?').all(cid, v.tipo, exceptId);
  const hi = v.max_cents ?? Infinity;
  const clash = others.find((o) => v.min_cents <= (o.max_cents ?? Infinity) && o.min_cents <= hi);
  if (clash) throw fail('FAIXA_SOBREPOSTA', `Já existe uma regra ativa de "${TIPOS[v.tipo].label}" na faixa ${brl(clash.min_cents)} a ${brl(clash.max_cents)}. Ajuste as faixas (uma regra por valor).`, 409);
}
export function listRules(cid, actor) {
  human(actor);
  const vis = tiposVisiveis(actor);
  if (!vis.length) throw new PermissionError('Sem permissão: ver as alçadas');
  return db.prepare('SELECT * FROM alc_rules WHERE company_id = ? ORDER BY active DESC, tipo, min_cents').all(cid).filter((r) => vis.includes(r.tipo)).map(ruleOut);
}
export function createRule(cid, actor, b = {}) {
  const u = manager(actor);
  const v = cleanRule(cid, b);
  assertNoOverlap(cid, v);
  const t = now();
  const id = Number(db.prepare(`INSERT INTO alc_rules (company_id, tipo, min_cents, max_cents, level1_id, level2_id, allow_self, notes, active, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`).run(cid, v.tipo, v.min_cents, v.max_cents, v.level1_id, v.level2_id, v.allow_self, v.notes, u.id, t, t).lastInsertRowid);
  audit(cid, who(u), 'alcadas.regra_criada', 'alc_rule', id, v);
  return ruleOut(ruleOf(cid, id));
}
export function updateRule(cid, actor, id, b = {}) {
  const u = manager(actor);
  const cur = ruleOf(cid, id);
  const active = b.active !== undefined ? (truthy(b.active) ? 1 : 0) : cur.active;
  const v = cleanRule(cid, b, cur);
  if (active) assertNoOverlap(cid, v, cur.id);
  db.prepare('UPDATE alc_rules SET tipo = ?, min_cents = ?, max_cents = ?, level1_id = ?, level2_id = ?, allow_self = ?, notes = ?, active = ?, updated_at = ? WHERE id = ?')
    .run(v.tipo, v.min_cents, v.max_cents, v.level1_id, v.level2_id, v.allow_self, v.notes, active, now(), cur.id);
  const { id: _i, company_id: _c, created_by: _b, created_at: _a, updated_at: _u, ...antes } = cur;
  audit(cid, who(u), 'alcadas.regra_alterada', 'alc_rule', cur.id, { antes, depois: { ...v, active } });
  return ruleOut(ruleOf(cid, cur.id));
}

/** Regra ativa que vale para o tipo e o valor (ou null = sem regra, nada muda). */
export function ruleFor(cid, tipo, valorCents) {
  const v = Math.abs(Number(valorCents) || 0);
  return db.prepare('SELECT * FROM alc_rules WHERE company_id = ? AND tipo = ? AND active = 1 AND min_cents <= ? AND (max_cents IS NULL OR max_cents >= ?) ORDER BY min_cents DESC, id LIMIT 1').get(cid, tipo, v, v) || null;
}

// ---------- aplicação ----------
const keyOf = (valorCents, versao) => `${Math.abs(Number(valorCents) || 0)}|${versao ?? ''}`;
const requestersOf = (requesterId) => (Array.isArray(requesterId) ? requesterId : [requesterId]).map(Number).filter(Boolean);
const openApprovals = (cid, tipo, refId) => db.prepare("SELECT * FROM alc_decisions WHERE company_id = ? AND tipo = ? AND ref_id = ? AND closed_at IS NULL AND decision = 'aprovado' ORDER BY step, id").all(cid, tipo, Number(refId));
function closeRound(cid, tipo, refId, reason, onlyStale = null) {
  const t = now();
  if (onlyStale != null) db.prepare('UPDATE alc_decisions SET closed_at = ?, closed_reason = ? WHERE company_id = ? AND tipo = ? AND ref_id = ? AND closed_at IS NULL AND versao != ?').run(t, reason, cid, tipo, Number(refId), onlyStale);
  else db.prepare('UPDATE alc_decisions SET closed_at = ?, closed_reason = ? WHERE company_id = ? AND tipo = ? AND ref_id = ? AND closed_at IS NULL').run(t, reason, cid, tipo, Number(refId));
}
function stepsOf(cid, rule) {
  const out = [{ step: 1, level: levelOf(cid, rule.level1_id) }];
  if (rule.level2_id) out.push({ step: 2, level: levelOf(cid, rule.level2_id) });
  return out;
}
function statusOf(cid, tipo, refId, rule, key) {
  const steps = stepsOf(cid, rule);
  const done = openApprovals(cid, tipo, refId).filter((a) => a.versao === key && a.rule_id === rule.id);
  const next = steps[done.length] || null;
  return { steps, done, next };
}
const msgOf = (rule, st, concluida) => (concluida
  ? `Alçada cumprida (${st.steps.length} de ${st.steps.length} aprovação(ões))`
  : `Aprovação registrada (${st.done.length} de ${st.steps.length}). Falta: ${st.steps.slice(st.done.length).map((s) => s.level.name).join(' → ')}`);

// ---------- segregação de funções ----------
/** Administrador (perfil admin ou superadministrador). */
export const isAdmin = (u) => !!u && (u.role === 'admin' || !!u.is_superadmin);
/**
 * Quem mais (ativo, da empresa, fora os solicitantes) pode aprovar este tipo: { pessoas, admins }.
 * pessoas = não administradores com a permissão do módulo; admins = administradores.
 */
export function outrosAprovadores(cid, tipo, requesterId) {
  const fora = new Set(requestersOf(requesterId));
  const perm = TIPOS[tipo].perm;
  const rows = db.prepare('SELECT * FROM users WHERE COALESCE(company_id, 1) = ? AND COALESCE(active, 1) = 1 ORDER BY name').all(cid).filter((x) => !fora.has(Number(x.id)));
  const pessoas = []; const admins = [];
  for (const x of rows) {
    if (isAdmin(x)) admins.push({ id: x.id, name: x.name });
    else if (can({ type: 'user', user: x }, perm)) pessoas.push({ id: x.id, name: x.name });
  }
  return { pessoas, admins };
}
const nomes = (l) => l.slice(0, 5).map((x) => x.name).join(', ') + (l.length > 5 ? ` e mais ${l.length - 5}` : '');
function segregacaoError(cid, tipo, requesterId, rule) {
  const o = outrosAprovadores(cid, tipo, requesterId);
  const faixa = rule ? ` (faixa ${brl(rule.min_cents)} a ${brl(rule.max_cents)})` : '';
  const base = `Segregação de funções: quem pediu não aprova a própria solicitação (${TIPOS[tipo].label}${faixa}).`;
  let msg;
  if (rule) msg = `${base} Peça a outra pessoa do nível da alçada.`;
  else if (o.pessoas.length) msg = `${base} Peça a outra pessoa com a permissão "${PERMISSIONS[TIPOS[tipo].perm] || TIPOS[tipo].perm}": ${nomes(o.pessoas)}.`;
  else if (o.admins.length) msg = `${base} Não há outra pessoa com a permissão "${PERMISSIONS[TIPOS[tipo].perm] || TIPOS[tipo].perm}": a aprovação vai para um administrador (${nomes(o.admins)}) — já aparece em "Aguardando minha aprovação" para ele.`;
  else msg = `${base} Não há outra pessoa ativa que possa aprovar: peça ao administrador para dar a permissão "${PERMISSIONS[TIPOS[tipo].perm] || TIPOS[tipo].perm}" a alguém.`;
  return Object.assign(new PermissionError(msg), { code: 'AUTOAPROVACAO', outros: { pessoas: o.pessoas.length, admins: o.admins.length } });
}
/** Autoaprovação sem regra (administrador): grava a decisão já encerrada (não conta para rodadas) e audita. */
function registrarAutoaprovacao(cid, tipo, refId, valorCents, versao, u, rule, step, comentario, motivo) {
  const t = now();
  const id = Number(db.prepare(`INSERT INTO alc_decisions (company_id, tipo, ref_id, versao, valor_cents, rule_id, step, level_id, level_name, user_id, decision, comment, at, closed_at, closed_reason, autoaprovada, auto_motivo)
    VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, 'aprovado', ?, ?, ?, 'concluida', 1, ?)`).run(cid, tipo, Number(refId) || 0, keyOf(valorCents, versao), Math.abs(Number(valorCents) || 0), rule?.id ?? null, step, 'Administrador (sem regra)', u.id, txt(comentario, 500), t, t, motivo).lastInsertRowid);
  audit(cid, who(u), 'alcadas.autoaprovada', tipo, refId, { regra: rule?.id ?? null, motivo, valor_cents: Math.abs(Number(valorCents) || 0), decisao: id });
  return id;
}

/**
 * Helper único das alçadas. Chame no ponto de aprovação do módulo, depois das validações do módulo e antes de gravar.
 *  - Sem regra para tipo/valor → { regra: null, concluida: true } (nada é gravado; comportamento de antes).
 *  - Com regra → registra a aprovação da etapa e devolve { concluida, etapa, etapas, faltam, aprovacoes, mensagem }.
 *    O módulo só conclui a aprovação quando concluida = true.
 * opts: requesterId (número ou lista: quem pediu), refId (id do item no módulo), versao (texto que muda quando o
 * item muda; o valor já entra na conta), comentario.
 */
export function checkAlcada(companyId, tipo, valorCents, actor, { requesterId = null, refId = null, versao = '', comentario = '' } = {}) {
  if (actor?.type === 'lion') throw new PermissionError('O Lion (IA) não aprova: só pessoas.');
  if (!TIPOS[tipo]) throw new Error(`Alçada: tipo desconhecido ${tipo}`);
  const cid = Number(companyId);
  const rule = ruleFor(cid, tipo, valorCents);
  const self = actor?.type === 'user' && actor.user?.id && requestersOf(requesterId).includes(Number(actor.user.id));
  if (!rule) {
    if (!self) return { regra: null, concluida: true };
    // Segregação de funções sem regra: administrador pode (marcado e listado); os demais não.
    const u = human(actor);
    if (!isAdmin(u)) throw segregacaoError(cid, tipo, requesterId, null);
    const dec = registrarAutoaprovacao(cid, tipo, refId, valorCents, versao, u, null, null, comentario, 'administrador');
    return { regra: null, concluida: true, autoaprovada: true, decisao: dec, mensagem: 'Autoaprovada por administrador (fica na lista "Autoaprovações" da Diretoria para conferência)' };
  }
  const u = human(actor);
  if (refId == null) throw new Error('Alçada: refId obrigatório quando há regra');
  const key = keyOf(valorCents, versao);
  closeRound(cid, tipo, refId, 'item_mudou', key); // aprovações de outra versão/valor deixam de contar
  if (self && !isAdmin(u) && !rule.allow_self) throw segregacaoError(cid, tipo, requesterId, rule);
  const st = statusOf(cid, tipo, refId, rule, key);
  if (!st.next) return { regra: ruleOut(rule), concluida: true, etapa: st.steps.length, etapas: st.steps.length, faltam: [], aprovacoes: st.done, mensagem: msgOf(rule, st, true) };
  if (st.done.some((a) => Number(a.user_id) === Number(u.id))) throw fail('JA_APROVOU', 'Você já aprovou uma etapa desta alçada: a próxima precisa ser de outra pessoa', 409);
  if (!st.next.level.active || !inLevel(st.next.level, actor)) {
    throw Object.assign(new PermissionError(`Esta aprovação está na alçada "${st.next.level.name}" (etapa ${st.next.step} de ${st.steps.length}; ${TIPOS[tipo].label} de ${brl(Math.abs(valorCents))}). Você não faz parte desse nível.`), { code: 'FORA_DA_ALCADA' });
  }
  const t = now();
  const comment = txt(comentario, 500);
  const autoMotivo = self ? (isAdmin(u) ? 'administrador' : 'regra_permite') : null;
  const decId = Number(db.prepare(`INSERT INTO alc_decisions (company_id, tipo, ref_id, versao, valor_cents, rule_id, step, level_id, level_name, user_id, decision, comment, at, autoaprovada, auto_motivo)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'aprovado', ?, ?, ?, ?)`).run(cid, tipo, Number(refId), key, Math.abs(Number(valorCents) || 0), rule.id, st.next.step, st.next.level.id, st.next.level.name, u.id, comment, t, self ? 1 : 0, autoMotivo).lastInsertRowid);
  const after = statusOf(cid, tipo, refId, rule, key);
  const concluida = !after.next;
  audit(cid, who(u), concluida ? 'alcadas.concluida' : 'alcadas.etapa_aprovada', tipo, refId, { regra: rule.id, etapa: st.next.step, de: after.steps.length, nivel: st.next.level.name, valor_cents: Math.abs(Number(valorCents) || 0), decisao: decId, ...(self ? { autoaprovada: true, motivo: autoMotivo } : {}) });
  if (self) audit(cid, who(u), 'alcadas.autoaprovada', tipo, refId, { regra: rule.id, etapa: st.next.step, motivo: autoMotivo, valor_cents: Math.abs(Number(valorCents) || 0), decisao: decId });
  if (concluida) closeRound(cid, tipo, refId, 'concluida');
  return {
    regra: ruleOut(rule), concluida, etapa: st.next.step, etapas: after.steps.length, ...(self ? { autoaprovada: true } : {}),
    faltam: after.steps.slice(after.done.length).map((s) => ({ step: s.step, level_id: s.level.id, level_name: s.level.name })),
    aprovacoes: after.done.map((a) => ({ step: a.step, level_name: a.level_name, user_id: a.user_id, user_name: userName(a.user_id), at: a.at })),
    mensagem: msgOf(rule, after, concluida),
  };
}

/**
 * Reprovação no módulo: se houver regra (ou aprovações em aberto), registra a decisão no histórico e encerra a
 * rodada (a próxima submissão recomeça da etapa 1). Sem regra e sem rodada aberta, não grava nada.
 */
export function registrarReprovacao(companyId, tipo, refId, actor, { valorCents = 0, comentario = '' } = {}) {
  if (!TIPOS[tipo] || actor?.type !== 'user' || !actor.user?.id) return null;
  const cid = Number(companyId);
  const rule = ruleFor(cid, tipo, valorCents);
  const open = openApprovals(cid, tipo, refId);
  if (!rule && !open.length) return null;
  const t = now();
  db.prepare(`INSERT INTO alc_decisions (company_id, tipo, ref_id, versao, valor_cents, rule_id, step, level_id, level_name, user_id, decision, comment, at, closed_at, closed_reason)
    VALUES (?, ?, ?, '', ?, ?, NULL, NULL, NULL, ?, 'reprovado', ?, ?, ?, 'reprovada')`).run(cid, tipo, Number(refId), Math.abs(Number(valorCents) || 0), rule?.id ?? null, actor.user.id, txt(comentario, 500), t, t);
  closeRound(cid, tipo, refId, 'reprovada');
  audit(cid, who(actor.user), 'alcadas.reprovada', tipo, refId, { regra: rule?.id ?? null, aprovacoes_encerradas: open.length });
  return { ok: true };
}

/** Situação da alçada de um item (para telas): regra, etapas cumpridas e o que falta. */
export function alcadaStatus(companyId, tipo, refId, valorCents, versao = '') {
  const cid = Number(companyId);
  const rule = ruleFor(cid, tipo, valorCents);
  if (!rule) return { regra: null };
  const st = statusOf(cid, tipo, refId, rule, keyOf(valorCents, versao));
  return {
    regra: ruleOut(rule), etapas: st.steps.length,
    aprovacoes: st.done.map((a) => ({ step: a.step, level_name: a.level_name, user_id: a.user_id, user_name: userName(a.user_id), at: a.at })),
    faltam: st.steps.slice(st.done.length).map((s) => ({ step: s.step, level_id: s.level.id, level_name: s.level.name })),
  };
}

// ---------- fila e histórico ----------
/** Itens aguardando aprovação em cada módulo (só leitura; tabela ausente = módulo não carregado). */
const PENDENTES = {
  os: (cid) => (tableExists('fleet_work_orders') ? ateTeto(500, db.prepare("SELECT id, number, plate, total_cents, created_by FROM fleet_work_orders WHERE company_id = ? AND status = 'orcamento' ORDER BY id LIMIT 500").all(cid))
    .map((w) => ({ ref_id: w.id, label: `OS-${String(w.number).padStart(5, '0')}${w.plate ? ` · ${w.plate}` : ''}`, valor_cents: w.total_cents, versao: '', requesters: [w.created_by] })) : []),
  compra: (cid) => (tableExists('purchases') ? ateTeto(500, db.prepare(`SELECT p.id, p.number, p.title, p.rev, p.created_by, p.submitted_by, (SELECT COALESCE(SUM(total_cents), 0) FROM purchase_items i WHERE i.purchase_id = p.id AND i.removed_at IS NULL) AS total
    FROM purchases p WHERE p.company_id = ? AND p.status = 'aguardando_aprovacao' ORDER BY p.id LIMIT 500`).all(cid))
    .map((p) => ({ ref_id: p.id, label: `RQ-${String(p.number).padStart(5, '0')} · ${p.title}`, valor_cents: p.total, versao: String(p.rev), requesters: [p.created_by, p.submitted_by] })) : []),
  orcamento: (cid) => (tableExists('budgets') ? ateTeto(200, db.prepare(`SELECT b.id, b.year, b.version, b.name, b.created_by,
    (SELECT COALESCE(SUM(l.amount_cents), 0) FROM budget_lines l JOIN fin_categories c ON c.id = l.category_id WHERE l.budget_id = b.id AND c.kind IN ('receita','despesa')) AS total
    FROM budgets b WHERE b.company_id = ? AND b.status = 'rascunho' ORDER BY b.id LIMIT 200`).all(cid)).filter((b) => b.total > 0)
    .map((b) => ({ ref_id: b.id, label: `Orçamento ${b.year} v${b.version} · ${b.name}`, valor_cents: b.total, versao: '', requesters: [b.created_by] })) : []),
  preco: (cid) => (tableExists('price_suggestions') ? ateTeto(200, db.prepare(`SELECT s.id, s.current_daily_cents, s.suggested_daily_cents, s.created_by, c.name FROM price_suggestions s JOIN vehicle_categories c ON c.id = s.category_id
    WHERE s.company_id = ? AND s.status = 'pendente' ORDER BY s.id LIMIT 200`).all(cid))
    .map((s) => ({ ref_id: s.id, label: `Diária de ${s.name}: ${brl(s.current_daily_cents)} → ${brl(s.suggested_daily_cents)}`, valor_cents: Math.abs((s.suggested_daily_cents || 0) - (s.current_daily_cents || 0)), versao: '', requesters: [s.created_by] })) : []),
  inventario: (cid) => (tableExists('stock_counts') ? ateTeto(200, db.prepare("SELECT id, number, rev, gain_cents, loss_cents, created_by, submitted_by FROM stock_counts WHERE company_id = ? AND status = 'aguardando_aprovacao' ORDER BY id LIMIT 200").all(cid))
    .map((x) => ({ ref_id: x.id, label: `INV-${String(x.number).padStart(5, '0')}`, valor_cents: x.gain_cents + x.loss_cents, versao: String(x.rev), requesters: [x.created_by, x.submitted_by] })) : []), // 094
};
// 103: despesas da equipe aguardando (pedido ou prestação de contas)
PENDENTES.despesa_equipe = (cid) => (tableExists('fin_expense_requests') ? ateTeto(500, db.prepare("SELECT id, number, kind, purpose, status, rev, amount_cents, prestacao_cents, user_id, created_by FROM fin_expense_requests WHERE company_id = ? AND status IN ('solicitado','prestacao') ORDER BY id LIMIT 500").all(cid))
  .map((x) => ({ ref_id: x.id, label: `${x.number} · ${x.status === 'prestacao' ? 'Prestação de contas' : x.kind === 'adiantamento' ? 'Adiantamento' : 'Reembolso'} · ${x.purpose}`.slice(0, 160), valor_cents: x.status === 'prestacao' ? x.prestacao_cents : x.amount_cents, versao: `${x.status === 'prestacao' ? 'pc' : 'sol'}:${x.rev}`, requesters: [x.user_id, x.created_by] })) : []);

/** Fila "Aguardando minha aprovação": itens com regra em que a próxima etapa é de um nível meu e eu posso aprovar. */
export function myQueue(cid, actor) {
  const u = human(actor);
  const out = [];
  const cortadas = []; // 221 (P-219a): tipos cuja consulta de pendentes veio cheia
  for (const [tipo, fn] of Object.entries(PENDENTES)) {
    if (!can(actor, TIPOS[tipo].perm)) continue;
    const o = observarCortes(() => fn(cid));
    if (o.cortes.length) cortadas.push(tipo);
    for (const it of o.valor) {
      const rule = ruleFor(cid, tipo, it.valor_cents);
      if (!rule) {
        // Segregação sem regra: o solicitante não administrador é o único com a permissão → vai para o administrador.
        if (!isAdmin(u)) continue;
        const reqs = requestersOf(it.requesters);
        if (!reqs.length || reqs.includes(Number(u.id))) continue;
        const reqUsers = reqs.map((id) => db.prepare('SELECT id, role, is_superadmin FROM users WHERE id = ?').get(id)).filter(Boolean);
        if (!reqUsers.length || reqUsers.some(isAdmin)) continue;
        if (!reqUsers.some((x) => can({ type: 'user', user: db.prepare('SELECT * FROM users WHERE id = ?').get(x.id) }, TIPOS[tipo].perm))) continue; // quem pediu nem aprova: fluxo normal do módulo
        if (outrosAprovadores(cid, tipo, reqs).pessoas.length) continue;
        out.push({ tipo, tipo_label: TIPOS[tipo].label, onde: TIPOS[tipo].onde, ref_id: it.ref_id, label: it.label, valor_cents: it.valor_cents,
          etapa: 1, etapas: 1, nivel: 'Administrador (segregação: só quem pediu tem a permissão)', regra_id: null, faixa: 'sem regra', aprovacoes: [], segregacao: true });
        continue;
      }
      const st = statusOf(cid, tipo, it.ref_id, rule, keyOf(it.valor_cents, it.versao));
      if (!st.next || !st.next.level.active || !inLevel(st.next.level, actor)) continue;
      if (st.done.some((a) => Number(a.user_id) === Number(u.id))) continue;
      const self = requestersOf(it.requesters).includes(Number(u.id));
      if (self && !rule.allow_self && !isAdmin(u)) continue;
      out.push({ tipo, tipo_label: TIPOS[tipo].label, onde: TIPOS[tipo].onde, ref_id: it.ref_id, label: it.label, valor_cents: it.valor_cents,
        etapa: st.next.step, etapas: st.steps.length, nivel: st.next.level.name, regra_id: rule.id, faixa: `${brl(rule.min_cents)} a ${brl(rule.max_cents)}`,
        aprovacoes: st.done.map((a) => ({ step: a.step, level_name: a.level_name, user_name: userName(a.user_id), at: a.at })) });
    }
  }
  return marcarFila(out, cortadas.map((k) => TIPOS[k].label), 500, { tipos: cortadas });
}

/** Histórico de decisões (quem, nível, quando, decisão, comentário), só dos tipos que a pessoa pode ver. */
export function history(cid, actor, { tipo = '', ref_id = '' } = {}) {
  human(actor);
  const vis = tiposVisiveis(actor);
  if (!vis.length) throw new PermissionError('Sem permissão: ver o histórico das alçadas');
  if (tipo && !vis.includes(tipo)) throw new PermissionError('Sem permissão: ver o histórico deste tipo de operação');
  const tipos = tipo ? [tipo] : vis;
  const where = [`d.company_id = ?`, `d.tipo IN (${tipos.map(() => '?').join(',')})`], args = [cid, ...tipos];
  if (ref_id) { where.push('d.ref_id = ?'); args.push(Number(ref_id)); }
  const rows = comTeto(`SELECT d.*, u.name AS user_name FROM alc_decisions d LEFT JOIN users u ON u.id = d.user_id WHERE ${where.join(' AND ')} ORDER BY d.id DESC`, args, 500);
  return levarTeto(rows, rows.map((d) => ({ ...d, tipo_label: TIPOS[d.tipo]?.label || d.tipo, valido: d.closed_reason !== 'item_mudou' })));
}

// ---------- autoaprovações (conferência posterior pela Diretoria) ----------
const ITEM_LABEL = {
  os: (id) => (tableExists('fleet_work_orders') ? (({ number, plate } = {}) => (number ? `OS-${String(number).padStart(5, '0')}${plate ? ` · ${plate}` : ''}` : null))(db.prepare('SELECT number, plate FROM fleet_work_orders WHERE id = ?').get(id)) : null),
  compra: (id) => (tableExists('purchases') ? (({ number, title } = {}) => (number ? `RQ-${String(number).padStart(5, '0')} · ${title}` : null))(db.prepare('SELECT number, title FROM purchases WHERE id = ?').get(id)) : null),
  orcamento: (id) => (tableExists('budgets') ? (({ year, version, name } = {}) => (year ? `Orçamento ${year} v${version} · ${name}` : null))(db.prepare('SELECT year, version, name FROM budgets WHERE id = ?').get(id)) : null),
  inventario: (id) => (tableExists('stock_counts') ? (({ number } = {}) => (number ? `Inventário INV-${String(number).padStart(5, '0')}` : null))(db.prepare('SELECT number FROM stock_counts WHERE id = ?').get(id)) : null), // 094
  preco: (id) => (tableExists('price_suggestions') ? (({ name } = {}) => (name ? `Sugestão de diária · ${name}` : null))(db.prepare('SELECT c.name FROM price_suggestions s JOIN vehicle_categories c ON c.id = s.category_id WHERE s.id = ?').get(id)) : null),
};
ITEM_LABEL.despesa_equipe = (id) => (tableExists('fin_expense_requests') ? (({ number, purpose } = {}) => (number ? `${number} · ${purpose}` : null))(db.prepare('SELECT number, purpose FROM fin_expense_requests WHERE id = ?').get(id)) : null); // 103
const labelOf = (tipo, id) => { try { return ITEM_LABEL[tipo]?.(Number(id)) || `${TIPOS[tipo]?.label || tipo} #${id}`; } catch { return `${tipo} #${id}`; } };
const canReview = (actor) => can(actor, 'diretoria.ver') || can(actor, 'governanca.alcadas');
/** Lista "Autoaprovações" (Diretoria): quem aprovou a própria solicitação, por quê, e se já foi conferida. */
export function listAutoaprovacoes(cid, actor, { pendentes = false, limit = 200 } = {}) {
  human(actor);
  if (!canReview(actor)) throw new PermissionError('Sem permissão: conferir autoaprovações (Diretoria ou alçadas)');
  const where = ['d.company_id = ?', 'd.autoaprovada = 1']; const args = [cid];
  if (pendentes) where.push('d.conferida_at IS NULL');
  return db.prepare(`SELECT d.*, u.name AS user_name, c.name AS conferida_name FROM alc_decisions d LEFT JOIN users u ON u.id = d.user_id LEFT JOIN users c ON c.id = d.conferida_by
    WHERE ${where.join(' AND ')} ORDER BY d.id DESC LIMIT ?`).all(...args, Math.min(500, Number(limit) || 200))
    .map((d) => ({ id: d.id, tipo: d.tipo, tipo_label: TIPOS[d.tipo]?.label || d.tipo, onde: TIPOS[d.tipo]?.onde || '', ref_id: d.ref_id, label: labelOf(d.tipo, d.ref_id), valor_cents: d.valor_cents,
      user_id: d.user_id, user_name: d.user_name, at: d.at, motivo: d.auto_motivo, motivo_label: d.auto_motivo === 'regra_permite' ? 'A regra da alçada permite' : 'Administrador',
      regra_id: d.rule_id, etapa: d.step, comment: d.comment, valido: d.closed_reason !== 'item_mudou', conferida_at: d.conferida_at, conferida_by: d.conferida_by, conferida_name: d.conferida_name }));
}
export function countAutoaprovacoesPendentes(cid) {
  try { return db.prepare('SELECT COUNT(*) FROM alc_decisions WHERE company_id = ? AND autoaprovada = 1 AND conferida_at IS NULL').pluck().get(cid); } catch { return 0; }
}
/** Marcar uma autoaprovação como conferida. Quem se autoaprovou não confere a própria (exceto se for o único administrador). */
export function conferirAutoaprovacao(cid, actor, id, { nota = '' } = {}) {
  const u = human(actor);
  if (!canReview(actor)) throw new PermissionError('Sem permissão: conferir autoaprovações (Diretoria ou alçadas)');
  const d = db.prepare('SELECT * FROM alc_decisions WHERE id = ? AND company_id = ? AND autoaprovada = 1').get(Number(id), cid);
  if (!d) throw fail('NAO_ENCONTRADO', 'Autoaprovação não encontrada', 404);
  if (d.conferida_at) throw fail('JA_CONFERIDA', 'Esta autoaprovação já foi conferida', 409);
  if (Number(d.user_id) === Number(u.id)) {
    const outrosAdmins = db.prepare("SELECT COUNT(*) FROM users WHERE COALESCE(company_id, 1) = ? AND COALESCE(active, 1) = 1 AND id != ? AND (role = 'admin' OR is_superadmin = 1)").pluck().get(cid, u.id);
    if (outrosAdmins) throw fail('CONFERIR_PROPRIA', 'Quem se autoaprovou não confere a própria autoaprovação: peça a outro administrador/diretor', 403);
  }
  const t = now();
  db.prepare('UPDATE alc_decisions SET conferida_by = ?, conferida_at = ? WHERE id = ?').run(u.id, t, d.id);
  audit(cid, who(u), 'alcadas.autoaprovacao_conferida', d.tipo, d.ref_id, { decisao: d.id, nota: txt(nota, 300) });
  return { ok: true, id: d.id, conferida_at: t };
}

export function meta(cid, actor) {
  const u = human(actor);
  const canManage = can(actor, 'governanca.alcadas');
  const vis = tiposVisiveis(actor);
  return {
    can_manage: canManage, user_id: u.id, tipos: TIPOS, tipos_visiveis: vis,
    permissions: canManage ? PERMISSIONS : {},
    users: canManage ? db.prepare("SELECT id, name, role FROM users WHERE COALESCE(company_id, 1) = ? AND COALESCE(active, 1) = 1 ORDER BY name").all(cid) : [],
  };
}
export function summary(cid, actor) {
  human(actor);
  const regras = db.prepare('SELECT COUNT(*) FROM alc_rules WHERE company_id = ? AND active = 1').pluck().get(cid);
  return { can_manage: can(actor, 'governanca.alcadas'), regras, fila: regras ? myQueue(cid, actor).length : 0, visivel: can(actor, 'governanca.alcadas') || (regras > 0 && tiposVisiveis(actor).length > 0) };
}

// ---------- rotas (/api/alcadas) ----------
export function alcadasRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Alçadas:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const b = (req) => ({ ...(req.body || {}) });
  r.get('/meta', auth, wrap((req) => meta(cid(req), actor(req))));
  r.get('/resumo', auth, wrap((req) => summary(cid(req), actor(req))));
  r.get('/niveis', auth, wrap((req) => ({ list: listLevels(cid(req), actor(req)) })));
  r.post('/niveis', auth, wrap((req) => createLevel(cid(req), actor(req), b(req))));
  r.put('/niveis/:id', auth, wrap((req) => updateLevel(cid(req), actor(req), req.params.id, b(req))));
  r.get('/regras', auth, wrap((req) => ({ list: listRules(cid(req), actor(req)) })));
  r.post('/regras', auth, wrap((req) => createRule(cid(req), actor(req), b(req))));
  r.put('/regras/:id', auth, wrap((req) => updateRule(cid(req), actor(req), req.params.id, b(req))));
  r.get('/fila', auth, wrap((req) => comLista(myQueue(cid(req), actor(req)))));
  r.get('/autoaprovacoes', auth, wrap((req) => ({ list: listAutoaprovacoes(cid(req), actor(req), { pendentes: req.query.pendentes === '1' }) })));
  r.post('/autoaprovacoes/:id/conferir', auth, wrap((req) => conferirAutoaprovacao(cid(req), actor(req), req.params.id, b(req))));
  r.get('/historico', auth, wrap((req) => comLista(history(cid(req), actor(req), { tipo: String(req.query.tipo || ''), ref_id: String(req.query.ref_id || '') }))));
  return r;
}

// ---------- tipos registrados por outros módulos (098: Marketing — desconto de cupom e benefício de indicação) ----------
/** Acrescenta um tipo de operação com passo de aprovação, com a fila de pendentes e o rótulo do item (opcionais). */
export function registrarTipo(tipo, def, { pendentes = null, label = null } = {}) {
  TIPOS[tipo] = def;
  if (pendentes) PENDENTES[tipo] = pendentes;
  if (label) ITEM_LABEL[tipo] = label;
}
