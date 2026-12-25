// ---------------------------------------------------------------------------
// Frente 226 — REAJUSTE DA TARIFA BASE EM LOTE, COMO PROPOSTA (manuais 12 e 17 do LOCAVIA: "Alterar Tarifa Base").
//
// No LOCAVIA o Gerenciador de Tarifas muda a diária de vários grupos de uma vez (desconto ou acréscimo, em % ou em R$).
// Na SAL NENHUM PREÇO MUDA SOZINHO: o lote só cria PROPOSTAS — uma sugestão pendente por categoria, na mesma fila de
// 🦁 Comercial › 💡 Precificação › Sugestões. Cada proposta é aceita (ou rejeitada) por uma PESSOA com "Aprova preços",
// pela função de sempre (acceptSuggestion em src/precificacao.js): confere se a diária mudou depois da proposta, passa
// pela alçada de preço (Governança › Alçadas), grava a Tabela de preços, o histórico de preços e a auditoria.
//
// O que este módulo faz:
//   POST /api/precificacao/lote/previa   calcula, sem gravar nada, a diária nova de cada categoria escolhida
//   POST /api/precificacao/lote/propor   grava o lote (quem, quando, motivo, regra) e uma sugestão pendente por categoria
//   GET  /api/precificacao/lote          lotes já propostos e a situação das propostas de cada um
//
// Regras: só PESSOA (o Lion, as rotinas e as integrações não propõem); propor exige "Editar tabela de preços"
// (precos.gerenciar) ou "Aprova preços" (precos.aprovar); motivo obrigatório; só a diária da CATEGORIA entra (veículo
// com diária própria não muda — a prévia avisa quantos são); categoria sem diária publicada fica de fora; a diária
// nova precisa ser maior que zero; acréscimo em percentual de até 100% e desconto abaixo de 100% (trava contra erro de
// digitação, não é regra comercial); arredondamento opcional. Proposta do lote nunca grava tarifa semanal/mensal.
// Documentação: docs/PRECIFICACAO.md
// ---------------------------------------------------------------------------
import express from 'express';
import { db } from './db.js';
import { migration, hasColumn } from './core/migrate.js';
import { audit, companyOf } from './core/tenancy.js';
import { PermissionError, can } from './core/permissions.js';
import './precificacao.js'; // a tabela price_suggestions (migração 056) vem antes da coluna batch_id

migration('226_tarifa_lote', (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS price_batches (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    mode TEXT NOT NULL,                 -- percentual | valor
    direction TEXT NOT NULL,            -- acrescimo | desconto
    amount_bp INTEGER,                  -- percentual em pontos-base (1000 = 10%)
    amount_cents INTEGER,               -- valor em centavos
    round_cents INTEGER NOT NULL DEFAULT 0, -- 0 = sem arredondar; 100 = para o real mais próximo…
    reason TEXT NOT NULL,
    categories INTEGER NOT NULL DEFAULT 0,
    created_by INTEGER, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx226_price_batches ON price_batches(company_id, id);`);
  if (d.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'price_suggestions'").get() && !hasColumn('price_suggestions', 'batch_id')) {
    d.exec('ALTER TABLE price_suggestions ADD COLUMN batch_id INTEGER');
  }
});

export const LOTE_MODOS = { percentual: 'Percentual (%)', valor: 'Valor (R$)' };
export const LOTE_SENTIDOS = { acrescimo: 'Acréscimo', desconto: 'Desconto' };
export const LOTE_ARREDONDAR = { 0: 'Não arredondar', 100: 'Para o real mais próximo', 500: 'Para os R$ 5,00 mais próximos', 1000: 'Para os R$ 10,00 mais próximos' };

const now = () => Math.floor(Date.now() / 1000);
const fail = (code, message, status = 400) => Object.assign(new Error(message), { code, status });
const brl = (c) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const num = (v) => { const s = String(v ?? '').trim().replace(/[R$%\s]/g, ''); if (!s) return NaN; return Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s); };

function pessoa(actor) {
  if (actor?.type !== 'user' || !actor.user) throw new PermissionError('Só pessoas da equipe (o Lion e automações não mexem em preços)');
  return actor.user;
}
/** Quem pode propor o reajuste em lote: quem edita a Tabela de preços ou quem aprova preços. */
function podeProporLote(actor) {
  return actor?.type === 'user' && !!actor.user && (can(actor, 'precos.gerenciar') || can(actor, 'precos.aprovar'));
}
function proponente(actor) {
  const u = pessoa(actor);
  if (!podeProporLote(actor)) throw new PermissionError('Sem permissão: propor reajuste em lote precisa de "Editar tabela de preços" ou "Aprova preços"');
  return u;
}
function leitor(actor) {
  const u = pessoa(actor);
  if (!can(actor, 'precos.ver') && !can(actor, 'precos.aprovar') && !can(actor, 'precos.gerenciar')) throw new PermissionError('Sem permissão: ver a Precificação (precisa de "Precificação: ver")');
  return u;
}

/** Lê e confere a regra do lote (nada de valor vindo pronto da tela: a diária nova é sempre calculada aqui). */
function regra(b = {}) {
  const mode = Object.hasOwn(LOTE_MODOS, b.modo) ? b.modo : null;
  if (!mode) throw fail('MODO_INVALIDO', 'Escolha se o reajuste é em percentual ou em valor');
  const direction = Object.hasOwn(LOTE_SENTIDOS, b.sentido) ? b.sentido : null;
  if (!direction) throw fail('SENTIDO_INVALIDO', 'Escolha se é acréscimo ou desconto');
  const n = num(b.valor);
  if (!Number.isFinite(n) || n <= 0) throw fail('VALOR_INVALIDO', 'Informe o percentual ou o valor do reajuste (maior que zero)');
  let bp = null; let cents = null;
  if (mode === 'percentual') {
    bp = Math.round(n * 100);
    if (bp < 1) throw fail('VALOR_INVALIDO', 'Percentual muito pequeno (mínimo 0,01%)');
    if (direction === 'desconto' && bp >= 10000) throw fail('VALOR_INVALIDO', 'O desconto precisa ser menor que 100%');
    if (direction === 'acrescimo' && bp > 10000) throw fail('VALOR_INVALIDO', 'Acréscimo em lote de até 100% (para mais que isso, altere a categoria na Tabela de preços)');
  } else {
    cents = Math.round(n * 100);
    if (cents < 1 || cents > 1e9) throw fail('VALOR_INVALIDO', 'Valor do reajuste inválido');
  }
  const round = Number(b.arredondar || 0);
  if (!Object.hasOwn(LOTE_ARREDONDAR, round)) throw fail('ARREDONDAMENTO_INVALIDO', 'Arredondamento inválido');
  return { mode, direction, bp, cents, round };
}
/** Diária nova de uma diária atual, pela regra do lote (meio centavo para cima; arredondamento para o passo mais próximo). */
export function diariaReajustada(atual, r) {
  const delta = r.mode === 'percentual' ? Math.floor((atual * r.bp + 5000) / 10000) : r.cents;
  let nova = r.direction === 'acrescimo' ? atual + delta : atual - delta;
  if (r.round > 0) nova = Math.floor((nova + r.round / 2) / r.round) * r.round;
  return nova;
}
const rotuloRegra = (r) => `${LOTE_SENTIDOS[r.direction]} de ${r.mode === 'percentual' ? `${String(r.bp / 100).replace('.', ',')}%` : brl(r.cents)}${r.round ? `, arredondado ${LOTE_ARREDONDAR[r.round].toLowerCase()}` : ''}`;

function calcular(cid, b = {}) {
  const r = regra(b);
  const todas = db.prepare('SELECT id, name, daily_cents, active FROM vehicle_categories WHERE company_id = ? ORDER BY position, name').all(cid);
  const pedidas = Array.isArray(b.category_ids) ? [...new Set(b.category_ids.map(Number).filter((x) => Number.isInteger(x) && x > 0))] : null;
  if (pedidas && !pedidas.length) throw fail('SEM_CATEGORIA', 'Escolha pelo menos uma categoria');
  if (pedidas) for (const id of pedidas) if (!todas.some((c) => c.id === id)) throw fail('NAO_ENCONTRADO', 'Categoria não encontrada', 404);
  const alvo = pedidas ? todas.filter((c) => pedidas.includes(c.id)) : todas.filter((c) => c.active);
  const proprias = db.prepare('SELECT COUNT(*) FROM vehicle_models WHERE company_id = ? AND category_id = ? AND active = 1 AND daily_cents IS NOT NULL').pluck();
  const pendente = db.prepare("SELECT id FROM price_suggestions WHERE company_id = ? AND category_id = ? AND status = 'pendente' ORDER BY id DESC LIMIT 1").pluck();
  const linhas = []; const fora = [];
  for (const c of alvo) {
    if (!c.active) { fora.push({ category_id: c.id, category: c.name, motivo: 'Categoria inativa' }); continue; }
    if (!(c.daily_cents > 0)) { fora.push({ category_id: c.id, category: c.name, motivo: 'Sem diária publicada na Tabela de preços' }); continue; }
    const nova = diariaReajustada(c.daily_cents, r);
    if (!(nova > 0)) { fora.push({ category_id: c.id, category: c.name, motivo: `A diária nova ficaria zerada ou negativa (${brl(nova)})` }); continue; }
    if (nova === c.daily_cents) { fora.push({ category_id: c.id, category: c.name, motivo: 'A diária não muda com este reajuste' }); continue; }
    linhas.push({ category_id: c.id, category: c.name, current_cents: c.daily_cents, new_cents: nova, diff_cents: nova - c.daily_cents,
      diff_pct: Math.round(((nova - c.daily_cents) * 10000) / c.daily_cents) / 100, models_with_own_daily: proprias.get(cid, c.id), pending_suggestion_id: pendente.get(cid, c.id) ?? null });
  }
  return { r, linhas, fora };
}

/** Prévia: nada é gravado. */
export function previaLote(cid, actor, b = {}) {
  proponente(actor);
  const { r, linhas, fora } = calcular(cid, b);
  return { regra: { modo: r.mode, sentido: r.direction, percentual: r.bp == null ? null : r.bp / 100, valor_cents: r.cents, arredondar: r.round, texto: rotuloRegra(r) }, linhas, fora,
    aviso: 'Prévia: nenhum preço mudou. Ao criar as propostas, cada categoria ganha uma sugestão pendente; a diária só muda quando uma pessoa com "Aprova preços" aceitar cada uma.' };
}

/** Grava o lote e UMA sugestão pendente por categoria. Não muda preço nenhum. */
export function proporLote(cid, actor, b = {}) {
  const u = proponente(actor);
  const reason = String(b.motivo ?? '').trim().slice(0, 500);
  if (reason.length < 5) throw fail('MOTIVO_OBRIGATORIO', 'Informe o motivo do reajuste (pelo menos 5 letras)');
  const { r, linhas, fora } = calcular(cid, b);
  if (!linhas.length) throw fail('NADA_A_PROPOR', 'Nenhuma categoria entra neste reajuste (veja os motivos na prévia)');
  // a tela manda o que a pessoa viu na prévia: se algum preço mudou no meio do caminho, recusa e pede nova prévia
  if (Array.isArray(b.conferido)) {
    for (const c of b.conferido) {
      const l = linhas.find((x) => x.category_id === Number(c?.category_id));
      if (!l || l.current_cents !== Number(c.current_cents) || l.new_cents !== Number(c.new_cents)) throw fail('PREVIA_DESATUALIZADA', 'Os preços mudaram depois da prévia. Veja a prévia de novo antes de criar as propostas.', 409);
    }
    if (b.conferido.length !== linhas.length) throw fail('PREVIA_DESATUALIZADA', 'As categorias mudaram depois da prévia. Veja a prévia de novo antes de criar as propostas.', 409);
  }
  const t = now(); const ref = new Date((t - 4 * 3600) * 1000).toISOString().slice(0, 10);
  const sugestoes = []; let loteId = 0;
  db.transaction(() => {
    loteId = Number(db.prepare('INSERT INTO price_batches (company_id, mode, direction, amount_bp, amount_cents, round_cents, reason, categories, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(cid, r.mode, r.direction, r.bp, r.cents, r.round, reason, linhas.length, u.id, t).lastInsertRowid);
    for (const l of linhas) {
      const breakdown = { lote: { id: loteId, regra: rotuloRegra(r), modo: r.mode, sentido: r.direction, percentual: r.bp == null ? null : r.bp / 100, valor_cents: r.cents, arredondar: r.round, motivo: reason }, models_with_own_daily: l.models_with_own_daily };
      const id = Number(db.prepare(`INSERT INTO price_suggestions (company_id, category_id, status, reference_date, current_daily_cents, suggested_daily_cents, breakdown_json, created_by, created_at, batch_id)
        VALUES (?, ?, 'pendente', ?, ?, ?, ?, ?, ?, ?)`).run(cid, l.category_id, ref, l.current_cents, l.new_cents, JSON.stringify(breakdown), u.id, t, loteId).lastInsertRowid);
      // uma pendente por categoria (mesma regra das sugestões calculadas): a anterior fica "Substituída", guardada
      db.prepare("UPDATE price_suggestions SET status = 'substituida', superseded_by = ?, decided_at = ? WHERE company_id = ? AND category_id = ? AND status = 'pendente' AND id <> ?").run(id, t, cid, l.category_id, id);
      sugestoes.push(id);
    }
  })();
  audit(cid, { type: 'user', id: u.id }, 'precificacao.lote_proposto', 'price_batch', loteId, { regra: rotuloRegra(r), categorias: linhas.length, fora: fora.length, motivo: reason });
  return { ok: true, lote_id: loteId, propostas: sugestoes, linhas, fora, mensagem: `${sugestoes.length} proposta(s) criada(s). Nenhum preço mudou: aceite cada uma em Sugestões.` };
}

/** Lotes já propostos, com a situação das propostas de cada um. */
export function listarLotes(cid, actor) {
  leitor(actor);
  const nomes = new Map(db.prepare('SELECT id, name FROM users WHERE company_id = ?').all(cid).map((x) => [x.id, x.name]));
  const sit = db.prepare('SELECT status, COUNT(*) AS n FROM price_suggestions WHERE company_id = ? AND batch_id = ? GROUP BY status');
  return db.prepare('SELECT * FROM price_batches WHERE company_id = ? ORDER BY id DESC LIMIT 100').all(cid).map((x) => {
    const r = { mode: x.mode, direction: x.direction, bp: x.amount_bp, cents: x.amount_cents, round: x.round_cents };
    const por = Object.fromEntries(sit.all(cid, x.id).map((s) => [s.status, s.n]));
    return { id: x.id, regra: rotuloRegra(r), motivo: x.reason, categorias: x.categories, criado_por: nomes.get(x.created_by) || '—', criado_em: x.created_at,
      pendentes: por.pendente || 0, aceitas: por.aceita || 0, rejeitadas: (por.rejeitada || 0) + (por.ignorada || 0), substituidas: por.substituida || 0 };
  });
}

export function tarifaLote226Router({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Reajuste em lote 226:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  r.get('/', auth, wrap((req) => ({ list: listarLotes(cid(req), actor(req)), pode_propor: podeProporLote(actor(req)), modos: LOTE_MODOS, sentidos: LOTE_SENTIDOS, arredondar: LOTE_ARREDONDAR })));
  r.post('/previa', auth, wrap((req) => previaLote(cid(req), actor(req), req.body || {})));
  r.post('/propor', auth, wrap((req) => proporLote(cid(req), actor(req), req.body || {})));
  return r;
}
