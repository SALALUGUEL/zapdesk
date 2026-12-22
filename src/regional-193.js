// ---------------------------------------------------------------------------
// 193 — FILTRO POR REGIONAL nos blocos que tinham ficado de fora da 183 (P-183a): painéis consolidados da Diretoria,
// painel principal e BI (indicadores e relatórios do hub que têm unidade). Documentação: docs/EMPRESAS.md.
//
// Mesma regra da 183 (src/regional-183.js, src/core/escopo.js): a regional se liga ao registro pela UNIDADE; o filtro é
// "o que a pessoa já vê ∩ as unidades da regional ativa". Nunca amplia acesso: o funcionário restrito continua vendo
// só as suas unidades (as que estiverem na regional). Registro sem unidade fica de fora enquanto o filtro está ligado.
// Bloco ou relatório que NÃO tem unidade não é filtrado: a resposta diz isso (regional.aplicada = false) e a tela
// escreve "empresa toda". Só leitura; sem migração.
// ---------------------------------------------------------------------------
import { db } from './db.js';
import { filtroRegional, unidadesDaRegional } from './core/escopo.js';

const fail = (code, msg, status) => Object.assign(new Error(msg), { code, status });
const temTabela = () => { try { return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'regionais'").get(); } catch { return false; } };

/**
 * Regional pedida na consulta (?regional=<id>). Vazio ou "todas" = null (tudo como antes).
 * Número inválido = 400; regional de outra empresa, inativa ou inexistente = 404 (nunca "todas" por engano).
 */
export function regionalDaConsulta(cid, v) {
  if (v == null || v === '' || v === 'todas') return null;
  const id = Number(v);
  if (!Number.isInteger(id) || id <= 0) throw fail('REGIONAL_INVALIDA', 'Regional inválida', 400);
  const r = temTabela() ? db.prepare('SELECT id, nome FROM regionais WHERE id = ? AND company_id = ? AND ativo = 1').get(id, Number(cid)) : null;
  if (!r) throw fail('NAO_ENCONTRADO', 'Regional não encontrada', 404);
  return { id: r.id, nome: r.nome, units: unidadesDaRegional(cid, r.id) };
}

/** Roda fn com o filtro de regional aberto (scopeOf/unitScope passam a devolver "escopo ∩ unidades da regional"). Sem regional, roda direto. */
export const comRegional193 = (reg, fn) => (reg ? filtroRegional.run({ ...(filtroRegional.getStore() || {}), regionalId: reg.id }, fn) : fn()); // 195: mantém o limite do envio agendado

/** Escopo explícito: o da pessoa (null = vê tudo) ∩ as unidades da regional. Sem regional, o escopo de sempre. */
export const escopoNaRegional = (scope, reg) => (!reg ? scope : (scope || reg.units).filter((u) => reg.units.includes(Number(u))));

/**
 * Relatórios do hub de BI que TÊM unidade (conferidos um a um: todos leem o escopo por commercialUnits/vehicleFilter de
 * src/bi.js, que usam scopeOf). Nos demais o registro não guarda unidade, ou o relatório nunca filtrou por unidade:
 * o filtro de regional não é aplicado e a tela avisa que os números são da empresa toda.
 */
export const RELATORIOS_COM_UNIDADE = new Set([
  'kpi_ocupacao_categoria', 'kpi_ocupacao_unidade', 'kpi_ocupacao_mensal', 'kpi_tempo_parado',
  'kpi_funil', 'kpi_funil_unidade', 'kpi_contratos_unidade',
  'kpi_clientes_mensal', 'kpi_clientes', 'kpi_inadimplencia', 'kpi_faturamento_unidade',
  'dre_mensal', 'tco_frota', 'aging_pagar',
  // 195 (P-193a): os relatórios básicos passaram a ler o escopo de unidade (src/orcamento.js → unidadesDoRelatorio) e,
  // com ele, a regional. Ficam de fora só os que não têm unidade (semUnidade: prazos jurídicos, orçado × realizado, precificação).
  'faturamento', 'faturamento_cnpj', 'contas_receber', 'contas_pagar', 'fluxo_caixa', 'movimentacoes', 'centros_custo',
  'rentabilidade', 'ocupacao', 'os_manutencao', 'compras', 'sinistros', 'multas', 'combustivel', 'rh_headcount', 'dre',
]);
export const AVISO_SEM_UNIDADE = 'Este relatório não tem unidade: a regional não foi aplicada e os números são da empresa toda.';
