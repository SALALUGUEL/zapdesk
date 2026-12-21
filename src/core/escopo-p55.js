// ---------------------------------------------------------------------------
// 172 — decisão delegada de 21/12/2026 (P-55, fecha o risco R10 do relatório de segurança): para o funcionário
// RESTRITO às suas unidades (src/core/escopo.js), a contabilidade, o orçamento, o jurídico e as listas de cupons/NPS
// do marketing passam a ser filtrados por unidade. Registro SEM unidade fica visível só para gestores (quem não é
// restrito). Opção da empresa company_settings 'escopo_unidade_p55' = '1' (padrão gravado pela migração
// 172_decisoes_padrao); desligada, nada muda (como antes). Administrador e não restritos continuam vendo tudo.
// Sem migração.
// ---------------------------------------------------------------------------
import { companySetting } from './tenancy.js';
import { scopeOf, unitClause } from './escopo.js';

export const P55_KEY = 'escopo_unidade_p55';
export const p55Ligado = (cid) => companySetting(Number(cid), P55_KEY, '0') === '1';
/** Escopo de unidade a aplicar nestes módulos: null = vê tudo; lista (talvez vazia) = só essas unidades. */
export const escopoP55 = (actor, cid) => (p55Ligado(cid) ? scopeOf(actor, cid) : null);
/** Cláusula SQL ' AND expr IN (...)' (registro sem unidade fica de fora para o restrito). */
export const clausulaP55 = (actor, cid, expr) => unitClause(escopoP55(actor, cid), expr);
/** O registro (unidade) pode ser visto? */
export const vePelaUnidadeP55 = (actor, cid, unitId) => { const s = escopoP55(actor, cid); return !s || (unitId != null && s.includes(Number(unitId))); };
export const naoEncontradoP55 = () => Object.assign(new Error('Não encontrado (ou fora das suas unidades)'), { code: 'NAO_ENCONTRADO', status: 404 });
export const MSG_SO_GESTOR = 'Estes registros não têm unidade: só gestores (funcionário não restrito às unidades) veem (decisão P-55).';
