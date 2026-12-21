// ---------------------------------------------------------------------------
// 140 — Lion r2: gestão do Lion pela empresa.
//
//  1. Setor de cada assunto (Ajustes › Atendimento e canais › 🦁 Lion): para onde o
//     Lion encaminha financeiro, frota/assistência, jurídico e comercial (ajuste
//     lion_setor_<setor>, lido por departamentoDoSetor em setores.js). Só administrador.
//  2. Perguntas frequentes da empresa (lion_faq): cadastradas por pessoas, só ficam
//     ATIVAS depois de uma revisão humana explícita (quem revisou e quando ficam
//     gravados; qualquer mudança no texto volta para "aguardando revisão"). O Lion
//     só usa as ativas, repete a resposta cadastrada como está (a IA só escolhe QUAL
//     pergunta serve, nunca escreve o texto) e diz que é informação da empresa.
//     Nunca usa a FAQ quando a mensagem do cliente fala de dados pessoais ou
//     financeiros dele (CPF, boleto, saldo, "minha reserva"...): isso segue para o
//     setor. Respostas com CPF, número de cartão ou senha são recusadas no cadastro.
//  3. Feedback 👍/👎 nas respostas do painel interno (lion_assist_log.feedback).
//  4. Indicadores do Lion (BI › 🦁 Lion): cotações e conversão, encaminhamentos por
//     setor, recusas, perguntas internas, feedback e uso da FAQ — só contagens.
//  5. Resumo da conversa no encaminhamento: coluna lion_routings.summary (setores.js).
//
// Nada aqui é feito pelo Lion: todas as rotas exigem uma PESSOA logada; "lion.faq"
// está em HUMAN_ONLY (o ator Lion nunca cadastra, revisa nem ativa respostas).
// Documentação: docs/LION-ASSISTENTE.md (seções 140).
// ---------------------------------------------------------------------------
import express from 'express';
import { db } from '../db.js';
import { migration, hasColumn } from '../core/migrate.js';
import { audit, companyOf, companySetting, setCompanySetting } from '../core/tenancy.js';
import { can } from '../core/permissions.js';
import { SETORES, departamentoDoSetor } from './setores.js';
import { setoresDaEmpresa } from '../core/setores-empresa.js'; // 154

migration('140_lion_gestao', (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS lion_faq (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    question TEXT NOT NULL,
    answer TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pendente',   -- pendente (aguardando revisão) | ativa | inativa
    created_by INTEGER, created_at INTEGER NOT NULL,
    updated_by INTEGER, updated_at INTEGER NOT NULL,
    reviewed_by INTEGER, reviewed_at INTEGER,  -- revisão humana que ativou a versão atual do texto
    uses INTEGER NOT NULL DEFAULT 0, last_used_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_lion_faq_company ON lion_faq(company_id, status);`);
  if (!hasColumn('lion_assist_log', 'feedback')) d.exec('ALTER TABLE lion_assist_log ADD COLUMN feedback INTEGER'); // 1 = 👍, -1 = 👎
  if (!hasColumn('lion_assist_log', 'feedback_at')) d.exec('ALTER TABLE lion_assist_log ADD COLUMN feedback_at INTEGER');
  if (!hasColumn('lion_routings', 'summary')) d.exec('ALTER TABLE lion_routings ADD COLUMN summary TEXT'); // resumo da conversa (IA) anexado ao encaminhamento
  d.exec('CREATE INDEX IF NOT EXISTS idx_lion_assist_kind ON lion_assist_log(company_id, kind, created_at)');
});

const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const limpa = (v, max) => String(v ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, max);

// ---------------------------------------------------------------- 1. setor de cada assunto
export function listarSetores(cid) {
  const departamentos = setoresDaEmpresa(cid); // 154: vazio para empresa de licenciado
  const setores = Object.entries(SETORES).map(([chave, s]) => {
    const fixo = Number(companySetting(cid, `lion_setor_${chave}`, 0)) || null;
    const efetivo = departamentoDoSetor(cid, chave);
    return {
      chave, rotulo: s.rotulo, campos: s.campos.map(([k]) => k),
      department_id: fixo && departamentos.some((d) => d.id === fixo) ? fixo : null,
      fixo_invalido: !!fixo && !departamentos.some((d) => d.id === fixo), // setor escolhido foi desativado: vale o automático
      efetivo: efetivo ? { id: efetivo.id, nome: efetivo.name } : null,
    };
  });
  return { setores, departamentos };
}

export function salvarSetor(cid, user, chave, departmentId) {
  if (user?.role !== 'admin') throw fail('SEM_PERMISSAO', 'Só o administrador escolhe o setor de cada assunto do Lion.', 403);
  if (!SETORES[chave]) throw fail('SETOR_INVALIDO', 'Assunto desconhecido.');
  const id = departmentId == null || departmentId === '' ? null : Number(departmentId);
  if (id != null && !db.prepare('SELECT 1 FROM departments WHERE id = ? AND active = 1').get(id)) throw fail('SETOR_NAO_ENCONTRADO', 'Setor não encontrado ou desativado (Ajustes › Setores e robô).', 404);
  const antes = Number(companySetting(cid, `lion_setor_${chave}`, 0)) || null;
  setCompanySetting(cid, `lion_setor_${chave}`, id ? String(id) : '0');
  audit(cid, { type: 'user', id: user.id }, 'lion.setor.config', 'company', cid, { assunto: chave, de: antes, para: id });
  return listarSetores(cid).setores.find((s) => s.chave === chave);
}

// ---------------------------------------------------------------- 2. perguntas frequentes (FAQ)
const RE_CPF = /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/;
const RE_CARTAO = /\b(?:\d[ .-]?){13,19}\b/;
const RE_SENHA = /\bsenhas?\b/i;
/** Conteúdo que não pode ir para a FAQ (é lida por qualquer cliente): CPF, número de cartão, senha. */
export function conteudoProibido(texto) {
  const t = String(texto || '');
  if (RE_CPF.test(t)) return 'Tire o CPF: a resposta é enviada a qualquer cliente.';
  if (RE_CARTAO.test(t)) return 'Tire o número longo (parece cartão ou documento): a resposta é enviada a qualquer cliente.';
  if (RE_SENHA.test(t)) return 'Respostas sobre senha não podem ir para a FAQ: o cliente deve falar com uma pessoa.';
  return null;
}

// Mensagem do cliente sobre os PRÓPRIOS dados pessoais ou financeiros: a FAQ nunca responde (segue para o setor).
const RE_PESSOAL = new RegExp([
  '\\b(?:meu|minha|meus|minhas)\\s+(?:contrato|reserva|pedido|conta|pagamento|boleto|fatura|cobran[cç]a|d[ií]vida|saldo|multa|cart[aã]o|dados|cadastro|documento|cpf|nota|cau[cç][aã]o|reembolso|estorno|carro)',
  '\\b(?:cpf|cnpj|rg|boleto|2[ªaº]\\s*via|segunda\\s+via|saldo|estorno|reembolso|devendo|paguei|d[ií]vida|senha|extrato)\\b',
].join('|'), 'i');
export const assuntoPessoal = (texto) => RE_PESSOAL.test(String(texto || '')) || /\d{11,}/.test(String(texto || '').replace(/[\s.\-/]/g, ''));

// Pedido de preço/cotação vai para a cotação (preço só da tabela), nunca para a FAQ.
const RE_PRECO = /\b(?:quanto\s+(?:custa|fica|sai|é|e)|pre[cç]o|valor(?:es)?|cota[cç][aã]o|or[cç]amento|di[aá]ria)\b/i;
const RE_PERGUNTA = /\?|^\s*(?:como|qual|quais|quando|onde|voc[eê]s|vcs|tem|t[eê]m|aceita|aceitam|pode|posso|precisa|preciso|[eé]\s+poss[ií]vel|funciona|existe|h[aá])\b/i;
/** A mensagem pode ser respondida pela FAQ? (é pergunta, não é cotação e não fala de dados pessoais/financeiros) */
export const elegivelFaq = (texto) => {
  const t = String(texto || '').trim();
  return t.length >= 6 && t.length <= 400 && RE_PERGUNTA.test(t) && !RE_PRECO.test(t) && !assuntoPessoal(t);
};

const FAQ_COLS = `f.id, f.question, f.answer, f.status, f.created_at, f.updated_at, f.reviewed_at, f.uses, f.last_used_at,
  f.created_by, cu.name AS criado_por, f.reviewed_by, ru.name AS revisado_por, f.updated_by, uu.name AS alterado_por`;
const FAQ_JOIN = 'LEFT JOIN users cu ON cu.id = f.created_by LEFT JOIN users ru ON ru.id = f.reviewed_by LEFT JOIN users uu ON uu.id = f.updated_by';
const podeFaq = (user) => can({ type: 'user', user }, 'lion.faq') || can({ type: 'user', user }, 'lion.faq.revisar');
// P-58 (decisão do dono, 20/12/2026): quem revisa e ativa a FAQ é o dono (administrador) — permissão própria, que só o administrador tem por padrão
const podeRevisarFaq = (user) => can({ type: 'user', user }, 'lion.faq.revisar');
const exigeRevisarFaq = (user) => { if (!user?.id || !podeRevisarFaq(user)) throw fail('SEM_PERMISSAO', 'Só o dono revisa e ativa as perguntas frequentes do Lion (permissão "Lion: revisar e ativar").', 403); };
const exigeFaq = (user) => { if (!user?.id || !podeFaq(user)) throw fail('SEM_PERMISSAO', 'Sem permissão: Lion › perguntas frequentes (peça ao administrador).', 403); };
const getFaq = (cid, id) => db.prepare(`SELECT ${FAQ_COLS} FROM lion_faq f ${FAQ_JOIN} WHERE f.company_id = ? AND f.id = ?`).get(cid, Number(id));
function validarTexto(body) {
  const question = limpa(body.question ?? body.pergunta, 300);
  const answer = limpa(body.answer ?? body.resposta, 1500);
  if (question.length < 5) throw fail('PERGUNTA_CURTA', 'Escreva a pergunta como o cliente faria (pelo menos 5 letras).');
  if (answer.length < 5) throw fail('RESPOSTA_CURTA', 'Escreva a resposta (pelo menos 5 letras).');
  const proib = conteudoProibido(`${question}\n${answer}`);
  if (proib) throw fail('CONTEUDO_PROIBIDO', proib);
  return { question, answer };
}

export function listarFaq(cid, user, { status } = {}) {
  exigeFaq(user);
  const st = ['pendente', 'ativa', 'inativa'].includes(status) ? status : null;
  return db.prepare(`SELECT ${FAQ_COLS} FROM lion_faq f ${FAQ_JOIN} WHERE f.company_id = ?${st ? ' AND f.status = ?' : ''}
    ORDER BY CASE f.status WHEN 'pendente' THEN 0 WHEN 'ativa' THEN 1 ELSE 2 END, f.id DESC`).all(...(st ? [cid, st] : [cid]));
}

export function criarFaq(cid, user, body = {}) {
  exigeFaq(user);
  const { question, answer } = validarTexto(body);
  const t = now();
  const id = Number(db.prepare(`INSERT INTO lion_faq (company_id, question, answer, status, created_by, created_at, updated_by, updated_at)
    VALUES (?, ?, ?, 'pendente', ?, ?, ?, ?)`).run(cid, question, answer, user.id, t, user.id, t).lastInsertRowid);
  audit(cid, { type: 'user', id: user.id }, 'lion.faq.criada', 'lion_faq', id, { status: 'pendente' });
  return getFaq(cid, id);
}

/** Alterar o texto sempre volta para "aguardando revisão" (a versão nova ainda não foi revisada). */
export function editarFaq(cid, user, id, body = {}) {
  exigeFaq(user);
  const f = getFaq(cid, id);
  if (!f) throw fail('NAO_ENCONTRADA', 'Pergunta não encontrada.', 404);
  const { question, answer } = validarTexto(body);
  if (question === f.question && answer === f.answer) return f;
  db.prepare(`UPDATE lion_faq SET question = ?, answer = ?, status = 'pendente', reviewed_by = NULL, reviewed_at = NULL, updated_by = ?, updated_at = ?
    WHERE id = ? AND company_id = ?`).run(question, answer, user.id, now(), f.id, cid);
  audit(cid, { type: 'user', id: user.id }, 'lion.faq.alterada', 'lion_faq', f.id, { status_antes: f.status, status: 'pendente', pergunta_mudou: question !== f.question, resposta_mudou: answer !== f.answer });
  return getFaq(cid, f.id);
}

/** Revisão humana: a pessoa confirma que conferiu o texto. Só então a resposta fica ativa para o Lion. */
export function revisarFaq(cid, user, id, { confirmo } = {}) {
  exigeRevisarFaq(user);
  if (confirmo !== true) throw fail('CONFIRMACAO_OBRIGATORIA', 'Confirme que conferiu a pergunta e a resposta antes de ativar.');
  const f = getFaq(cid, id);
  if (!f) throw fail('NAO_ENCONTRADA', 'Pergunta não encontrada.', 404);
  if (f.status === 'ativa') return f;
  const proib = conteudoProibido(`${f.question}\n${f.answer}`); // conferência de novo (regra pode ter mudado depois do cadastro)
  if (proib) throw fail('CONTEUDO_PROIBIDO', proib);
  const t = now();
  db.prepare("UPDATE lion_faq SET status = 'ativa', reviewed_by = ?, reviewed_at = ?, updated_at = ? WHERE id = ? AND company_id = ?").run(user.id, t, t, f.id, cid);
  audit(cid, { type: 'user', id: user.id }, 'lion.faq.revisada', 'lion_faq', f.id, { status_antes: f.status, status: 'ativa', autor: f.updated_by ?? f.created_by });
  return getFaq(cid, f.id);
}

export function desativarFaq(cid, user, id) {
  exigeFaq(user);
  const f = getFaq(cid, id);
  if (!f) throw fail('NAO_ENCONTRADA', 'Pergunta não encontrada.', 404);
  if (f.status === 'inativa') return f;
  db.prepare("UPDATE lion_faq SET status = 'inativa', updated_by = ?, updated_at = ? WHERE id = ? AND company_id = ?").run(user.id, now(), f.id, cid);
  audit(cid, { type: 'user', id: user.id }, 'lion.faq.desativada', 'lion_faq', f.id, { status_antes: f.status, status: 'inativa' });
  return getFaq(cid, f.id);
}

/** Auditoria da pergunta (quem criou, alterou, revisou, desativou). */
export function auditoriaFaq(cid, user, id) {
  exigeFaq(user);
  if (!getFaq(cid, id)) throw fail('NAO_ENCONTRADA', 'Pergunta não encontrada.', 404);
  return db.prepare(`SELECT a.action, a.at, a.actor_type, u.name AS pessoa, a.detail FROM audit_log a
    LEFT JOIN users u ON a.actor_type = 'user' AND u.id = CAST(a.actor_id AS INTEGER)
    WHERE a.company_id = ? AND a.entity = 'lion_faq' AND a.entity_id = ? ORDER BY a.id DESC LIMIT 100`).all(cid, String(Number(id)))
    .map((a) => ({ ...a, detail: a.detail ? JSON.parse(a.detail) : null }));
}

/** Respostas que o Lion pode usar: só as ATIVAS (revisadas) da empresa. */
export const faqAtivas = (cid) => db.prepare("SELECT id, question, answer FROM lion_faq WHERE company_id = ? AND status = 'ativa' ORDER BY id").all(cid);

/**
 * O Lion tenta responder a mensagem do cliente pela FAQ. escolher(pergunta, itens) → id (IA, injetável; 0 = nenhuma).
 * Devolve { id, answer } ou null. A resposta é a cadastrada, como está; a IA nunca escreve o texto.
 */
export async function responderPelaFaq(cid, texto, escolher) {
  if (!escolher || !elegivelFaq(texto)) return null;
  const itens = faqAtivas(cid);
  if (!itens.length) return null;
  let id = 0;
  try { id = Number(await escolher(limpa(texto, 400), itens.map((i) => ({ id: i.id, pergunta: i.question })))) || 0; } catch (err) { console.error('Lion FAQ:', err.message); return null; }
  const item = itens.find((i) => i.id === id); // só um id que está na lista de ATIVAS desta empresa
  if (!item) return null;
  db.prepare('UPDATE lion_faq SET uses = uses + 1, last_used_at = ? WHERE id = ? AND company_id = ?').run(now(), item.id, cid);
  return { id: item.id, answer: item.answer };
}

/** Registro do atendimento ao cliente no log do Lion (cotação, resposta da FAQ). Sem dados pessoais no detalhe. */
export function registrarAtendimento(cid, { canal, kind, modulo = 'atendimento', chatId, pergunta = null, resposta = null, detail = null }) {
  db.prepare(`INSERT INTO lion_assist_log (company_id, user_id, channel, kind, module, chat_id, question, answer, status, detail, created_at)
    VALUES (?, NULL, ?, ?, ?, ?, ?, ?, 'ok', ?, ?)`).run(cid, canal, kind, modulo, chatId, pergunta ? limpa(pergunta, 500) : null, resposta ? limpa(resposta, 2000) : null, detail ? JSON.stringify(detail) : null, now());
}

// ---------------------------------------------------------------- 3. feedback 👍/👎 (painel interno)
export function darFeedback(cid, user, id, voto) {
  if (!user?.id) throw fail('SEM_LOGIN', 'Faça login.', 401);
  const v = voto === 'bom' || voto === 1 ? 1 : voto === 'ruim' || voto === -1 ? -1 : voto == null || voto === '' ? null : undefined;
  if (v === undefined) throw fail('VOTO_INVALIDO', 'Use 👍 (bom) ou 👎 (ruim).');
  const l = db.prepare("SELECT id, feedback FROM lion_assist_log WHERE id = ? AND company_id = ? AND user_id = ? AND channel = 'painel' AND kind = 'pergunta' AND status = 'ok'").get(Number(id), cid, user.id);
  if (!l) throw fail('NAO_ENCONTRADA', 'Resposta não encontrada (só dá para avaliar as suas respostas do Lion).', 404);
  db.prepare('UPDATE lion_assist_log SET feedback = ?, feedback_at = ? WHERE id = ?').run(v, v == null ? null : now(), l.id);
  audit(cid, { type: 'user', id: user.id }, 'lion.assistente.feedback', 'lion_assist', l.id, { de: l.feedback, para: v });
  return { ok: true, id: l.id, feedback: v };
}

// ---------------------------------------------------------------- 4. indicadores (BI)
const ymd = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) ? s : null;
const hojeCuiaba = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
const tsDe = (d) => Math.floor(Date.parse(`${d}T00:00:00-04:00`) / 1000);
const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);
export const podeIndicadores = (user) => !!user?.id && (user.role === 'admin' || can({ type: 'user', user }, 'relatorios.ver'));

export function indicadores(cid, user, { de, ate } = {}) {
  if (!podeIndicadores(user)) throw fail('SEM_PERMISSAO', 'Sem permissão: Relatórios (BI).', 403);
  const fim = ymd(ate) || hojeCuiaba();
  const ini = ymd(de) || `${fim.slice(0, 8)}01`;
  if (ini > fim) throw fail('PERIODO_INVALIDO', 'A data inicial é depois da final.');
  const a = tsDe(ini); const b = tsDe(fim) + 86400;
  if (b - a > 400 * 86400) throw fail('PERIODO_LONGO', 'Escolha um período de até 400 dias.');
  const P = { cid, a, b };
  const one = (sql) => db.prepare(sql).get(P);
  const all = (sql) => db.prepare(sql).all(P);
  const dia = "date(created_at - 14400, 'unixepoch')"; // dia de Cuiabá

  // cotações e conversão
  const cot = one("SELECT COUNT(*) AS cotacoes, COUNT(DISTINCT chat_id) AS conversas FROM lion_assist_log WHERE company_id = @cid AND kind = 'cotacao' AND created_at >= @a AND created_at < @b");
  const ped = one(`SELECT COUNT(*) AS pedidos, SUM(status IN ('aprovada','aguardando_pagamento','confirmada')) AS aprovados, SUM(status = 'confirmada') AS confirmados,
    SUM(status IN ('rejeitada','cancelada','expirada')) AS perdidos FROM reservation_requests WHERE company_id = @cid AND origin = 'lion' AND created_at >= @a AND created_at < @b`);
  const porDiaCot = all(`SELECT ${dia} AS d, COUNT(DISTINCT chat_id) AS n FROM lion_assist_log WHERE company_id = @cid AND kind = 'cotacao' AND created_at >= @a AND created_at < @b GROUP BY d`);
  const porDiaPed = all(`SELECT ${dia} AS d, COUNT(*) AS n FROM reservation_requests WHERE company_id = @cid AND origin = 'lion' AND created_at >= @a AND created_at < @b GROUP BY d`);
  const dias = [];
  for (let t = a; t < b && dias.length < 400; t += 86400) dias.push(new Date((t + 12 * 3600) * 1000 - 4 * 3600 * 1000).toISOString().slice(0, 10));
  const mapa = (l) => Object.fromEntries(l.map((x) => [x.d, x.n]));
  const mc = mapa(porDiaCot); const mp = mapa(porDiaPed);

  // encaminhamentos por setor
  const enc = all('SELECT sector, COUNT(*) AS n, SUM(summary IS NOT NULL AND summary != \'\') AS com_resumo, SUM(department_id IS NULL) AS fila_geral FROM lion_routings WHERE company_id = @cid AND created_at >= @a AND created_at < @b GROUP BY sector ORDER BY n DESC');
  // recusas (pedidos para o Lion executar operação de pessoa)
  const rec = all("SELECT COALESCE(module, 'geral') AS module, COUNT(*) AS n FROM lion_assist_log WHERE company_id = @cid AND kind = 'recusa' AND created_at >= @a AND created_at < @b GROUP BY module ORDER BY n DESC");
  // perguntas internas (painel)
  const perg = one(`SELECT COUNT(*) AS total, SUM(status = 'ok') AS respondidas, SUM(status = 'erro') AS erros, SUM(status = 'sem_ia') AS sem_ia,
    COUNT(DISTINCT user_id) AS pessoas, SUM(feedback = 1) AS bom, SUM(feedback = -1) AS ruim
    FROM lion_assist_log WHERE company_id = @cid AND channel = 'painel' AND kind = 'pergunta' AND created_at >= @a AND created_at < @b`);
  const pergMod = all("SELECT COALESCE(module, 'geral') AS module, COUNT(*) AS n, SUM(feedback = 1) AS bom, SUM(feedback = -1) AS ruim FROM lion_assist_log WHERE company_id = @cid AND channel = 'painel' AND kind = 'pergunta' AND created_at >= @a AND created_at < @b GROUP BY module ORDER BY n DESC LIMIT 10");
  // FAQ
  const faq = one("SELECT COUNT(*) AS respostas FROM lion_assist_log WHERE company_id = @cid AND kind = 'faq' AND created_at >= @a AND created_at < @b");
  const faqTop = db.prepare(`SELECT f.id, f.question, COUNT(l.id) AS n FROM lion_assist_log l JOIN lion_faq f ON f.company_id = l.company_id AND f.id = CAST(json_extract(l.detail, '$.faq_id') AS INTEGER)
    WHERE l.company_id = @cid AND l.kind = 'faq' AND l.created_at >= @a AND l.created_at < @b GROUP BY f.id ORDER BY n DESC LIMIT 5`).all(P);
  const faqStatus = Object.fromEntries(db.prepare('SELECT status, COUNT(*) AS n FROM lion_faq WHERE company_id = ? GROUP BY status').all(cid).map((x) => [x.status, x.n]));

  const n = (v) => Number(v) || 0;
  const avaliadas = n(perg.bom) + n(perg.ruim);
  return {
    periodo: { de: ini, ate: fim },
    cotacoes: {
      conversas_cotadas: n(cot.conversas), cotacoes_enviadas: n(cot.cotacoes), pedidos: n(ped.pedidos), aprovados: n(ped.aprovados), confirmados: n(ped.confirmados), perdidos: n(ped.perdidos),
      conversao_pedido_pct: pct(n(ped.pedidos), n(cot.conversas)), conversao_confirmado_pct: pct(n(ped.confirmados), n(ped.pedidos)),
      por_dia: { dias, conversas: dias.map((d) => mc[d] || 0), pedidos: dias.map((d) => mp[d] || 0) },
    },
    encaminhamentos: { total: enc.reduce((s, x) => s + x.n, 0), por_setor: enc.map((x) => ({ setor: x.sector, rotulo: SETORES[x.sector]?.rotulo || x.sector, n: x.n, com_resumo: n(x.com_resumo), fila_geral: n(x.fila_geral) })) },
    recusas: { total: rec.reduce((s, x) => s + x.n, 0), por_modulo: rec },
    perguntas: { total: n(perg.total), respondidas: n(perg.respondidas), erros: n(perg.erros), sem_ia: n(perg.sem_ia), pessoas: n(perg.pessoas), bom: n(perg.bom), ruim: n(perg.ruim), util_pct: pct(n(perg.bom), avaliadas), por_modulo: pergMod.map((x) => ({ ...x, bom: n(x.bom), ruim: n(x.ruim) })) },
    faq: { respostas: n(faq.respostas), mais_usadas: faqTop, ativas: faqStatus.ativa || 0, pendentes: faqStatus.pendente || 0, inativas: faqStatus.inativa || 0 },
  };
}

// ---------------------------------------------------------------- rotas (/api/lion/gestao)
export function gestaoRouter({ auth }) {
  const r = express.Router();
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = Number(err.status) || (err.code ? 400 : 500);
      if (status >= 500) console.error('Lion gestão:', err);
      res.status(status).json(status >= 500 && !err.code ? { error: 'Erro interno. Tente de novo.', code: 'ERRO_INTERNO' } : { error: err.message, code: err.code || null });
    }
  };
  // só pessoas logadas (o Lion não é usuário e não chama estas rotas)
  const pessoa = (req, res, next) => (req.user?.id ? next() : res.status(401).json({ error: 'Faça login.', code: 'SEM_LOGIN' }));
  const admin = (req, res, next) => (req.user.role === 'admin' ? next() : res.status(403).json({ error: 'Só o administrador escolhe o setor de cada assunto do Lion.', code: 'SEM_PERMISSAO' }));
  r.get('/permissoes', auth, pessoa, wrap((req) => ({ setores: req.user.role === 'admin', faq: podeFaq(req.user), faq_revisar: podeRevisarFaq(req.user), indicadores: podeIndicadores(req.user) })));
  r.get('/setores', auth, pessoa, admin, wrap((req) => listarSetores(cid(req))));
  r.put('/setores/:chave', auth, pessoa, admin, wrap((req) => salvarSetor(cid(req), req.user, req.params.chave, req.body?.department_id)));
  r.get('/faq', auth, pessoa, wrap((req) => ({ itens: listarFaq(cid(req), req.user, { status: req.query.status }) })));
  r.post('/faq', auth, pessoa, wrap((req) => criarFaq(cid(req), req.user, req.body || {})));
  r.put('/faq/:id', auth, pessoa, wrap((req) => editarFaq(cid(req), req.user, req.params.id, req.body || {})));
  r.post('/faq/:id/revisar', auth, pessoa, wrap((req) => revisarFaq(cid(req), req.user, req.params.id, req.body || {})));
  r.post('/faq/:id/desativar', auth, pessoa, wrap((req) => desativarFaq(cid(req), req.user, req.params.id)));
  r.get('/faq/:id/auditoria', auth, pessoa, wrap((req) => ({ itens: auditoriaFaq(cid(req), req.user, req.params.id) })));
  r.post('/feedback/:id', auth, pessoa, wrap((req) => darFeedback(cid(req), req.user, req.params.id, req.body?.voto ?? null)));
  r.get('/indicadores', auth, pessoa, wrap(async (req) => {
    const out = indicadores(cid(req), req.user, { de: req.query.de, ate: req.query.ate });
    const { MODULOS } = await import('./assistente.js'); // nomes dos módulos (import tardio: o agente do WhatsApp não carrega o painel)
    const nome = (x) => ({ ...x, modulo_nome: MODULOS[x.module]?.nome || x.module });
    out.recusas.por_modulo = out.recusas.por_modulo.map(nome); out.perguntas.por_modulo = out.perguntas.por_modulo.map(nome);
    return out;
  }));
  return r;
}
