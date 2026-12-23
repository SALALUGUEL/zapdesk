// ---------------------------------------------------------------------------
// SAL CORE + QUALITY (frente 137): desempenho, rastreabilidade e integridade entre módulos.
// Documentação: docs/SEGURANCA.md (seções "Rastreio dos ajustes" e "Conferência de integridade") e
// docs/ARQUITETURA.md (seção "Índices e desempenho").
//
//  ÍNDICES (migração 137_indices, em src/core/indices-137.js): só CREATE INDEX IF NOT EXISTS, nada é apagado. Escolhidos medindo
//    as rotas mais usadas num banco sintético grande (20 mil clientes e conversas, 300 mil mensagens e registros de
//    auditoria, 60 mil lançamentos, 20 mil faturas, 1.500 carros, 15 mil OS) com EXPLAIN QUERY PLAN: cada índice
//    tira uma varredura completa de uma consulta que aparece numa lista, painel ou relatório.
//  RASTREIO DOS AJUSTES: as rotas antigas de server.js que mudam usuários, perfis, setores, ajustes gerais,
//    disparos e conexões não gravavam audit_log. rastreioAjustes() observa essas rotas (depois que respondem com
//    sucesso) e grava a auditoria com o antes/depois do que importa (perfil, ativo, setores, nomes dos ajustes
//    alterados) — nunca o valor de senha, chave ou texto de mensagem.
//  INTEGRIDADE: conferência só de LEITURA (GET /api/integridade, permissão seguranca.ver) que aponta
//    inconsistências entre módulos (fatura × cobrança, carro × saída, fechamento × conta a receber, OS concluída
//    sem custo, lançamento contábil desequilibrado, saldo de estoque × movimentos, baixa em dobro no Caixa…).
//    Não corrige nada sozinha: cada item diz onde a pessoa resolve. Nenhum DELETE.
// ---------------------------------------------------------------------------
import express from 'express';
import { db } from '../db.js';
import { audit, companyOf } from './tenancy.js';
import { requirePerm } from './permissions.js';

const hasTable = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);

// Índices (137): ficam em src/core/indices-137.js, importado por ÚLTIMO em src/lion/index.js (a migração precisa ser a
// última registrada para todas as tabelas já existirem numa instalação nova).

// ------------------------------------------------------------------ rastreio dos ajustes (server.js)
const SEGREDO = /senha|password|key|token|secret|segredo|credencia|valor/i;
const chavesDe = (body) => Object.keys(body || {}).filter((k) => !k.startsWith('_')).sort();
const quemFez = (req) => ({ type: 'user', id: req.user.id });
const userRow = (id) => db.prepare('SELECT id, name, username, role, active, COALESCE(company_id, 1) AS company_id FROM users WHERE id = ?').get(Number(id));
const deptsOf = (id) => db.prepare('SELECT department_id FROM user_departments WHERE user_id = ? ORDER BY department_id').pluck().all(Number(id));

/**
 * Cada regra: [método, padrão do caminho, função(req, antes) → lista de [ação, entidade, id, detalhe]] e, se precisar do
 * "antes", um capturador que roda antes da rota. A auditoria só é gravada quando a rota responde 2xx com usuário logado.
 */
const REGRAS = [
  ['POST', /^\/api\/users$/, (req) => {
    const u = db.prepare('SELECT id, role FROM users WHERE username = ?').get(String(req.body?.username || '').trim().toLowerCase());
    return [['usuario.criado', 'user', u?.id ?? null, { username: String(req.body?.username || '').trim().toLowerCase(), perfil: u?.role || null }]];
  }],
  ['PATCH', /^\/api\/users\/(\d+)$/, (req, antes) => {
    const depois = userRow(req.params0);
    if (!antes || !depois) return [];
    const out = [];
    if (antes.role !== depois.role) out.push(['usuario.perfil_alterado', 'user', depois.id, { de: antes.role, para: depois.role }]);
    if (Number(antes.active) !== Number(depois.active)) out.push([depois.active ? 'usuario.reativado' : 'usuario.desativado', 'user', depois.id, {}]);
    if (antes.name !== depois.name) out.push(['usuario.nome_alterado', 'user', depois.id, { de: antes.name, para: depois.name }]);
    return out;
  }, (req) => userRow(req.params0)],
  ['PUT', /^\/api\/users\/(\d+)\/departments$/, (req, antes) => {
    const depois = deptsOf(req.params0);
    return JSON.stringify(antes) === JSON.stringify(depois) ? [] : [['usuario.setores', 'user', Number(req.params0), { antes, depois }]];
  }, (req) => deptsOf(req.params0)],
  ['POST', /^\/api\/departments$/, (req) => [['setor.criado', 'department', null, { nome: String(req.body?.name || '').trim().slice(0, 80) }]]],
  ['PATCH', /^\/api\/departments\/(\d+)$/, (req) => [['setor.alterado', 'department', Number(req.params0), { campos: chavesDe(req.body) }]]],
  // ajustes gerais e de módulos antigos: grava QUAIS ajustes mudaram (nunca o valor; chave da IA só "trocada")
  ...[
    ['PUT', /^\/api\/settings$/, 'geral'], ['PUT', /^\/api\/supervisor$/, 'fiscalizacao'], ['PUT', /^\/api\/avisos$/, 'avisos'],
    ['PUT', /^\/api\/webchat\/settings$/, 'chat_do_site'], ['PUT', /^\/api\/encaminhamento\/setores\/(\d+)$/, 'encaminhamento'],
  ].map(([m, re, area]) => [m, re, (req) => {
    const chaves = chavesDe(req.body).filter((k) => req.body[k] !== undefined && req.body[k] !== '');
    if (!chaves.length) return [];
    return [['ajustes.alterados', 'settings', req.params0 ? `${area}:${req.params0}` : area, { area, chaves: chaves.map((k) => (SEGREDO.test(k) ? `${k} (trocada)` : k)) }]];
  }]),
  // disparos em massa (mensagens a clientes): quem criou, mudou, pausou/retomou/cancelou/reenviou e apagou
  ['POST', /^\/api\/broadcasts$/, (req) => {
    const id = db.prepare('SELECT MAX(id) FROM broadcasts WHERE created_by = ?').pluck().get(req.user.id);
    return [['disparo.criado', 'broadcast', id ?? null, { nome: String(req.body?.name || '').slice(0, 80) }]];
  }],
  ['PUT', /^\/api\/broadcasts\/(\d+)$/, (req) => [['disparo.alterado', 'broadcast', Number(req.params0), {}]]],
  ['POST', /^\/api\/broadcasts\/(\d+)\/(pause|resume|cancel|retry)$/, (req) => [[`disparo.${req.params1}`, 'broadcast', Number(req.params0), {}]]],
  ['DELETE', /^\/api\/broadcasts\/(\d+)$/, (req) => [['disparo.apagado', 'broadcast', Number(req.params0), {}]]],
  ['DELETE', /^\/api\/broadcasts\/optouts\/(.+)$/, () => [['disparo.descadastro_removido', 'broadcast_optout', null, {}]]],
  // respostas rápidas e etiquetas (textos padrão da equipe)
  ['POST', /^\/api\/quick-replies$/, (req) => [['respostas_rapidas.salva', 'quick_reply', null, { atalho: String(req.body?.shortcut || req.body?.title || '').slice(0, 40) }]]],
  ['DELETE', /^\/api\/quick-replies\/(\d+)$/, (req) => [['respostas_rapidas.apagada', 'quick_reply', Number(req.params0), {}]]],
  ['DELETE', /^\/api\/tags\/(\d+)$/, (req) => [['etiqueta.apagada', 'tag', Number(req.params0), {}]]],
  // conexões e chaves
  ['POST', /^\/api\/whatsapp\/logout$/, () => [['whatsapp.desconectado', 'whatsapp', null, {}]]],
  ['POST', /^\/api\/whatsapp\/pair$/, () => [['whatsapp.pareamento_pedido', 'whatsapp', null, {}]]],
  ['POST', /^\/api\/backup\/dropbox\/disconnect$/, () => [['backup.dropbox_desconectado', 'backup', null, {}]]],
  ['POST', /^\/api\/backup\/run$/, () => [['backup.executado', 'backup', null, {}]]],
  ['POST', /^\/api\/mcp\/chaves$/, (req) => [[req.body?.acao === 'revogar' ? 'mcp.chave_revogada' : 'mcp.chave_gerada', 'mcp', String(req.body?.tipo || '').slice(0, 20) || null, {}]]],
  ['POST', /^\/api\/mcp\/aprovacoes\/([^/]+)$/, (req) => [['mcp.pedido_decidido', 'mcp_approval', req.params0, { decisao: req.body?.decisao === 'aprovar' ? 'aprovar' : 'recusar' }]]],
  ['POST', /^\/api\/canal-oficial\/credenciais$/, (req) => [[req.body?.acao === 'remover' ? 'canal_oficial.credencial_removida' : 'canal_oficial.credencial_salva', 'integration_credential', String(req.body?.nome || '').slice(0, 60) || null, {}]]],
];

/** Middleware (montado uma vez em server.js, antes das rotas): audita as rotas de REGRAS que terminam com sucesso. */
export function rastreioAjustes() {
  return (req, res, next) => {
    const path = req.path || req.url || '';
    const regra = REGRAS.find(([m, re]) => m === req.method && re.test(path));
    if (!regra) return next();
    const [, re, fazer, antesDe] = regra;
    const mm = path.match(re);
    const ctx = { params0: mm?.[1] ? decodeURIComponent(mm[1]) : undefined, params1: mm?.[2] };
    let antes;
    try { antes = antesDe ? antesDe(ctx) : undefined; } catch { antes = undefined; }
    res.on('finish', () => {
      if (res.statusCode < 200 || res.statusCode >= 300 || !req.user?.id) return;
      try {
        const r = { ...ctx, body: req.body || {}, user: req.user };
        for (const [acao, ent, id, det] of fazer(r, antes)) audit(companyOf(req.user), quemFez(req), acao, ent, id, det);
      } catch (e) { console.error('Rastreio dos ajustes:', e.message); } // nunca atrapalha a resposta
    });
    next();
  };
}

// ------------------------------------------------------------------ conferência de integridade (só leitura)
const LIMITE = 20;
/** Cada verificação: { key, label, onde (quem resolve e onde), tabelas exigidas, sql (company_id = ? → ids) }. */
const VERIFICACOES = [
  { key: 'fatura_paga_cobranca_aberta', label: 'Fatura paga com a cobrança do Financeiro ainda em aberto', onde: 'Faturamento › fatura / Financeiro › cobrança',
    tabelas: ['invoices', 'fin_entries'], sql: "SELECT i.id FROM invoices i JOIN fin_entries f ON f.id = i.fin_entry_id WHERE i.company_id = ? AND i.status = 'paga' AND f.status = 'aberto'" },
  { key: 'fatura_emitida_cobranca_paga', label: 'Fatura em aberto com a cobrança já paga no Financeiro', onde: 'Faturamento › fatura (dar baixa) ou Financeiro (conferir a baixa)',
    tabelas: ['invoices', 'fin_entries'], sql: "SELECT i.id FROM invoices i JOIN fin_entries f ON f.id = i.fin_entry_id WHERE i.company_id = ? AND i.status = 'emitida' AND f.status = 'pago'" },
  { key: 'fatura_ativa_cobranca_cancelada', label: 'Fatura em aberto ligada a uma cobrança cancelada', onde: 'Faturamento › cancelar a fatura ou religar a cobrança',
    tabelas: ['invoices', 'fin_entries'], sql: "SELECT i.id FROM invoices i JOIN fin_entries f ON f.id = i.fin_entry_id WHERE i.company_id = ? AND i.status = 'emitida' AND f.status = 'cancelado' AND i.em_acordo_id IS NULL" /* 172 (P-53): fatura em acordo não é divergência */ },
  { key: 'fatura_total_itens', label: 'Fatura cujo total não bate com a soma dos itens menos o desconto', onde: 'Faturamento (conferir; a fatura é congelada — cancelar e reemitir se for o caso)',
    tabelas: ['invoices', 'invoice_items'], sql: `SELECT i.id FROM invoices i WHERE i.company_id = ? AND i.status != 'cancelada'
      AND i.total_cents != COALESCE((SELECT SUM(it.total_cents) FROM invoice_items it WHERE it.invoice_id = i.id), 0) - COALESCE(i.discount_cents, 0)` },
  { key: 'pago_sem_data', label: 'Lançamento do Financeiro "pago" sem data de pagamento', onde: 'Financeiro › lançamento (informar a data da baixa)',
    tabelas: ['fin_entries'], sql: "SELECT id FROM fin_entries WHERE company_id = ? AND status = 'pago' AND (paid_at IS NULL OR paid_at = '')" },
  { key: 'baixa_em_dobro_caixa', label: 'Cobrança baixada duas vezes no Caixa (duas movimentações de baixa ativas)', onde: 'Caixa › movimentações (estornar a repetida)',
    tabelas: ['fin_movements'], sql: `SELECT fin_entry_id FROM fin_movements WHERE company_id = ? AND fin_entry_id IS NOT NULL AND kind IN ('baixa','conciliacao')
      AND reversed_at IS NULL AND reversal_of IS NULL GROUP BY fin_entry_id HAVING COUNT(*) > 1` },
  { key: 'veiculo_locado_sem_saida', label: 'Carro "locado" sem saída em aberto na Frota', onde: 'Frota › veículo (registrar a saída ou corrigir a situação)',
    tabelas: ['fleet_vehicles', 'fleet_uses'], sql: `SELECT v.id FROM fleet_vehicles v WHERE v.company_id = ? AND v.status = 'locado'
      AND NOT EXISTS (SELECT 1 FROM fleet_uses u WHERE u.vehicle_id = v.id AND u.returned_at IS NULL)` },
  { key: 'saida_aberta_carro_disponivel', label: 'Saída de locação em aberto com o carro marcado "disponível"', onde: 'Frota › veículo (registrar a devolução ou corrigir a situação)',
    tabelas: ['fleet_vehicles', 'fleet_uses'], sql: `SELECT u.id FROM fleet_uses u JOIN fleet_vehicles v ON v.id = u.vehicle_id WHERE u.company_id = ? AND u.returned_at IS NULL
      AND u.kind IN ('locacao','substituto') AND v.status = 'disponivel'` },
  { key: 'fechamento_sem_cobranca', label: 'Locação fechada com valor a cobrar sem conta a receber ativa', onde: 'Locações › Fechamentos (cancelar e refazer o fechamento) / Financeiro',
    tabelas: ['rent_closings', 'fin_entries'], sql: `SELECT c.id FROM rent_closings c LEFT JOIN fin_entries f ON f.id = c.fin_entry_id WHERE c.company_id = ? AND c.status = 'fechado'
      AND c.net_cents > 0 AND (f.id IS NULL OR f.status = 'cancelado')`,
    // 207: cobrança do fechamento SUBSTITUÍDA pela fatura de encerramento do RAC (🧾 Faturamento › A faturar › RAC) não é
    // problema — a conta a receber ativa é a da fatura. Antes toda locação faturada com cobrança no fechamento aparecia aqui,
    // com a orientação de "cancelar e refazer o fechamento". Se a fatura for cancelada, a cobrança volta (restored_at).
    exceto: { tabelas: ['invoice_substitutions', 'invoices'], sql: `AND NOT EXISTS (SELECT 1 FROM invoice_substitutions s JOIN invoices i ON i.id = s.invoice_id
      WHERE s.fin_entry_id = c.fin_entry_id AND s.restored_at IS NULL AND i.status != 'cancelada')` } },
  { key: 'contrato_ativo_reserva_encerrada', label: 'Contrato ativo de um pedido cancelado, recusado ou expirado', onde: 'Contratos › cancelar o contrato (com motivo)',
    tabelas: ['contracts', 'reservation_requests'], sql: `SELECT k.id FROM contracts k JOIN reservation_requests r ON r.id = k.reservation_id WHERE k.company_id = ? AND k.status != 'cancelado'
      AND r.status IN ('cancelada','recusada','expirada')` },
  { key: 'os_concluida_sem_custo', label: 'OS concluída sem o lançamento de manutenção feita (custo fora da rentabilidade)', onde: 'Frota › Ordens de serviço (conferir a conclusão)',
    tabelas: ['fleet_work_orders'], sql: "SELECT id FROM fleet_work_orders WHERE company_id = ? AND status = 'concluida' AND service_id IS NULL" },
  { key: 'lancamento_contabil_desequilibrado', label: 'Lançamento contábil lançado com débitos diferentes dos créditos', onde: 'Contabilidade › lançamento (estornar e lançar de novo)',
    tabelas: ['acc_entries', 'acc_lines'], sql: `SELECT e.id FROM acc_entries e JOIN acc_lines l ON l.entry_id = e.id AND l.removed_at IS NULL WHERE e.company_id = ? AND e.status = 'lancado'
      GROUP BY e.id HAVING SUM(l.debit_cents) != SUM(l.credit_cents)` },
  { key: 'saldo_estoque_divergente', label: 'Saldo do estoque diferente da soma das movimentações (item × local)', onde: '📦 Compras › Inventário (contagem e ajuste aprovado)',
    tabelas: ['stock_balances', 'stock_items', 'stock_movements'], sql: `SELECT b.item_id || ':' || b.location_id FROM stock_balances b JOIN stock_items i ON i.id = b.item_id WHERE i.company_id = ?
      AND b.qty_milli != COALESCE((SELECT SUM(m.qty_milli) FROM stock_movements m WHERE m.item_id = b.item_id AND m.location_id = b.location_id), 0)` },
  // 211 (P-208j, ensaio 208 RO-4b): multa COBRADA do cliente (repasse faturado) sem a conta a pagar ao órgão lançada no
  // Financeiro. O repasse já entrou como receita do carro; o custo só entra quando a conta a pagar é confirmada (ela exige
  // o CNPJ do órgão, e o rascunho costuma ficar parado por falta dele). Só AVISA: não lança nem gera nada. Fica de fora a
  // multa que o próprio cliente pagou ao órgão (não há conta a pagar) e a que ainda não foi cobrada do cliente.
  { key: 'multa_repassada_sem_conta_pagar', label: 'Multa cobrada do cliente sem a conta a pagar ao órgão lançada (a receita entrou no carro, o custo ainda não)',
    onde: 'Faturamento › Rascunhos e medições › "Contas a pagar de multas (rascunho)": clique em "Confirmar no Financeiro" e informe o CNPJ do órgão (DETRAN, PRF, prefeitura). Se a multa não estiver no quadro, ela aparece logo abaixo, em "Multas já cobradas do cliente sem conta a pagar ao órgão": clique em "Gerar rascunho" (também há o botão na ficha da multa, em Frota › Multas)',
    tabelas: ['fleet_fines', 'fine_billing', 'fine_payable_drafts'], sql: `SELECT f.id FROM fleet_fines f WHERE f.company_id = ? AND f.charge IN ('cobrada','recebida')
      AND NOT EXISTS (SELECT 1 FROM fine_billing b WHERE b.fine_id = f.id AND b.paid_by_customer = 1)
      AND NOT EXISTS (SELECT 1 FROM fine_payable_drafts p WHERE p.fine_id = f.id AND p.company_id = f.company_id AND p.status = 'confirmada')` },
  { key: 'cliente_documento_repetido', label: 'Clientes com o mesmo CPF/CNPJ gravado com e sem pontuação', onde: 'CRM › Relacionamento › Duplicados (unir cadastros)',
    tabelas: ['customers'], sql: `SELECT MIN(id) FROM customers WHERE company_id = ? AND doc IS NOT NULL AND anonymized_at IS NULL
      GROUP BY replace(replace(replace(replace(doc, '.', ''), '-', ''), '/', ''), ' ', '') HAVING COUNT(*) > 1` },
];

/** Roda a conferência da empresa. Só leitura. */
export function verificarIntegridade(companyId, actor) {
  requirePerm(actor, 'seguranca.ver', 'A conferência de integridade é de quem vê a Segurança (auditoria).');
  const itens = [];
  for (const v of VERIFICACOES) {
    if (v.tabelas.some((t) => !hasTable(t))) continue;
    let ids;
    const sql = v.exceto && v.exceto.tabelas.every((t) => hasTable(t)) ? `${v.sql} ${v.exceto.sql}` : v.sql;
    try { ids = db.prepare(sql).pluck().all(companyId); } catch (e) { itens.push({ key: v.key, label: v.label, erro: e.message }); continue; }
    itens.push({ key: v.key, label: v.label, onde: v.onde, total: ids.length, exemplos: ids.slice(0, LIMITE) });
  }
  return { ok: itens.every((x) => !x.total && !x.erro), problemas: itens.reduce((s, x) => s + (x.total || 0), 0), itens, conferido_em: Math.floor(Date.now() / 1000) };
}

export function integridadeRouter({ auth }) {
  const r = express.Router();
  r.get('/', auth, (req, res) => {
    try {
      const out = verificarIntegridade(companyOf(req.user), { type: 'user', user: req.user });
      audit(companyOf(req.user), { type: 'user', id: req.user.id }, 'seguranca.integridade_conferida', 'company', companyOf(req.user), { problemas: out.problemas });
      res.json(out);
    } catch (e) { res.status(e.status || (e.name === 'PermissionError' ? 403 : 400)).json({ error: e.message, code: e.code || null }); }
  });
  return r;
}
