import { db, getSetting } from './db.js';

// Relatórios de atendimento a partir da tabela de atendimentos (tickets)

const avg = (v) => (v == null ? null : Math.round(v));

export function report(days = 7) {
  const since = Math.floor(Date.now() / 1000) - Math.max(1, Math.min(365, Number(days) || 7)) * 86400;

  const totals = db.prepare(`SELECT
      SUM(opened_at >= @since) AS abertos,
      SUM(closed_at >= @since) AS finalizados,
      AVG(CASE WHEN opened_at >= @since AND first_response_at IS NOT NULL THEN first_response_at - opened_at END) AS primeira_resposta,
      AVG(CASE WHEN closed_at >= @since THEN rating END) AS nota,
      SUM(closed_at >= @since AND rating IS NOT NULL) AS avaliacoes
    FROM tickets`).get({ since });

  const porAtendente = db.prepare(`SELECT u.id, u.name,
      SUM(t.closed_at >= @since AND t.assigned_to = u.id) AS finalizados,
      AVG(CASE WHEN t.opened_at >= @since AND t.first_response_user = u.id THEN t.first_response_at - t.opened_at END) AS primeira_resposta,
      AVG(CASE WHEN t.closed_at >= @since AND t.assigned_to = u.id THEN t.rating END) AS nota,
      SUM(t.closed_at >= @since AND t.assigned_to = u.id AND t.rating IS NOT NULL) AS avaliacoes,
      AVG(CASE WHEN t.closed_at >= @since AND t.assigned_to = u.id THEN t.ai_score END) AS nota_ia
    FROM users u LEFT JOIN tickets t ON (t.assigned_to = u.id OR t.first_response_user = u.id)
    WHERE u.active = 1 GROUP BY u.id ORDER BY finalizados DESC, u.name`).all({ since });

  const porSetor = db.prepare(`SELECT COALESCE(d.name, 'Sem setor') AS name,
      COUNT(*) AS finalizados,
      AVG(CASE WHEN t.first_response_at IS NOT NULL THEN t.first_response_at - t.opened_at END) AS primeira_resposta,
      AVG(t.rating) AS nota
    FROM tickets t LEFT JOIN departments d ON d.id = t.department_id
    WHERE t.closed_at >= @since GROUP BY t.department_id ORDER BY finalizados DESC`).all({ since });

  const now = Math.floor(Date.now() / 1000);
  const minutes = Number(getSetting('wait_alert_minutes') || 10);
  const agora = db.prepare(`SELECT
      SUM(status = 'fila' AND bot_state IS NULL) AS na_fila,
      SUM(status = 'atendimento') AS em_atendimento,
      SUM(bot_state = 'awaiting') AS escolhendo_setor,
      SUM(waiting_since IS NOT NULL AND status != 'fechada' AND bot_state IS NULL AND waiting_since < @limit) AS esperando_demais,
      MIN(CASE WHEN status != 'fechada' AND bot_state IS NULL THEN waiting_since END) AS espera_mais_antiga
    FROM chats`).get({ limit: now - minutes * 60 });

  const notas = db.prepare(`SELECT rating, COUNT(*) AS n FROM tickets WHERE closed_at >= ? AND rating IS NOT NULL GROUP BY rating`).all(since);

  return {
    days: Number(days) || 7,
    wait_alert_minutes: minutes,
    totals: { ...totals, primeira_resposta: avg(totals.primeira_resposta), nota: totals.nota == null ? null : Math.round(totals.nota * 10) / 10 },
    porAtendente: porAtendente.map((r) => ({ ...r, primeira_resposta: avg(r.primeira_resposta), nota: r.nota == null ? null : Math.round(r.nota * 10) / 10, nota_ia: r.nota_ia == null ? null : Math.round(r.nota_ia * 10) / 10 })),
    porSetor: porSetor.map((r) => ({ ...r, primeira_resposta: avg(r.primeira_resposta), nota: r.nota == null ? null : Math.round(r.nota * 10) / 10 })),
    agora: { ...agora, espera_mais_antiga: agora.espera_mais_antiga ? now - agora.espera_mais_antiga : null },
    notas: Object.fromEntries(notas.map((n) => [n.rating, n.n])),
  };
}
