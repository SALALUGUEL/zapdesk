// ---------------------------------------------------------------------------
// FRENTE 171 — DESCONTO ACIMA DA ALÇADA: um tipo comum no módulo de Alçadas (src/alcadas.js).
// Decisão do dono (21/12/2026): desconto máximo depende da alçada, partindo de 10%. Antes havia três limites
// separados (Fleet master: fleet_config.max_discount_pct_e2; Faturamento: billing_company_params.discount_max_bp;
// RAC/Tarifa Acordo: rac_discount_limits por grupo com base fixa de 10%). Agora:
//   - BASE ÚNICA da empresa: company_settings 'desconto_alcada_base_bp' (padrão 1000 = 10%). As telas do Fleet master
//     e do Faturamento gravam aqui; a migração 171_desconto copiou o valor que a empresa já tinha mudado.
//   - LIMITE DA PESSOA: administrador = sem limite; grupo (perfil) com linha em rac_discount_limits = o do grupo;
//     linha '*' = a de quem não tem grupo; senão, a base da empresa.
//   - ACIMA DO LIMITE: tipo de alçada 'desconto_comercial' (aparece em Governança › Alçadas). Com REGRA cadastrada
//     para a faixa (valor do desconto em R$), vale a regra (1 ou 2 aprovações; cada aprovador refaz a ação; até a
//     última etapa a operação é recusada com "falta aprovação"). Sem regra, vale a alçada superior de cada módulo
//     (Fleet: fleet.aprovar ou administrador; Faturamento e RAC: administrador ou grupo com limite maior), como antes.
//   - O Lion nunca concede desconto acima da alçada. Tudo auditado ('descontos.acima_alcada').
// ---------------------------------------------------------------------------
import { db } from './db.js';
import { audit, companySetting, setCompanySetting } from './core/tenancy.js';
import { PermissionError } from './core/permissions.js';
import { registrarTipo, ruleFor, checkAlcada, isAdmin } from './alcadas.js';

export const DESCONTO_TIPO = 'desconto_comercial';
export const BASE_KEY = 'desconto_alcada_base_bp';
export const BASE_PADRAO_BP = 1000;
// 178 (decisão delegada de 22/12/2026, P-171b): FAIXAS POR PERFIL. Com company_settings 'desconto_alcada_superior' =
// 'admin', acima do limite da pessoa (base 10%, ou o do perfil dela em rac_discount_limits: gerentes 15%, Diretoria
// 20%) SÓ o administrador concede — a "alçada superior do módulo" (ex.: fleet.aprovar) deixa de valer. Sem a chave
// (ou 'modulo') nada muda. Regra cadastrada em Governança › Alçadas para o tipo continua valendo acima de tudo.
export const SUPERIOR_KEY = 'desconto_alcada_superior';
export const superiorSoAdmin = (cid) => companySetting(Number(cid), SUPERIOR_KEY, null) === 'admin';

registrarTipo(DESCONTO_TIPO, {
  label: 'Desconto comercial acima da alçada (Fleet master, Faturamento, RAC e Tarifa Acordo)', perm: 'fleet.aprovar',
  ver: ['fleet.ver', 'fleet.aprovar', 'faturamento.emitir', 'precos.acordos', 'reservas.aprovar'],
  onde: 'Fleet master, 🧾 Faturamento, fechamento do RAC e Tarifas Acordo', valor: 'valor do desconto em R$ (percentual sem valor = R$ 0)',
});

/** Base da alçada (pontos-base: 1000 = 10%). */
export function baseDescontoBp(cid) {
  const n = Number(companySetting(Number(cid), BASE_KEY, String(BASE_PADRAO_BP)));
  return Number.isInteger(n) && n >= 0 && n <= 10000 ? n : BASE_PADRAO_BP;
}
export function setBaseDescontoBp(cid, bp) {
  const n = Math.round(Number(bp));
  if (!Number.isInteger(n) || n < 0 || n > 10000) throw Object.assign(new Error('Desconto base da alçada: de 0 a 100%'), { code: 'VALOR_INVALIDO', status: 400 });
  setCompanySetting(Number(cid), BASE_KEY, String(n));
  return n;
}

const tableExists = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
/** Limite de desconto (%) de quem age; null = sem limite (administrador). */
export function limiteDescontoPct(cid, actor) {
  if (actor?.type === 'user' && isAdmin(actor.user)) return null;
  if (actor?.type === 'user' && tableExists('rac_discount_limits')) {
    const p = db.prepare('SELECT perm_profile FROM users WHERE id = ?').get(actor.user?.id || 0)?.perm_profile || null;
    const row = (p && db.prepare('SELECT max_pct FROM rac_discount_limits WHERE company_id = ? AND profile_name = ?').get(Number(cid), p))
      || db.prepare("SELECT max_pct FROM rac_discount_limits WHERE company_id = ? AND profile_name = '*'").get(Number(cid));
    if (row) return Number(row.max_pct);
  }
  return baseDescontoBp(cid) / 100;
}

/**
 * Confere o desconto. pct = percentual (ex.: 12.5). valorCents = valor do desconto (para a faixa da regra; 0 se não
 * houver). superior(actor) = alçada superior do módulo quando não há regra. onRefuse(lim, pct) lança o erro do módulo
 * (mantém o código de erro que cada tela já trata). Devolve { ok, via: 'limite'|'regra'|'superior' }.
 */
export function assertDesconto(cid, actor, { pct, valorCents = 0, origem, refId = 0, rotulo = 'Desconto', superior = null, onRefuse, auditAs = null }) {
  const p = Number(pct) || 0;
  if (!(p > 0)) return { ok: true, via: 'limite' };
  if (actor?.type === 'lion') throw new PermissionError('O Lion (IA) não concede desconto: só pessoas.');
  const own = limiteDescontoPct(cid, actor);
  const lim = own ?? baseDescontoBp(cid) / 100; // administrador: sem limite, mas acima da base fica auditado
  if (p <= lim + 1e-9) return { ok: true, via: 'limite', limite_pct: own };
  const detail = { origem, ref: refId || null, pct: Math.round(p * 100) / 100, limite_pct: lim, valor_cents: Math.abs(Number(valorCents) || 0) };
  if (own == null) {
    audit(Number(cid), { type: 'user', id: actor.user.id }, 'descontos.acima_alcada', origem, refId || null, { ...detail, via: 'administrador' });
    if (auditAs) audit(Number(cid), { type: 'user', id: actor.user.id }, auditAs, origem, refId || null, { pct_e2: Math.round(p * 100), limite_e2: Math.round(lim * 100), via: 'administrador' });
    return { ok: true, via: 'administrador' };
  }
  const rule = ruleFor(Number(cid), DESCONTO_TIPO, valorCents);
  if (rule) {
    const r = checkAlcada(Number(cid), DESCONTO_TIPO, Math.abs(Number(valorCents) || 0), actor, { refId: Number(refId) || 0, versao: `${origem}:${detail.pct}`, comentario: rotulo });
    if (!r.concluida) throw Object.assign(new Error(`${rotulo}: ${detail.pct.toString().replace('.', ',')}% passa da sua alçada (${String(lim).replace('.', ',')}%). ${r.mensagem}. Quem falta aprovar refaz a mesma ação.`), { code: 'ALCADA_PENDENTE', status: 409, faltam: r.faltam });
    audit(Number(cid), { type: 'user', id: actor.user.id }, 'descontos.acima_alcada', origem, refId || null, { ...detail, via: 'regra', regra: rule.id });
    if (auditAs) audit(Number(cid), { type: 'user', id: actor.user.id }, auditAs, origem, refId || null, { pct_e2: Math.round(p * 100), limite_e2: Math.round(lim * 100), via: 'regra' });
    return { ok: true, via: 'regra' };
  }
  if (superior && !superiorSoAdmin(cid) && superior(actor)) {
    audit(Number(cid), { type: 'user', id: actor.user.id }, 'descontos.acima_alcada', origem, refId || null, { ...detail, via: 'superior' });
    if (auditAs) audit(Number(cid), { type: 'user', id: actor.user.id }, auditAs, origem, refId || null, { pct_e2: Math.round(p * 100), limite_e2: Math.round(lim * 100) });
    return { ok: true, via: 'superior' };
  }
  onRefuse(lim, p);
  throw new PermissionError(`${rotulo}: passa da sua alçada de desconto`);
}
