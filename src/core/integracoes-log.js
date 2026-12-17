// ---------------------------------------------------------------------------
// Log de eventos das integrações (Missão M23 — Central de integrações).
// Função única e LEVE (só depende do banco) para qualquer módulo registrar o resultado de uma integração:
//   logIntegration(companyId, 'dropbox_backup', true, 'Backup do banco enviado')
// Regras:
//  - NUNCA derruba quem chamou: qualquer erro aqui (tabela ainda não criada, banco ocupado…) é engolido.
//  - Mensagem curta (até 300 caracteres) e sem segredos: sequências longas que parecem token/chave são mascaradas.
//  - Evita repetição: se o último evento da mesma integração tiver o mesmo resultado e a mesma mensagem há menos
//    de `dedupe` segundos (padrão 60), não grava de novo (ex.: reconexões em sequência).
//  - Só acrescenta linhas (nada é apagado). A tabela é criada pela migração 060_integracoes (src/integracoes.js).
// ---------------------------------------------------------------------------
import { db } from '../db.js';

const now = () => Math.floor(Date.now() / 1000);

/** Mensagem curta e sem nada que pareça segredo (sequências de 24+ letras/números viram "…"). */
export function cleanLogMessage(msg) {
  return String(msg ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/(bearer|token|key|senha|password|secret)\s*[:=]\s*\S+/gi, '$1=…')
    .replace(/[A-Za-z0-9_\-+/=.]{24,}/g, '…')
    .trim()
    .slice(0, 300);
}

/**
 * Registra o resultado de uma integração. Devolve true se gravou, false se pulou (repetido ou erro).
 * @param {number} companyId empresa (as integrações da instalação — WhatsApp, Dropbox… — usam a empresa 1)
 * @param {string} key chave da integração (ver CATALOG em src/integracoes.js)
 * @param {boolean} ok sucesso (true) ou erro (false)
 * @param {string} msg mensagem curta, sem dados pessoais nem segredos
 * @param {{dedupe?: number, actor?: string}} [opts]
 */
export function logIntegration(companyId, key, ok, msg, opts = {}) {
  try {
    const cid = Number(companyId) || 1;
    const k = String(key || '').trim().slice(0, 60);
    if (!k) return false;
    const message = cleanLogMessage(msg) || (ok ? 'ok' : 'erro');
    const t = now();
    const dedupe = Number.isFinite(opts.dedupe) ? opts.dedupe : 60;
    if (dedupe > 0) {
      const last = db.prepare('SELECT ok, message, at FROM integration_logs WHERE company_id = ? AND integration_key = ? ORDER BY at DESC, id DESC LIMIT 1').get(cid, k);
      if (last && last.ok === (ok ? 1 : 0) && last.message === message && t - last.at < dedupe) return false;
    }
    db.prepare('INSERT INTO integration_logs (company_id, integration_key, ok, message, actor, at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(cid, k, ok ? 1 : 0, message, String(opts.actor || 'sistema').slice(0, 40), t);
    return true;
  } catch {
    return false; // o log nunca pode quebrar o fluxo de quem chamou
  }
}
