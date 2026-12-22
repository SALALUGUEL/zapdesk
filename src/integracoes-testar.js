// ---------------------------------------------------------------------------
// Central de integrações — botão "🔄 Testar conexão agora" (uma integração por vez).
//  Regras:
//   - Só pessoas com integracoes.gerenciar (administrador; permissão HUMAN_ONLY: o Lion nunca testa). A conferência
//     de permissão e da integração é feita em src/integracoes.js (testIntegration), que chama runTest() daqui.
//   - SOMENTE LEITURA, sem efeito colateral e sem custo: nada é enviado, criado, cobrado nem alterado.
//       WhatsApp (QR Code) ........ estado atual da conexão na memória do servidor (wa.getState()).
//       WhatsApp oficial .......... estado do canal (canalStatus(): última verificação guardada; não chama a Meta).
//       Dropbox (backup) .......... POST /2/users/get_current_account (só lê a conta) com o token já guardado.
//       E-mail SMTP global ........ transport.verify() (conecta e faz login, NÃO envia e-mail).
//       Caixas de e-mail .......... só o estado da última sincronização gravado no banco (não abre caixas alheias).
//       API do Claude ............. NÃO chama a API (cada chamada custa): só diz se a chave existe e o último
//                                   resultado registrado no log, se houver.
//       Asaas ..................... GET /v3/finance/balance ("Recuperar saldo da conta", só leitura, docs.asaas.com);
//                                   o saldo NÃO aparece na tela nem no log. Sem chave: "aguardando P-05".
//       Demais e futuras .......... botão desabilitado com o motivo (testInfo()).
//   - Cada teste tem prazo de 10 s, nunca lança erro para fora (vira ❌ com a mensagem), e cada integração só pode
//     ser testada 1 vez a cada 30 s por empresa (429 com o tempo que falta).
//   - O resultado vai para o log da integração (logIntegration, origem "teste") e para a auditoria — sem segredos
//     (a mensagem passa pela limpeza do log; tokens e chaves nunca entram nela).
// Documentação: docs/INTEGRACOES.md
// ---------------------------------------------------------------------------
import { db, getSetting } from './db.js';
import { companySetting } from './core/tenancy.js';
import { mailConfigured, verifyMail } from './core/mailer.js';
import { aiEnabled, apiKeyStatus } from './ai.js';
import { cleanLogMessage } from './core/integracoes-log.js';
import { call as asaasCall } from './pagamentos/asaas.js';

export const TIMEOUT_MS = 10000;
export const INTERVALO_S = 30;
const OFICIAL = ['meta', 'd360', 'telnyx'];
const DBX_ACCOUNT = 'https://api.dropboxapi.com/2/users/get_current_account';

// ---------------------------------------------------------------- dependências (os testes trocam por falsas)
const real = {
  fetch: (...a) => globalThis.fetch(...a),
  dropboxConnected: () => !!getSetting('dropbox_refresh_token'),
  dropboxToken: async () => (await import('./backup.js')).dropboxAccessToken(),
  smtpVerify: (ms) => verifyMail(ms),
  mailConfigured: () => mailConfigured(),
  aiEnabled: () => aiEnabled(),
  apiKeyOrigem: () => apiKeyStatus().origem, // 116
  now: () => Date.now(),
  timeoutMs: TIMEOUT_MS,
};
let deps = { ...real };
/** Testes: troca dependências (fetch, dropboxToken, smtpVerify…). Sem argumento, volta às reais. */
export function setTestDeps(over) { deps = over ? { ...real, ...over } : { ...real }; }
const ultimo = new Map(); // `${cid}:${key}` → ms do último teste
export function _resetLimites() { ultimo.clear(); }

// ---------------------------------------------------------------- testes por integração
const fmtTs = (ts) => (ts ? new Date(ts * 1000).toLocaleString('pt-BR', { timeZone: getSetting('timezone') || 'America/Cuiaba', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');

async function dropboxConta() {
  if (!deps.dropboxConnected()) return { ok: false, message: 'Dropbox não conectado (Ajustes › Backup): a cópia fica só no servidor.' };
  const token = await deps.dropboxToken();
  const r = await deps.fetch(DBX_ACCOUNT, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!r.ok) {
    const txt = await r.text().catch(() => '');
    if (r.status === 401) return { ok: false, message: 'O Dropbox recusou o acesso (401): conecte de novo em Ajustes › Backup.' };
    if (/missing_scope/.test(txt)) return { ok: false, message: 'O app do Dropbox está sem a permissão account_info.read (o backup pode continuar funcionando).' };
    return { ok: false, message: `O Dropbox respondeu com erro (HTTP ${r.status}).` };
  }
  const data = await r.json().catch(() => ({}));
  const tipo = data?.account_type?.['.tag'];
  return { ok: true, message: `Dropbox respondeu: acesso válido${tipo ? ` (conta ${tipo})` : ''}.` };
}

const TESTERS = {
  whatsapp: async (_cid, ctx) => {
    if (OFICIAL.includes(getSetting('wa_provider'))) return { ok: false, message: 'Desligada: o canal oficial do WhatsApp está em uso.' };
    const st = ctx.probe('whatsapp');
    if (!st) return { ok: false, message: 'Estado ao vivo indisponível nesta execução do servidor.' };
    const close = st.lastClose?.reason ? ` Última queda: ${st.lastClose.reason}.` : '';
    if (st.status === 'conectado') return { ok: true, message: 'Conectado.' };
    if (st.status === 'aguardando_qr') return { ok: false, message: 'Desconectado: aguardando a leitura do QR Code em Ajustes › WhatsApp.' };
    if (st.status === 'reconectando') return { ok: false, message: `Reconectando…${close}` };
    return { ok: false, message: `Estado: ${String(st.status || 'desconhecido')}.${close}` };
  },
  whatsapp_oficial: async (_cid, ctx) => {
    const prov = getSetting('wa_provider');
    if (!OFICIAL.includes(prov)) return { ok: false, message: 'Canal oficial não ligado — aguardando a conta do WhatsApp oficial (Meta).' };
    const cs = ctx.probe('canal_oficial');
    if (!cs) return { ok: false, message: `Provedor "${prov}" ligado; estado ao vivo indisponível nesta execução.` };
    const ok = cs.estado === 'conectado' || cs.estado === 'coexistence_ativo';
    return { ok, message: `${cs.rotulo || cs.estado} (provedor ${prov}; última verificação guardada, sem nova chamada à Meta).` };
  },
  claude_api: async (cid) => {
    if (!deps.aiEnabled()) return { ok: false, message: 'Sem chave da API do Claude configurada (Ajustes › IA e geral).' };
    const origem = ({ cofre: 'guardada no cofre cifrado', antigo: 'no local antigo (ainda não levada ao cofre)', servidor: 'do servidor (variável de ambiente)' })[deps.apiKeyOrigem?.()] || 'do servidor (variável de ambiente)'; // 116
    let last = null;
    try { last = db.prepare("SELECT ok, message, at FROM integration_logs WHERE company_id = ? AND integration_key = 'claude_api' AND COALESCE(actor, '') <> 'teste' ORDER BY at DESC, id DESC LIMIT 1").get(cid); } catch { last = null; }
    const ult = last ? ` Última chamada registrada em ${fmtTs(last.at)}: ${last.ok ? 'sucesso' : 'erro'} — ${last.message}` : ' Nenhuma chamada registrada no log ainda.';
    return { ok: last ? !!last.ok : true, message: `Chave ${origem}. A API não foi chamada (cada chamada custa).${ult}` };
  },
  dropbox_backup: () => dropboxConta(),
  dropbox_diagnostico: () => dropboxConta(),
  email_smtp: async () => {
    if (!deps.mailConfigured()) return { ok: false, message: 'Não configurado — aguardando a senha do e-mail de saída (SMTP).' };
    await deps.smtpVerify(TIMEOUT_MS);
    return { ok: true, message: 'O servidor SMTP aceitou a conexão e o login (nenhum e-mail foi enviado).' };
  },
  email_contas: async (cid) => {
    let r = null;
    try {
      r = db.prepare("SELECT COUNT(*) total, SUM(sync_state = 'erro') erros, SUM(sync_state = 'ok') oks, MAX(last_ok_at) ultimo FROM email_accounts WHERE company_id = ? AND active = 1").get(cid);
    } catch { r = null; }
    if (!r?.total) return { ok: false, message: 'Nenhuma caixa de e-mail ligada.' };
    const erros = r.erros || 0;
    return { ok: !erros, message: `${r.total} caixa(s): ${r.oks || 0} sincronizada(s) sem erro${erros ? `, ${erros} com erro na última sincronização` : ''}. Última sincronização boa: ${fmtTs(r.ultimo)}. (Só o estado gravado; nenhuma caixa foi aberta.)` };
  },
  gateway_pagamento: async (cid, ctx) => {
    const apiKey = ctx.readKey(cid, 'gateway_pagamento', 'api_key');
    if (!apiKey) return { ok: false, message: 'Sem chave de API do Asaas — aguardando o dono colar a chave.' };
    const ambiente = companySetting(cid, 'pagamentos_ambiente', 'sandbox') === 'producao' ? 'producao' : 'sandbox';
    await asaasCall({ apiKey, ambiente, fetch: deps.fetch, userAgent: 'SAL-Plataforma' }, 'GET', '/finance/balance');
    return { ok: true, message: `O Asaas aceitou a chave (ambiente ${ambiente === 'producao' ? 'PRODUÇÃO' : 'SANDBOX'}; consulta só de leitura).` };
  },
};

/** O botão aparece habilitado? { available, reason } — reason explica quando não. */
export function testInfo(cid, e) {
  if (e.future) return { available: false, reason: `Integração ainda não desenvolvida — ${e.pending ? `aguardando ${e.pending}` : 'aguardando decisão do dono'}. Não há conexão para testar.` };
  if (e.scope === 'instalacao' && Number(cid) !== 1) return { available: false, reason: 'Integração da instalação principal (empresa 1).' };
  if (!TESTERS[e.key]) {
    if (e.key === 'dropbox_pastas') return { available: false, reason: 'Use o teste do "Dropbox: backup"; as pastas da empresa são conferidas ao abrir uma pasta em Solicitações.' };
    return { available: false, reason: 'Não há conexão externa para testar: o estado mostrado já vem do próprio sistema.' };
  }
  return { available: true, reason: null };
}

/** Quanto falta (s) para poder testar de novo; 0 = pode. */
export function esperaRestante(cid, key) {
  const t = ultimo.get(`${cid}:${key}`);
  if (!t) return 0;
  const falta = Math.ceil((t + INTERVALO_S * 1000 - deps.now()) / 1000);
  return falta > 0 ? falta : 0;
}

/**
 * Roda o teste (já autorizado por quem chama). Nunca lança erro do teste em si: devolve { ok, ms, message }.
 * ctx = { probe(name), readKey(cid, key, field) }. Lança só se não puder testar (indisponível ou limite de 30 s).
 */
export async function runTest(cid, e, ctx) {
  const info = testInfo(cid, e);
  if (!info.available) throw Object.assign(new Error(info.reason), { code: 'TESTE_INDISPONIVEL', status: 409 });
  const falta = esperaRestante(cid, e.key);
  if (falta) throw Object.assign(new Error(`Aguarde ${falta} s para testar esta integração de novo (1 teste a cada ${INTERVALO_S} s).`), { code: 'TESTE_LIMITE', status: 429 });
  ultimo.set(`${cid}:${e.key}`, deps.now());
  const t0 = deps.now();
  let timer;
  let r;
  try {
    r = await Promise.race([
      Promise.resolve().then(() => TESTERS[e.key](cid, ctx)),
      new Promise((resolve) => { timer = setTimeout(() => resolve({ ok: false, message: `Sem resposta em ${Math.round(deps.timeoutMs / 1000)} s (tempo esgotado).` }), deps.timeoutMs); }),
    ]);
  } catch (err) {
    const m = String(err?.name === 'TimeoutError' ? `Sem resposta em ${TIMEOUT_MS / 1000} s (tempo esgotado).` : err?.message || err);
    r = { ok: false, message: m };
  } finally {
    clearTimeout(timer);
  }
  const ms = Math.max(0, deps.now() - t0);
  return { key: e.key, ok: !!r?.ok, ms, message: cleanLogMessage(r?.message || (r?.ok ? 'ok' : 'erro')), at: Math.floor(Date.now() / 1000) };
}
