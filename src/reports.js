import { db, getSetting } from './db.js';

// Relatórios de atendimento a partir da tabela de atendimentos (tickets)

const avg = (v) => (v == null ? null : Math.round(v));
/** 215: quantos atendimentos a lista da tela recebe (o total do período vai em `lista_total`). */
export const LISTA_MAX = 2000;

/**
 * Filtros: { from, to } em segundos (unix); user = id do atendente; dept = id do setor (0 = sem setor).
 * Aceita também o formato antigo report(dias).
 */
export function report(opts = 7) {
  const o = typeof opts === 'object' && opts ? opts : { days: opts };
  const nowS = Math.floor(Date.now() / 1000);
  const days = Math.max(1, Math.min(365, Number(o.days) || 7));
  const from = Number(o.from) || nowS - days * 86400;
  const to = Number(o.to) || nowS;
  const user = o.user ? Number(o.user) : null;
  const dept = o.dept === '' || o.dept == null ? null : Number(o.dept);
  const p = { from, to, user, dept };
  // filtro de atendente e setor aplicado aos atendimentos
  const F = `(@user IS NULL OR t.assigned_to = @user OR t.first_response_user = @user)
    AND (@dept IS NULL OR (@dept = 0 AND t.department_id IS NULL) OR t.department_id = @dept)`;
  const inClosed = 't.closed_at BETWEEN @from AND @to';
  const inOpened = 't.opened_at BETWEEN @from AND @to';

  const totals = db.prepare(`SELECT
      SUM(${inOpened}) AS abertos,
      SUM(${inClosed}) AS finalizados,
      AVG(CASE WHEN ${inOpened} AND t.first_response_at IS NOT NULL THEN t.first_response_at - t.opened_at END) AS primeira_resposta,
      AVG(CASE WHEN ${inClosed} THEN t.closed_at - t.opened_at END) AS duracao,
      AVG(CASE WHEN ${inClosed} THEN t.rating END) AS nota,
      SUM(${inClosed} AND t.rating IS NOT NULL) AS avaliacoes
    FROM tickets t WHERE ${F}`).get(p);

  const porAtendente = db.prepare(`SELECT u.id, u.name,
      SUM(${inClosed} AND t.assigned_to = u.id) AS finalizados,
      AVG(CASE WHEN ${inOpened} AND t.first_response_user = u.id THEN t.first_response_at - t.opened_at END) AS primeira_resposta,
      AVG(CASE WHEN ${inClosed} AND t.assigned_to = u.id THEN t.closed_at - t.opened_at END) AS duracao,
      AVG(CASE WHEN ${inClosed} AND t.assigned_to = u.id THEN t.rating END) AS nota,
      SUM(${inClosed} AND t.assigned_to = u.id AND t.rating IS NOT NULL) AS avaliacoes,
      AVG(CASE WHEN ${inClosed} AND t.assigned_to = u.id THEN t.ai_score END) AS nota_ia
    FROM users u LEFT JOIN tickets t ON (t.assigned_to = u.id OR t.first_response_user = u.id)
      AND (@dept IS NULL OR (@dept = 0 AND t.department_id IS NULL) OR t.department_id = @dept)
    WHERE u.active = 1 AND (@user IS NULL OR u.id = @user) GROUP BY u.id ORDER BY finalizados DESC, u.name`).all(p);

  const porSetor = db.prepare(`SELECT COALESCE(d.name, 'Sem setor') AS name,
      COUNT(*) AS finalizados,
      AVG(CASE WHEN t.first_response_at IS NOT NULL THEN t.first_response_at - t.opened_at END) AS primeira_resposta,
      AVG(t.closed_at - t.opened_at) AS duracao,
      AVG(t.rating) AS nota
    FROM tickets t LEFT JOIN departments d ON d.id = t.department_id
    WHERE ${inClosed} AND ${F} GROUP BY t.department_id ORDER BY finalizados DESC`).all(p);

  // 215 (P-212c): a tela recebe até 2.000 atendimentos e fica sabendo quantos o período tem (lista_total/lista_cortada).
  // A procura (`q`: cliente, telefone, atendente ou setor) é feita AQUI, sobre todos os atendimentos do período — antes a
  // tela procurava só dentro dos 2.000 que tinha recebido. `listaLimite: 0` entrega todos (planilha).
  const listaLimite = o.listaLimite === 0 ? Infinity : LISTA_MAX;
  const busca = String(o.q ?? '').trim().toLowerCase();
  const lista = []; let listaTotal = 0;
  for (const t of db.prepare(`SELECT t.id, t.opened_at, t.closed_at, t.first_response_at, t.rating,
      c.name AS cliente, c.phone, d.name AS setor, u.name AS atendente
    FROM tickets t JOIN chats c ON c.id = t.chat_id
    LEFT JOIN departments d ON d.id = t.department_id LEFT JOIN users u ON u.id = t.assigned_to
    WHERE (${inOpened} OR ${inClosed}) AND ${F}
    ORDER BY t.opened_at DESC`).iterate(p)) {
    if (busca && !`${t.cliente} ${t.phone} ${t.atendente} ${t.setor}`.toLowerCase().includes(busca)) continue; // mesma regra que a tela usava
    listaTotal += 1;
    if (lista.length < listaLimite) lista.push(t);
  }

  const now = Math.floor(Date.now() / 1000);
  const minutes = Number(getSetting('wait_alert_minutes') || 10);
  const agora = db.prepare(`SELECT
      SUM(status = 'fila' AND bot_state IS NULL) AS na_fila,
      SUM(status = 'atendimento') AS em_atendimento,
      SUM(bot_state = 'awaiting' AND status != 'fechada') AS escolhendo_setor,
      SUM(waiting_since IS NOT NULL AND status != 'fechada' AND bot_state IS NULL AND waiting_since < @limit) AS esperando_demais,
      MIN(CASE WHEN status != 'fechada' AND bot_state IS NULL THEN waiting_since END) AS espera_mais_antiga
    FROM chats`).get({ limit: now - minutes * 60 });

  const notas = db.prepare(`SELECT t.rating, COUNT(*) AS n FROM tickets t WHERE ${inClosed} AND t.rating IS NOT NULL AND ${F} GROUP BY t.rating`).all(p);

  const r1 = (v) => (v == null ? null : Math.round(v * 10) / 10);
  return {
    from, to, user, dept,
    lista: lista.map((r) => ({ ...r, primeira_resposta: r.first_response_at ? r.first_response_at - r.opened_at : null, duracao: r.closed_at ? r.closed_at - r.opened_at : null })),
    lista_total: listaTotal, lista_limite: LISTA_MAX, lista_cortada: listaTotal > lista.length,
    wait_alert_minutes: minutes,
    totals: { ...totals, primeira_resposta: avg(totals.primeira_resposta), duracao: avg(totals.duracao), nota: r1(totals.nota) },
    porAtendente: porAtendente.map((r) => ({ ...r, primeira_resposta: avg(r.primeira_resposta), duracao: avg(r.duracao), nota: r1(r.nota), nota_ia: r1(r.nota_ia) })),
    porSetor: porSetor.map((r) => ({ ...r, primeira_resposta: avg(r.primeira_resposta), duracao: avg(r.duracao), nota: r1(r.nota) })),
    agora: { ...agora, espera_mais_antiga: agora.espera_mais_antiga ? now - agora.espera_mais_antiga : null },
    notas: Object.fromEntries(notas.map((n) => [n.rating, n.n])),
  };
}
