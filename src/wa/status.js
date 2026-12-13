import { db, getSetting } from '../db.js';
import { cred } from '../core/segredos.js';
import * as cloud from './cloud.js';
import * as telnyx from './telnyx.js';

// Estado do canal oficial do WhatsApp (somente leitura). Nada aqui liga, desliga ou troca o provedor.
// Regra: nunca declarar um estado que os fatos não sustentam. "Coexistence ativo" só aparece depois de
// o webhook ter recebido de fato um evento próprio da Coexistence (eco do app, contatos ou histórico).

export const ESTADOS = {
  nao_conectado: 'Não conectado',
  aguardando_configuracao: 'Aguardando configuração',
  aguardando_autorizacao_meta: 'Aguardando autorização Meta',
  conectado: 'Conectado',
  coexistence_ativo: 'Coexistence ativo',
  erro_autenticacao: 'Erro de autenticação',
  webhook_indisponivel: 'Webhook indisponível',
  token_expirado: 'Token expirado',
  sincronizacao_pendente: 'Sincronização pendente',
};

/** Perfil que o painel acompanha: o ligado em wa_provider; senão o que tem mais credenciais cadastradas (empate: Telnyx). */
export function perfilAlvo() {
  const p = getSetting('wa_provider');
  if (p === 'meta' || p === 'd360' || p === 'telnyx') return p;
  const feitas = { telnyx: telnyx.REQUIRED_ENV.filter((k) => cred(k)).length, d360: cloud.REQUIRED_ENV.d360.filter((k) => cred(k)).length, meta: cloud.REQUIRED_ENV.meta.filter((k) => cred(k)).length };
  return ['telnyx', 'd360', 'meta'].reduce((a, b) => (feitas[b] > feitas[a] ? b : a));
}

const num = (k) => Number(getSetting(k)) || 0;

export function contadores24h() {
  const since = Math.floor(Date.now() / 1000) - 86400;
  const rows = db.prepare('SELECT kind, COUNT(*) n FROM wa_webhook_events WHERE received_at >= ? GROUP BY kind').all(since);
  return Object.fromEntries(rows.map((r) => [r.kind, r.n]));
}

/**
 * @param {object} [verificacao] resultado de cloud.check() (opcional). Sem ele, usa o último que o start() guardou.
 */
export function canalStatus(verificacao) {
  const provider = getSetting('wa_provider');
  const id = perfilAlvo();
  const ativo = provider === 'meta' || provider === 'd360' || provider === 'telnyx';
  const mod = id === 'telnyx' ? telnyx : cloud;
  const faltando = id === 'telnyx' ? telnyx.missingConfig() : cloud.missingConfig(id);
  const last = verificacao || mod.getState().check || null;
  const webhookEm = num('wa_webhook_last_at');
  const coexEm = num('wa_coexistence_seen_at');
  const hist = getSetting('wa_history_status') || '';
  const url = last?.webhookUrl || mod.getState().webhookUrl || null;
  const esperada = cred('PUBLIC_URL') ? `${cred('PUBLIC_URL').replace(/\/+$/, '')}/webhooks/whatsapp` : null;

  let estado;
  if (!ativo && faltando.length === 0 && !last) estado = 'nao_conectado';
  else if (faltando.length) estado = 'aguardando_configuracao';
  else if (!last) estado = ativo ? 'aguardando_autorizacao_meta' : 'nao_conectado';
  else if (!last.ok) {
    if (last.kind === 'autenticacao') estado = last.expired ? 'token_expirado' : 'erro_autenticacao';
    else if (last.kind === 'configuracao') estado = 'aguardando_configuracao';
    else estado = 'erro_autenticacao';
  } else if (id === 'telnyx' && ['offboarded', 'disconnected', 'sync_deadline_expired'].includes(last.coexistence)) estado = 'nao_conectado';
  else if (id === 'telnyx' && ['pending_onboarding', 'sync_pending', 'syncing', 'sync_complete'].includes(last.coexistence)) estado = 'sincronizacao_pendente';
  else if (id === 'd360' && esperada && url && url !== esperada) estado = 'webhook_indisponivel';
  else if (!ativo) estado = 'aguardando_autorizacao_meta'; // credenciais válidas, mas o canal ainda não foi ligado
  else if (!webhookEm) estado = 'webhook_indisponivel'; // ligado e nenhum evento recebido
  else if (hist === 'em_andamento') estado = 'sincronizacao_pendente';
  else if (coexEm || (id === 'telnyx' && last.coexistence === 'active')) estado = 'coexistence_ativo';
  else estado = 'conectado';

  return {
    estado, rotulo: ESTADOS[estado], provedor: id, canal_ligado: ativo,
    faltando, webhook_url: url, webhook_url_esperada: esperada,
    ultimo_webhook: webhookEm || null, coexistence_visto: coexEm || null,
    historico: hist || null, historico_progresso: getSetting('wa_history_progress') || null,
    verificacao: last ? { ok: last.ok, tipo: last.kind || null, status: last.status || null, detalhe: last.detail || null, numero: last.name || null, qualidade: last.quality || null, limite: last.tier || null } : null,
    eventos_24h: contadores24h(),
    capacidades: mod.capabilities(),
    coexistence_provedor: last?.coexistence ?? null, coexistence_evento: getSetting('wa_coexistence_state') || null,
  };
}
