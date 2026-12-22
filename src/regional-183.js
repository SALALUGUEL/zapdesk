// ---------------------------------------------------------------------------
// 183 — FILTRO POR REGIONAL nos relatórios e painéis (decisão delegada de 22/12/2026, P-176b; seção 10 de
// docs/DECISOES-2026-12-21.md). Documentação: docs/EMPRESAS.md (seção "Filtro por regional").
//
// Como a regional se liga aos registros: pela UNIDADE (regional_unidades, src/sistema-176.js). Carro, fatura, recibo,
// lançamento financeiro, pedido de reserva e contrato já têm unidade e já são filtrados pelo escopo de unidade
// (src/core/escopo.js). O filtro por regional reaproveita esse escopo: dentro da consulta, o escopo da pessoa vira
// "as unidades dela ∩ as unidades da regional". Por isso nunca amplia o que a pessoa vê, e registro SEM unidade (regional
// desconhecida) fica de fora enquanto o filtro está ligado.
//
// Vale só em LEITURA (GET) e só nas rotas listadas em ROTAS (as que foram conferidas uma a uma). Em qualquer outra
// rota o parâmetro ?regional= é ignorado. Padrão (sem parâmetro, vazio ou "todas"): todas as regionais = tudo como antes.
// Sem migração.
// ---------------------------------------------------------------------------
import express from 'express';
import { db } from './db.js';
import { companyOf } from './core/tenancy.js';
import { filtroRegional, unitScope } from './core/escopo.js';

/** Rotas de leitura que aceitam ?regional=<id> (todas já filtravam por unidade). */
export const ROTAS = new Set([
  // Faturamento
  '/api/faturamento/faturas', '/api/faturamento/recibos', '/api/faturamento/resumo',
  // Financeiro: contas a receber e a pagar (lista e cartões) e aging da cobrança
  '/api/financeiro/lancamentos', '/api/financeiro/resumo', '/api/cobranca/aging', '/api/cobranca/aging.csv',
  // Frota: lista, resumo e rentabilidade
  '/api/frota/veiculos', '/api/frota/resumo', '/api/frota/rentabilidade',
  // Locações / Reservas
  '/api/lion/reservations', '/api/contracts', '/api/reservas-174/lista', '/api/reservas-174/lista.csv', '/api/reservas-174/lista.pdf',
  '/api/reservas-174/kanban', '/api/reservas-174/mapa',
  // Painel do gestor (cartões com unidade). A Diretoria trata a regional na própria rota (src/diretoria.js: só o bloco da Frota).
  '/api/lion/dashboard',
]);

/** Middleware global (antes das rotas): abre o contexto do filtro quando a consulta pede uma regional. */
export function filtroRegionalMiddleware() {
  return (req, res, next) => {
    if (req.method !== 'GET' || !ROTAS.has(req.path)) return next();
    const v = req.query?.regional;
    if (v == null || v === '' || v === 'todas') return next();
    const id = Number(v);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Regional inválida', code: 'REGIONAL_INVALIDA' });
    return filtroRegional.run({ regionalId: id }, () => next());
  };
}

/**
 * Regionais que a pessoa pode escolher no filtro: as ATIVAS da empresa com pelo menos uma unidade que ela vê
 * (restrito: só regionais das suas unidades). Só id e nome — o cadastro completo continua em Compliance › Sistema.
 */
export function opcoesDeRegional(cid, user) {
  let rows = [];
  try {
    rows = db.prepare(`SELECT r.id, r.nome, ru.unit_id FROM regionais r JOIN regional_unidades ru ON ru.regional_id = r.id AND ru.company_id = r.company_id
      JOIN units u ON u.id = ru.unit_id AND u.company_id = r.company_id WHERE r.company_id = ? AND r.ativo = 1 ORDER BY r.nome, r.id`).all(cid);
  } catch { return { list: [] }; }
  const scope = unitScope(user, cid); // fora do contexto do filtro: o escopo de sempre
  const m = new Map();
  for (const x of rows) { if (scope && !scope.includes(x.unit_id)) continue; const o = m.get(x.id) || { id: x.id, nome: x.nome, unidades: 0 }; o.unidades += 1; m.set(x.id, o); }
  return { list: [...m.values()] };
}

export function regional183Router({ auth }) {
  const r = express.Router();
  r.get('/opcoes', auth, (req, res) => {
    try { res.json(opcoesDeRegional(companyOf(req.user), req.user)); } catch (err) { res.status(err.status || 400).json({ error: err.message || 'Erro' }); }
  });
  return r;
}
