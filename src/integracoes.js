// ---------------------------------------------------------------------------
// Central de integrações (Missão M23).
//  Uma tela só com o STATUS, as CREDENCIAIS (cofre) e os LOGS de todas as integrações do sistema.
//
//  STATUS: cada integração do catálogo (CATALOG, abaixo) tem um "detector" que descobre a situação SÓ com o que o
//    sistema já sabe (ajustes gravados, último backup, tabelas de importação, estado do WhatsApp informado pelo
//    servidor). Nenhuma chamada externa nova é feita para isso, e nada é simulado: integração que ainda não existe
//    (M24) aparece como "bloqueada — aguardando P-xx" até a pendência ser resolvida e o código ser escrito.
//    Situações: ativa | inativa | pendente (falta configurar algo aqui) | bloqueada (depende de algo de fora: P-xx).
//    A última situação vista fica em `integrations` (por empresa), com a observação que o administrador escrever.
//  COFRE (integration_credentials): credenciais por empresa, cifradas com AES-256-GCM (chave dos documentos,
//    src/crm/documents.js), amarradas à empresa/integração/campo. A API NUNCA devolve o valor: só "configurada em
//    DD/MM por Fulano", a versão e, no máximo, os 4 últimos caracteres (e só quando o valor tem 12+ caracteres).
//    Gravar/rotacionar/revogar é operação humana (permissão integracoes.gerenciar, HUMAN_ONLY) e vai para o audit().
//    Revogar não apaga a linha: limpa o valor cifrado e guarda quem/quando. O valor em claro só sai por
//    readCredential() para módulos do servidor (ator "system"); o Lion e qualquer outro ator são recusados.
//  TESTAR CONEXÃO AGORA: POST /:key/testar, só leitura (src/integracoes-testar.js).
//  LOGS (integration_logs): sucesso/erro, mensagem curta e data. Qualquer módulo registra com
//    logIntegration(companyId, chave, ok, mensagem) (src/core/integracoes-log.js, reexportado aqui).
//  As integrações da INSTALAÇÃO (WhatsApp, Dropbox, API do Claude, e-mail…) usam ajustes globais e pertencem à
//    empresa 1; para as demais empresas aparecem como inativas ("da instalação principal").
// Documentação: docs/INTEGRACOES.md
// ---------------------------------------------------------------------------
import express from 'express';
import { db, getSetting } from './db.js';
import { migration } from './core/migrate.js';
import { audit, companyOf, companySetting } from './core/tenancy.js';
import { ValidationError } from './core/validate.js';
import { PermissionError, can } from './core/permissions.js';
import { encrypt, decrypt } from './crm/documents.js';
import { mailConfigured, mailSettings, passStatus, legacyPass } from './core/mailer.js';
import { aiEnabled, apiKeyStatus, legacyApiKey } from './ai.js';
import { NOMES as WA_CRED_NOMES, SEGREDOS as WA_SEGREDOS, credStatus, legacyCred, listarCreds } from './core/segredos.js';
import { copyLegacyToVault } from './core/cofre-instalacao.js';
import { logIntegration } from './core/integracoes-log.js';
import { runTest, testInfo } from './integracoes-testar.js';
import { dominioDeEmail } from './core/dados-empresa-214.js'; // 214 (P-211c)

export { logIntegration };

migration('060_integracoes', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS integrations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    key TEXT NOT NULL,                          -- chave do catálogo (whatsapp, dropbox_backup, clicksign…)
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    situation TEXT NOT NULL DEFAULT 'inativa',  -- ativa | inativa | pendente | bloqueada (última vista)
    pending_ref TEXT,                           -- pendência associada (P-05…P-12), se houver
    notes TEXT,                                 -- observação livre do administrador
    situation_at INTEGER,                       -- quando a situação mudou pela última vez
    notes_by INTEGER, notes_at INTEGER,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    UNIQUE (company_id, key)
  );
  CREATE TABLE IF NOT EXISTS integration_credentials (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    integration_key TEXT NOT NULL,
    field TEXT NOT NULL,                        -- campo da credencial (api_key, access_token…)
    value_enc TEXT,                             -- valor cifrado (AES-256-GCM, base64); NULL depois de revogada
    last4 TEXT,                                 -- 4 últimos caracteres (só se o valor tiver 12+); nunca mais que isso
    version INTEGER NOT NULL DEFAULT 0,         -- quantas vezes foi gravada/rotacionada
    set_by INTEGER, set_at INTEGER,
    revoked_by INTEGER, revoked_at INTEGER,
    created_at INTEGER NOT NULL,
    UNIQUE (company_id, integration_key, field)
  );
  CREATE TABLE IF NOT EXISTS integration_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    integration_key TEXT NOT NULL,
    ok INTEGER NOT NULL,                        -- 1 sucesso | 0 erro
    message TEXT NOT NULL,                      -- curta, sem segredos nem dados pessoais
    actor TEXT,                                 -- sistema | pessoa | verificacao
    at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_intlog_key ON integration_logs(company_id, integration_key, at);
  CREATE INDEX IF NOT EXISTS idx_intlog_at ON integration_logs(company_id, at);`);
});
// 116: leva para este cofre o valor ATUAL das credenciais antigas (chave do Claude, senha do SMTP, segredos do canal
// oficial). Não apaga o lugar antigo (fallback de leitura), não lança e nunca registra o valor (src/core/cofre-instalacao.js).
migration('116_cofre_integracoes_antigas', () => {
  copyLegacyToVault([
    ['claude_api', 'api_key', legacyApiKey],
    ['email_smtp', 'password', legacyPass],
    ...WA_SEGREDOS.map((n) => ['whatsapp_oficial', n, () => legacyCred(n)]),
  ]);
});

// ========================================================================== CONSTANTES
export const SITUATIONS = { ativa: 'Ativa', inativa: 'Inativa', pendente: 'Pendente (falta configurar)', bloqueada: 'Bloqueada' };
export const CATEGORIES = {
  mensageria: 'Mensagens (WhatsApp)', ia: 'Inteligência artificial', armazenamento: 'Armazenamento e backup', email: 'E-mail',
  site: 'Site e portal', acesso: 'Acesso externo', notificacoes: 'Notificações', importacao: 'Importações de arquivos',
  pagamentos: 'Pagamentos', frota: 'Frota e trânsito', documentos: 'Documentos e assinatura', fiscal: 'Fiscal', reservas: 'Reservas',
  governo: 'Governo e licitações', // 106 (PNCP)
};
export const SCOPES = { instalacao: 'Da instalação (vale para o sistema todo)', empresa: 'Da empresa' };
/** Pendências do dono (sal/PENDENCIAS.md) que travam integrações. Texto curto para a tela. */
export const PENDENCIAS = {
  'P-05': 'falta a chave de API do Asaas (gateway escolhido; o dono abre a conta e cola a chave aqui)',
  'P-06': 'fornecedor da API de rastreamento e acesso à documentação/credencial',
  'P-07': 'conta e token de API da Clicksign (sandbox primeiro)',
  'P-09': 'WhatsApp API oficial (Meta): conta empresarial verificada e número',
  'P-10': 'e-mail (SMTP da Locaweb): o dono digita a senha na tela, nunca no chat',
  'P-11': 'certificado digital e prefeitura para NFS-e; regime tributário de cada CNPJ',
  'P-12': 'convênio ou credencial SENATRAN/DETRAN para consulta de multas',
};
const OFICIAL = ['meta', 'd360', 'telnyx'];
const now = () => Math.floor(Date.now() / 1000);
const DAY = 86400;
const has = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
const fail = (code, msg, status = 400) => Object.assign(new ValidationError(code, msg), { status });
const notFound = (msg) => fail('NAO_ENCONTRADO', msg, 404);
const json = (v) => { try { return JSON.parse(v || 'null'); } catch { return null; } };
const tz = () => getSetting('timezone') || 'America/Cuiaba';
/** Data e hora curtas (DD/MM/AAAA HH:MM) no fuso da empresa. */
export function brDateTime(ts) {
  if (!ts) return '—';
  return new Intl.DateTimeFormat('pt-BR', { timeZone: tz(), day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(ts * 1000));
}
const brDate = (ts) => (ts ? brDateTime(ts).slice(0, 10) : '—');
const isoTs = (s) => { const t = Date.parse(s || ''); return Number.isFinite(t) ? Math.floor(t / 1000) : null; };
const maxTs = (...v) => { const x = v.filter((n) => Number.isFinite(n) && n > 0); return x.length ? Math.max(...x) : null; };
/** Uma consulta de número que nunca derruba a tela (tabela ainda não criada → null). */
const scalar = (sql, ...args) => { try { return db.prepare(sql).pluck().get(...args) ?? null; } catch { return null; } };
const userName = (id) => (id ? db.prepare('SELECT name FROM users WHERE id = ?').get(id)?.name || null : null);

// ========================================================================== ESTADO AO VIVO (informado pelo servidor)
// O estado da conexão do WhatsApp só existe na memória do processo do servidor. Para não criar importação circular,
// src/server.js informa as funções de leitura com setProbe(). Sem elas (testes, scripts), a tela diz que o estado ao
// vivo não está disponível — nunca inventa "conectado".
const probes = {};
/** Registra uma leitura ao vivo: 'whatsapp' → wa.getState(); 'canal_oficial' → canalStatus(). */
export function setProbe(name, fn) { probes[name] = typeof fn === 'function' ? fn : null; }
const probe = (name) => { try { return probes[name] ? probes[name]() : null; } catch { return null; } };

// ========================================================================== CATÁLOGO
const pendText = (p) => `aguardando: ${PENDENCIAS[p] || 'decisão do dono'}`; // 195: sem o código interno da pendência (P-xx) na tela
const blocked = (pending, extra = '') => ({ situation: 'bloqueada', detail: `Bloqueada — ${pending ? pendText(pending) : 'aguardando decisão do dono'}. Nada é enviado nem simulado.${extra ? ` ${extra}` : ''}` });
const credCount = (cid, key) => scalar('SELECT COUNT(*) FROM integration_credentials WHERE company_id = ? AND integration_key = ? AND value_enc IS NOT NULL', cid, key) || 0;
/** 116: de onde vem uma credencial antiga (sem o valor). */
export const ORIGEM = { cofre: 'guardada no cofre cifrado', antigo: 'no local antigo (ainda não levada ao cofre)', servidor: 'do servidor (variável de ambiente)' };
const credNote = (cid, key) => (credCount(cid, key) ? 'Já há credencial guardada no cofre: ela só será usada quando a integração for desenvolvida (M24).' : '');

/**
 * Catálogo de TODAS as integrações. Cada uma: key, name, category, scope, pending (P-xx), future (M24, ainda não
 * existe), where (onde se configura hoje), fields (campos que o cofre aceita) e detect(cid) → { situation, detail,
 * last_at, warning }. Só existem aqui integrações que estão no código (ou as da M24, marcadas future).
 */
export const CATALOG = [
  // ---------------------------------------------------------------- já existem
  {
    key: 'whatsapp', name: 'WhatsApp (conexão atual por QR Code)', category: 'mensageria', scope: 'instalacao', where: 'Ajustes › WhatsApp',
    detect() {
      const last_at = scalar("SELECT MAX(last_at) FROM chats WHERE id NOT LIKE '%@web'");
      if (OFICIAL.includes(getSetting('wa_provider'))) return { situation: 'inativa', detail: 'Desligada: o canal oficial do WhatsApp está em uso (Ajustes › Canal oficial).', last_at };
      const st = probe('whatsapp');
      if (!st) return { situation: 'inativa', detail: 'Estado ao vivo indisponível nesta execução (o servidor informa quando está rodando). Veja os logs.', last_at };
      const close = st.lastClose?.reason ? ` Última queda: ${st.lastClose.reason}.` : '';
      if (st.status === 'conectado') return { situation: 'ativa', detail: 'Conectado.', last_at };
      if (st.status === 'aguardando_qr') return { situation: 'pendente', detail: 'Aguardando a leitura do QR Code em Ajustes › WhatsApp.', last_at, warning: 'WhatsApp desconectado' };
      if (st.status === 'reconectando') return { situation: 'pendente', detail: `Reconectando…${close}`, last_at, warning: 'WhatsApp reconectando' };
      if (st.status === 'desconectado') return { situation: 'pendente', detail: `Desconectado: leia o QR Code de novo em Ajustes › WhatsApp.${close}`, last_at, warning: 'WhatsApp desconectado' };
      return { situation: 'pendente', detail: `Estado: ${String(st.status || 'desconhecido')}.${close}`, last_at };
    },
  },
  {
    key: 'whatsapp_oficial', name: 'WhatsApp oficial (Meta Cloud API, 360dialog ou Telnyx)', category: 'mensageria', scope: 'instalacao', pending: 'P-09', where: 'Ajustes › Canal oficial',
    fields: WA_SEGREDOS.map((n) => ({ field: n, label: n, readonly: true, status: () => credStatus(n) })), // 116
    detect() {
      const last_at = Number(getSetting('wa_webhook_last_at')) || null;
      const prov = getSetting('wa_provider');
      const feitas = listarCreds().filter((c) => c.configurado).length;
      if (OFICIAL.includes(prov)) {
        const cs = probe('canal_oficial');
        if (!cs) return { situation: 'pendente', detail: `Provedor "${prov}" ligado; estado ao vivo indisponível nesta execução.`, last_at };
        if (cs.estado === 'conectado' || cs.estado === 'coexistence_ativo') return { situation: 'ativa', detail: `${cs.rotulo || cs.estado} (provedor ${prov}).`, last_at };
        return { situation: 'pendente', detail: `${cs.rotulo || cs.estado} (provedor ${prov}).`, last_at, warning: cs.rotulo || cs.estado };
      }
      return { ...blocked('P-09', `O código já existe (webhook com assinatura conferida); ${feitas} de ${WA_CRED_NOMES.length} credenciais cadastradas em Ajustes › Canal oficial (os segredos ficam neste cofre, cifrados).`), last_at };
    },
  },
  {
    key: 'claude_api', name: 'API do Claude (IA do atendimento, Lion e leitura de documentos)', category: 'ia', scope: 'instalacao', where: 'Ajustes › IA e geral',
    fields: [{ field: 'api_key', label: 'Chave da API do Claude', readonly: true, status: () => apiKeyStatus() }], // 116
    detect() {
      if (!aiEnabled()) return { situation: 'pendente', detail: 'Sem chave da API: sugestões de resposta, Lion e leitura de documentos ficam desligados.' };
      const origem = ORIGEM[apiKeyStatus().origem] || 'do servidor (variável de ambiente)';
      return { situation: 'ativa', detail: `Chave ${origem}. Modelo: ${process.env.CLAUDE_MODEL || ({ economico: 'econômico', inteligente: 'inteligente' })[getSetting('ai_model')] || 'inteligente'}.` };
    },
  },
  {
    key: 'dropbox_backup', name: 'Dropbox: backup diário do banco e dos arquivos', category: 'armazenamento', scope: 'instalacao', where: 'Ajustes › Backup',
    detect() {
      const last = json(getSetting('last_backup'));
      const files = json(getSetting('last_files_backup'));
      const last_at = maxTs(isoTs(last?.at), isoTs(files?.finished_at));
      const banco = last ? `Último backup do banco: ${brDateTime(isoTs(last.at))}${last.error ? ` — ERRO: ${last.error}` : last.dropbox === 'ok' ? ' (enviado ao Dropbox)' : ' (só no servidor)'}.` : 'Nenhum backup feito ainda.';
      const arq = files ? ` Arquivos: ${files.sent || 0} enviado(s) em ${brDateTime(isoTs(files.finished_at))}${files.errors ? `, ${files.errors} erro(s)` : ''}.` : '';
      if (!getSetting('dropbox_refresh_token')) return { situation: 'pendente', detail: `Dropbox não conectado: a cópia fica só no servidor. ${banco}`, last_at };
      const warning = last?.error || last?.dropbox === 'erro' ? 'Último backup com erro' : files?.errors ? 'Backup dos arquivos com erro' : null;
      // 159: aviso âmbar (não é erro) enquanto a cópia do banco sobe sem cifra
      const aviso = getSetting('backup_cifra_banco') !== '1' ? 'Cópia do banco sem cifra: baixe as chaves de recuperação e ligue a cifra em Ajustes › Backup' : last?.dropbox === 'ok' && last?.dropbox_cifrado === false ? 'Cópia do banco enviada sem cifra: configure a chave' : null;
      return { situation: 'ativa', detail: `${banco}${arq} Guarde as chaves de recuperação fora do Dropbox.`, last_at, warning, aviso };
    },
  },
  {
    key: 'dropbox_pastas', name: 'Dropbox: pastas da empresa (documentos do site)', category: 'armazenamento', scope: 'instalacao', where: 'Solicitações › ⚙️ Ajustes',
    detect() {
      const acc = json(getSetting('portal_dbx_account'));
      if (!getSetting('portal_dbx_refresh_token')) return { situation: 'inativa', detail: 'Não usada: os documentos do site ficam na pasta do app do backup (modo padrão).' };
      return { situation: 'ativa', detail: `Conectada${acc?.team ? ' (conta de equipe)' : ''}${acc?.at ? ` em ${brDate(acc.at)}` : ''}; só enxerga as pastas de clientes e fornecedores configuradas.`, last_at: acc?.at || null };
    },
  },
  {
    key: 'dropbox_diagnostico', name: 'Dropbox: relatório de saúde do WhatsApp (de hora em hora)', category: 'armazenamento', scope: 'instalacao', where: 'Ajustes › Backup (usa a mesma conexão)',
    detect() {
      if (!getSetting('dropbox_refresh_token')) return { situation: 'pendente', detail: 'Precisa do Dropbox do backup conectado.' };
      return { situation: 'ativa', detail: 'Resumo pequeno (só contagens e horários, sem telefones nem mensagens) enviado de hora em hora.' };
    },
  },
  {
    key: 'email_smtp', name: 'E-mail de saída (SMTP) — códigos de acesso do site', category: 'email', scope: 'instalacao', pending: 'P-10', where: 'Solicitações › ⚙️ Ajustes › E-mail para os códigos de acesso',
    fields: [{ field: 'password', label: 'Senha do SMTP', readonly: true, status: () => passStatus() }], // 116
    detect() {
      const last_at = scalar("SELECT MAX(created_at) FROM portal_login_codes WHERE channel = 'email'");
      if (!mailConfigured()) return { situation: 'pendente', detail: `Não configurado — ${pendText('P-10')}. O login do site continua pelo WhatsApp.`, last_at };
      const s = mailSettings();
      return { situation: 'ativa', detail: `Servidor ${s.host}:${s.port}, remetente ${s.from}. Senha guardada cifrada no cofre (não aparece).`, last_at };
    },
  },
  {
    key: 'email_contas', name: 'E-mail de cada pessoa (caixas IMAP/SMTP dentro da plataforma)', category: 'email', scope: 'empresa', where: 'Botão 📧 E-mail de cada pessoa (Configurar)',
    detect(cid) {
      const total = scalar('SELECT COUNT(*) FROM email_accounts WHERE company_id = ? AND active = 1', cid);
      if (!total) return { situation: 'inativa', detail: 'Nenhuma pessoa cadastrou a própria caixa de e-mail ainda (cada uma cadastra a sua no botão 📧 E-mail).' };
      const errors = scalar("SELECT COUNT(*) FROM email_accounts WHERE company_id = ? AND active = 1 AND sync_state = 'erro'", cid) || 0;
      const last_at = scalar('SELECT MAX(last_ok_at) FROM email_accounts WHERE company_id = ? AND active = 1', cid);
      return { situation: 'ativa', detail: `${total} caixa(s) ligada(s)${errors ? `, ${errors} com erro na última sincronização` : ', sincronizando sem erro'}. Senhas cifradas; o administrador não lê as caixas.`, last_at, ...(errors ? { warning: `${errors} caixa(s) de e-mail com erro` } : {}) };
    },
  },
  {
    key: 'google_review', name: 'Avaliação no Google (convite com link depois de nota alta)', category: 'site', scope: 'instalacao', where: 'Ajustes › Setores e robô › Avaliação no Google',
    detect() {
      const last_at = scalar('SELECT MAX(sent_at) FROM google_review_invites');
      const on = getSetting('google_review_enabled') === '1';
      if (!on) return { situation: 'inativa', detail: 'Desligada.', last_at };
      if (!getSetting('google_review_url')) return { situation: 'pendente', detail: 'Ligada, mas sem o link de avaliação do Google.', last_at };
      const n = scalar('SELECT COUNT(*) FROM google_review_invites WHERE sent_at >= ?', now() - 30 * DAY) || 0;
      return { situation: 'ativa', detail: `Ligada. ${n} convite(s) nos últimos 30 dias.`, last_at };
    },
  },
  {
    key: 'webchat', get name() { return `Chat do site (${dominioDeEmail(1)})`; }, // 214 (P-211c): o site da empresa
    category: 'site', scope: 'instalacao', where: 'Ajustes › Chat do site',
    detect() {
      const last_at = scalar('SELECT MAX(last_seen) FROM webchat_sessions');
      if (getSetting('webchat_enabled') !== '1') return { situation: 'inativa', detail: 'Desligado.', last_at };
      return { situation: 'ativa', detail: 'Ligado: as conversas do site entram na mesma fila do WhatsApp.', last_at };
    },
  },
  {
    key: 'portal_site', name: 'Site: Minha conta e formulários (portal do cliente e do fornecedor)', category: 'site', scope: 'empresa', where: 'Solicitações',
    detect(cid) {
      const login = scalar('SELECT MAX(s.created_at) FROM portal_sessions s JOIN portal_accounts a ON a.id = s.account_id WHERE a.company_id = ?', cid);
      const req = scalar('SELECT MAX(created_at) FROM portal_requests WHERE company_id = ?', cid);
      const last_at = maxTs(login, req);
      if (!last_at) return { situation: 'inativa', detail: 'Disponível; nenhum login nem solicitação do site ainda.' };
      return { situation: 'ativa', detail: `Último login: ${brDateTime(login)}. Última solicitação: ${brDateTime(req)}.`, last_at };
    },
  },
  {
    key: 'mcp', name: 'Acesso do Claude ao sistema (MCP)', category: 'acesso', scope: 'instalacao', where: 'Ajustes › Canal oficial › Chaves do Claude (MCP)',
    detect() {
      const last_at = scalar('SELECT MAX(at) FROM mcp_audit');
      const on = !!(process.env.ZAPDESK_MCP_READ_TOKEN || process.env.ZAPDESK_MCP_ACTION_TOKEN || getSetting('mcp_read_hash') || getSetting('mcp_action_hash'));
      if (!on) return { situation: 'inativa', detail: 'Nenhuma chave gerada.', last_at };
      const erros = scalar('SELECT COUNT(*) FROM mcp_audit WHERE ok = 0 AND at >= ?', now() - DAY) || 0;
      return { situation: 'ativa', detail: `Chave(s) ativa(s); o servidor guarda só a impressão digital.${erros ? ` ${erros} chamada(s) recusada(s) nas últimas 24 h.` : ''}`, last_at, warning: erros ? `${erros} chamada(s) MCP recusada(s) em 24 h` : null };
    },
  },
  { // 100_webhooks_saida (src/webhooks-saida.js, docs/WEBHOOKS.md)
    key: 'webhooks_saida', name: 'Webhooks de saída (eventos da plataforma para outros sistemas, assinados com HMAC)', category: 'acesso', scope: 'empresa', where: 'Ajustes › 🔗 Webhooks de saída',
    detect(cid) {
      const total = scalar('SELECT COUNT(*) FROM wh_endpoints WHERE company_id = ? AND active = 1', cid) || 0;
      const last_at = scalar("SELECT MAX(delivered_at) FROM wh_deliveries WHERE company_id = ? AND status = 'entregue'", cid);
      if (!total) return { situation: 'inativa', detail: 'Nenhum destino cadastrado.', last_at };
      const desistiu = scalar("SELECT COUNT(*) FROM wh_deliveries WHERE company_id = ? AND status = 'desistiu' AND created_at >= ?", cid, now() - DAY) || 0;
      return { situation: 'ativa', detail: `${total} destino(s) ligado(s).`, last_at, warning: desistiu ? `${desistiu} entrega(s) sem sucesso após 7 tentativas em 24 h` : null };
    },
  },
  // 106: PNCP — API pública de consulta (sem credencial), usada só quando a pessoa clica em "Buscar" nas Licitações
  // (src/licitacoes/pncp.js, que já registra cada consulta com a chave 'pncp'). Situação pelas consultas reais.
  {
    key: 'pncp', name: 'PNCP — Portal Nacional de Contratações Públicas (busca de licitações)', category: 'governo', scope: 'empresa', where: '🏛️ Licitações › Buscar no PNCP',
    detect(cid) {
      const last = db.prepare("SELECT ok, at FROM integration_logs WHERE company_id = ? AND integration_key = 'pncp' AND actor <> 'verificacao' ORDER BY at DESC, id DESC LIMIT 1").get(cid) || null;
      const importadas = scalar('SELECT COUNT(*) FROM gov_bids WHERE company_id = ? AND pncp_id IS NOT NULL', cid) || 0;
      const imp = importadas ? ` ${importadas} licitação(ões) importada(s) do portal.` : '';
      if (!last) return { situation: 'inativa', detail: `Disponível: API pública de consulta, sem login nem credencial. Nada é automático: só consulta quando alguém clica em Buscar.${imp}` };
      if (!last.ok) return { situation: 'ativa', detail: `A última consulta ao portal falhou (o PNCP pode estar fora do ar).${imp}`, last_at: last.at, warning: 'Última consulta ao PNCP falhou' };
      return { situation: 'ativa', detail: `Última consulta ao portal funcionou.${imp}`, last_at: last.at };
    },
  },
  {
    key: 'web_push', name: 'Notificações no celular e no computador (Web Push)', category: 'notificacoes', scope: 'instalacao', where: 'Botão 🔔 Avisos de cada pessoa',
    detect() {
      if (!getSetting('vapid_public')) return { situation: 'inativa', detail: 'Chaves ainda não geradas (são criadas na primeira vez que o servidor sobe).' };
      const n = scalar('SELECT COUNT(*) FROM push_subscriptions') || 0;
      const ms = scalar('SELECT MAX(created_at) FROM push_subscriptions');
      return { situation: n ? 'ativa' : 'inativa', detail: `${n} aparelho(s) inscrito(s).`, last_at: ms ? Math.floor(ms / 1000) : null };
    },
  },
  {
    key: 'importacao_extratos', name: 'Importação de extratos bancários (OFX/CSV) no Caixa', category: 'importacao', scope: 'empresa', where: '💰 Financeiro › Caixa',
    detect(cid) {
      const n = scalar('SELECT COUNT(*) FROM fin_statement_imports WHERE company_id = ?', cid) || 0;
      const last_at = scalar('SELECT MAX(created_at) FROM fin_statement_imports WHERE company_id = ?', cid);
      return n ? { situation: 'ativa', detail: `${n} extrato(s) importado(s).`, last_at } : { situation: 'inativa', detail: 'Disponível; nenhum extrato importado ainda.' };
    },
  },
  {
    key: 'importacao_combustivel', name: 'Importação de planilhas de combustível e pedágio', category: 'importacao', scope: 'empresa', where: 'Frota › Combustível e pedágio',
    detect(cid) {
      const n = scalar('SELECT COUNT(*) FROM fleet_cost_imports WHERE company_id = ?', cid) || 0;
      const erros = scalar('SELECT COALESCE(SUM(errors), 0) FROM fleet_cost_imports WHERE company_id = ?', cid) || 0;
      const last_at = scalar('SELECT MAX(created_at) FROM fleet_cost_imports WHERE company_id = ?', cid);
      return n ? { situation: 'ativa', detail: `${n} planilha(s) importada(s)${erros ? `; ${erros} linha(s) com erro no total` : ''}.`, last_at } : { situation: 'inativa', detail: 'Disponível; nenhuma planilha importada ainda.' };
    },
  },
  {
    key: 'importacao_planilhas', name: 'Outras importações de planilhas (cadastros do sistema de locação, frota, ponto, plano de contas, orçamento)', category: 'importacao', scope: 'empresa', where: 'Em cada módulo',
    detect(cid) {
      const acts = ['crm.importacao', 'frota.importacao', 'rh.ponto_importado', 'contabil.plano_importado', 'orcamento.importado', 'portal.importacao_clientes', 'portal.importacao_fornecedores'];
      const q = `FROM audit_log WHERE company_id = ? AND action IN (${acts.map(() => '?').join(',')})`;
      const n = scalar(`SELECT COUNT(*) ${q}`, cid, ...acts) || 0;
      const last_at = scalar(`SELECT MAX(at) ${q}`, cid, ...acts);
      return n ? { situation: 'ativa', detail: `${n} importação(ões) registrada(s) no histórico.`, last_at } : { situation: 'inativa', detail: 'Disponível; nenhuma importação registrada ainda.' };
    },
  },
  {
    // 077: gateway escolhido = Asaas (sal/GATEWAY-PAGAMENTO.md); código em src/pagamentos, passo a passo em docs/PAGAMENTOS.md
    key: 'gateway_pagamento', name: 'Gateway de pagamento — Asaas (Pix, boleto e link com baixa automática)', category: 'pagamentos', scope: 'empresa', pending: 'P-05', where: 'Faturamento › abrir a fatura › 💳 Cobrança; Comercial › pedido de reserva aprovado › 💳 Liberar pagamento',
    fields: [{ field: 'api_key', label: 'Chave de API do Asaas' }, { field: 'webhook_secret', label: 'Token do webhook (o mesmo colado no painel do Asaas)' }],
    detect(cid) {
      const prov = companySetting(cid, 'payment_provider', 'desativado');
      if (prov === 'demo') return { situation: 'inativa', detail: 'Modo DEMONSTRAÇÃO ligado (só testes: não cobra ninguém). Nenhum gateway real ligado (falta a chave do Asaas).' };
      const tem = (f) => !!scalar('SELECT 1 FROM integration_credentials WHERE company_id = ? AND integration_key = ? AND field = ? AND value_enc IS NOT NULL', cid, 'gateway_pagamento', f);
      if (!tem('api_key')) return blocked('P-05', 'Cole a chave em "Chave de API do Asaas" abaixo (passo a passo no menu do seu nome › ❓ Ajuda › Pagamentos).');
      const amb = companySetting(cid, 'pagamentos_ambiente', 'sandbox') === 'producao' ? 'PRODUÇÃO' : 'SANDBOX (testes, não cobra de verdade)';
      const last_at = scalar('SELECT MAX(received_at) FROM gateway_events WHERE company_id = ?', cid);
      if (!tem('webhook_secret')) return { situation: 'pendente', detail: `Chave do Asaas guardada; ambiente ${amb}. Falta o token do webhook: sem ele a baixa automática não acontece.`, last_at };
      return { situation: 'ativa', detail: `Asaas ligado no ambiente ${amb}. Cobrança Pix/boleto/link pela fatura e Pix/cartão do pedido de reserva; baixa automática pelo webhook.`, last_at };
    },
  },
  // ---------------------------------------------------------------- futuras (M24): só catálogo, sem conexão
  {
    key: 'rastreamento', name: 'Rastreamento e telemetria dos veículos', category: 'frota', scope: 'empresa', pending: 'P-06', future: true, where: 'Frota — quando integrado',
    fields: [{ field: 'api_token', label: 'Token da API de rastreamento' }],
    detect(cid) { return blocked('P-06', credNote(cid, 'rastreamento')); },
  },
  {
    key: 'clicksign', name: 'Clicksign (assinatura digital de contratos e aditivos)', category: 'documentos', scope: 'empresa', pending: 'P-07', future: true, where: 'Contratos — quando integrado',
    fields: [{ field: 'access_token', label: 'Token de acesso da API (sandbox primeiro)' }],
    detect(cid) { return blocked('P-07', `Hoje o aceite é por link com CPF/CNPJ ou papel assinado. ${credNote(cid, 'clicksign')}`.trim()); },
  },
  {
    key: 'nfse', name: 'NFS-e (emissão de nota fiscal de serviço)', category: 'fiscal', scope: 'empresa', pending: 'P-11', future: true, where: 'Faturamento — quando integrado',
    fields: [{ field: 'certificado_senha', label: 'Senha do certificado digital A1' }],
    detect(cid) { return blocked('P-11', `Hoje as notas são só registradas (PDF/XML) no Faturamento. ${credNote(cid, 'nfse')}`.trim()); },
  },
  {
    key: 'senatran', name: 'SENATRAN/DETRAN (consulta automática de multas)', category: 'frota', scope: 'empresa', pending: 'P-12', future: true, where: 'Frota › Multas — quando integrado',
    fields: [{ field: 'credencial', label: 'Credencial do convênio SENATRAN/DETRAN' }],
    detect(cid) { return blocked('P-12', `Hoje as multas são lançadas à mão. ${credNote(cid, 'senatran')}`.trim()); },
  },
  {
    key: 'plataformas_reserva', name: 'Plataformas de reserva (sites de aluguel de carros)', category: 'reservas', scope: 'empresa', pending: null, future: true, where: 'Comercial — quando integrado',
    fields: [{ field: 'api_key', label: 'Chave de API da plataforma' }],
    detect(cid) { return blocked(null, `Ainda não há pendência numerada: falta o dono decidir quais plataformas. ${credNote(cid, 'plataformas_reserva')}`.trim()); },
  },
];
const BY_KEY = Object.fromEntries(CATALOG.map((c) => [c.key, c]));

// ========================================================================== QUEM PODE
function human(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Somente pessoas da equipe acessam a Central de integrações. O Lion não vê o cofre nem os logs.');
  return actor.user;
}
function manager(actor) {
  const u = human(actor);
  if (!can(actor, 'integracoes.gerenciar')) throw new PermissionError('Sem permissão: Central de integrações (só administrador, ou quem tiver "Integrações: gerenciar")');
  return u;
}
const who = (u) => ({ type: 'user', id: u.id });
function entry(key) {
  const e = BY_KEY[String(key || '')];
  if (!e) throw notFound('Integração não encontrada');
  return e;
}

// ========================================================================== STATUS
function detectOne(cid, e) {
  if (e.scope === 'instalacao' && cid !== 1) return { situation: 'inativa', detail: 'Integração da instalação principal (empresa 1): não vale para esta empresa.' };
  try {
    const r = e.detect(cid) || {};
    return { situation: SITUATIONS[r.situation] ? r.situation : 'inativa', detail: r.detail || '', last_at: r.last_at || null, warning: r.warning || null };
  } catch (err) {
    return { situation: 'pendente', detail: `Não foi possível ler o estado: ${String(err.message || err).slice(0, 120)}`, warning: 'Falha ao ler o estado' };
  }
}
/** 116: credenciais antigas (da instalação): só "configurada / não configurada", de onde e a data da troca. */
function installCredential(f) {
  let st;
  try { st = f.status() || {}; } catch { st = {}; }
  const troca = st.origem === 'cofre' && st.set_at ? ` — trocada em ${brDateTime(st.set_at)}${st.set_by ? ` por ${userName(st.set_by) || '—'}` : ' (copiada automaticamente da configuração antiga)'}` : '';
  return {
    field: f.field, label: f.label, readonly: true, configured: !!st.configured, origem: st.origem || null, version: st.version || 0, last4: null,
    set_at: st.origem === 'cofre' ? st.set_at : null, set_by_name: st.origem === 'cofre' && st.set_by ? userName(st.set_by) : null,
    revoked_at: !st.configured && st.revoked_at ? st.revoked_at : null, revoked_by_name: null,
    status_text: st.configured ? `Configurada — ${ORIGEM[st.origem] || st.origem}${troca}` : st.revoked_at ? `Não configurada (apagada em ${brDateTime(st.revoked_at)})` : 'Não configurada',
  };
}
function credentialsOf(cid, e) {
  if (!e.fields?.length) return [];
  if (e.fields.some((f) => f.readonly)) return cid === 1 ? e.fields.map(installCredential) : [];
  const rows = Object.fromEntries(db.prepare('SELECT field, value_enc, last4, version, set_by, set_at, revoked_by, revoked_at FROM integration_credentials WHERE company_id = ? AND integration_key = ?')
    .all(cid, e.key).map((r) => [r.field, r]));
  return e.fields.map((f) => {
    const r = rows[f.field];
    const configured = !!r?.value_enc;
    return {
      field: f.field, label: f.label, configured, version: r?.version || 0,
      last4: configured ? r.last4 || null : null,
      set_at: configured ? r.set_at : null, set_by_name: configured ? userName(r.set_by) : null,
      revoked_at: !configured && r?.revoked_at ? r.revoked_at : null, revoked_by_name: !configured && r?.revoked_at ? userName(r.revoked_by) : null,
      status_text: configured ? `Configurada em ${brDate(r.set_at)} por ${userName(r.set_by) || '—'}${r.last4 ? ` (termina em ${r.last4})` : ''}` : r?.revoked_at ? `Revogada em ${brDate(r.revoked_at)}` : 'Não configurada',
    };
  });
}
/** Guarda a situação vista (por empresa) e registra no log quando ela muda. */
function persist(cid, e, d) {
  const t = now();
  const cur = db.prepare('SELECT situation, notes FROM integrations WHERE company_id = ? AND key = ?').get(cid, e.key);
  if (!cur) {
    db.prepare('INSERT INTO integrations (company_id, key, name, category, situation, pending_ref, situation_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(cid, e.key, e.name, e.category, d.situation, e.pending || null, t, t, t);
    return null;
  }
  if (cur.situation !== d.situation) {
    db.prepare('UPDATE integrations SET situation = ?, name = ?, category = ?, pending_ref = ?, situation_at = ?, updated_at = ? WHERE company_id = ? AND key = ?')
      .run(d.situation, e.name, e.category, e.pending || null, t, t, cid, e.key);
    logIntegration(cid, e.key, true, `Situação mudou: ${SITUATIONS[cur.situation] || cur.situation} → ${SITUATIONS[d.situation]}`, { dedupe: 0, actor: 'verificacao' });
  }
  return cur.notes || null;
}
function shape(cid, e, withPersist = true) {
  const d = detectOne(cid, e);
  const notes = withPersist ? persist(cid, e, d) : db.prepare('SELECT notes FROM integrations WHERE company_id = ? AND key = ?').get(cid, e.key)?.notes || null;
  const lastLog = db.prepare('SELECT ok, message, at FROM integration_logs WHERE company_id = ? AND integration_key = ? ORDER BY at DESC, id DESC LIMIT 1').get(cid, e.key) || null;
  const errors24 = db.prepare('SELECT COUNT(*) FROM integration_logs WHERE company_id = ? AND integration_key = ? AND ok = 0 AND at >= ?').pluck().get(cid, e.key, now() - DAY);
  const health = errors24 || d.warning ? 'erro' : d.situation === 'ativa' ? 'ok' : d.situation;
  const pend = d.situation === 'ativa' ? null : e.pending || null;
  return {
    key: e.key, name: e.name, category: e.category, category_label: CATEGORIES[e.category] || e.category,
    scope: e.scope, scope_label: SCOPES[e.scope], future: !!e.future, where: e.where || null,
    // 182: integração já ATIVA não mostra mais a pendência (ex.: P-05 depois de a chave do Asaas ser cadastrada)
    pending: pend, pending_label: pend ? PENDENCIAS[pend] || null : null,
    situation: d.situation, situation_label: SITUATIONS[d.situation], detail: d.detail, warning: d.warning, aviso: d.aviso || null,
    last_at: maxTs(d.last_at, lastLog?.at), last_log: lastLog ? { ok: !!lastLog.ok, message: lastLog.message, at: lastLog.at } : null,
    errors_24h: errors24, health, notes, credentials: credentialsOf(cid, e),
    test: testInfo(cid, e), // botão "Testar conexão agora" (src/integracoes-testar.js)
  };
}

export function listIntegrations(cid, actor) {
  manager(actor);
  return CATALOG.map((e) => shape(cid, e));
}
export function integrationDetail(cid, actor, key) {
  manager(actor);
  const e = entry(key);
  return { ...shape(cid, e), logs: listLogsRaw(cid, { key: e.key, days: 30, limit: 50 }) };
}
/** Contagens para o selo do botão e para o Painel (sem segredos). */
export function companySummary(cid) {
  const list = CATALOG.map((e) => {
    const d = detectOne(cid, e);
    return { key: e.key, situation: d.situation, warning: d.warning };
  });
  const since = now() - DAY;
  const errRows = has('integration_logs') ? db.prepare('SELECT integration_key, COUNT(*) n FROM integration_logs WHERE company_id = ? AND ok = 0 AND at >= ? GROUP BY integration_key').all(cid, since) : [];
  const errMap = Object.fromEntries(errRows.map((r) => [r.integration_key, r.n]));
  const count = (s) => list.filter((x) => x.situation === s).length;
  const comErro = list.filter((x) => errMap[x.key] || x.warning).map((x) => x.key);
  for (const k of Object.keys(errMap)) if (!comErro.includes(k)) comErro.push(k);
  return {
    total: list.length, ativas: count('ativa'), inativas: count('inativa'), pendentes: count('pendente'), bloqueadas: count('bloqueada'),
    com_erro_24h: comErro.length, erros_24h: Object.values(errMap).reduce((a, b) => a + b, 0),
    integracoes_com_erro: comErro.map((k) => BY_KEY[k]?.name || k),
    credenciais_guardadas: scalar('SELECT COUNT(*) FROM integration_credentials WHERE company_id = ? AND value_enc IS NOT NULL', cid) || 0,
  };
}
export function summary(cid, actor) { manager(actor); return companySummary(cid); }
/** Para o Painel: só aparece quando já há algum evento de integração registrado para a empresa. */
export const hasData = (cid) => has('integration_logs') && !!db.prepare('SELECT 1 FROM integration_logs WHERE company_id = ? LIMIT 1').get(cid);

export function meta(cid, actor) {
  manager(actor);
  return {
    situations: SITUATIONS, categories: CATEGORIES, scopes: SCOPES, pendencias: PENDENCIAS,
    integrations: CATALOG.map((e) => ({ key: e.key, name: e.name })), company_id: cid,
  };
}

// ========================================================================== OBSERVAÇÃO
export function updateNotes(cid, actor, key, b = {}) {
  const u = manager(actor);
  const e = entry(key);
  shape(cid, e); // garante a linha
  const notes = String(b.notes ?? '').trim().slice(0, 2000) || null;
  db.prepare('UPDATE integrations SET notes = ?, notes_by = ?, notes_at = ?, updated_at = ? WHERE company_id = ? AND key = ?').run(notes, u.id, now(), now(), cid, e.key);
  audit(cid, who(u), 'integracoes.observacao', 'integration', e.key, { tamanho: notes ? notes.length : 0 });
  return shape(cid, e);
}

// ========================================================================== COFRE
const aad = (cid, key, field) => `integracao:${cid}:${key}:${field}`;
function fieldOf(e, field) {
  const f = (e.fields || []).find((x) => x.field === String(field || ''));
  if (!f) throw fail('CAMPO_INVALIDO', e.fields?.length ? 'Campo de credencial inválido para esta integração' : `Esta integração não guarda credencial no cofre${e.where ? ` (configure em ${e.where})` : ''}`);
  return f;
}
/** 116: as credenciais antigas ficam no cofre, mas são trocadas/apagadas só na tela de sempre. */
function writableField(e, field) {
  const f = fieldOf(e, field);
  if (f.readonly) throw fail('CONFIGURE_NA_TELA', `Esta credencial é trocada em ${e.where} (ela fica guardada neste cofre)`);
  return f;
}
/** Grava ou rotaciona uma credencial. Devolve só o estado (nunca o valor). */
export function saveCredential(cid, actor, key, field, b = {}) {
  const u = manager(actor);
  const e = entry(key);
  const f = writableField(e, field);
  const value = String(b.value ?? '').trim();
  if (value.length < 4) throw fail('VALOR_CURTO', 'Cole o valor completo da credencial');
  if (value.length > 4000 || /[\r\n]/.test(value)) throw fail('VALOR_INVALIDO', 'Valor inválido (uma linha só, até 4000 caracteres)');
  const enc = encrypt(Buffer.from(value, 'utf8'), aad(cid, e.key, f.field)).toString('base64');
  const last4 = value.length >= 12 ? value.slice(-4) : null;
  const t = now();
  const cur = db.prepare('SELECT id, value_enc, version FROM integration_credentials WHERE company_id = ? AND integration_key = ? AND field = ?').get(cid, e.key, f.field);
  const rotating = !!cur?.value_enc;
  const version = (cur?.version || 0) + 1;
  if (cur) {
    db.prepare('UPDATE integration_credentials SET value_enc = ?, last4 = ?, version = ?, set_by = ?, set_at = ?, revoked_by = NULL, revoked_at = NULL WHERE id = ?').run(enc, last4, version, u.id, t, cur.id);
  } else {
    db.prepare('INSERT INTO integration_credentials (company_id, integration_key, field, value_enc, last4, version, set_by, set_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(cid, e.key, f.field, enc, last4, version, u.id, t, t);
  }
  audit(cid, who(u), rotating ? 'integracoes.credencial_rotacionada' : 'integracoes.credencial_gravada', 'integration', e.key, { campo: f.field, versao: version });
  logIntegration(cid, e.key, true, `Credencial "${f.label}" ${rotating ? 'rotacionada' : 'gravada'} por ${u.name || 'pessoa da equipe'}`, { dedupe: 0, actor: 'pessoa' });
  return credentialsOf(cid, e).find((c) => c.field === f.field);
}
/** Revoga: limpa o valor cifrado (a linha fica, com quem/quando). */
export function revokeCredential(cid, actor, key, field) {
  const u = manager(actor);
  const e = entry(key);
  const f = writableField(e, field);
  const cur = db.prepare('SELECT id, value_enc, version FROM integration_credentials WHERE company_id = ? AND integration_key = ? AND field = ?').get(cid, e.key, f.field);
  if (!cur?.value_enc) throw fail('SEM_CREDENCIAL', 'Não há credencial guardada neste campo');
  db.prepare('UPDATE integration_credentials SET value_enc = NULL, last4 = NULL, revoked_by = ?, revoked_at = ? WHERE id = ?').run(u.id, now(), cur.id);
  audit(cid, who(u), 'integracoes.credencial_revogada', 'integration', e.key, { campo: f.field, versao: cur.version });
  logIntegration(cid, e.key, true, `Credencial "${f.label}" revogada por ${u.name || 'pessoa da equipe'}`, { dedupe: 0, actor: 'pessoa' });
  return credentialsOf(cid, e).find((c) => c.field === f.field);
}
/**
 * Valor EM CLARO de uma credencial, só para módulos do servidor (ator { type: 'system' }) — por exemplo a futura
 * integração da Clicksign. Não existe rota que chame isto. O Lion, pessoas e qualquer outro ator são recusados.
 * Devolve null se não houver credencial guardada.
 */
export function readCredential(cid, key, field, actor) {
  if (actor?.type !== 'system') throw new PermissionError('O cofre de credenciais só é lido pelos módulos do servidor. O Lion e a tela nunca leem o valor.');
  const e = entry(key);
  const f = fieldOf(e, field);
  const r = db.prepare('SELECT value_enc FROM integration_credentials WHERE company_id = ? AND integration_key = ? AND field = ?').get(Number(cid), e.key, f.field);
  if (!r?.value_enc) return null;
  return decrypt(Buffer.from(r.value_enc, 'base64'), aad(Number(cid), e.key, f.field)).toString('utf8');
}

// ========================================================================== TESTAR CONEXÃO AGORA
/**
 * Teste ao vivo, SOMENTE LEITURA (src/integracoes-testar.js): prazo de 10 s, 1 por integração a cada 30 s,
 * resultado no log (origem "teste") e na auditoria, sem segredos. Só integracoes.gerenciar (HUMAN_ONLY).
 */
export async function testIntegration(cid, actor, key) {
  const u = manager(actor);
  const e = entry(key);
  const r = await runTest(cid, e, { probe, readKey: (c, k, f) => readCredential(c, k, f, { type: 'system' }) });
  logIntegration(cid, e.key, r.ok, `Teste de conexão (${r.ms} ms): ${r.message}`, { dedupe: 0, actor: 'teste' });
  audit(cid, who(u), 'integracoes.teste_conexao', 'integration', e.key, { ok: r.ok, ms: r.ms });
  return r;
}

// ========================================================================== LOGS
function listLogsRaw(cid, q = {}) {
  const where = ['company_id = ?']; const args = [cid];
  if (q.key) { where.push('integration_key = ?'); args.push(String(q.key)); }
  if (q.ok === '1' || q.ok === '0' || q.ok === 1 || q.ok === 0) { where.push('ok = ?'); args.push(Number(q.ok)); }
  const days = [1, 7, 30, 90, 365].includes(Number(q.days)) ? Number(q.days) : 7;
  where.push('at >= ?'); args.push(now() - days * DAY);
  const limit = Math.min(Math.max(Number(q.limit) || 300, 1), 500);
  return db.prepare(`SELECT id, integration_key, ok, message, actor, at FROM integration_logs WHERE ${where.join(' AND ')} ORDER BY at DESC, id DESC LIMIT ${limit}`).all(...args)
    .map((r) => ({ ...r, ok: !!r.ok, name: BY_KEY[r.integration_key]?.name || r.integration_key }));
}
export function listLogs(cid, actor, q = {}) {
  manager(actor);
  if (q.key) entry(q.key);
  return listLogsRaw(cid, q);
}

// ========================================================================== ROTAS
export function integracoesRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Integrações:', err.message);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const b = (req) => req.body || {};
  const qs = (req) => Object.fromEntries(Object.entries(req.query || {}).map(([k, v]) => [k, String(v ?? '')]));
  r.get('/', auth, wrap((req) => ({ list: listIntegrations(cid(req), actor(req)), summary: companySummary(cid(req)) })));
  r.get('/meta', auth, wrap((req) => meta(cid(req), actor(req))));
  r.get('/resumo', auth, wrap((req) => summary(cid(req), actor(req))));
  r.get('/logs', auth, wrap((req) => ({ list: listLogs(cid(req), actor(req), qs(req)) })));
  r.get('/:key', auth, wrap((req) => integrationDetail(cid(req), actor(req), req.params.key)));
  r.post('/:key/testar', auth, wrap((req) => testIntegration(cid(req), actor(req), req.params.key)));
  r.put('/:key/observacao', auth, wrap((req) => updateNotes(cid(req), actor(req), req.params.key, b(req))));
  r.put('/:key/credenciais/:campo', auth, wrap((req) => saveCredential(cid(req), actor(req), req.params.key, req.params.campo, b(req))));
  r.post('/:key/credenciais/:campo/revogar', auth, wrap((req) => revokeCredential(cid(req), actor(req), req.params.key, req.params.campo)));
  return r;
}
