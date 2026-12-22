import express from 'express';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { db, getSetting } from './db.js';
import { companyOf } from './core/tenancy.js';
import { can, PermissionError } from './core/permissions.js';
import { unitScope, unitClause, keepContractsInScope } from './core/escopo.js';
import { atendimentoDaEmpresa } from './core/empresa-ativa.js';
import { guardaLicenciado } from './licenciamento-regras.js';
import { buscarManual } from './manual.js'; // 185: capítulos do Manual da plataforma
import { carteiraDe, sqlCarteira } from './crm/carteira-197.js'; // 197: restrito à própria carteira não acha cliente de outra
import { fmtTel } from './core/formato-tela.js'; // 201 (P-200c): telefone com máscara no subtítulo dos resultados (só exibição)

// ---------------------------------------------------------------------------
// Frente 166 — BUSCA GLOBAL da tela inicial: GET /api/busca?q=termo
//
// Só leitura. Junta, para QUEM ESTÁ LOGADO, os registros que combinam com o termo em fontes que já existem:
// clientes (CRM), fornecedores (portal), veículos (placa/modelo), contratos (número/cliente), faturas
// (número/cliente/placa), conversas (nome/telefone) e tópicos da Ajuda (public/ajuda.html).
// Módulos e abas são procurados na própria tela (public/busca-global.js), com a regra de visibilidade do menu.
//
//  - Permissão: cada grupo só vem se a pessoa tem a permissão de VER daquele módulo (a mesma que a rota do módulo
//    exige): crm.ver, solicitacoes.ver (fornecedores), frota.ver, contratos.ver, faturamento.ver. Sem a permissão,
//    o grupo não vem (nem a chave). Conversas: só na empresa do atendimento e com as regras da lista de conversas
//    (setores, modo privado, grupos). Ajuda: todos.
//  - Licenciado com módulo fora do plano bloqueado: o grupo daquele módulo não vem (mesmo portão das rotas).
//  - Empresa: sempre companyOf(req.user) — a empresa ATIVA da sessão; nada de outra empresa.
//  - Unidade: o funcionário restrito vê só veículos e faturas das suas unidades e contratos das suas unidades (ou
//    ainda sem unidade, como na lista de contratos) — src/core/escopo.js.
//  - Sem acento e sem diferenciar maiúsculas (função SQL busca_norm); termo com menos de 2 caracteres → 400.
//  - No máximo 5 por grupo (com "mais" quando houver mais); limite leve de chamadas por pessoa (429).
//  - Só pessoas: o Lion (IA) e automações não usam a busca. Não grava auditoria (só leitura).
// Documentação: docs/BUSCA-GLOBAL.md
// ---------------------------------------------------------------------------

export const LIMITE_GRUPO = 5;
export const TERMO_MIN = 2;
export const TERMO_MAX = 80;
const RL_JANELA_MS = 20000;
const RL_MAX = 40; // 40 buscas em 20 s por pessoa (a tela espera 250 ms entre teclas)

/** Minúsculas e sem acento (á→a, ç→c). */
export const semAcento = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/** Só letras e números, sem acento (placa "ABC-1D23" → "abc1d23"; telefone "(65) 9 9999" → "6599999"). */
export const alnum = (s) => semAcento(s).replace(/[^a-z0-9]/g, '');
const likeEsc = (s) => String(s).replace(/[\\%_]/g, (c) => `\\${c}`);

let funcoes = false;
function registrarFuncoes() {
  if (funcoes) return;
  db.function('busca_norm', { deterministic: true }, (x) => (x == null ? '' : semAcento(x)));
  db.function('busca_alnum', { deterministic: true }, (x) => (x == null ? '' : alnum(x)));
  funcoes = true;
}

const hasTable = (n) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(n);
const hasCol = (t, c) => { try { return db.prepare(`PRAGMA table_info(${t})`).all().some((x) => x.name === c); } catch { return false; } };
const foraDoPlano = (user, rota) => guardaLicenciado(user, 'GET', rota)?.status === 403;
const fail = (msg, status, code) => Object.assign(new Error(msg), { status, code });

/**
 * Condição SQL "combina com o termo": todas as palavras dentro do texto (sem acento) OU, quando o termo tem 3+
 * letras/números, o termo compacto dentro dos campos-chave compactos (placa, documento, telefone, número).
 */
function condicao(termo, textos, chaves = []) {
  const palavras = semAcento(termo).split(/\s+/).filter(Boolean).slice(0, 6);
  const txt = `busca_norm(${textos.map((c) => `COALESCE(${c}, '')`).join(" || ' ' || ")})`;
  const partes = palavras.map(() => `${txt} LIKE ? ESCAPE '\\'`);
  const args = palavras.map((p) => `%${likeEsc(p)}%`);
  let sql = `(${partes.join(' AND ') || '0'})`;
  const comp = alnum(termo);
  if (chaves.length && comp.length >= 3) {
    sql = `(${sql} OR ${chaves.map((c) => `busca_alnum(${c}) LIKE ?`).join(' OR ')})`;
    for (let i = 0; i < chaves.length; i++) args.push(`%${comp}%`);
  }
  return { sql, args };
}

const docFmt = (d) => {
  const s = String(d || '').replace(/\D/g, '');
  if (s.length === 11) return `${s.slice(0, 3)}.${s.slice(3, 6)}.${s.slice(6, 9)}-${s.slice(9)}`;
  if (s.length === 14) return `${s.slice(0, 2)}.${s.slice(2, 5)}.${s.slice(5, 8)}/${s.slice(8, 12)}-${s.slice(12)}`;
  return d || '';
};
const VST = { disponivel: 'disponível', locado: 'locado', reservado: 'reservado', manutencao: 'em manutenção', sinistrado: 'sinistrado', uso_interno: 'uso interno', inativo: 'inativo', vendido: 'vendido' };
const grupo = (id, titulo, icone, rows, map) => ({ id, titulo, icone, itens: rows.slice(0, LIMITE_GRUPO).map(map), mais: rows.length > LIMITE_GRUPO });

// ---------- fontes ----------
function clientes(cid, termo, carteira = null) {
  const c = condicao(termo, ['name', 'trade_name', 'email'], ['doc', 'phone']);
  return db.prepare(`SELECT id, type, name, trade_name, doc, phone, email, city FROM customers
    WHERE company_id = ? AND anonymized_at IS NULL AND ${c.sql}${sqlCarteira(carteira)} ORDER BY name LIMIT ${LIMITE_GRUPO + 1}`).all(cid, ...c.args);
}
function fornecedores(cid, termo) {
  const c = condicao(termo, ['name', 'contact_name', 'email', 'cities'], ['cnpj', 'phone']);
  return db.prepare(`SELECT id, name, cnpj, status, contact_name FROM suppliers
    WHERE company_id = ? AND ${c.sql} ORDER BY name LIMIT ${LIMITE_GRUPO + 1}`).all(cid, ...c.args);
}
function veiculos(cid, termo, scope) {
  const c = condicao(termo, ['plate', 'brand', 'model', 'version', 'color'], ['plate', 'renavam']);
  const uc = hasCol('fleet_vehicles', 'unit_id') ? unitClause(scope, 'unit_id') : { sql: '', args: [] };
  return db.prepare(`SELECT id, plate, brand, model, version, year, status FROM fleet_vehicles
    WHERE company_id = ? AND ${c.sql}${uc.sql} ORDER BY plate LIMIT ${LIMITE_GRUPO + 1}`).all(cid, ...c.args, ...uc.args);
}
function contratos(cid, termo, scope) {
  const c = condicao(termo, ['k.number', 'r.customer_name', 'r.code'], ['k.number', 'r.code']);
  // o restrito filtra depois (unidade do contrato ou do pedido; sem unidade continua visível — mesma regra da lista)
  const rows = db.prepare(`SELECT k.id, k.number, k.status, k.reservation_id, r.customer_name, r.code AS reservation_code
    FROM contracts k JOIN reservation_requests r ON r.id = k.reservation_id AND r.company_id = k.company_id
    WHERE k.company_id = ? AND ${c.sql} ORDER BY k.created_at DESC LIMIT ${scope ? 60 : LIMITE_GRUPO + 1}`).all(cid, ...c.args);
  return keepContractsInScope(cid, scope, rows);
}
function faturas(cid, termo, scope) {
  const c = condicao(termo, ["'n ' || i.number", 'i.customer_name', 'i.plate', 'i.contract_number'], ['i.number', 'i.customer_doc', 'i.plate', 'i.contract_number']);
  let uc = { sql: '', args: [] };
  if (scope) {
    const temUn = hasCol('invoices', 'unit_id') && hasCol('fleet_vehicles', 'unit_id');
    uc = temUn ? unitClause(scope, 'COALESCE(i.unit_id, (SELECT v.unit_id FROM fleet_vehicles v WHERE v.company_id = i.company_id AND v.plate = i.plate))') : { sql: ' AND 0', args: [] };
  }
  return db.prepare(`SELECT i.id, i.number, i.status, i.customer_name, i.plate, i.due_date, i.total_cents FROM invoices i
    WHERE i.company_id = ? AND ${c.sql}${uc.sql} ORDER BY i.issue_date DESC, i.id DESC LIMIT ${LIMITE_GRUPO + 1}`).all(cid, ...c.args, ...uc.args);
}
/** Conversas: mesmas regras da lista (src/server.js GET /api/chats) — setores na fila, modo privado, grupos. */
function conversas(u, termo) {
  const c = condicao(termo, ['c.name'], ['c.phone']);
  const where = [c.sql];
  const args = [...c.args];
  if (!(hasCol('chats', 'bot_state') && hasTable('chat_members'))) return [];
  if (getSetting('include_groups') !== '1') where.push("c.id NOT LIKE '%@g.us'");
  if (u.role !== 'admin' && getSetting('privacy_mode') === '1') {
    const depts = hasTable('user_departments') ? db.prepare('SELECT department_id FROM user_departments WHERE user_id = ?').pluck().all(u.id).map(Number) : [];
    const dept = depts.length && hasCol('chats', 'department_id') ? `(c.department_id IS NULL OR c.department_id IN (${depts.join(',')}))` : '1';
    const membro = 'EXISTS (SELECT 1 FROM chat_members cm WHERE cm.chat_id = c.id AND cm.user_id = ?)';
    const temMembros = 'EXISTS (SELECT 1 FROM chat_members cm WHERE cm.chat_id = c.id)';
    where.push(`((c.status != 'fila' AND c.assigned_to = ? AND NOT ${temMembros}) OR ${membro} OR (c.status = 'fila' AND c.bot_state IS NULL AND ${dept} AND NOT ${temMembros}))`);
    args.push(u.id, u.id);
  }
  return db.prepare(`SELECT c.id, c.name, c.phone, c.status, c.last_at FROM chats c WHERE ${where.join(' AND ')}
    ORDER BY c.last_at DESC LIMIT ${LIMITE_GRUPO + 1}`).all(...args);
}

// ---------- Ajuda: seções de public/ajuda.html (gerada por src/ajuda.js) ----------
const AJUDA_HTML = fileURLToPath(new URL('../public/ajuda.html', import.meta.url));
let ajudaCache = { mtime: 0, secoes: [] };
const tirarTags = (h) => String(h).replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();
export function secoesAjuda(arquivo = AJUDA_HTML) {
  let st;
  try { st = fs.statSync(arquivo); } catch { return []; }
  if (ajudaCache.arquivo === arquivo && ajudaCache.mtime === st.mtimeMs) return ajudaCache.secoes;
  const html = fs.readFileSync(arquivo, 'utf8');
  const secoes = [];
  for (const m of html.matchAll(/<section id="([a-z0-9-]+)"><h3>([\s\S]*?)<\/h3>([\s\S]*?)<\/section>/g)) {
    const titulo = tirarTags(m[2]);
    const texto = tirarTags(m[3].replace(/<p class="top">[\s\S]*?<\/p>/g, '').replace(/<p class="h">[\s\S]*?<\/p>/g, ' · '));
    secoes.push({ id: m[1], titulo, texto, nTitulo: semAcento(titulo), nTexto: semAcento(texto) });
  }
  ajudaCache = { arquivo, mtime: st.mtimeMs, secoes };
  return secoes;
}
export function buscarAjuda(termo, arquivo) {
  const palavras = semAcento(termo).split(/\s+/).filter(Boolean);
  const achados = [];
  for (const s of secoesAjuda(arquivo)) {
    const noTitulo = palavras.every((p) => s.nTitulo.includes(p));
    if (!noTitulo && !palavras.every((p) => s.nTitulo.includes(p) || s.nTexto.includes(p))) continue;
    const i = s.nTexto.indexOf(palavras[0]);
    const trecho = i < 0 ? s.texto.slice(0, 110) : `${i > 40 ? '…' : ''}${s.texto.slice(Math.max(0, i - 40), i + 80)}…`;
    achados.push({ s, peso: noTitulo ? 0 : 1, trecho });
  }
  achados.sort((a, b) => a.peso - b.peso);
  return achados;
}

// ---------- busca ----------
function human(actor) {
  if (actor?.type === 'lion') throw new PermissionError('O Lion (IA) não usa a busca da tela inicial: ela é só da equipe.');
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Somente funcionários usam a busca.');
  return actor.user;
}

/** Busca global. Devolve { q, grupos: [{ id, titulo, icone, itens: [{ id, titulo, sub, abrir }], mais }] }. */
export function buscaGlobal(cid, actor, q, opts = {}) {
  const u = human(actor);
  const termo = String(q ?? '').replace(/\s+/g, ' ').trim().slice(0, TERMO_MAX);
  if (termo.length < TERMO_MIN) throw fail(`Digite pelo menos ${TERMO_MIN} letras ou números para buscar.`, 400, 'TERMO_CURTO');
  registrarFuncoes();
  const pode = (p) => can(actor, p);
  const scope = unitScope(u, cid);
  const grupos = [];
  const tentar = (nome, fn) => { try { const g = fn(); if (g && g.itens.length) grupos.push(g); } catch (err) { console.error(`Busca (${nome}):`, err.message); } };

  if (pode('crm.ver') && !foraDoPlano(u, '/api/crm') && hasTable('customers')) {
    tentar('clientes', () => grupo('clientes', 'Clientes', '👤', clientes(cid, termo, carteiraDe(cid, actor)), (x) => ({
      id: x.id, titulo: x.name, sub: [x.trade_name, docFmt(x.doc), fmtTel(x.phone), x.city].filter(Boolean).join(' · '), abrir: { tipo: 'cliente', id: x.id } })));
  }
  if (pode('solicitacoes.ver') && !foraDoPlano(u, '/api/portal') && hasTable('suppliers')) {
    const ST = { em_analise: 'em análise', aprovado: 'aprovado', reprovado: 'reprovado', bloqueado: 'bloqueado' };
    tentar('fornecedores', () => grupo('fornecedores', 'Fornecedores', '🏭', fornecedores(cid, termo), (x) => ({
      id: x.id, titulo: x.name, sub: [docFmt(x.cnpj), x.contact_name, ST[x.status] || x.status].filter(Boolean).join(' · '), abrir: { tipo: 'fornecedor', id: x.id } })));
  }
  if (pode('frota.ver') && !foraDoPlano(u, '/api/frota') && hasTable('fleet_vehicles')) {
    tentar('veiculos', () => grupo('veiculos', 'Veículos', '🚗', veiculos(cid, termo, scope), (x) => ({
      id: x.id, titulo: x.plate, sub: [[x.brand, x.model, x.version].filter(Boolean).join(' '), x.year, VST[x.status] || x.status].filter(Boolean).join(' · '), abrir: { tipo: 'veiculo', id: x.id } })));
  }
  if (pode('contratos.ver') && !foraDoPlano(u, '/api/contracts') && hasTable('contracts') && hasTable('reservation_requests')) {
    tentar('contratos', () => grupo('contratos', 'Contratos', '📄', contratos(cid, termo, scope), (x) => ({
      id: x.id, titulo: `Contrato ${x.number}`, sub: [x.customer_name, x.reservation_code, x.status].filter(Boolean).join(' · '), abrir: { tipo: 'contrato', id: x.id, reserva: x.reservation_id } })));
  }
  if (pode('faturamento.ver') && !foraDoPlano(u, '/api/faturamento') && hasTable('invoices')) {
    tentar('faturas', () => grupo('faturas', 'Faturas', '🧾', faturas(cid, termo, scope), (x) => ({
      id: x.id, titulo: `Fatura nº ${x.number}`, sub: [x.customer_name, x.plate, x.status, x.due_date && `vence ${x.due_date.split('-').reverse().join('/')}`].filter(Boolean).join(' · '),
      valor_cents: x.total_cents, abrir: { tipo: 'fatura', id: x.id, numero: x.number } })));
  }
  if (u.atendimento !== false && atendimentoDaEmpresa(cid) && hasTable('chats')) {
    tentar('conversas', () => grupo('conversas', 'Conversas', '💬', conversas(u, termo), (x) => ({
      id: x.id, titulo: x.name || fmtTel(x.phone) || 'Conversa', sub: [x.name ? fmtTel(x.phone) : null, { fila: 'na fila', atendimento: 'em atendimento', fechada: 'fechada' }[x.status] || x.status].filter(Boolean).join(' · '), abrir: { tipo: 'conversa', id: x.id } })));
  }
  tentar('ajuda', () => {
    const a = buscarAjuda(termo, opts.ajudaArquivo);
    return { id: 'ajuda', titulo: 'Ajuda', icone: '❓', itens: a.slice(0, LIMITE_GRUPO).map(({ s, trecho }) => ({ id: s.id, titulo: s.titulo, sub: trecho, abrir: { tipo: 'ajuda', id: s.id } })), mais: a.length > LIMITE_GRUPO };
  });
  // 185: Manual da plataforma — todos veem (é só texto; o selo de acesso aparece dentro do Manual)
  tentar('manual', () => {
    const a = buscarManual(termo, { limite: LIMITE_GRUPO + 1, dir: opts.manualDir });
    return { id: 'manual', titulo: 'Manual', icone: '📘', itens: a.slice(0, LIMITE_GRUPO).map((x) => ({ id: `${x.modulo}/${x.capitulo}`, titulo: x.titulo, sub: x.trecho, abrir: { tipo: 'manual', modulo: x.modulo, capitulo: x.capitulo, ancora: x.ancora } })), mais: a.length > LIMITE_GRUPO };
  });
  return { q: termo, grupos };
}

// ---------- rota ----------
const chamadas = new Map(); // userId → [instantes]
export function limiteChamadas(userId, t = Date.now()) {
  const lista = (chamadas.get(userId) || []).filter((x) => t - x < RL_JANELA_MS);
  if (lista.length >= RL_MAX) { chamadas.set(userId, lista); return false; }
  lista.push(t);
  chamadas.set(userId, lista);
  if (chamadas.size > 5000) for (const [k, v] of chamadas) if (!v.some((x) => t - x < RL_JANELA_MS)) chamadas.delete(k);
  return true;
}

// ---------- 176: abas dos módulos montados por JS ----------
// Os módulos abaixo criam a própria janela (e as abas) em JavaScript; algumas abas só aparecem depois de abrir o módulo
// e dependem de permissão. Para a busca achar "Módulo › Aba" sem abrir nada, a lista fica aqui e o servidor aplica a
// MESMA regra de cada módulo (governanca.js › meta, fin-despesas.js › meta, email.js › meta). A tela só usa as abas dos
// módulos que a pessoa vê no menu. Diretoria e Tarefas não têm abas (painel único / cartões de filtro).
// test/176-busca-abas.test.js confere que cada aba daqui existe no arquivo da tela.
const ehAdmin = (a) => a.user?.role === 'admin' || !!a.user?.is_superadmin;
const verGov = (a) => can(a, 'governanca.ver') || can(a, 'governanca.gerenciar');
export const ABAS_JS = [
  { btn: '#btnGov', arquivo: 'governanca.js', attr: 'data-govpane', abas: [
    ['govDec', '⏳ Minhas decisões'], ['govAcoes', '🎯 Plano de ação'], ['govReun', '📝 Reuniões e atas'], ['govObr', '📅 Obrigações societárias'],
    ['govSla', '⏱️ SLA das aprovações', verGov], ['govEtica', '📣 Canal de ética'], ['govAvisos', '🔔 Avisos', (a) => can(a, 'governanca.gerenciar')], ['govPerm', '🔑 Permissões', ehAdmin]] },
  { btn: '#btnDesp', arquivo: 'despesas.js', attr: 'data-dp', abas: [
    ['dpMinhas', '🙋 Minhas solicitações'], ['dpAprovar', '✅ Para aprovar', (a) => can(a, 'financeiro.aprovar_despesas')],
    ['dpTodas', '💸 Todas / pagar', (a, cid, u) => (can(a, 'financeiro.ver') || can(a, 'financeiro.aprovar_despesas')) && !unitScope(u, cid)], ['dpCartoes', '💳 Meus cartões']] },
  { btn: '#btnEmail', arquivo: 'email.js', attr: 'data-epane', abas: [
    ['emailBox', '📥 Caixa'], ['emailNew', '✏️ Escrever'], ['emailAcc', '⚙️ Minhas contas'], ['emailTeam', '👥 Contas da equipe', ehAdmin]] },
  { btn: '#btnMig', arquivo: 'migracao.js', attr: 'data-migpane', abas: [
    ['migLotes', '📦 Lotes'], ['migNum', '🔢 Numeração'], ['migConf', '⚖️ Conferência'], ['migHist', '🗃️ Histórico importado']] },
  { btn: '#btnMig', arquivo: 'migracao-locavia.js', attr: 'data-migpane', abas: [
    ['m171Conf', '🧮 Conferência LOCAVIA'], ['m171Orig', '🔎 Dados de origem'], ['m171Anx', '📎 Anexos']] },
  { btn: '#btnFleet', arquivo: 'fleet-master.js', attr: 'data-fmpane', abas: [
    ['fmMasters', '📑 Contratos master'], ['fmFaturar', '🧮 Faturar contrato master'], ['fmRascunhos', '🧾 Rascunhos e faturas'], ['fmMedicoes', '📏 Medições'], ['fmTarifas', '🏷️ Tarifas CaaS'], ['fmConfig', '⚙️ Configuração']] },
  { btn: '#btnPat170', arquivo: 'patrimonio-170.js', attr: 'data-p170tab', abas: [
    ['rasc', '🧾 Rascunhos financeiros'], ['alien', '🏦 Alienação'], ['venda', '🏷️ Venda de veículos'], ['nf', '📑 NF de entrada'], ['comp', '🔧 OS · Sinistro · Plano · Compra'], ['cad', '🗂️ Cadastros']] },
];
/** Abas (dos módulos montados por JS) que ESTA pessoa pode ver: [{ btn, abas: [{ id, rotulo, seletor }] }]. Só pessoas. */
export function abasDosModulos(cid, actor) {
  const u = human(actor);
  const porBtn = new Map();
  for (const m of ABAS_JS) {
    const lista = porBtn.get(m.btn) || [];
    for (const [id, rotulo, regra] of m.abas) {
      let ok = true;
      if (regra) { try { ok = !!regra(actor, cid, u); } catch { ok = false; } }
      if (ok) lista.push({ id, rotulo, seletor: `[${m.attr}="${id}"]` });
    }
    porBtn.set(m.btn, lista);
  }
  return { modulos: [...porBtn].map(([btn, abas]) => ({ btn, abas })) };
}

export function buscaRouter({ auth }) {
  const r = express.Router();
  r.get('/abas', auth, (req, res) => {
    res.set('Cache-Control', 'no-store');
    try { return res.json(abasDosModulos(companyOf(req.user), { type: 'user', user: req.user })); } catch (err) {
      const status = err.status || (err.name === 'PermissionError' ? 403 : 500);
      if (status >= 500) console.error('Busca global (abas):', err);
      return res.status(status).json({ error: status >= 500 ? 'Não foi possível carregar as abas agora.' : err.message, code: err.code || null });
    }
  });
  r.get('/', auth, (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      if (!limiteChamadas(req.user.id)) return res.status(429).json({ error: 'Muitas buscas seguidas. Espere alguns segundos e tente de novo.', code: 'BUSCA_LIMITE' });
      return res.json(buscaGlobal(companyOf(req.user), { type: 'user', user: req.user }, req.query.q));
    } catch (err) {
      const status = err.status || (err.name === 'PermissionError' ? 403 : 500);
      if (status >= 500) console.error('Busca global:', err);
      return res.status(status).json({ error: status >= 500 ? 'Não foi possível buscar agora. Tente de novo.' : err.message, code: err.code || null });
    }
  });
  return r;
}
