// ---------------------------------------------------------------------------
// Marketplace/Franquias — regras do plano para as empresas licenciadas (migração 126_lic_regras).
// Completa src/licenciamento.js (062). O modelo comercial é decisão do dono (P-22): TUDO aqui é OPÇÃO CONFIGURÁVEL e
// vem DESLIGADO. Sem mexer em nada, o comportamento é exatamente o de antes (só aviso nos indicadores).
//
// 1) LIMITES DO PLANO (usuários, carros, unidades — os que o plano já define):
//    - opção por plano lic_plans.limit_mode: 'avisar' (padrão) ou 'bloquear';
//    - aplicada nas rotas de criação da EMPRESA LICENCIADA: POST /api/users, POST /api/frota/veiculos,
//      POST /api/frota/importar e POST /api/empresas/unidades (ver ROTAS_LIMITE);
//    - 'avisar': o cadastro segue, a resposta leva o cabeçalho X-Licenciamento-Aviso e fica no audit da matriz;
//    - 'bloquear': 403 LIMITE_DO_PLANO com mensagem clara (quanto usa, qual o limite, o que fazer);
//    - EXCEÇÃO (lic_limit_exceptions): o administrador da SAL (matriz, papel administrador ou superadmin, com
//      "Licenciamento: gerenciar") libera N cadastros a mais, com MOTIVO obrigatório e validade opcional;
//      revogar também exige motivo. Tudo auditado.
// 2) EXCLUSIVIDADE TERRITORIAL: território por UF + municípios (ou a UF inteira) em src/licenciamento.js; opção da
//    matriz 'licenciamento.territorio_modo' = 'avisar' (padrão) ou 'bloquear'; relatório de sobreposições aqui.
// 3) MÓDULOS FORA DO PLANO: opção GLOBAL da matriz 'licenciamento.bloquear_modulos' (desligada). Ligada, quem é
//    da empresa licenciada recebe 403 MODULO_FORA_DO_PLANO nas rotas dos módulos que não estão no plano
//    (moduleAllowed). NUNCA afeta a empresa principal (empresa 1), as empresas que não são de licenciado, a equipe da
//    matriz trabalhando na empresa do licenciado, nem o atendimento (que já é só da empresa principal, migração 111).
//
// O portão (guardaLicenciado) roda dentro de auth() em src/server.js. Para a empresa 1 ele sai na primeira linha.
// Qualquer erro interno do portão deixa o pedido seguir (nunca derruba o sistema), com log.
// Permissões: ver = licenciamento.ver/gerenciar; mudar opções = licenciamento.gerenciar; exceção = administrador da
// SAL com licenciamento.gerenciar. Só pessoas da matriz (HUMAN_ONLY já cobre as duas permissões). Lion: 403.
// Documentação: docs/LICENCIAMENTO.md (seção "Regras do plano (126)").
// ---------------------------------------------------------------------------
import express from 'express';
import { db } from './db.js';
import { comTeto, levarTeto, comLista, tetoDe } from './core/lista-teto.js'; // 221 (P-219a): listas com teto informam o total
import { migration, hasColumn } from './core/migrate.js';
import { audit, companyOf, companySetting, setCompanySetting } from './core/tenancy.js';
import { isoDate } from './core/validate.js';
import { PermissionError, can } from './core/permissions.js';
import {
  MATRIZ, MODULES, STATUS, LIMIT_MODES, TERR_MODES, OPT_TERR_MODE, OPT_BLOCK_MODULES, WHOLE_UF, WHOLE_UF_LABEL,
  isMatriz, isLicenseeCompany, moduleAllowed, usage, territoryMode, today, P22,
} from './licenciamento.js';

migration('126_lic_regras', (d) => {
  if (!hasColumn('lic_plans', 'limit_mode')) d.exec("ALTER TABLE lic_plans ADD COLUMN limit_mode TEXT NOT NULL DEFAULT 'avisar'"); // avisar | bloquear
  d.exec(`CREATE TABLE IF NOT EXISTS lic_limit_exceptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,                 -- matriz (dona do cadastro)
    licensee_id INTEGER NOT NULL REFERENCES lic_licensees(id),
    resource TEXT NOT NULL,                      -- users | vehicles | units
    extra INTEGER NOT NULL,                      -- cadastros liberados acima do limite do plano
    valid_until TEXT,                            -- AAAA-MM-DD (vazio = até revogar)
    reason TEXT NOT NULL,
    created_by INTEGER, created_at INTEGER NOT NULL,
    revoked_by INTEGER, revoked_at INTEGER, revoke_reason TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_lic_limit_exc ON lic_limit_exceptions(licensee_id, resource, revoked_at);`);
});

// ========================================================================== CONSTANTES
export const RESOURCES = { users: 'usuários', vehicles: 'carros', units: 'unidades' };
const PLAN_MAX = { users: 'max_users', vehicles: 'max_vehicles', units: 'max_units' };
/** Rotas de criação (POST) que contam no limite do plano. */
export const ROTAS_LIMITE = [
  ['/api/users', 'users'],
  ['/api/frota/veiculos', 'vehicles'],
  ['/api/frota/importar', 'vehicles'], // importação da planilha: recusada quando já está no limite (não cria carro acima dele a partir daí)
  ['/api/empresas/unidades', 'units'],
];
/**
 * Prefixo da rota → módulo do plano (chaves de MODULES). O atendimento fica de fora: as rotas dele já são só da
 * empresa principal (src/core/empresa-ativa.js). 'empresas' só bloqueia alterações: as unidades são lidas pelas
 * telas dos outros módulos. O que não está aqui (login, /api/me, Lion, e-mail, avisos…) nunca é bloqueado.
 */
export const ROTAS_MODULO = [
  ['/api/lion/reservations', 'comercial'], ['/api/lion/quote', 'comercial'], ['/api/rent', 'comercial'],
  ['/api/crm', 'crm'], ['/api/contracts', 'contratos'], ['/api/portal', 'solicitacoes'],
  ['/api/frota', 'frota'], ['/api/assistencia', 'frota'], ['/api/manutencao', 'manutencao'], ['/api/sinistros', 'sinistros'],
  ['/api/combustivel', 'logistica'], ['/api/logistica', 'logistica'], ['/api/licitacoes', 'licitacoes'],
  ['/api/financeiro', 'financeiro'], ['/api/cobranca', 'financeiro'], ['/api/pagamentos', 'financeiro'],
  ['/api/caixa', 'caixa'], ['/api/financas', 'caixa'], ['/api/faturamento', 'faturamento'],
  ['/api/compras', 'compras'], ['/api/rh', 'rh'], ['/api/juridico', 'juridico'], ['/api/contabil', 'contabilidade'],
  ['/api/fiscal', 'fiscal'], ['/api/orcamento', 'orcamento'], ['/api/bi', 'orcamento'], ['/api/precificacao', 'precificacao'],
  ['/api/compliance', 'compliance'], ['/api/integracoes', 'integracoes'], ['/api/webhooks-saida', 'integracoes'],
  ['/api/qualidade', 'qualidade'], ['/api/tarefas', 'tarefas'], ['/api/empresas', 'empresas', 'escrita'],
];
const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const pathOf = (url) => String(url || '').split('?')[0].replace(/\/+$/, '');
const matches = (p, prefix) => p === prefix || p.startsWith(`${prefix}/`);
const txt = (v, max = 500) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const userName = (id) => (id ? db.prepare('SELECT name FROM users WHERE id = ?').pluck().get(id) || null : null);

/** Opção global: bloquear módulos fora do plano? (desligada por padrão) */
export const modulesBlockOn = () => companySetting(MATRIZ, OPT_BLOCK_MODULES) === '1';

/** Módulo do plano a que a rota pertence (ou null). */
export function moduloDaRota(method, url) {
  const p = pathOf(url);
  for (const [prefix, mod, only] of ROTAS_MODULO) {
    if (!matches(p, prefix)) continue;
    if (only === 'escrita' && SAFE.has(String(method).toUpperCase())) return null;
    return mod;
  }
  return null;
}
/** Recurso do limite que um POST cria (ou null). */
export function recursoDaRota(method, url) {
  if (String(method).toUpperCase() !== 'POST') return null;
  const p = pathOf(url);
  return ROTAS_LIMITE.find(([x]) => p === x)?.[1] || null;
}

// ========================================================================== LIMITES
const licenseeOfCompany = (companyId) => {
  const id = companySetting(Number(companyId), 'licenciamento.licenciado_id');
  return id == null ? null : db.prepare('SELECT * FROM lic_licensees WHERE id = ? AND tenant_company_id = ?').get(Number(id), Number(companyId)) || null;
};
const planOf = (l) => (l?.plan_id ? db.prepare('SELECT * FROM lic_plans WHERE id = ?').get(l.plan_id) : null);
/** Exceções valendo hoje (não revogadas e dentro da validade). */
function activeExceptions(licenseeId, resource = null) {
  return db.prepare(`SELECT * FROM lic_limit_exceptions WHERE licensee_id = ? AND revoked_at IS NULL AND (valid_until IS NULL OR valid_until >= ?)
    AND (? IS NULL OR resource = ?) ORDER BY created_at`).all(Number(licenseeId), today(), resource, resource);
}
/** Limite de um recurso para o licenciado: uso, limite do plano, extra das exceções, limite efetivo e modo. */
export function limitState(l, resource) {
  const plan = planOf(l);
  const used = usage(l.tenant_company_id)[resource] ?? 0;
  const planMax = plan?.[PLAN_MAX[resource]] ?? null;
  const extra = activeExceptions(l.id, resource).reduce((s, e) => s + e.extra, 0);
  const max = planMax == null ? null : planMax + extra;
  return { resource, label: RESOURCES[resource], used, plan_max: planMax, extra, max, mode: plan?.limit_mode === 'bloquear' ? 'bloquear' : 'avisar', at_limit: max != null && used >= max };
}

/**
 * Portão do licenciamento, chamado por auth() em todo pedido autenticado. Devolve null (segue), { aviso } (segue com
 * aviso) ou { status, code, error } (recusa). Empresa 1 e empresas que não são de licenciado: sempre null.
 */
export function guardaLicenciado(user, method, url) {
  try {
    if (!user) return null;
    const cid = Number(companyOf(user));
    if (!cid || cid === MATRIZ || !isLicenseeCompany(cid)) return null;
    // 3) módulos fora do plano — só com a opção global ligada e só para a equipe do licenciado
    const home = Number(user.home_company_id ?? user.company_id);
    if (home !== MATRIZ && modulesBlockOn()) {
      const mod = moduloDaRota(method, url);
      if (mod && !moduleAllowed(cid, mod)) {
        return { status: 403, code: 'MODULO_FORA_DO_PLANO', modulo: mod, error: `O módulo "${MODULES[mod] || mod}" não está no plano do seu licenciamento. Para usá-lo, fale com a SAL (troca de plano).` };
      }
    }
    // 1) limites do plano nas rotas de criação
    const res = recursoDaRota(method, url);
    if (!res) return null;
    const l = licenseeOfCompany(cid);
    if (!l) return null;
    const st = limitState(l, res);
    if (!st.at_limit) return null;
    const base = `Limite do plano atingido: ${st.used} de ${st.max} ${st.label}${st.extra ? ` (inclui ${st.extra} liberado(s) por exceção)` : ''}.`;
    const detail = { licensee_id: l.id, recurso: res, usado: st.used, limite: st.max, modo: st.mode, rota: pathOf(url) };
    if (st.mode === 'bloquear') {
      audit(MATRIZ, { type: 'user', id: user.id }, 'licenciamento.limite_bloqueado', 'lic_licensee', l.id, detail);
      return { status: 403, code: 'LIMITE_DO_PLANO', recurso: res, error: `${base} Novos cadastros de ${st.label} estão bloqueados. Peça à SAL a troca de plano ou uma exceção.` };
    }
    audit(MATRIZ, { type: 'user', id: user.id }, 'licenciamento.limite_aviso', 'lic_licensee', l.id, detail);
    return { aviso: `${base} O cadastro foi aceito; a SAL foi avisada.` };
  } catch (err) {
    console.error('Licenciamento (portão do plano):', err.message);
    return null;
  }
}

// ========================================================================== 127: LIMITE FORA DAS ROTAS DE CRIAÇÃO
// O portão acima só olha o pedido (POST de criação) e o uso de ANTES dele. A 127 aplica o mesmo limite onde um cadastro
// passa a contar sem ser um POST de criação: reativar um usuário inativo (PATCH /api/users/:id), a migração de dados
// (/api/migracao, lotes de veículos) e as linhas de uma mesma importação (POST /api/frota/importar), para não passar do
// limite no meio do lote. Mesmas regras: 'avisar' segue com aviso; 'bloquear' recusa só o que excede e informa; exceções
// vigentes contam (limitState). Empresa 1, empresa que não é de licenciado e plano sem limite: null (nada muda).

/** Limite de um recurso na empresa (ou null se não se aplica). livres = quantos cadastros ainda cabem (>= 0). */
export function limiteDoPlano(companyId, resource) {
  try {
    const cid = Number(companyId);
    if (!cid || cid === MATRIZ || !RESOURCES[resource] || !isLicenseeCompany(cid)) return null;
    const l = licenseeOfCompany(cid);
    if (!l) return null;
    const st = limitState(l, resource);
    if (st.max == null) return null;
    return { ...st, licensee_id: l.id, livres: Math.max(0, st.max - st.used) };
  } catch (err) {
    console.error('Licenciamento (limite do plano):', err.message);
    return null;
  }
}
/** Texto para o resultado de um lote que passou do limite (null se não passou). Não grava nada. */
export function mensagemLimiteLote(lim, { acima = 0, recusados = 0 } = {}) {
  if (!lim || (!acima && !recusados)) return null;
  const base = `Limite do plano: ${lim.max} ${lim.label}${lim.extra ? ` (inclui ${lim.extra} liberado(s) por exceção)` : ''}; já havia ${lim.used}.`;
  if (recusados) return `${base} ${recusados} ${lim.label} acima do limite ficaram de fora (modo "bloquear"). Peça à SAL a troca de plano ou uma exceção.`;
  return `${base} ${acima} cadastro(s) passam do limite. No modo "só avisar" o cadastro é aceito e a SAL é avisada.`;
}
/** Audit na matriz do lote que passou do limite (mesmas ações do portão). */
export function auditLimiteLote(lim, user, { rota, acima = 0, recusados = 0 } = {}) {
  if (!lim || (!acima && !recusados)) return;
  try {
    audit(MATRIZ, { type: 'user', id: user?.id ?? null }, recusados ? 'licenciamento.limite_bloqueado' : 'licenciamento.limite_aviso', 'lic_licensee', lim.licensee_id,
      { licensee_id: lim.licensee_id, recurso: lim.resource, usado: lim.used, limite: lim.max, modo: lim.mode, rota, acima: acima || undefined, recusados: recusados || undefined, lote: true });
  } catch (err) { console.error('Licenciamento (audit do limite):', err.message); }
}
/**
 * Um cadastro que volta a contar (ex.: reativar usuário). null (segue), { aviso } (segue com aviso) ou
 * { status, code, error } (recusa) — igual ao portão.
 */
export function limiteUnitario(companyId, user, resource, rota) {
  const lim = limiteDoPlano(companyId, resource);
  if (!lim || lim.livres > 0) return null;
  const base = `Limite do plano atingido: ${lim.used} de ${lim.max} ${lim.label}${lim.extra ? ` (inclui ${lim.extra} liberado(s) por exceção)` : ''}.`;
  const detail = { licensee_id: lim.licensee_id, recurso: resource, usado: lim.used, limite: lim.max, modo: lim.mode, rota };
  try {
    audit(MATRIZ, { type: 'user', id: user?.id ?? null }, lim.mode === 'bloquear' ? 'licenciamento.limite_bloqueado' : 'licenciamento.limite_aviso', 'lic_licensee', lim.licensee_id, detail);
  } catch (err) { console.error('Licenciamento (audit do limite):', err.message); }
  if (lim.mode === 'bloquear') return { status: 403, code: 'LIMITE_DO_PLANO', recurso: resource, error: `${base} Não dá para reativar: peça à SAL a troca de plano ou uma exceção (ou desative outro cadastro).` };
  return { aviso: `${base} A reativação foi aceita; a SAL foi avisada.` };
}

// ========================================================================== QUEM PODE
function pessoa(actor, nivel) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só pessoas da matriz fazem isto. O Lion apenas consulta os contadores do licenciamento.');
  if (!isMatriz(actor.user)) throw new PermissionError('O licenciamento é exclusivo da matriz (SAL)');
  const ver = can(actor, 'licenciamento.ver') || can(actor, 'licenciamento.gerenciar');
  const ger = can(actor, 'licenciamento.gerenciar');
  if (nivel === 'ver' && !ver) throw new PermissionError('Sem permissão: ver o licenciamento (precisa de "Licenciamento: ver")');
  if (nivel !== 'ver' && !ger) throw new PermissionError('Sem permissão: alterar o licenciamento (precisa de "Licenciamento: gerenciar")');
  if (nivel === 'admin' && actor.user.role !== 'admin' && !actor.user.is_superadmin) throw new PermissionError('Só o administrador da SAL libera exceção ao limite do plano');
  return actor.user;
}
const who = (u) => ({ type: 'user', id: u.id });
const licRow = (cid, id) => {
  const l = db.prepare('SELECT * FROM lic_licensees WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!l) throw fail('NAO_ENCONTRADO', 'Licenciado não encontrado', 404);
  return l;
};
const logEvent = (id, userId, body) => db.prepare('INSERT INTO lic_events (licensee_id, user_id, body, at) VALUES (?, ?, ?, ?)').run(id, userId || null, body, now());

// ========================================================================== OPÇÕES
export function getOptions(cid, actor) {
  pessoa(actor, 'ver');
  const plans = db.prepare("SELECT id, name, limit_mode, max_users, max_vehicles, max_units FROM lic_plans WHERE company_id = ? AND status = 'ativo' ORDER BY name").all(cid)
    .map((p) => ({ ...p, limit_mode: p.limit_mode === 'bloquear' ? 'bloquear' : 'avisar' }));
  return {
    territorio_modo: territoryMode(), territorio_modos: TERR_MODES,
    bloquear_modulos: modulesBlockOn(),
    limit_modes: LIMIT_MODES, plans, resources: RESOURCES,
    can_manage: can(actor, 'licenciamento.gerenciar'),
    can_except: can(actor, 'licenciamento.gerenciar') && (actor.user.role === 'admin' || !!actor.user.is_superadmin),
    rotas_modulo: ROTAS_MODULO.map(([p, m, only]) => ({ rota: p, modulo: m, modulo_label: MODULES[m], so_alteracoes: only === 'escrita' })),
    rotas_limite: ROTAS_LIMITE.map(([p, r]) => ({ rota: `POST ${p}`, recurso: RESOURCES[r] })),
    note: 'Opções desligadas por padrão. O modelo comercial (exclusividade, suspensão, limites) depende da decisão da SAL.',
  };
}
export function setOptions(cid, actor, b = {}) {
  const u = pessoa(actor, 'gerenciar');
  const changed = {};
  if (b.territorio_modo !== undefined) {
    const m = String(b.territorio_modo || '');
    if (!TERR_MODES[m]) throw fail('MODO_INVALIDO', 'Território: escolha "avisar" ou "bloquear"');
    if (m !== territoryMode()) { setCompanySetting(MATRIZ, OPT_TERR_MODE, m); changed.territorio_modo = m; }
  }
  if (b.bloquear_modulos !== undefined) {
    const on = b.bloquear_modulos === true || ['1', 'true', 'on', 'sim'].includes(String(b.bloquear_modulos).toLowerCase());
    if (on !== modulesBlockOn()) { setCompanySetting(MATRIZ, OPT_BLOCK_MODULES, on ? '1' : '0'); changed.bloquear_modulos = on; }
  }
  if (Object.keys(changed).length) audit(cid, who(u), 'licenciamento.opcoes_alteradas', 'company', MATRIZ, changed);
  return getOptions(cid, actor);
}
export function setPlanLimitMode(cid, actor, planId, b = {}) {
  const u = pessoa(actor, 'gerenciar');
  const p = db.prepare('SELECT * FROM lic_plans WHERE id = ? AND company_id = ?').get(Number(planId), cid);
  if (!p) throw fail('NAO_ENCONTRADO', 'Plano não encontrado', 404);
  if (p.status !== 'ativo') throw fail('PLANO_ARQUIVADO', 'Plano arquivado não pode ser alterado');
  const m = String(b.limit_mode || '');
  if (!LIMIT_MODES[m]) throw fail('MODO_INVALIDO', 'Ao passar do limite: escolha "avisar" ou "bloquear"');
  if (m !== p.limit_mode) {
    db.prepare('UPDATE lic_plans SET limit_mode = ?, updated_at = ? WHERE id = ?').run(m, now(), p.id);
    audit(cid, who(u), 'licenciamento.plano_limite_modo', 'lic_plan', p.id, { de: p.limit_mode, para: m });
  }
  return { id: p.id, limit_mode: m };
}

// ========================================================================== EXCEÇÕES AO LIMITE
const excShape = (e) => ({
  ...e, resource_label: RESOURCES[e.resource] || e.resource, created_by_name: userName(e.created_by), revoked_by_name: userName(e.revoked_by),
  licensee_name: db.prepare('SELECT COALESCE(nome_fantasia, razao_social) FROM lic_licensees WHERE id = ?').pluck().get(e.licensee_id),
  vigente: !e.revoked_at && (!e.valid_until || e.valid_until >= today()),
});
export function listExceptions(cid, actor, { licensee_id = '' } = {}) {
  pessoa(actor, 'ver');
  return ((brutas) => levarTeto(brutas, brutas.map(excShape)))(comTeto("SELECT * FROM lic_limit_exceptions WHERE company_id = ? AND (? = '' OR licensee_id = ?) ORDER BY revoked_at IS NOT NULL, created_at DESC", [cid, String(licensee_id || ''), Number(licensee_id) || 0], 500));
}
export function createException(cid, actor, b = {}) {
  const u = pessoa(actor, 'admin');
  const l = licRow(cid, b.licensee_id);
  const resource = String(b.resource || '');
  if (!RESOURCES[resource]) throw fail('RECURSO_INVALIDO', 'Escolha usuários, carros ou unidades');
  const extra = Number(b.extra);
  if (!Number.isInteger(extra) || extra < 1 || extra > 100000) throw fail('QUANTIDADE_INVALIDA', 'Quantos cadastros a mais: número inteiro a partir de 1');
  const reason = txt(b.reason, 500);
  if (!reason || reason.length < 5) throw fail('MOTIVO_OBRIGATORIO', 'Informe o motivo da exceção');
  let until = null;
  if (b.valid_until) { until = isoDate(b.valid_until); if (!until) throw fail('DATA_INVALIDA', 'Validade: data inválida'); if (until < today()) throw fail('DATA_INVALIDA', 'Validade: a data já passou'); }
  const id = Number(db.prepare('INSERT INTO lic_limit_exceptions (company_id, licensee_id, resource, extra, valid_until, reason, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(cid, l.id, resource, extra, until, reason, u.id, now()).lastInsertRowid);
  logEvent(l.id, u.id, `Exceção ao limite: +${extra} ${RESOURCES[resource]}${until ? ` até ${until.split('-').reverse().join('/')}` : ''} · ${reason}`);
  audit(cid, who(u), 'licenciamento.excecao_limite', 'lic_licensee', l.id, { excecao: id, recurso: resource, extra, ate: until });
  return excShape(db.prepare('SELECT * FROM lic_limit_exceptions WHERE id = ?').get(id));
}
export function revokeException(cid, actor, id, b = {}) {
  const u = pessoa(actor, 'admin');
  const e = db.prepare('SELECT * FROM lic_limit_exceptions WHERE id = ? AND company_id = ? AND revoked_at IS NULL').get(Number(id), cid);
  if (!e) throw fail('NAO_ENCONTRADO', 'Exceção não encontrada (ou já revogada)', 404);
  const reason = txt(b.reason, 500);
  if (!reason) throw fail('MOTIVO_OBRIGATORIO', 'Informe o motivo da revogação');
  db.prepare('UPDATE lic_limit_exceptions SET revoked_by = ?, revoked_at = ?, revoke_reason = ? WHERE id = ?').run(u.id, now(), reason, e.id);
  logEvent(e.licensee_id, u.id, `Exceção ao limite revogada (+${e.extra} ${RESOURCES[e.resource]}) · ${reason}`);
  audit(cid, who(u), 'licenciamento.excecao_revogada', 'lic_licensee', e.licensee_id, { excecao: e.id });
  return excShape(db.prepare('SELECT * FROM lic_limit_exceptions WHERE id = ?').get(e.id));
}
/** Limites efetivos (plano + exceções) por licenciado ativo ou suspenso. */
export function limitsReport(cid, actor) {
  pessoa(actor, 'ver');
  return db.prepare("SELECT * FROM lic_licensees WHERE company_id = ? AND status IN ('ativo','suspenso') ORDER BY razao_social").all(cid).map((l) => ({
    id: l.id, name: l.nome_fantasia || l.razao_social, status: l.status, status_label: STATUS[l.status], plan_name: planOf(l)?.name || null,
    limits: Object.keys(RESOURCES).map((r) => limitState(l, r)),
  }));
}

// ========================================================================== SOBREPOSIÇÕES DE TERRITÓRIO
/**
 * Relatório de sobreposições: cada par de licenciados (não encerrados) com território na mesma cidade/UF ou com a UF
 * inteira de um cobrindo a cidade do outro. 'conflito' = os dois ativos; 'potencial' = um deles em prospecção ou suspenso.
 */
export function overlapsReport(cid, actor, { uf = '' } = {}) {
  pessoa(actor, 'ver');
  const ufq = String(uf || '').toUpperCase();
  const rows = db.prepare(`SELECT a.id AS a_tid, a.licensee_id AS a_id, a.cidade AS a_cidade, a.cidade_norm AS a_norm, a.uf,
      b.id AS b_tid, b.licensee_id AS b_id, b.cidade AS b_cidade, b.cidade_norm AS b_norm,
      COALESCE(la.nome_fantasia, la.razao_social) AS a_name, la.status AS a_status, COALESCE(lb.nome_fantasia, lb.razao_social) AS b_name, lb.status AS b_status
    FROM lic_territories a
    JOIN lic_territories b ON b.company_id = a.company_id AND b.uf = a.uf AND b.status = 'ativo' AND b.licensee_id > a.licensee_id
      AND (b.cidade_norm = a.cidade_norm OR b.cidade_norm = '${WHOLE_UF}' OR a.cidade_norm = '${WHOLE_UF}')
    JOIN lic_licensees la ON la.id = a.licensee_id AND la.status <> 'encerrado'
    JOIN lic_licensees lb ON lb.id = b.licensee_id AND lb.status <> 'encerrado'
    WHERE a.company_id = ? AND a.status = 'ativo' AND (? = '' OR a.uf = ?)
    ORDER BY a.uf, a.cidade_norm, b.cidade_norm`).all(cid, ufq, ufq);
  const label = (c, n) => (n === WHOLE_UF ? WHOLE_UF_LABEL : c);
  const list = rows.map((r) => {
    const tipo = r.a_status === 'ativo' && r.b_status === 'ativo' ? 'conflito' : 'potencial';
    return {
      uf: r.uf, tipo,
      area: r.a_norm === WHOLE_UF && r.b_norm === WHOLE_UF ? WHOLE_UF_LABEL : label(r.a_norm === WHOLE_UF ? r.b_cidade : r.a_cidade, r.a_norm === WHOLE_UF ? r.b_norm : r.a_norm),
      a: { id: r.a_id, name: r.a_name, status: r.a_status, status_label: STATUS[r.a_status], territorio: label(r.a_cidade, r.a_norm) },
      b: { id: r.b_id, name: r.b_name, status: r.b_status, status_label: STATUS[r.b_status], territorio: label(r.b_cidade, r.b_norm) },
    };
  });
  return {
    list, conflitos: list.filter((x) => x.tipo === 'conflito').length, potenciais: list.filter((x) => x.tipo === 'potencial').length,
    modo: territoryMode(), modo_label: TERR_MODES[territoryMode()],
  };
}
export function overlapsCsv(cid, actor, q = {}) {
  const u = pessoa(actor, 'ver');
  const r = overlapsReport(cid, actor, q);
  const cell = (v) => { const s = String(v ?? ''); return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const lines = [['UF', 'Área sobreposta', 'Tipo', 'Licenciado A', 'Situação A', 'Território A', 'Licenciado B', 'Situação B', 'Território B'].join(';')];
  for (const x of r.list) lines.push([x.uf, x.area, x.tipo, x.a.name, x.a.status_label, x.a.territorio, x.b.name, x.b.status_label, x.b.territorio].map(cell).join(';'));
  audit(cid, who(u), 'licenciamento.sobreposicoes_csv', 'lic_territory', null, { linhas: r.list.length });
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

// ========================================================================== PLANO DA EMPRESA ATIVA (qualquer usuário)
/** O que o plano permite na empresa ativa de quem pede (para a tela do próprio licenciado). Sem dados de outros. */
export function myPlan(user) {
  const cid = Number(companyOf(user));
  if (!cid || cid === MATRIZ || !isLicenseeCompany(cid)) return { licenciado: false };
  const l = licenseeOfCompany(cid);
  const plan = planOf(l);
  return {
    licenciado: true,
    plano: plan?.name || null,
    bloqueio_modulos: modulesBlockOn(),
    esconder_modulos: modulesBlockOn() && Number(user.home_company_id ?? user.company_id) !== MATRIZ, // 127: a tela esconde os módulos fora do plano (mesma regra do portão)
    modulos: Object.keys(MODULES).filter((m) => moduleAllowed(cid, m)),
    limites: l ? Object.fromEntries(Object.keys(RESOURCES).map((r) => { const s = limitState(l, r); return [r, { usado: s.used, limite: s.max, modo: s.mode, no_limite: s.at_limit, texto: s.max == null ? P22 : `${s.used} / ${s.max}` }]; })) : {},
  };
}

// ========================================================================== ROTAS (/api/licenciamento)
export function licRegrasRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = () => MATRIZ;
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Licenciamento (regras):', err.message);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const b = (req) => ({ ...(req.body || {}) });
  const qs = (req) => Object.fromEntries(Object.entries(req.query || {}).map(([k, v]) => [k, String(v ?? '')]));
  r.get('/meu-plano', auth, wrap((req) => myPlan(req.user)));
  r.get('/opcoes', auth, wrap((req) => getOptions(cid(req), actor(req))));
  r.put('/opcoes', auth, wrap((req) => setOptions(cid(req), actor(req), b(req))));
  r.put('/planos/:id/limite-modo', auth, wrap((req) => setPlanLimitMode(cid(req), actor(req), req.params.id, b(req))));
  r.get('/limites', auth, wrap((req) => ({ list: limitsReport(cid(req), actor(req)) })));
  r.get('/excecoes', auth, wrap((req) => comLista(listExceptions(cid(req), actor(req), qs(req)))));
  r.post('/excecoes', auth, wrap((req) => createException(cid(req), actor(req), b(req))));
  r.post('/excecoes/:id/revogar', auth, wrap((req) => revokeException(cid(req), actor(req), req.params.id, b(req))));
  r.get('/sobreposicoes', auth, wrap((req) => overlapsReport(cid(req), actor(req), qs(req))));
  r.get('/sobreposicoes.csv', auth, (req, res) => {
    try {
      const csv = overlapsCsv(cid(req), actor(req), qs(req));
      res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="sobreposicoes-territorio.csv"', 'Cache-Control': 'private, no-store' }).send(csv);
    } catch (err) { res.status(err.status || 400).json({ error: err.message, code: err.code || null }); }
  });
  return r;
}
