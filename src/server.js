import { createSocialRouter } from './social/index.js';
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import multer from 'multer';
import { Server as SocketServer } from 'socket.io';
import { db, DATA_DIR, getSetting, setSetting } from './db.js';
import * as system from './system.js'; // saúde do sistema (guarda os erros recentes desde o início)
import { bus, getChat, getMessage, recordMessage, updateChat, systemNote, ensureTicket, withTags, setChatMembers } from './chats.js';
import './scheduler.js';
import * as wa from './wa/index.js';
import * as waCloud from './wa/cloud.js';
import * as waTelnyx from './wa/telnyx.js';
import { canalStatus, perfilAlvo } from './wa/status.js';
import { aiInfo, pauseAI, resumeAI } from './lion/estado.js';
import { listarCreds, salvarCred, removerCred } from './core/segredos.js';
import { audit as mcpAudit } from './mcp/server.js';
import { createMcpRouter, listApprovals, decideApproval, generateKey, revokeKey, keyStatus } from './mcp/server.js';
import { createWebhookRouter } from './wa/webhook.js';
import * as ai from './ai.js';
import * as push from './push.js';
import * as team from './team.js';
import * as bot from './bot.js';
import * as backup from './backup.js';
import * as backupEnsaio from './backup-ensaio.js'; // 213: teste automático de restauração do backup
import { audit as auditLog, companyOf } from './core/tenancy.js';
import { agendarRelatorio, caminhoRelatorio, relatorioSaude } from './saude-whatsapp.js';
import { report } from './reports.js';
import * as supervisor from './supervisor.js';
import * as privacy from './privacy.js';
import { refreshAvatar } from './avatars.js';
import { streamZip } from './zip.js';
import * as broadcast from './broadcast.js';
import { destinoJid, INTAKE_MANUTENCAO } from './manutencao.js';
import * as encaminhamento from './encaminhamento.js'; // migração 018 (protocolos, caixa de saída): antes do lion/index.js, que aplica as migrações
encaminhamento.configurarEnvio({ enviar: wa.sendText, conectado: () => wa.getState().status === 'conectado' });
encaminhamento.iniciarCaixa();
import './lion/index.js'; // migrações dos módulos novos (empresas, preços, reservas)
import { lionRouter, paymentWebhookHandler } from './lion/routes.js';
import { setPaymentAlerts } from './lion/payments.js';
// Avisos de pagamento sem pedido ativo (conciliação) vão para o celular de quem libera pagamentos
setPaymentAlerts((ids, payload) => push.notifyUsers(ids, payload));
import { crmRouter } from './crm/routes.js';
import { pessoasRouter } from './crm/pessoas-locavia.js'; // 169: cadastro completo de pessoas (LOCAVIA)
import * as crmSeg from './crm/segmentos.js';
broadcast.setSegmentResolver(crmSeg.segmentChatIds); // segmento do CRM como público de um Disparo (docs/CRM.md)
import { flowRouter } from './flow/routes.js';
import { contractsRouter, mountPublicContracts } from './contracts/routes.js';
import { userPermissions } from './core/permissions.js';
import { hasColumn } from './core/migrate.js';
import { hashToken, sameOrigin } from './core/sessions.js';
import { mountWebchat } from './webchat-routes.js';
import * as webchat from './webchat.js';
import { mountPortal, portalRouter } from './portal/routes.js';
import { frotaRouter } from './frota/routes.js';
import { frotaPatrimonioRouter } from './frota/p170-routes.js'; // 170: patrimônio da frota, OS e compras (campos LOCAVIA)
import { cadastroFrotaRouter } from './frota/cadastro-locavia.js'; // 169: cadastro do veículo, movimentação com hora, taxas
import { licitacoesRouter } from './licitacoes/routes.js';
import { financeiroRouter } from './financeiro-routes.js';
import { tarefasRouter, setNotifier as setTaskNotifier } from './tarefas.js';
import { empresasRouter } from './empresas.js';
import { faturamentoRouter } from './faturamento.js';
import { faturamentoCompletoRouter } from './faturamento-completo.js'; // 168: faturamento completo (rascunho, lote, parcelas, RAC, multa, OS)
import { caixaRouter } from './caixa.js';
import { cobrancaRouter } from './cobranca-routes.js';
import { runRegua } from './cobranca.js';
import { finGestaoRouter } from './fin-gestao-routes.js'; // 103: cenários, regras de conciliação, rateio, despesas da equipe e cartões
import { mailConfigured as reguaMailOk, sendMail as reguaSendMail } from './core/mailer.js';
import { manutencaoRouter } from './frota/ordens.js';
import { sinistrosRouter } from './frota/sinistros.js';
import { combustivelRouter } from './frota/combustivel.js';
import { logisticaRouter } from './frota/logistica.js';
import { assistenciaRouter, setNotifier as setAssistNotifier, startAssistencia } from './frota/assistencia.js'; // 073: Assistência 24h
import { comprasRouter } from './compras.js';
import { suprimentosRouter } from './suprimentos.js'; // 094: inventário, divergências, reposição, mapa/pedido imprimível
import { estoqueAvancadoRouter } from './estoque-avancado.js'; // 110: inventário cíclico ABC, lote/validade/série, etiquetas, custo por local
import * as rh from './rh.js';
import { rhPessoalRouter } from './rh-pessoal.js'; // 089: departamento pessoal
import { rhGestaoRouter } from './rh-gestao.js'; // 104: avaliação, escalas, férias coletivas, fechamento, ASO
import { rhMudancaFuncaoRouter } from './rh-mudanca-funcao.js'; // 112: troca de cargo com data e ASO de mudança de função
import { juridicoRouter } from './juridico.js';
import { juridicoGestaoRouter, startJuridicoAlertas } from './juridico-gestao.js';
import { juridicoNotificacaoWaRouter, setNoticeWhatsapp } from './juridico-notificacao-wa.js'; // 112: notificação por WhatsApp com PDF
import { contabilRouter } from './contabilidade.js';
import { fiscalRouter, runObligationAlerts } from './fiscal.js';
import { retencoesRouter } from './fiscal-retencoes.js'; // 097: retenções em notas de serviços tomados
import { lotesRouter } from './contabil-lotes.js'; // 097: lote mensal ao escritório de contabilidade
import { contabilRetencoesRouter } from './contabil-retencoes.js'; // 110: rascunho contábil das retenções dos serviços tomados
import { orcamentoRouter } from './orcamento.js';
import { precificacaoRouter } from './precificacao.js';
import { complianceRouter } from './compliance.js';
import { qualidadeRouter } from './qualidade.js';
import { gedRouter } from './ged/routes.js';
import { startGedAvisos } from './ged/avisos.js'; // 106: aviso automático de vencimento (desligado por padrão)
import { patrimonioRouter } from './patrimonio.js';
import { marketingRouter } from './marketing.js';
import { marketingCrescimentoRouter } from './marketing-crescimento.js'; // 098
import { alcadasRouter } from './alcadas.js';
import { governancaRouter } from './governanca.js'; // 099 SAL GOVERNANCE
import { painelRouter } from './painel-exec.js'; // 130: painel principal (tela inicial)
import { buscaRouter } from './busca-global.js'; // 166: busca global da tela inicial (GET /api/busca)
import { fmtTel } from './core/formato-tela.js'; // 202 (P-201c): telefone com máscara na planilha de atendimentos
import { manualRouter } from './manual.js'; // 185: Manual da plataforma (GET /api/manual/indice e /api/manual/modulo/:id)
import { painelTempoReal, ligarSocketPainel } from './painel-exec.js'; // 142: painel em tempo real (aviso por socket depois de mudanças nos módulos)
import { presenceFor, emitPresenceByCompany } from './core/presenca.js'; // 108 presença separada por empresa
import { horasUteisRouter } from './horas-uteis.js'; // 108 calendário de horas úteis
import { marketingBeneficiosRouter } from './marketing-beneficios.js'; // 109: benefício na fatura, origem/cupom no pedido
import { startRecurring } from './fin-rotinas.js'; // 114: lançamentos recorrentes do Financeiro
import * as decisoes172 from './decisoes-172.js'; // 172
import { decisoes178Router } from './decisoes-178.js'; // 178
import { reservas174Router } from './reservas-174.js'; import { faturamento174Router } from './faturamento-174.js'; import { crm174Router } from './crm/carteira-174.js'; // 174
import { reservas175Router } from './reservas-175.js'; // 175: anexos, PDF e e-mail da reserva
import { sistema176Router, senhaExpiradaBloqueia, MSG_SENHA_EXPIRADA } from './sistema-176.js'; // 176: regras de senha, regionais, itens por página, logo por empresa
import { filtroRegionalMiddleware, regional183Router } from './regional-183.js'; import { tarifaCalendarioRouter } from './tarifa-calendario-183.js'; // 183: filtro por regional e tarifa por calendário
import { frente176Router, setReservaWhatsapp } from './reservas-176.js'; // 176: PDF da reserva pelo WhatsApp; parcela da apólice na lista do Financeiro
import { locavia186Router } from './locavia-186.js'; // 186: lacunas das telas do LOCAVIA (docs/LOCAVIA-186.md)
import { crm196Router } from './crm/carteira-196.js'; // 196: restrição por carteira de vendedor
import { locavia187Router, osQuoteGuard } from './locavia-187-index.js'; // 187: as 16 lacunas restantes das telas do LOCAVIA (docs/LOCAVIA-187.md)
import { docsEmail203Router } from './docs-email-203.js'; // 203: enviar por e-mail OS, fechamento, contrato, carta de multa e requisição (docs/DOCS-EMAIL-203.md)
import { locavia226Router, tarifaLote226Router } from './locavia-226.js'; // 226: reajuste de tarifa em lote como proposta, relatórios de seminovos, faturas do contrato (docs/COMPARATIVO-LOCAVIA-SAL.md)
import { reservado203Router } from './frota/reservado-203.js'; // 203: tela do campo "carro reservado para cliente"
import { startGovAvisos } from './governanca-avisos.js'; // 109: avisos ativos da Governança (desligado por padrão)
import { emailRouter } from './email.js';
import { migracaoRouter } from './migracao.js'; // 118: migração de dados (M25)
import { fleetMasterRouter } from './fleet-master/routes.js'; // 167: Contrato Master Fleet/CaaS
import { diretoriaRouter } from './diretoria.js';
import { biRouter } from './bi.js'; // 091: SAL BI (indicadores de locadora, metas, relatórios salvos e envio agendado)
import { relatoriosR2Router } from './bi-gerencial.js'; // 139: SAL BI r2 (favoritos do hub de relatórios)
import { licenciamentoRouter } from './licenciamento.js';
import { licRoyaltiesRouter } from './licenciamento-royalties.js'; // 119: relatório mensal do que seria devido
import { licRegrasRouter, guardaLicenciado, limiteUnitario } from './licenciamento-regras.js'; // 126: limites do plano, exclusividade territorial e módulos fora do plano (opções desligadas)
import { integracoesRouter, setProbe as setIntegrationProbe, logIntegration } from './integracoes.js';
import { pagamentosRouter, pagamentosWebhookRouter } from './pagamentos/index.js'; // 077
import { rentRouter } from './rent/routes.js'; // 086: SAL RENT (Comercial › 🗓️ Locações)
import { racRouter } from './rent/rac-locavia.js'; // 169: Tarifas Acordo, pessoas e papéis, balcão, taxa administrativa
import { webhooksRouter, startWebhooks } from './webhooks-saida.js'; // 100: webhooks de saída
import * as atd from './atendimento-avancado.js'; // 100: SLA, distribuição, motivos e relatório do atendimento
import * as atdc from './atendimento-canais.js'; // 112: horário por canal e etiquetas por equipe
import * as atdp from './atendimento-pesquisa-canal.js'; // 119: pesquisa de satisfação por canal
import { ligacoesRouter } from './ligacoes.js'; // 107: ligações entre módulos (contrato público ↔ frota/faturamento, OS → compras, pneus, venda → financeiro, multa → jurídico)
import { loginStep, qrDataUrl, setWhatsappSender as set2faWhatsapp } from './core/twofa.js';
import * as avisos from './avisos.js';
import * as seg from './seguranca.js'; // 093: sessões (inatividade, aparelho), política de senha, alerta de login, pedidos LGPD
import { phoneVariants } from './core/validate.js';
import * as portal from './portal/store.js';
import * as portalAccess from './portal/acesso.js';
import { REVIEW_DEFAULTS, validReviewUrl } from './avaliacao.js';
import * as ativa from './core/empresa-ativa.js'; // 111: empresa ativa (multi-CNPJ) e atendimento só na empresa principal
import { rastreioAjustes, integridadeRouter } from './core/integridade.js'; // 137: auditoria dos ajustes antigos e conferência de integridade
import { listRoutes } from './core/rotas.js'; // 138: lista das rotas para a varredura de segurança (só nos testes)
import { CSP_BASE, cspHtmlRigida, cspPainel } from './core/csp.js'; // 147
import { setorPertence } from './core/setores-empresa.js'; // 210: vínculo com setor só da própria empresa
import { ajusteComEmpresa, dadosDeTela } from './core/dados-empresa-214.js'; // 214 (P-211c): telefone, nome e site do cadastro da empresa
import { semAcento } from './core/sem-acento.js'; // 222 (P-221c): procura de Conversas sem acento (função crm_norm)

const PORT = Number(process.env.PORT || 3000);
const MEDIA_DIR = path.join(DATA_DIR, 'media');
const COOKIE = 'zapdesk_session';
const SESSION_DAYS = 30;

const app = express();
app.disable('x-powered-by'); // 210: não anunciar a tecnologia do servidor
// Cabeçalhos básicos de segurança
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'same-origin');
  // 138: CSP de base (não restringe scripts/estilos: a tela usa estilos inline e janelas de impressão com script);
  // as rotas de arquivo e o chat do site trocam por uma política própria mais estrita. HSTS só em HTTPS.
  res.setHeader('Content-Security-Policy', CSP_BASE);
  if (req.secure || req.headers['x-forwarded-proto'] === 'https') res.setHeader('Strict-Transport-Security', 'max-age=15552000');
  next();
});
app.use(cspHtmlRigida); // 147: respostas HTML sem política própria → só scripts de arquivo do servidor, nada inline
// Guarda o corpo bruto só dos webhooks de pagamento e do WhatsApp oficial (para conferir a assinatura)
app.use(express.json({ limit: '1mb', verify: (req, res, buf) => { if (req.url.startsWith('/api/payments/webhook/') || req.url.startsWith('/webhooks/whatsapp') || req.url.startsWith('/webhooks/meta-social')) req.rawBody = Buffer.from(buf); } }));
// 181: corpo que não é JSON válido (ou grande demais) respondia uma página HTML em inglês com a pilha de erro e os
// caminhos do servidor — até sem login. Agora: 400/413 em JSON, em português, sem detalhe interno.
app.use((err, req, res, next) => {
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Os dados enviados não estão em um formato válido (JSON). Confira e tente de novo.', code: 'JSON_INVALIDO' });
  if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'Os dados enviados são grandes demais para esta operação.', code: 'CORPO_GRANDE' });
  return next(err);
});
// WhatsApp oficial (Meta): público, conferido por assinatura, desligado enquanto o provedor ativo for o Baileys
app.use('/webhooks/whatsapp', createWebhookRouter());
app.use('/webhooks/meta-social', createSocialRouter());
// Gateway de pagamento (077): público, conferido pelo token do gateway guardado no cofre da empresa
app.use('/webhooks/pagamentos', pagamentosWebhookRouter());
app.use('/mcp', createMcpRouter()); // desligado (404) até existir uma chave ZAPDESK_MCP_*_TOKEN

// ---------- proteção contra pedidos vindos de outros sites (CSRF) ----------
// Pedidos que alteram dados (POST/PUT/PATCH/DELETE) em /api só são aceitos se
// vierem da própria página do ZapDesk. Webhooks de pagamento ficam de fora
// (são chamados pelo servidor do gateway e conferidos por assinatura).
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
app.use('/api', (req, res, next) => {
  if (SAFE_METHODS.has(req.method) || req.path.startsWith('/payments/webhook/')) return next();
  if (!sameOrigin(req.headers)) return res.status(403).json({ error: 'Pedido bloqueado: veio de outro site' });
  next();
});
app.use(rastreioAjustes()); // 137: grava audit_log das rotas antigas de usuários/ajustes/disparos (só depois de responder com sucesso)
app.use(filtroRegionalMiddleware()); // 183: ?regional=<id> nas consultas de relatórios e painéis (src/regional-183.js); sem o parâmetro nada muda
app.use(painelTempoReal()); // 142: avisa as telas do painel principal da empresa quando um módulo muda algo (só depois de responder com sucesso)

// ---------- autenticação ----------
function parseCookies(header = '') {
  return Object.fromEntries(header.split(';').map((p) => p.trim().split('=')).filter(([k]) => k).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
}
// Colunas novas (multiempresa/permissões) só se a migração já rodou
const USER_EXTRA = hasColumn('users', 'company_id') ? ', u.company_id, u.is_superadmin, u.permissions' : '';
function userFromCookie(header) {
  const token = parseCookies(header)[COOKIE];
  if (!token) return null;
  const minCreated = Date.now() - SESSION_DAYS * 864e5;
  const u = db.prepare(`
    SELECT u.id, u.name, u.username, u.role${USER_EXTRA} FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token = ? AND u.active = 1 AND s.created_at > ?`).get(hashToken(token), minCreated) || null;
  return u && seg.sessionAlive(hashToken(token), u) ? ativa.aplicarEmpresaAtiva(u, hashToken(token)) : null; // 093: inatividade (se a empresa ligou) e último uso; 111: empresa ativa da sessão
}
function auth(req, res, next) {
  try { return auth1(req, res, next); } catch (err) {
    // um erro aqui deixava a tela de login sem explicação ("Erro"); agora vai para o log e a resposta diz o que falhou
    console.error('auth:', req.originalUrl, err);
    if (res.headersSent) return undefined;
    return res.status(500).json({ error: `Erro interno ao validar a sessão: ${String(err?.message || err).slice(0, 160)}`, code: 'ERRO_AUTH' });
  }
}
function auth1(req, res, next) {
  req.user = userFromCookie(req.headers.cookie);
  if (!req.user) return res.status(401).json({ error: 'Faça login' });
  if (ativa.foraDoAtendimento(req.user, req.originalUrl)) return res.status(403).json({ error: ativa.MSG_ATENDIMENTO, code: 'ATENDIMENTO_DA_EMPRESA_PRINCIPAL' }); // 111
  const lic = req.lic126 ?? (req.lic126 = guardaLicenciado(req.user, req.method, req.originalUrl) || false); // 126 (uma vez por pedido): plano do licenciado (empresa 1 e opções desligadas: nada muda)
  if (lic?.status) return res.status(lic.status).json({ error: lic.error, code: lic.code });
  if (lic?.aviso) res.set('X-Licenciamento-Aviso', encodeURIComponent(lic.aviso));
  if (senhaExpiradaBloqueia(req.user, req.method, req.originalUrl)) return res.status(403).json({ error: MSG_SENHA_EXPIRADA, code: 'SENHA_EXPIRADA' }); // 176: só com a expiração ligada pelo administrador (padrão: desligada)
  next();
}
function admin(req, res, next) {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Apenas administradores' });
  next();
}
// 210: `new Promise` (e não Promise.resolve(fn())) para pegar também o erro lançado ANTES do primeiro await — função
// comum (não async) que dava `throw` escapava deste tratamento e virava a página de erro do Express (500, em inglês,
// com a pilha e os caminhos do servidor fora de produção).
const wrap = (fn) => (req, res) => new Promise((ok) => { ok(fn(req, res)); }).catch((err) => {
  console.error(err);
  res.status(400).json({ error: err.message || 'Erro' });
});

const clientIp = (req) => String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || '';
const LOCK_MIN = 15;
function failures(field, value, lockMin = LOCK_MIN) {
  // Falhas nos últimos 15 min depois do último login certo (093: janela da empresa e desbloqueio pelo administrador)
  const since = Math.floor(Date.now() / 1000) - lockMin * 60;
  // 157: "depois do último login certo" pela ordem do registro (id), não pelo segundo: antes, erros no MESMO segundo do último acerto não contavam
  const lastOkId = db.prepare(`SELECT MAX(id) AS id FROM login_events WHERE ${field} = ? AND ok = 1`).get(value).id || 0;
  const unlock = field === 'username' ? seg.lastUnlock(value) : 0;
  return db.prepare(`SELECT COUNT(*) AS n, MIN(at) AS first FROM login_events WHERE ${field} = ? AND ok = 0 AND at > ? AND id > ?`).get(value, Math.max(since, unlock), lastOkId);
}
/** Confere usuário e senha (com bloqueio por tentativas). Devolve o usuário ou responde com o erro. */
function checkLogin(req, res) {
  const { username, password } = req.body || {};
  const uname = String(username || '').trim().toLowerCase().slice(0, 64);
  const ip = clientIp(req);
  const lp = seg.lockPolicy(uname); // 093: padrão 5 tentativas em 15 min (como antes)
  const byUser = failures('username', uname, lp.bloqueio_min);
  const byIp = failures('ip', ip);
  if (byUser.n >= lp.tentativas || byIp.n >= 20) {
    const first = byUser.n >= lp.tentativas ? byUser.first : byIp.first;
    const wait = Math.max(1, Math.ceil((first + (byUser.n >= lp.tentativas ? lp.bloqueio_min : LOCK_MIN) * 60 - Date.now() / 1000) / 60));
    res.status(429).json({ error: `Muitas tentativas com senha errada. Por segurança, aguarde ${wait} min e tente de novo (ou peça ao administrador para trocar sua senha).` });
    return null;
  }
  const user = db.prepare('SELECT * FROM users WHERE username = ? AND active = 1').get(uname);
  const ok = !!user && bcrypt.compareSync(String(password || ''), user.password_hash);
  db.prepare('INSERT INTO login_events (user_id, username, ip, user_agent, ok, at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(user?.id || null, uname, ip, String(req.headers['user-agent'] || '').slice(0, 200), ok ? 1 : 0, Math.floor(Date.now() / 1000));
  if (!ok) {
    const left = lp.tentativas - (byUser.n + 1);
    res.status(401).json({ error: `Usuário ou senha incorretos${left > 0 && left <= 2 ? `. Restam ${left} tentativa(s) antes do bloqueio temporário.` : ''}` });
    return null;
  }
  if (!ativa.contaLiberada(user)) { res.status(403).json({ error: 'A empresa desta conta está inativa. Fale com a empresa principal.', code: 'EMPRESA_INATIVA' }); return null; } // 111
  return user;
}
// ---------- várias contas no mesmo aparelho (trocar de perfil sem sair) ----------
// zapdesk_session = conta em uso; zapdesk_accounts = todas as contas entradas neste navegador
const ACC_COOKIE = 'zapdesk_accounts';
const MAX_ACCOUNTS = 5;
const isSecure = (req) => req.secure || req.headers['x-forwarded-proto'] === 'https';
const cookieStr = (req, name, value, maxAge) => `${name}=${value}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${maxAge}${isSecure(req) ? '; Secure' : ''}`;
function sessionUser(token) {
  if (!token) return null;
  const u = db.prepare(`SELECT u.id, u.name, u.username, u.role FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token = ? AND u.active = 1 AND s.created_at > ?`).get(hashToken(token), Date.now() - SESSION_DAYS * 864e5) || null;
  return u && seg.sessionAlive(hashToken(token), { ...u, company_id: db.prepare('SELECT company_id FROM users WHERE id = ?').get(u.id)?.company_id }, { touch: false }) ? u : null;
}
/** Contas válidas guardadas neste navegador: [{ token, user }] (a atual entra mesmo se o cookie da lista não existir) */
function accountList(req) {
  const c = parseCookies(req.headers.cookie);
  const tokens = [...new Set([c[COOKIE], ...String(c[ACC_COOKIE] || '').split('.')].filter((x) => /^[a-f0-9]{64}$/.test(x || '')))];
  const seen = new Set();
  return tokens.map((token) => ({ token, user: sessionUser(token) })).filter((a) => a.user && !seen.has(a.user.id) && seen.add(a.user.id));
}
function setAccounts(req, res, current, list) {
  const tokens = [...new Set([current, ...list.map((a) => a.token)].filter(Boolean))].slice(0, MAX_ACCOUNTS);
  res.append('Set-Cookie', current ? cookieStr(req, COOKIE, current, SESSION_DAYS * 86400) : `${COOKIE}=; Path=/; Max-Age=0`);
  res.append('Set-Cookie', tokens.length ? cookieStr(req, ACC_COOKIE, tokens.join('.'), SESSION_DAYS * 86400) : `${ACC_COOKIE}=; Path=/; Max-Age=0`);
}
function newSession(userId, req) {
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)').run(hashToken(token), userId, Date.now());
  if (req) seg.recordSession(hashToken(token), req); // 093: IP e aparelho ("Minhas sessões")
  return token;
}

/**
 * Verificação em duas etapas (M20, src/core/twofa.js). Quem NÃO ligou a 2FA e a regra não alcança passa direto.
 * Quem ligou precisa mandar `code` (6 dígitos do aplicativo ou um código de recuperação) junto com usuário e senha.
 * Administrador sem 2FA (regra padrão desde a migração 082): configuração obrigatória na própria tela de login.
 * Devolve o resultado (com `extra` para a resposta) ou null quando já respondeu sem abrir sessão.
 */
async function secondFactor(req, res, user, context = 'login') {
  const r = await loginStep(user, req.body || {}, { ip: clientIp(req), context }); // 080: envia o código pelo WhatsApp quando é o método
  if (r.ok) return r;
  if (r.body?.setup?.uri) r.body.setup.qr = await qrDataUrl(r.body.setup.uri);
  res.status(r.status).json(r.body);
  return null;
}

app.post('/api/login', async (req, res) => {
  const user = checkLogin(req, res);
  if (!user) return;
  const f = await secondFactor(req, res, user);
  if (!f) return;
  // Se esta pessoa já tinha entrado neste navegador, troca a sessão antiga pela nova
  const others = accountList(req).filter((a) => a.user.id !== user.id);
  setAccounts(req, res, newSession(user.id, req), others);
  seg.afterLogin(user, req); // 093: aparelho novo → auditoria e (se a empresa ligou) aviso no WhatsApp da pessoa; nunca atrasa
  res.json({ ok: true, ...(f.extra || {}) });
});

app.get('/api/accounts', auth, (req, res) => {
  res.json(accountList(req).map((a) => ({ id: a.user.id, name: a.user.name, username: a.user.username, role: a.user.role, current: a.user.id === req.user.id })));
});
app.post('/api/accounts/add', auth, async (req, res) => {
  const user = checkLogin(req, res);
  if (!user) return;
  if (!(await secondFactor(req, res, user, 'add'))) return;
  const list = accountList(req);
  if (list.length >= MAX_ACCOUNTS && !list.some((a) => a.user.id === user.id)) return res.status(400).json({ error: `Dá para guardar até ${MAX_ACCOUNTS} contas neste aparelho` });
  setAccounts(req, res, newSession(user.id, req), list.filter((a) => a.user.id !== user.id));
  seg.afterLogin(user, req); // 093
  res.json({ ok: true, name: user.name });
});
app.post('/api/accounts/switch', auth, (req, res) => {
  const list = accountList(req);
  const target = list.find((a) => a.user.id === Number(req.body?.user_id));
  if (!target) return res.status(404).json({ error: 'Esta conta saiu deste aparelho. Entre de novo com usuário e senha.' });
  setAccounts(req, res, target.token, list);
  res.json({ ok: true, name: target.user.name });
});
app.post('/api/accounts/remove', auth, (req, res) => {
  const list = accountList(req);
  const target = list.find((a) => a.user.id === Number(req.body?.user_id));
  if (!target) return res.json({ ok: true });
  if (target.user.id === req.user.id) return res.status(400).json({ error: 'Para tirar a conta em uso, clique em Sair' });
  db.prepare('DELETE FROM sessions WHERE token = ?').run(hashToken(target.token));
  kickDeadSockets(); // 105
  setAccounts(req, res, parseCookies(req.headers.cookie)[COOKIE], list.filter((a) => a !== target));
  res.json({ ok: true });
});

// Sair: encerra a conta em uso; se houver outra conta neste aparelho, passa para ela. all=true sai de todas.
app.post('/api/logout', (req, res) => {
  const current = parseCookies(req.headers.cookie)[COOKIE];
  const list = accountList(req);
  const all = req.body?.all === true;
  const leaving = all ? list : list.filter((a) => a.token === current);
  if (current && !leaving.some((a) => a.token === current)) leaving.push({ token: current });
  for (const a of leaving) db.prepare('DELETE FROM sessions WHERE token = ?').run(hashToken(a.token));
  kickDeadSockets(); // 105
  const rest = list.filter((a) => !leaving.some((l) => l.token === a.token));
  setAccounts(req, res, rest[0]?.token || null, rest);
  res.json({ ok: true, switched_to: rest[0]?.user.name || null });
});

// Setores de um usuário (vazio = atende todos os setores)
const userDepartments = (userId) => db.prepare('SELECT department_id FROM user_departments WHERE user_id = ?').all(userId).map((r) => r.department_id);

// Cada parte é lida separada: se uma falhar (dado antigo, tabela nova), o painel ainda abre e o erro vai para o log e para `degradado`
app.get('/api/me', auth, (req, res) => {
  const degradado = [];
  const safe = (nome, fn, padrao) => { try { return fn(); } catch (err) { console.error(`/api/me: falha em ${nome}:`, err); degradado.push(nome); return padrao; } };
  const semAtendimento = req.user.atendimento === false;
  const waState = semAtendimento ? null : safe('whatsapp', () => wa.getState(), null);
  res.json({
    ...req.user,
    permissions: safe('permissoes', () => [...userPermissions(req.user)], []),
    server_time: Date.now() / 1000,
    presence: safe('presenca', () => db.prepare('SELECT presence FROM users WHERE id = ?').get(req.user.id)?.presence, null) || 'online',
    privacy: safe('privacidade', () => privacy.privacyOn() && req.user.role !== 'admin', false),
    my_requests: safe('pedidos', () => privacy.myPending(req.user), []),
    ai: safe('ia', () => ai.aiEnabled(), false),
    whatsapp: waState && (req.user.role === 'admin' ? waState : { ...waState, qr: null }), /* P-47: QR de pareamento só para administrador, como no socket */
    team_unread: semAtendimento ? 0 : safe('equipe', () => team.totalUnread(req.user.id), 0),
    departments: safe('setores', () => userDepartments(req.user.id), []),
    wait_alert_minutes: safe('alerta_espera', () => Number(getSetting('wait_alert_minutes') || 0), 0),
    empresa_tela: safe('empresa_tela', () => dadosDeTela(1), null), // 214 (P-211c): site, nome e telefone da empresa para os exemplos da tela
    ...(degradado.length ? { degradado } : {}),
  });
});

// ---------- conversas ----------
app.get('/api/chats', auth, (req, res) => {
  const { filter = 'fila', q = '' } = req.query;
  // Web: todas as conversas, de qualquer status ou atendente, sem filtro extra (só administrador)
  if (filter === 'web' && req.user.role !== 'admin') return res.status(403).json({ error: 'Só o administrador vê todas as conversas.' });
  const where = [];
  const params = { me: req.user.id, q: `%${q}%` };
  // Fila: sem quem ainda está escolhendo setor; atendente com setores vê só os dele (e os sem setor)
  const depts = req.user.role === 'admin' ? [] : userDepartments(req.user.id);
  const deptFilter = depts.length ? `(c.department_id IS NULL OR c.department_id IN (${depts.map(Number).join(',')}))` : '1';
  // Grupos só aparecem se a opção estiver ligada (mesmo os que já entraram antes)
  const groupFilter = getSetting('include_groups') === '1' ? '1' : "c.id NOT LIKE '%@g.us'";
  where.push(groupFilter);
  // Grupo com equipe definida: aparece em "Minhas" para quem acompanha e não passa pela fila
  const isMember = 'EXISTS (SELECT 1 FROM chat_members cm WHERE cm.chat_id = c.id AND cm.user_id = @me)';
  const hasMembers = 'EXISTS (SELECT 1 FROM chat_members cm WHERE cm.chat_id = c.id)';
  if (filter === 'fila') where.push(`c.status = 'fila' AND c.bot_state IS NULL AND ${deptFilter} AND NOT ${hasMembers}`);
  if (filter === 'minhas') where.push(`((c.status = 'atendimento' AND c.assigned_to = @me) OR ${isMember})`);
  // Modo privado: atendente vê só as dele e a fila do setor (na busca, as dos outros aparecem trancadas)
  const priv = privacy.privacyOn() && req.user.role !== 'admin';
  const mineOrQueue = `((c.status = 'atendimento' AND c.assigned_to = @me) OR ${isMember} OR (c.status = 'fila' AND c.bot_state IS NULL AND ${deptFilter} AND NOT ${hasMembers}))`;
  if (filter === 'todas') where.push(priv && !q ? mineOrQueue : `(c.status != 'fechada' OR ${isMember})`);
  if (filter === 'fechadas') where.push(priv && !q ? "c.status = 'fechada' AND c.assigned_to = @me" : "c.status = 'fechada'");
  const tagId = atdc.tagParaFiltro(req.user, req.query.tag); // 112: filtro por etiqueta (só as que a pessoa vê)
  if (tagId) where.push(`EXISTS (SELECT 1 FROM chat_tags ft WHERE ft.chat_id = c.id AND ft.tag_id = ${tagId})`);
  // 222 (P-221c): nome, empresa, última mensagem e etiqueta também são procurados SEM ACENTO ("joao" acha "João"); telefone, documento,
  // contrato e e-mail continuam como eram. O trecho sem acento só roda nas conversas que o LIKE não achou.
  if (q) { params.qn = semAcento(String(q).trim()); where.push(`(c.name LIKE @q OR c.phone LIKE @q OR c.last_message LIKE @q OR c.doc LIKE @q OR c.contract LIKE @q
    OR c.company LIKE @q OR c.email LIKE @q OR EXISTS (SELECT 1 FROM chat_tags ct JOIN tags t ON t.id = ct.tag_id WHERE ct.chat_id = c.id AND t.name LIKE @q)
    OR instr(crm_norm(c.name), @qn) > 0 OR instr(crm_norm(c.company), @qn) > 0 OR instr(crm_norm(c.last_message), @qn) > 0
    OR EXISTS (SELECT 1 FROM chat_tags ct JOIN tags t ON t.id = ct.tag_id WHERE ct.chat_id = c.id AND instr(crm_norm(t.name), @qn) > 0))`); }
  const rows = db.prepare(`
    SELECT c.*, u.name AS assigned_name, d.name AS department_name FROM chats c
    LEFT JOIN users u ON u.id = c.assigned_to LEFT JOIN departments d ON d.id = c.department_id
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY c.last_at DESC LIMIT 300`).all(params).map(withTags).map((c) => privacy.viewFor(req.user, c));
  // 221 (P-219a): a caixa de entrada mostra as 300 de movimento mais recente; quando bate no teto, conta todas as do mesmo filtro
  const teto = rows.length < 300 ? { total: rows.length, limite: 300, cortada: false }
    : ((total) => ({ total, limite: 300, cortada: total > rows.length }))(db.prepare(`SELECT COUNT(*) FROM chats c ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`).pluck().get(params));
  const me = String(Number(req.user.id));
  const counts = db.prepare(`
    SELECT
      SUM(c.status = 'fila' AND c.bot_state IS NULL AND ${deptFilter} AND NOT ${hasMembers}) AS fila,
      SUM((c.status = 'atendimento' AND c.assigned_to = ${me}) OR ${isMember.replace('@me', me)}) AS minhas,
      SUM(${priv ? mineOrQueue.replaceAll('@me', me) : `(c.status != 'fechada' OR ${isMember.replace('@me', me)})`}) AS todas
    FROM chats c WHERE ${groupFilter}`).get();
  res.json({ chats: rows, counts, ...teto });
});

// Modo privado: bloqueia abrir/mexer em conversa de outra pessoa (exceto pedir acesso)
app.use('/api/chats', atdc.etiquetasDoCartao); // 115: cartão da conversa sem as etiquetas de outras equipes
app.use('/api/chats/:id', (req, res, next) => {
  if (req.params.id === 'new' || req.path === '/request') return next();
  const user = userFromCookie(req.headers.cookie);
  if (user && !ativa.atendimentoDaEmpresa(user.company_id)) return res.status(403).json({ error: ativa.MSG_ATENDIMENTO, code: 'ATENDIMENTO_DA_EMPRESA_PRINCIPAL' }); // 111
  const chat = user && getChat(req.params.id);
  if (chat && !privacy.canSee(user, chat)) {
    return res.status(403).json({ error: `Esta conversa está com ${chat.assigned_name || 'outra pessoa'}. Toque em "Solicitar conversa".`, locked: true, chat: privacy.lockedView(chat) });
  }
  next();
});
app.post('/api/chats/:id/request', auth, wrap(async (req, res) => res.json(privacy.requestChat(req.user, req.params.id))));
app.get('/api/requests', auth, (req, res) => res.json({ pending: privacy.pendingFor(req.user), mine: privacy.myPending(req.user) }));
app.post('/api/requests/:id', auth, wrap(async (req, res) => res.json(privacy.decide(req.user, Number(req.params.id), !!req.body?.approve))));

app.get('/api/chats/:id/messages', auth, (req, res) => {
  const chat = getChat(req.params.id);
  if (!chat) return res.status(404).json({ error: 'Conversa não encontrada' });
  const messages = db.prepare(`
    SELECT * FROM (
      SELECT m.*, u.name AS user_name FROM messages m LEFT JOIN users u ON u.id = m.user_id
      WHERE m.chat_id = ? ORDER BY m.ts DESC, m.rowid DESC LIMIT 500
    ) ORDER BY ts ASC`).all(req.params.id);
  if (chat.unread) updateChat(chat.id, { unread: 0 });
  refreshAvatar(chat.id).catch(() => {});
  // Confirmação de leitura: o cliente vê ✓✓ azul (só quando a pessoa está com a conversa aberta na tela)
  if (getSetting('read_receipts') === '1' && req.query.seen !== '0' && !chat.id.endsWith('@g.us')) {
    const unreadMsgs = db.prepare(`SELECT id, ts FROM messages WHERE chat_id = ? AND from_me = 0 AND ts > COALESCE(?, 0)
      AND type NOT IN ('system', 'note') ORDER BY ts DESC LIMIT 50`).all(chat.id, chat.read_at);
    if (unreadMsgs.length) {
      db.prepare('UPDATE chats SET read_at = ? WHERE id = ?').run(unreadMsgs[0].ts, chat.id);
      wa.markRead(unreadMsgs.map((m) => ({ remoteJid: chat.id, id: m.id, fromMe: false }))).catch((err) => console.error('Confirmação de leitura:', err.message));
    }
  }
  res.json({ chat: getChat(chat.id), messages });
});

const upload = multer({
  storage: multer.diskStorage({
    destination: MEDIA_DIR,
    filename: (req, file, cb) => cb(null, `up-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${path.extname(file.originalname).slice(0, 10)}`),
  }),
  limits: { fileSize: 60 * 1024 * 1024 },
});

app.post('/api/chats/:id/messages', auth, upload.single('file'), wrap(async (req, res) => {
  const chat = getChat(req.params.id);
  if (!chat) throw new Error('Conversa não encontrada');
  const text = String(req.body.text || '').trim();
  if (!text && !req.file) throw new Error('Mensagem vazia');

  const signed = getSetting('sign_messages') === '1' && text ? `*${req.user.name}:*\n${text}` : text;
  const quoted = req.body.quoted_id ? db.prepare('SELECT id, from_me, body FROM messages WHERE id = ? AND chat_id = ?').get(String(req.body.quoted_id), chat.id) : null;
  let sent;
  let type = 'text';
  if (req.file) {
    const mime = req.file.mimetype || 'application/octet-stream';
    type = mime.startsWith('image/') ? 'image' : mime.startsWith('video/') ? 'video' : mime.startsWith('audio/') ? 'audio' : 'document';
    sent = await wa.sendMedia(chat.id, { file: req.file.filename, mime, name: req.file.originalname, caption: signed || undefined, quoted });
  } else {
    sent = await wa.sendText(chat.id, signed, quoted);
  }

  bot.humanTookOver(chat.id);
  // Quem responde assume a conversa, se ninguém tiver assumido
  if (chat.status !== 'atendimento' || !chat.assigned_to) {
    updateChat(chat.id, { status: 'atendimento', assigned_to: req.user.id });
  }

  const result = recordMessage({
    chatId: chat.id,
    incoming: false,
    message: {
      id: sent.key.id,
      from_me: 1,
      user_id: req.user.id,
      type,
      body: text || null,
      media_file: req.file?.filename || null,
      media_name: req.file?.originalname || null,
      quoted_id: quoted?.id || null,
      quoted_body: quoted ? (quoted.body || 'Mensagem').slice(0, 300) : null,
      ts: Math.floor(Date.now() / 1000),
    },
  });
  res.json(result?.message || getMessage(sent.key.id));
}));

// ---------- apagar, editar e encaminhar mensagens ----------
function msgOf(chatId, mid) {
  const m = db.prepare('SELECT * FROM messages WHERE id = ? AND chat_id = ?').get(String(mid), chatId);
  if (!m || ['system', 'note'].includes(m.type)) throw new Error('Mensagem não encontrada');
  return m;
}
const emitUpdate = (chatId, id) => bus.emit('msg-update', { chatId, message: getMessage(id) });
app.post('/api/chats/:id/messages/:mid/delete', auth, wrap(async (req, res) => {
  const chat = getChat(req.params.id);
  if (!chat) throw new Error('Conversa não encontrada');
  const m = msgOf(chat.id, req.params.mid);
  const everyone = req.body?.everyone === true;
  if (everyone) {
    if (!m.from_me) throw new Error('Só dá para apagar para todos as mensagens enviadas pela empresa');
    if (Date.now() / 1000 - m.ts > 2 * 24 * 3600) throw new Error('O WhatsApp só deixa apagar para todos até 2 dias depois do envio. Use "Apagar só no ZapDesk".');
    await wa.deleteForEveryone(chat.id, m.id);
    db.prepare('UPDATE messages SET deleted = 1 WHERE id = ?').run(m.id);
    systemNote(chat.id, `${req.user.name} apagou uma mensagem para todos`);
  } else {
    db.prepare('UPDATE messages SET deleted = 3 WHERE id = ?').run(m.id);
  }
  emitUpdate(chat.id, m.id);
  res.json(getMessage(m.id));
}));
app.post('/api/chats/:id/messages/:mid/edit', auth, wrap(async (req, res) => {
  const chat = getChat(req.params.id);
  if (!chat) throw new Error('Conversa não encontrada');
  const m = msgOf(chat.id, req.params.mid);
  const text = String(req.body?.text || '').trim();
  if (!text) throw new Error('A mensagem não pode ficar vazia');
  if (!m.from_me || m.type !== 'text') throw new Error('Só dá para editar mensagens de texto enviadas pela empresa');
  if (m.deleted) throw new Error('Esta mensagem foi apagada');
  if (Date.now() / 1000 - m.ts > 15 * 60) throw new Error('O WhatsApp só deixa editar até 15 minutos depois do envio');
  const signed = getSetting('sign_messages') === '1' && m.user_id ? `*${(db.prepare('SELECT name FROM users WHERE id = ?').get(m.user_id) || req.user).name}:*\n${text}` : text;
  await wa.editMessage(chat.id, m.id, signed);
  db.prepare('UPDATE messages SET body = ?, edited_at = ? WHERE id = ?').run(text, Math.floor(Date.now() / 1000), m.id);
  emitUpdate(chat.id, m.id);
  res.json(getMessage(m.id));
}));
const MIME_BY_EXT = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', mp4: 'video/mp4', mov: 'video/quicktime', '3gp': 'video/3gpp', ogg: 'audio/ogg; codecs=opus', opus: 'audio/ogg; codecs=opus', mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', amr: 'audio/amr', pdf: 'application/pdf', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', txt: 'text/plain', csv: 'text/csv', zip: 'application/zip' };
app.put('/api/chats/:id/members', auth, wrap(async (req, res) => {
  const chat = getChat(req.params.id);
  if (!chat || !chat.id.endsWith('@g.us')) throw new Error('Isso só vale para grupos');
  const ids = [...new Set((Array.isArray(req.body?.ids) ? req.body.ids : []).map(Number).filter(Boolean))];
  const valid = ids.filter((id) => db.prepare('SELECT 1 FROM users WHERE id = ? AND active = 1').get(id));
  setChatMembers(chat.id, valid);
  const names = valid.map((id) => db.prepare('SELECT name FROM users WHERE id = ?').get(id).name);
  systemNote(chat.id, valid.length ? `${req.user.name} definiu a equipe do grupo: ${names.join(', ')}` : `${req.user.name} tirou a equipe do grupo (todos voltam a ver)`);
  const updated = getChat(chat.id);
  bus.emit('chat', updated);
  res.json(updated);
}));
app.post('/api/chats/:id/messages/:mid/redownload', auth, wrap(async (req, res) => {
  const m = db.prepare('SELECT id FROM messages WHERE id = ? AND chat_id = ?').get(String(req.params.mid), req.params.id);
  if (!m) throw new Error('Mensagem não encontrada');
  res.json(await wa.redownload(m.id));
}));
app.post('/api/chats/:id/messages/:mid/forward', auth, wrap(async (req, res) => {
  const chat = getChat(req.params.id);
  if (!chat) throw new Error('Conversa não encontrada');
  const m = msgOf(chat.id, req.params.mid);
  if (m.deleted === 1 || m.deleted === 3) throw new Error('Esta mensagem foi apagada');
  const targets = [...new Set((Array.isArray(req.body?.to) ? req.body.to : []).map(String))].slice(0, 20);
  if (!targets.length) throw new Error('Escolha para quem encaminhar');
  const results = [];
  for (const id of targets) {
    const target = getChat(id);
    if (!target || !privacy.canSee(req.user, target)) { results.push({ id, ok: false, error: 'conversa não encontrada' }); continue; }
    try {
      let sent;
      const isMedia = m.media_file && fs.existsSync(path.join(MEDIA_DIR, path.basename(m.media_file)));
      if (isMedia) {
        const ext = path.extname(m.media_file).slice(1).toLowerCase();
        const mime = MIME_BY_EXT[ext] || ({ image: 'image/jpeg', video: 'video/mp4', audio: 'audio/ogg; codecs=opus', sticker: 'image/webp' }[m.type]) || 'application/octet-stream';
        sent = await wa.sendMedia(target.id, { file: path.basename(m.media_file), mime: m.type === 'document' && !MIME_BY_EXT[ext] ? 'application/octet-stream' : mime, name: m.media_name || `arquivo.${ext}`, caption: m.body || undefined });
      } else if (m.body) {
        sent = await wa.sendText(target.id, m.body);
      } else throw new Error('esta mensagem não tem conteúdo para encaminhar');
      recordMessage({
        chatId: target.id, incoming: false,
        message: { id: sent.key.id, from_me: 1, user_id: req.user.id, type: isMedia ? (m.type === 'gif' ? 'video' : m.type) : 'text', body: m.body || null, media_file: isMedia ? path.basename(m.media_file) : null, media_name: m.media_name || null, ts: Math.floor(Date.now() / 1000) },
      });
      db.prepare('UPDATE messages SET forwarded = 1 WHERE id = ?').run(sent.key.id);
      emitUpdate(target.id, sent.key.id);
      if (target.status !== 'atendimento' || !target.assigned_to) updateChat(target.id, { status: 'atendimento', assigned_to: req.user.id });
      results.push({ id, ok: true, name: target.name || target.phone });
    } catch (err) {
      results.push({ id, ok: false, name: target.name || target.phone, error: err.message });
    }
  }
  res.json(results);
}));

// ---------- contatos: buscar e enviar cartões ----------
function normPhone(p) {
  let d = String(p || '').replace(/\D/g, '');
  if (d.length === 10 || d.length === 11) d = `55${d}`;
  return d;
}
function cleanContacts(list) {
  const out = [];
  for (const c of (Array.isArray(list) ? list : []).slice(0, 10)) {
    const phone = normPhone(c.phone);
    if (phone.length < 12) throw new Error(`Número incompleto: ${c.phone || '(vazio)'} — coloque o DDD`);
    const saved = db.prepare("SELECT name FROM chats WHERE phone = ? AND id NOT LIKE '%@g.us'").get(phone);
    out.push({ name: String(c.name || saved?.name || '').trim().slice(0, 80) || `+${phone}`, phone });
  }
  if (!out.length) throw new Error('Escolha pelo menos um contato');
  return out;
}
const contactsBody = (list) => list.map((c) => `👤 ${c.name} · +${c.phone}`).join('\n');
// Contatos salvos: clientes do ZapDesk (nome + número) e a equipe (quem tem telefone na ficha)
app.get('/api/contacts', auth, (req, res) => {
  const q = String(req.query.q || '').trim();
  const like = `%${q}%`;
  const digits = q.replace(/\D/g, '');
  const rows = db.prepare(`SELECT id, name, phone, avatar FROM chats
    WHERE id LIKE '%@s.whatsapp.net' AND phone IS NOT NULL AND (? = '' OR name LIKE ? OR (? != '' AND phone LIKE ?))
    ORDER BY (name IS NULL), name COLLATE NOCASE, last_at DESC LIMIT 80`).all(q, like, digits, `%${digits}%`);
  res.json(rows);
});
app.post('/api/chats/:id/contacts', auth, wrap(async (req, res) => {
  const chat = getChat(req.params.id);
  if (!chat) throw new Error('Conversa não encontrada');
  const list = cleanContacts(req.body?.contacts);
  const sent = await wa.sendContacts(chat.id, list);
  bot.humanTookOver(chat.id);
  if (chat.status !== 'atendimento' || !chat.assigned_to) updateChat(chat.id, { status: 'atendimento', assigned_to: req.user.id });
  const result = recordMessage({
    chatId: chat.id, incoming: false,
    message: { id: sent.key.id, from_me: 1, user_id: req.user.id, type: 'contact', body: contactsBody(list), contacts: JSON.stringify(list.map((c) => ({ name: c.name, phones: [c.phone] }))), ts: Math.floor(Date.now() / 1000) },
  });
  res.json(result?.message || getMessage(sent.key.id));
}));

app.post('/api/chats/new', auth, wrap(async (req, res) => {
  let digits = String(req.body.phone || '').replace(/\D/g, '');
  if (digits.length === 10 || digits.length === 11) digits = `55${digits}`; // número brasileiro sem DDI
  if (digits.length < 12) throw new Error('Informe o número com DDD');
  const jid = await wa.checkNumber(digits);
  if (!jid) throw new Error('Este número não tem WhatsApp');
  const existing = getChat(jid);
  const busy = existing && privacy.busyWith(req.user, existing);
  if (busy) throw new Error(`Este contato já tem um atendente: ${busy} está atendendo agora. Se precisar, procure pelo número e toque em "Solicitar conversa".`);
  if (existing && !privacy.canSee(req.user, existing) && !privacy.canTakeDirect(req.user, existing)) {
    throw new Error('Este contato está na fila de outro setor. Procure pelo número na busca e toque em "Solicitar conversa".');
  }
  if (existing && existing.status !== 'atendimento') { ensureTicket(jid); systemNote(jid, `${req.user.name} iniciou um novo atendimento`); }
  db.prepare(`INSERT OR IGNORE INTO chats (id, phone, name, status, last_at) VALUES (?, ?, ?, 'atendimento', ?)`)
    .run(jid, jid.split('@')[0], req.body.name || null, Math.floor(Date.now() / 1000));
  const chat = updateChat(jid, { status: 'atendimento', assigned_to: req.user.id });
  res.json(chat);
}));

app.get('/api/groups', auth, wrap(async (req, res) => res.json(await wa.listGroups())));
// membros dos grupos do WhatsApp
app.get('/api/wa-groups/:jid', auth, wrap(async (req, res) => res.json(await wa.groupInfo(req.params.jid))));
app.post('/api/wa-groups/:jid/fix-delivery', auth, wrap(async (req, res) => { await wa.resetGroupKeys(req.params.jid); res.json({ ok: true }); }));
app.get('/api/wa-groups/:jid/invite', auth, wrap(async (req, res) => res.json({ link: await wa.groupInviteLink(req.params.jid) })));
app.post('/api/wa-groups/:jid/participants', auth, wrap(async (req, res) => {
  const action = String(req.body?.action || 'add');
  if (action !== 'add' && req.user.role !== 'admin') throw new Error('Só administradores podem remover ou promover membros');
  const people = (Array.isArray(req.body?.people) ? req.body.people : String(req.body?.people || '').split(/[\n,;]+/)).slice(0, 50);
  if (!people.filter((p) => String(p).trim()).length) throw new Error('Informe pelo menos um número');
  const results = await wa.groupParticipants(req.params.jid, people, action, { inviteOnFail: req.body?.invite !== false });
  const ok = results.filter((r) => r.ok).length;
  if (ok && getChat(req.params.jid)) {
    const verb = { add: 'adicionou', remove: 'removeu', promote: 'tornou administrador(es)', demote: 'tirou de administrador' }[action];
    systemNote(req.params.jid, `${req.user.name} ${verb} ${results.filter((r) => r.ok).map((r) => r.input.includes('@') ? r.input.split('@')[0] : r.input).join(', ')}`);
  }
  res.json(results);
}));
app.post('/api/groups/open', auth, wrap(async (req, res) => {
  const group = (await wa.listGroups()).find((g) => g.id === req.body.id);
  if (!group) throw new Error('Grupo não encontrado');
  db.prepare(`INSERT OR IGNORE INTO chats (id, name, status, last_at) VALUES (?, ?, 'fila', ?)`)
    .run(group.id, `👥 ${group.name}`, Math.floor(Date.now() / 1000));
  res.json(updateChat(group.id, { status: 'atendimento', assigned_to: req.user.id }));
}));

// Estado da IA (Lion) na conversa: consultar, pausar e retomar (retomada sempre manual)
app.get('/api/chats/:id/ia', auth, (req, res) => {
  const chat = getChat(req.params.id);
  if (!chat) return res.status(404).json({ error: 'Conversa não encontrada' });
  res.json(aiInfo(chat));
});
app.post('/api/chats/:id/ia', auth, wrap(async (req, res) => {
  if (!getChat(req.params.id)) return res.status(404).json({ error: 'Conversa não encontrada' });
  if (req.body.acao === 'pausar') pauseAI(req.params.id, req.user.name);
  else if (req.body.acao === 'retomar') resumeAI(req.params.id, req.user.name);
  else return res.status(400).json({ error: 'Ação inválida (use pausar ou retomar)' });
  res.json(aiInfo(getChat(req.params.id)));
}));

app.post('/api/chats/:id/assign', auth, (req, res) => {
  const chat = getChat(req.params.id);
  if (!chat) return res.status(404).json({ error: 'Conversa não encontrada' });
  if (req.body.department_id !== undefined) {
    const dept = db.prepare('SELECT * FROM departments WHERE id = ?').get(req.body.department_id);
    if (!dept) return res.status(400).json({ error: 'Setor inválido' });
    updateChat(chat.id, { status: 'fila', assigned_to: null, department_id: dept.id, bot_state: null });
    systemNote(chat.id, `${req.user.name} transferiu para o setor ${dept.name}`);
    bus.emit('queued', { chat: getChat(chat.id) });
    return res.json(getChat(chat.id));
  }
  const userId = req.body.user_id === undefined ? req.user.id : req.body.user_id;
  if (userId === null) {
    updateChat(chat.id, { status: 'fila', assigned_to: null });
    systemNote(chat.id, `${req.user.name} devolveu a conversa para a fila`);
  } else {
    const target = db.prepare('SELECT id, name FROM users WHERE id = ? AND active = 1').get(userId);
    if (!target) return res.status(400).json({ error: 'Usuário inválido' });
    updateChat(chat.id, { status: 'atendimento', assigned_to: target.id, bot_state: null });
    systemNote(chat.id, target.id === req.user.id ? `${req.user.name} assumiu a conversa` : `${req.user.name} transferiu para ${target.name}`);
  }
  res.json(getChat(chat.id));
});

app.post('/api/chats/:id/close', auth, wrap(async (req, res) => {
  const chat = getChat(req.params.id);
  if (!chat) throw new Error('Conversa não encontrada');
  const motivo = atd.checkCloseReason(req.body); // 100: motivo de encerramento (obrigatório só se ligado)
  updateChat(chat.id, { status: 'fechada', unread: 0, bot_state: null });
  db.prepare('UPDATE chats SET waiting_since = NULL, wait_alerted = 0 WHERE id = ?').run(chat.id);
  const ticketId = ensureTicket(chat.id);
  db.prepare('UPDATE tickets SET closed_at = ?, closed_by = ?, assigned_to = COALESCE(?, ?), department_id = ? WHERE id = ?')
    .run(Math.floor(Date.now() / 1000), req.user.id, chat.assigned_to, req.user.id, chat.department_id, ticketId);
  atd.saveCloseReason(ticketId, motivo);
  systemNote(chat.id, `${req.user.name} finalizou o atendimento${motivo ? ` (motivo: ${motivo.name})` : ''}`);
  bus.emit('ticket-closed', { ticketId });
  if (req.body?.silent !== true) await bot.onClose(chat.id);
  res.json(getChat(chat.id));
}));

// ---------- fiscalização ----------
const SUP_KEYS = ['sup_enabled', 'sup_phone', 'sup_ai_eval', 'sup_ai_min', 'sup_rating_max', 'sup_wait_minutes', 'sup_daily', 'sup_daily_hour'];
app.get('/api/supervisor', auth, admin, (req, res) => {
  res.json({ ...Object.fromEntries(SUP_KEYS.map((k) => [k, getSetting(k)])), ai: ai.aiEnabled() });
});
app.put('/api/supervisor', auth, admin, (req, res) => {
  const b = req.body || {};
  for (const k of ['sup_enabled', 'sup_ai_eval', 'sup_daily']) if (b[k] !== undefined) setSetting(k, b[k] ? '1' : '0');
  if (b.sup_phone !== undefined) setSetting('sup_phone', String(b.sup_phone).replace(/\D/g, '').slice(0, 15));
  const n = (k, lo, hi) => { if (b[k] !== undefined) setSetting(k, String(Math.max(lo, Math.min(hi, Math.round(Number(b[k]) || 0))))); };
  n('sup_ai_min', 0, 10); n('sup_rating_max', 0, 5); n('sup_wait_minutes', 0, 480); n('sup_daily_hour', 0, 23);
  res.json({ ok: true });
});
app.post('/api/supervisor/test', auth, admin, wrap(async (req, res) => {
  await supervisor.notifySupervisor('✅ *Teste da fiscalização do ZapDesk*\nOs alertas de atendimentos com nota baixa e de clientes esperando vão chegar neste número.', { force: true });
  res.json({ ok: true });
}));
app.post('/api/supervisor/summary', auth, admin, wrap(async (req, res) => {
  await supervisor.notifySupervisor(supervisor.dailySummary(), { force: true });
  res.json({ ok: true });
}));
app.get('/api/supervisor/tickets', auth, admin, (req, res) => res.json(supervisor.recentTickets({ low: req.query.low === '1' })));
app.post('/api/supervisor/tickets/:id/evaluate', auth, admin, wrap(async (req, res) => {
  if (!ai.aiEnabled()) throw new Error('Cadastre a chave da Claude em Configurações › IA e geral');
  const fb = await supervisor.evaluate(Number(req.params.id), { alert: false });
  if (!fb) throw new Error('Não há conversa do cliente para avaliar neste atendimento');
  res.json(fb);
}));

// ---------- relatórios e acessos ----------
// Filtros do relatório: days (atalho) ou from/to (AAAA-MM-DD, horário de Cuiabá), user, dept
function reportFilters(q) {
  const day = (s, end) => (/^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) ? Math.floor(new Date(`${s}T${end ? '23:59:59' : '00:00:00'}-04:00`).getTime() / 1000) : null);
  return { days: q.days, from: day(q.from, false), to: day(q.to, true), user: q.user || null, dept: q.dept ?? null, q: String(q.q ?? '').slice(0, 80) }; // 215: `q` procura em todos os atendimentos do período
}
app.get('/api/reports', auth, admin, (req, res) => res.json(report(reportFilters(req.query))));
// Planilha (abre no Excel): lista de atendimentos com os mesmos filtros
app.get('/api/reports.csv', auth, admin, (req, res) => {
  const r = report({ ...reportFilters(req.query), listaLimite: 0 }); // 215 (P-212c): a planilha leva TODOS os atendimentos do filtro (antes parava em 2.000, sem avisar)
  // 225 (P-219e): formatador criado uma vez — toLocaleString montava um novo a cada data (duas por atendimento: 3,8 s na planilha de 30 mil); o texto é o mesmo
  const fmtData225 = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Cuiaba', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
  const fmt = (s) => (s ? fmtData225.format(new Date(s * 1000)) : '');
  const mins = (s) => (s == null ? '' : String(Math.round(s / 60)));
  const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [['Aberto em', 'Finalizado em', 'Cliente', 'Telefone', 'Setor', 'Atendente', '1ª resposta (min)', 'Duração (min)', 'Nota'].map(cell).join(';')];
  for (const t of r.lista) lines.push([fmt(t.opened_at), fmt(t.closed_at), t.cliente, fmtTel(t.phone), t.setor || 'Sem setor', t.atendente || '', mins(t.primeira_resposta), mins(t.duracao), t.rating ?? ''].map(cell).join(';'));
  res.attachment(`relatorio-atendimentos-${new Date().toISOString().slice(0, 10)}.csv`);
  res.type('text/csv; charset=utf-8').send(`\ufeff${lines.join('\r\n')}`);
});
app.get('/api/logins', auth, admin, (req, res) => {
  res.json(db.prepare(`SELECT e.*, u.name AS user_name FROM login_events e LEFT JOIN users u ON u.id = e.user_id
    ORDER BY e.id DESC LIMIT 150`).all());
});

// ---------- ficha do cliente e etiquetas ----------
app.get('/api/tags', auth, (req, res) => res.json(atdc.tagsVisiveis(req.user))); // 112: etiquetas gerais + as da equipe
app.post('/api/tags', auth, (req, res) => {
  try { res.json(atdc.createTag(req.user, req.body || {})); } catch (err) { res.status(err.status || 400).json({ error: err.message }); }
});
app.delete('/api/tags/:id', auth, admin, (req, res) => {
  db.prepare('DELETE FROM tags WHERE id = ?').run(req.params.id);
  res.json(db.prepare('SELECT * FROM tags ORDER BY name').all());
});
app.patch('/api/chats/:id/profile', auth, (req, res) => {
  const chat = getChat(req.params.id);
  if (!chat) return res.status(404).json({ error: 'Conversa não encontrada' });
  const fields = ['name', 'doc', 'contract', 'company', 'email', 'notes'];
  for (const f of fields) {
    if (req.body?.[f] === undefined) continue;
    let v = String(req.body[f] || '').trim().slice(0, f === 'notes' ? 2000 : 120) || null;
    db.prepare(`UPDATE chats SET ${f} = ? WHERE id = ?`).run(v, chat.id);
    if (f === 'name') db.prepare('UPDATE chats SET name_locked = ? WHERE id = ?').run(v ? 1 : 0, chat.id);
  }
  const updated = getChat(chat.id);
  bus.emit('chat', updated);
  res.json(updated);
});
app.put('/api/chats/:id/tags', auth, (req, res) => {
  const chat = getChat(req.params.id);
  if (!chat) return res.status(404).json({ error: 'Conversa não encontrada' });
  atdc.setChatTags(req.user, chat.id, req.body?.ids); // 112: mantém as etiquetas de outras equipes
  const updated = getChat(chat.id);
  bus.emit('chat', updated);
  res.json(updated);
});

// ---------- disparos em massa (só administradores) ----------
const bcLocal = (s) => {
  // "AAAA-MM-DDTHH:MM" no horário de Cuiabá
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(String(s || ''))) throw new Error('Escolha a data e a hora do envio');
  return Math.floor(new Date(`${s}:00-04:00`).getTime() / 1000);
};
function bcFields(body, user = null) {
  const bodies = (Array.isArray(body.bodies) ? body.bodies : [body.bodies]).map((x) => String(x || '').slice(0, 4000)).filter((x) => x.trim()).slice(0, 5);
  if (!bodies.length) throw new Error('Escreva a mensagem');
  const name = String(body.name || '').trim().slice(0, 80);
  if (!name) throw new Error('Dê um nome ao disparo (ex.: Feliz Natal 2026)');
  const int = (v, lo, hi, def) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : def; };
  const aud = body.audience || {};
  const audience = {
    type: ['all', 'tags', 'recent', 'segment'].includes(aud.type) ? aud.type : 'all',
    tags: (aud.tags || []).map(Number).filter(Boolean),
    excludeTags: (aud.excludeTags || []).map(Number).filter(Boolean),
    days: int(aud.days, 1, 3650, 365),
  };
  if (audience.type === 'tags' && !audience.tags.length) throw new Error('Escolha pelo menos uma etiqueta');
  // segmento do CRM: confere empresa, permissão e se está ativo (só alimenta a lista; o envio segue igual)
  if (audience.type === 'segment') Object.assign(audience, crmSeg.broadcastAudience(companyOf(user), { type: 'user', user }, aud.segment_id));
  const f = {
    name, bodies: JSON.stringify(bodies), audience: JSON.stringify(audience), send_at: bcLocal(body.send_at),
    min_delay: int(body.min_delay, 10, 600, 25), max_delay: int(body.max_delay, 10, 900, 60),
    hour_start: int(body.hour_start, 0, 23, 8), hour_end: int(body.hour_end, 1, 24, 20),
    batch_size: int(body.batch_size, 0, 500, 40), batch_pause: int(body.batch_pause, 1, 180, 10),
    daily_limit: int(body.daily_limit, 1, 5000, 400),
    optout_footer: body.optout_footer ? 1 : 0, repeat_yearly: body.repeat_yearly ? 1 : 0,
    media_file: body.media_file || null, media_name: body.media_name || null, media_mime: body.media_mime || null,
  };
  if (f.max_delay < f.min_delay) f.max_delay = f.min_delay;
  if (f.hour_end <= f.hour_start) throw new Error('O horário final precisa ser depois do inicial');
  if (f.media_file && !/^up-[\w.-]+$/.test(f.media_file)) throw new Error('Arquivo inválido');
  return f;
}
const bcRow = (b) => ({ ...b, bodies: JSON.parse(b.bodies), audience: JSON.parse(b.audience), stats: broadcast.stats(b.id) });
app.get('/api/broadcasts', auth, admin, (req, res) => {
  const list = db.prepare(`SELECT b.*, u.name AS created_by_name FROM broadcasts b LEFT JOIN users u ON u.id = b.created_by
    ORDER BY CASE b.status WHEN 'enviando' THEN 0 WHEN 'pausado' THEN 1 WHEN 'agendado' THEN 2 ELSE 3 END, b.send_at DESC LIMIT 100`).all();
  const total = list.length < 100 ? list.length : db.prepare('SELECT COUNT(*) FROM broadcasts').pluck().get(); // 222 (P-221a): a lista mostra 100; quando bate no teto, conta todos
  res.json({ list: list.map(bcRow), total, limite: 100, cortada: total > list.length, engine: broadcast.engineInfo(), optouts: db.prepare('SELECT COUNT(*) AS n FROM broadcast_optout').get().n });
});
app.post('/api/broadcasts/count', auth, admin, wrap(async (req, res) => {
  const aud = req.body?.audience || {};
  res.json({ n: broadcast.audienceCount(aud.type === 'segment' ? { ...aud, ...crmSeg.broadcastAudience(companyOf(req.user), { type: 'user', user: req.user }, aud.segment_id) } : aud) });
}));
app.post('/api/broadcasts/media', auth, admin, upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Nenhum arquivo' });
  res.json({ media_file: req.file.filename, media_name: req.file.originalname, media_mime: req.file.mimetype });
});
app.post('/api/broadcasts', auth, admin, wrap(async (req, res) => {
  const f = bcFields(req.body || {}, req.user);
  const id = db.prepare(`INSERT INTO broadcasts (name, bodies, audience, send_at, min_delay, max_delay, hour_start, hour_end, batch_size, batch_pause,
      daily_limit, optout_footer, repeat_yearly, media_file, media_name, media_mime, created_by, created_at)
    VALUES (@name, @bodies, @audience, @send_at, @min_delay, @max_delay, @hour_start, @hour_end, @batch_size, @batch_pause,
      @daily_limit, @optout_footer, @repeat_yearly, @media_file, @media_name, @media_mime, @created_by, @created_at)`)
    .run({ ...f, created_by: req.user.id, created_at: Math.floor(Date.now() / 1000) }).lastInsertRowid;
  const segAud = JSON.parse(f.audience);
  if (segAud.type === 'segment') crmSeg.markUsedInBroadcast(companyOf(req.user), { type: 'user', user: req.user }, segAud.segment_id, id);
  bus.emit('broadcast', { id });
  res.json(bcRow(db.prepare('SELECT * FROM broadcasts WHERE id = ?').get(id)));
}));
app.put('/api/broadcasts/:id', auth, admin, wrap(async (req, res) => {
  const b = db.prepare('SELECT * FROM broadcasts WHERE id = ?').get(req.params.id);
  if (!b) throw new Error('Disparo não encontrado');
  if (b.started_at) throw new Error('Este disparo já começou; não dá mais para editar. Cancele e crie outro.');
  const f = bcFields(req.body || {}, req.user);
  db.prepare(`UPDATE broadcasts SET ${Object.keys(f).map((k) => `${k} = @${k}`).join(', ')} WHERE id = @id`).run({ ...f, id: b.id });
  const segAud = JSON.parse(f.audience);
  if (segAud.type === 'segment') crmSeg.markUsedInBroadcast(companyOf(req.user), { type: 'user', user: req.user }, segAud.segment_id, b.id);
  bus.emit('broadcast', { id: b.id });
  res.json(bcRow(db.prepare('SELECT * FROM broadcasts WHERE id = ?').get(b.id)));
}));
app.post('/api/broadcasts/:id/:act', auth, admin, wrap((req, res) => {
  const id = Number(req.params.id);
  const fn = ({ pause: broadcast.pause, resume: broadcast.resume, cancel: broadcast.cancel, retry: broadcast.retryFailed })[req.params.act];
  if (!fn || !id) throw new Error('Ação inválida');
  const n = fn(id);
  res.json({ ok: true, n: n ?? null });
}));
app.delete('/api/broadcasts/:id', auth, admin, wrap((req, res) => {
  const b = db.prepare('SELECT status FROM broadcasts WHERE id = ?').get(req.params.id);
  if (!b) throw new Error('Disparo não encontrado');
  if (b.status === 'enviando') throw new Error('Pause ou cancele antes de apagar');
  db.prepare('DELETE FROM broadcasts WHERE id = ?').run(req.params.id);
  bus.emit('broadcast', { id: Number(req.params.id) });
  res.json({ ok: true });
}));
app.get('/api/broadcasts/:id/recipients', auth, admin, (req, res) => {
  const st = String(req.query.status || '');
  const list = db.prepare(`SELECT chat_id, name, phone, status, error, sent_at, delivered_at, read_at, (SELECT m.status FROM messages m WHERE m.id = broadcast_recipients.message_id) AS wa_status FROM broadcast_recipients
    WHERE broadcast_id = ? AND (? = '' OR status = ?) ORDER BY sent_at DESC, rowid LIMIT 2000`).all(req.params.id, st, st);
  if (req.query.com_total !== '1') return res.json(list); // a rota devolve a lista pura, como sempre
  // 222 (P-221a): com ?com_total=1 devolve { list, total, limite, cortada } para a tela avisar o corte dos 2.000
  const total = list.length < 2000 ? list.length : db.prepare("SELECT COUNT(*) FROM broadcast_recipients WHERE broadcast_id = ? AND (? = '' OR status = ?)").pluck().get(req.params.id, st, st);
  res.json({ list, total, limite: 2000, cortada: total > list.length });
});
// Envia um teste para um número (o seu, por exemplo) antes de disparar para todos
app.post('/api/broadcasts/test', auth, admin, wrap(async (req, res) => {
  const f = bcFields({ ...req.body, send_at: req.body?.send_at || '2000-01-01T00:00' }, req.user);
  const digits = String(req.body.phone || '').replace(/\D/g, '');
  if (digits.length < 10) throw new Error('Digite o número com DDD para o teste');
  const full = digits.length <= 11 ? `55${digits}` : digits;
  const jid = await wa.checkNumber(full);
  if (!jid) throw new Error('Esse número não tem WhatsApp');
  const chat = db.prepare('SELECT name FROM chats WHERE id = ?').get(jid);
  await broadcast.sendTest(f, jid, chat?.name || req.body.test_name || 'Cliente');
  res.json({ ok: true });
}));
app.get('/api/broadcasts/optouts', auth, admin, (req, res) => {
  res.json(db.prepare('SELECT o.chat_id, o.at, c.name, c.phone FROM broadcast_optout o LEFT JOIN chats c ON c.id = o.chat_id ORDER BY o.at DESC').all());
});
app.delete('/api/broadcasts/optouts/:chatId', auth, admin, (req, res) => {
  db.prepare('DELETE FROM broadcast_optout WHERE chat_id = ?').run(req.params.chatId);
  res.json({ ok: true });
});

// ---------- módulo comercial: preços, cotações, reservas, aprovação, checkout ----------
app.post('/api/payments/webhook/:provider', paymentWebhookHandler);
app.use('/api/lion', lionRouter({
  auth,
  sendText: (jid, text) => wa.sendText(jid, text),
  recordOutgoing: (chatId, sent, text, user) => recordMessage({ chatId, incoming: false, message: { id: sent.key.id, from_me: 1, user_id: user.id, type: 'text', body: text, ts: Math.floor(Date.now() / 1000) } }),
}));
app.use('/api/flow', flowRouter({ auth }));
app.use('/api/crm', pessoasRouter({ auth })); // 169: /api/crm/pessoas/...
app.use('/api/crm', crmRouter({
  auth,
  sendText: (jid, text) => wa.sendText(jid, text),
  recordOutgoing: (chatId, sent, text, user) => recordMessage({ chatId, incoming: false, message: { id: sent.key.id, from_me: 1, user_id: user.id, type: 'text', body: text, ts: Math.floor(Date.now() / 1000) } }),
}));

app.use('/api/contracts', contractsRouter({
  auth,
  sendText: (jid, text) => wa.sendText(jid, text),
  recordOutgoing: (chatId, sent, text, user) => recordMessage({ chatId, incoming: false, message: { id: sent.key.id, from_me: 1, user_id: user.id, type: 'text', body: text, ts: Math.floor(Date.now() / 1000) } }),
}));
mountPublicContracts(app, { note: (chatId, text) => { if (getChat(chatId)) systemNote(chatId, text); } });

// ---------- saúde do sistema (Missão 016) ----------
// /healthz: usado pelo Docker para saber se o ZapDesk está respondendo (sem detalhes públicos)
app.get('/healthz', (req, res) => {
  try { db.prepare('SELECT 1').get(); res.set('Cache-Control', 'no-store').json({ ok: true, build: '164' }); } catch { res.status(503).json({ ok: false }); }
});
// Canal oficial do WhatsApp: estado e verificação de credenciais (somente leitura; não liga nada e não mostra segredos)
// Pedidos de ação feitos pelo Claude (MCP): um administrador aprova ou recusa
// Credenciais do canal oficial cadastradas pelo painel (cifradas; o valor nunca volta para a tela)
app.get('/api/canal-oficial/credenciais', auth, admin, (req, res) => res.json(listarCreds()));
app.post('/api/canal-oficial/credenciais', auth, admin, wrap(async (req, res) => {
  const nome = String(req.body.nome || '');
  if (req.body.acao === 'remover') { removerCred(nome, req.user.id); mcpAudit('painel', 'credencial', true, req.ip, `${nome} removida por ${req.user.name}`); }
  else { salvarCred(nome, req.body.valor, req.user.id); mcpAudit('painel', 'credencial', true, req.ip, `${nome} cadastrada por ${req.user.name}`); }
  res.json(listarCreds());
}));
app.get('/api/mcp/chaves', auth, admin, (req, res) => res.json(keyStatus()));
app.post('/api/mcp/chaves', auth, admin, wrap(async (req, res) => {
  if (req.body.acao === 'revogar') { revokeKey(req.body.tipo, req.user.name); return res.json(keyStatus()); }
  res.json({ chave: generateKey(req.body.tipo, req.user.name), aviso: 'Guarde agora: esta chave não será mostrada de novo.' });
}));
app.get('/api/mcp/aprovacoes', auth, admin, (req, res) => res.json(listApprovals()));
app.post('/api/mcp/aprovacoes/:id', auth, admin, wrap(async (req, res) => {
  res.json(await decideApproval(req.params.id, req.body.decisao === 'aprovar', req.user.name));
}));
app.get('/api/canal-oficial', auth, admin, (req, res) => res.json(canalStatus()));
app.post('/api/canal-oficial/verificar', auth, admin, wrap(async (req, res) => {
  const prov = perfilAlvo();
  const r = prov === 'telnyx' ? await waTelnyx.check() : await waCloud.check(prov);
  res.json(canalStatus(r));
}));

app.get('/api/system/health', auth, admin, (req, res) => {
  const h = system.healthChecks({ waState: wa.getState() });
  res.json({ ...h, errors: system.recentErrors(Math.floor(Date.now() / 1000) - 24 * 3600).slice(-30).reverse() });
});
// A cada 10 minutos: se algo virou "erro", avisa os administradores no celular
const adminIds = () => db.prepare("SELECT id FROM users WHERE role = 'admin' AND active = 1 AND COALESCE(company_id, 1) = 1").all().map((u) => u.id); // 111: alertas do servidor só para a empresa principal
const healthTick = () => {
  try {
    const { checks } = system.healthChecks({ waState: wa.getState() });
    for (const a of system.alertsFor(checks)) push.notifyUsers(adminIds(), { title: a.title, body: a.body }).catch(() => {});
  } catch (err) { console.error('Saúde do sistema:', err.message); }
};
setTimeout(healthTick, 5 * 60 * 1000).unref();
setInterval(healthTick, 10 * 60 * 1000).unref();
// Pedidos de acesso ao site: fotos do documento apagadas 180 dias depois da decisão (LGPD)
setInterval(() => { try { portalAccess.purgeOldAccessFiles(); } catch (err) { console.error('Portal (acessos):', err.message); } }, 12 * 3600 * 1000).unref();

// Relatório de saúde do WhatsApp para o Dropbox (ver src/saude-whatsapp.js)
agendarRelatorio({
  gerar: () => relatorioSaude({ banco: db, estado: wa.getState(), fuso: getSetting('timezone') || 'America/Cuiaba' }),
  // M23: o resultado vai para o log da Central de integrações (sucesso no máximo 1 vez por dia; erro sempre)
  enviar: async (caminho, texto) => {
    try {
      const enviado = await backup.dropboxEnviarTexto(caminho, texto);
      if (enviado !== false) logIntegration(1, 'dropbox_diagnostico', true, 'Relatório de saúde enviado ao Dropbox', { dedupe: 86400 });
      return enviado;
    } catch (err) {
      logIntegration(1, 'dropbox_diagnostico', false, `Falha ao enviar o relatório: ${err.message}`);
      throw err;
    }
  },
  caminho: caminhoRelatorio(process.env.DROPBOX_PASTA_DIAGNOSTICO),
});

// Chat do site (público) e seus ajustes (administrador)
mountWebchat(app);
// Portal do cliente e do fornecedor: formulários do site (público) e aba Solicitações (equipe). Ver docs/PORTAL.md
mountPortal(app);
app.use('/api/portal', portalRouter({ auth }));
app.use('/api/licitacoes', licitacoesRouter({ auth }));
app.use('/api/tarefas', tarefasRouter({ auth }));
app.use('/api/empresas', empresasRouter({ auth }));
app.use('/api/faturamento', faturamentoRouter({ auth }));
app.use('/api/faturamento', faturamentoCompletoRouter({ auth })); // 168
app.use('/api/caixa', caixaRouter({ auth }));
app.use('/api/cobranca', cobrancaRouter({ auth })); // 088: encargos, acordos, régua e aging (docs/COBRANCA.md)
app.use('/api/financas', finGestaoRouter({ auth })); // 103: docs/FIN-GESTAO.md
app.use('/api/manutencao', manutencaoRouter({ auth }));
app.use('/api/sinistros', sinistrosRouter({ auth }));
app.use('/api/combustivel', combustivelRouter({ auth }));
app.use('/api/logistica', logisticaRouter({ auth }));
app.use('/api/assistencia', assistenciaRouter({ auth })); // Assistência 24h (Frota › 🆘)
app.use('/api/rent', racRouter({ auth })); // 169: /api/rent/rac/...
app.use('/api/rent', rentRouter({ auth })); // 086: SAL RENT — disponibilidade, bloqueios, prorrogação, fechamento, lista de espera
app.use('/api/compras', comprasRouter({ auth }));
app.use('/api/compras', suprimentosRouter({ auth })); // 094
app.use('/api/compras', estoqueAvancadoRouter({ auth })); // 110
app.use('/api/rh', rh.rhRouter({ auth }));
app.use('/api/rh', rhPessoalRouter({ auth })); // 089
app.use('/api/rh', rhGestaoRouter({ auth })); // 104
app.use('/api/rh', rhMudancaFuncaoRouter({ auth })); // 112
app.use('/api/juridico', auth, decisoes172.guardaJuridicoP55); // 172 (P-55): restrito às unidades não vê o Jurídico (registros sem unidade)
app.use('/api/decisoes-172', decisoes172.decisoesRouter({ auth })); // 172: padrões das decisões de 21/12/2026, setores próprios, envio do pedido de compra
app.use('/api/decisoes-178', decisoes178Router({ auth })); // 178: padrões das decisões delegadas de 22/12/2026 (conferência e aplicar)
app.use('/api/reservas-174', reservas174Router({ auth })); app.use('/api/faturamento', faturamento174Router({ auth })); app.use('/api/crm-174', crm174Router({ auth })); // 174: mapa/kanban/veículo da reserva, substituir fatura/alterar empresa, carteira e anexos do condutor
app.use('/api/reservas-175', reservas175Router({ auth })); // 175: anexos, PDF e e-mail da reserva (src/reservas-175.js)
app.use('/api/regional-183', regional183Router({ auth })); app.use('/api/tarifa-calendario', tarifaCalendarioRouter({ auth })); // 183
app.use('/api/sistema-176', sistema176Router({ auth })); app.use('/api/frente-176', frente176Router({ auth })); // 176: regras de senha, regionais, preferências, logo por empresa; PDF da reserva pelo WhatsApp; sugestão da apólice no Financeiro
app.use('/api/locavia-186', locavia186Router({ auth })); // 186: cadastros e relatórios que faltavam das telas do LOCAVIA (src/locavia-186.js)
app.use('/api/crm-196', crm196Router({ auth })); // 196: restrição por carteira (src/crm/carteira-196.js)
app.use('/api/locavia-187', locavia187Router({ auth })); // 187: lacunas restantes das telas do LOCAVIA (src/locavia-187*.js)
app.use('/api/docs-email', docsEmail203Router({ auth })); // 203: envio de documento por e-mail, só por pessoa (src/docs-email-203.js)
app.use('/api/frota-203', reservado203Router({ auth })); // 203: carro reservado para cliente (src/frota/reservado-203.js)
setReservaWhatsapp({ // 176: o mesmo envio de mídia das conversas (ato de uma pessoa; nunca o Lion)
  connected: () => wa.getState().status === 'conectado',
  check: (phone) => wa.checkNumber(phone),
  sendPdf: async (jid, buffer, name, caption, author) => {
    const file = `reserva-${crypto.randomBytes(8).toString('hex')}.pdf`;
    fs.writeFileSync(path.join(DATA_DIR, 'media', file), buffer);
    const sent = await wa.sendMedia(jid, { file, mime: 'application/pdf', name, caption });
    if (getChat(jid)) recordMessage({ chatId: jid, incoming: false, message: { id: sent.key.id, from_me: 1, type: 'document', body: caption, media_file: file, media_name: name, author: author || 'Equipe', ts: Math.floor(Date.now() / 1000) } });
    return { id: sent.key.id };
  },
});
app.use('/api/juridico', juridicoRouter({ auth }));
app.use('/api/juridico', juridicoGestaoRouter({ auth })); // contratos com terceiros, notificações, carteira/provisão, alertas (096)
app.use('/api/juridico', juridicoNotificacaoWaRouter({ auth })); // 112: PDF no servidor e envio por WhatsApp (ato humano)
setNoticeWhatsapp({
  connected: () => wa.getState().status === 'conectado',
  check: (phone) => wa.checkNumber(phone),
  sendPdf: async (jid, buffer, name, caption) => {
    const file = `juridico-${crypto.randomBytes(8).toString('hex')}.pdf`;
    fs.writeFileSync(path.join(DATA_DIR, 'media', file), buffer);
    const sent = await wa.sendMedia(jid, { file, mime: 'application/pdf', name, caption });
    if (getChat(jid)) recordMessage({ chatId: jid, incoming: false, message: { id: sent.key.id, from_me: 1, type: 'document', body: caption, media_file: file, media_name: name, author: 'Jurídico', ts: Math.floor(Date.now() / 1000) } });
    return { id: sent.key.id };
  },
});
app.use('/api/contabil/lotes', lotesRouter({ auth })); // 097
app.use('/api/contabil/retencoes', contabilRetencoesRouter({ auth })); // 110
app.use('/api/contabil', contabilRouter({ auth }));
app.use('/api/fiscal/retencoes', retencoesRouter({ auth })); // 097
app.use('/api/fiscal', fiscalRouter({ auth }));
setInterval(() => runObligationAlerts({ notify: (ids, payload) => push.notifyUsers(ids, payload) }).catch((err) => console.error('Fiscal (avisos):', err.message)), 60 * 60 * 1000).unref(); // 097: aviso ao responsável pela obrigação
app.use('/api/orcamento', orcamentoRouter({ auth }));
app.use('/api/precificacao/lote', tarifaLote226Router({ auth })); // 226: reajuste da tarifa base em lote — só cria propostas (src/tarifa-lote-226.js)
app.use('/api/precificacao', precificacaoRouter({ auth }));
app.use('/api/locavia-226', locavia226Router({ auth })); // 226: faturas do contrato (src/locavia-226.js)
app.use('/api/compliance', complianceRouter({ auth }));
app.use('/api/seguranca', seg.segurancaRouter({ auth })); // 093: sessões, política de senha, perfis, matriz, auditoria, pedidos LGPD
// M23: Central de integrações. O estado ao vivo do WhatsApp só existe aqui no servidor: a central só o LÊ.
setIntegrationProbe('whatsapp', () => wa.getState());
setIntegrationProbe('canal_oficial', () => canalStatus());
app.use('/api/integracoes', integracoesRouter({ auth }));
app.use('/api/pagamentos', pagamentosRouter({ auth })); // 077: cobrança Pix/boleto/link da fatura
app.use('/api/qualidade', qualidadeRouter({ auth }));
app.use('/api/ged', gedRouter({ auth })); // SAL DOCS (090): repositório central, busca única e vencimentos
app.use('/api/migracao', migracaoRouter({ auth })); // 118: migração de dados (lotes, simulação, importação, numeração, conferência)
app.use('/api/fleet-master', fleetMasterRouter({ auth })); // 167: Contrato Master Fleet/CaaS (contratinhos por placa, rascunho de fatura, medição, tarifas CaaS)
app.use('/api/licenciamento', licenciamentoRouter({ auth }));
app.use('/api/licenciamento', licRoyaltiesRouter({ auth })); // 119
app.use('/api/licenciamento', licRegrasRouter({ auth })); // 126
app.use('/api/patrimonio', patrimonioRouter({ auth }));
app.use('/api/marketing', marketingRouter({ auth }));
app.use('/api/marketing', marketingCrescimentoRouter({ auth })); // 098: consentimento, envios, indicação, NPS automático, calendário
app.use('/api/marketing', marketingBeneficiosRouter({ auth })); // 109: benefício na fatura, origem e cupom no pedido
app.use('/api/alcadas', alcadasRouter({ auth }));
app.use('/api/email', emailRouter({ auth })); // 📧 E-mail de cada pessoa dentro da plataforma (076)
app.use('/api/diretoria', diretoriaRouter({ auth })); // Painel da diretoria (indicadores consolidados, só leitura)
app.use('/api/bi', biRouter({ auth })); // 091: SAL BI
app.use('/api/relatorios', relatoriosR2Router({ auth })); // 139: favoritos do hub de relatórios
app.use('/api/painel', painelRouter({ auth })); // 130: painel principal (saudação, indicadores, pendências e atalhos por permissão)
app.use('/api/busca', buscaRouter({ auth })); // 166: busca global (módulos, clientes, fornecedores, placas, contratos, faturas, conversas e ajuda), por permissão
app.use('/api/manual', manualRouter({ auth })); // 185: Manual da plataforma — só leitura, qualquer pessoa logada
app.use('/api/governanca', governancaRouter({ auth })); // 099: fila única de decisões, SLA, atas, 5W2H, obrigações societárias, canal de ética
app.use('/api/horas-uteis', horasUteisRouter({ auth })); // 108: expediente, feriados da empresa e opções de horas úteis
setTaskNotifier((ids, payload) => push.notifyUsers(ids, payload));
setAssistNotifier((ids, payload) => push.notifyUsers(ids, payload)); // Assistência 24h: chamado novo, plantão e prazo estourado
startAssistencia();
app.use('/api/webhooks-saida', webhooksRouter({ auth })); // 100: webhooks de saída (HMAC, fila e reenvio)
app.use('/api/atendimento', atd.atendimentoRouter({ auth })); // 100: SLA e distribuição por fila, motivos, relatório
app.use('/api/atendimento', atdc.atendimentoCanaisRouter({ auth })); // 112: horário por canal e etiquetas por equipe
app.use('/api/atendimento', atdp.atendimentoPesquisaRouter({ auth })); // 119: pesquisa de satisfação por canal
app.use('/api/ligacoes', ligacoesRouter({ auth })); // 107: ligações entre módulos (docs/LIGACOES.md)
app.use('/api/integridade', integridadeRouter({ auth })); // 137: conferência de integridade entre módulos (só leitura, seguranca.ver)
app.use('/api/empresa-ativa', ativa.empresaAtivaRouter({ auth, sessionOf: (req) => hashToken(parseCookies(req.headers.cookie)[COOKIE] || '') })); // 111: troca de empresa ativa e acessos
atd.setAtendimentoDeps({
  isOpen: () => getSetting('hours_enabled') !== '1' || bot.isOpenNow(),
  isConnected: (id) => [...io.sockets.sockets.values()].some((s) => s.data.user?.id === id), // "online" só com o ZapDesk aberto
  notify: async ({ userIds, title, body, chatId, text }) => {
    push.notifyUsers(userIds, { title, body, chatId }).catch(() => {});
    await supervisor.notifySupervisor(text).catch(() => {}); // só se a Fiscalização estiver ligada
  },
});
atd.startAtendimento();
startWebhooks();
/** Manda um arquivo (boleto, nota) no WhatsApp e registra na conversa. */
const sendFileWa = (author) => async (jid, buffer, mime, name, opts = {}) => { // 116: opts.semHistorico (relatório do BI) não grava na conversa
  const ext = mime === 'application/pdf' ? 'pdf' : mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
  const file = `financeiro-${crypto.randomBytes(8).toString('hex')}.${ext}`;
  fs.writeFileSync(path.join(DATA_DIR, 'media', file), buffer);
  const sent = await wa.sendMedia(jid, { file, mime, name: name || file });
  const type = mime === 'application/pdf' ? 'document' : 'image';
  if (!opts?.semHistorico && getChat(jid)) recordMessage({ chatId: jid, incoming: false, message: { id: sent.key.id, from_me: 1, type, body: '', media_file: file, media_name: name || file, author, ts: Math.floor(Date.now() / 1000) } });
};
app.use('/api/financeiro', financeiroRouter({
  auth,
  sender: {
    connected: () => wa.getState().status === 'conectado',
    check: (phone) => wa.checkNumber(phone),
    sendText: async (jid, text) => {
      const sent = await wa.sendText(jid, text);
      if (getChat(jid)) recordMessage({ chatId: jid, incoming: false, message: { id: sent.key.id, from_me: 1, type: 'text', body: text, author: 'Financeiro', ts: Math.floor(Date.now() / 1000) } });
    },
    sendFile: sendFileWa('Financeiro'),
  },
}));
app.use('/api/frota-patrimonio', osQuoteGuard({ auth, companyOf })); // 187: "Gerar compra" da OS exige as etapas do orçamento (opção da empresa)
app.use('/api/frota-patrimonio', frotaPatrimonioRouter({ auth })); // 170
app.use('/api/frota', cadastroFrotaRouter({ auth })); // 169: cadastro LOCAVIA, movimentações, autorizações de saída, taxas do veículo
app.use('/api/frota', frotaRouter({
  auth,
  // vistoria: resumo e fotos no WhatsApp do cliente (as fotos entram na conversa, como as demais mídias)
  inspectionSender: {
    connected: () => wa.getState().status === 'conectado',
    check: (phone) => wa.checkNumber(phone),
    sendText: async (jid, text) => {
      const sent = await wa.sendText(jid, text);
      if (getChat(jid)) recordMessage({ chatId: jid, incoming: false, message: { id: sent.key.id, from_me: 1, type: 'text', body: text, author: 'Vistoria', ts: Math.floor(Date.now() / 1000) } });
    },
    sendImage: async (jid, buffer, mime, caption) => {
      const file = `vistoria-${crypto.randomBytes(8).toString('hex')}.${mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg'}`;
      fs.writeFileSync(path.join(DATA_DIR, 'media', file), buffer);
      const sent = await wa.sendMedia(jid, { file, mime, name: file, caption });
      if (getChat(jid)) recordMessage({ chatId: jid, incoming: false, message: { id: sent.key.id, from_me: 1, type: 'image', body: caption, media_file: file, media_name: file, author: 'Vistoria', ts: Math.floor(Date.now() / 1000) } });
    },
    sendPdf: async (jid, buffer, name, caption, author) => { // 184: laudo da vistoria em PDF (o mesmo envio de documento da reserva, 176)
      const file = `vistoria-${crypto.randomBytes(8).toString('hex')}.pdf`;
      fs.writeFileSync(path.join(DATA_DIR, 'media', file), buffer);
      const sent = await wa.sendMedia(jid, { file, mime: 'application/pdf', name, caption });
      if (getChat(jid)) recordMessage({ chatId: jid, incoming: false, message: { id: sent.key.id, from_me: 1, type: 'document', body: caption, media_file: file, media_name: name, author: author || 'Vistoria', ts: Math.floor(Date.now() / 1000) } });
      return { id: sent.key.id };
    },
  },
}));
// 2FA por código no WhatsApp (080, src/core/twofa.js): só envia com o WhatsApp do ZapDesk conectado. A mensagem
// NÃO entra no histórico de conversas (tem o código).
set2faWhatsapp({
  connected: () => wa.getState().status === 'conectado',
  send: async (phone, text) => {
    const jid = await wa.checkNumber(phone);
    if (!jid) throw new Error('o número não tem WhatsApp');
    await wa.sendText(jid, text);
  },
});
// 093: aviso de login em aparelho novo para a própria pessoa (mesmo caminho da 2FA; fora do histórico de conversas)
seg.setWhatsappSender({
  connected: () => wa.getState().status === 'conectado',
  send: async (phone, text) => { const jid = await wa.checkNumber(phone); if (!jid) throw new Error('o número não tem WhatsApp'); await wa.sendText(jid, text); },
});
portal.setNotifier({
  // Para o cliente: WhatsApp no número informado (resolve o 9º dígito). Se já existe conversa, a mensagem entra no histórico dela.
  whatsapp: async (phone, text) => {
    const jid = await wa.checkNumber(phone);
    if (!jid) throw new Error('o número informado não tem WhatsApp');
    const sent = await wa.sendText(jid, text);
    if (getChat(jid)) recordMessage({ chatId: jid, incoming: false, message: { id: sent.key.id, from_me: 1, type: 'text', body: text, ts: Math.floor(Date.now() / 1000) } });
  },
  staff: (data) => bus.emit('portal', data),
});
// ---------- avisos automáticos (docs/AVISOS.md) ----------
avisos.setSender({
  connected: () => wa.getState().status === 'conectado',
  check: (phone) => wa.checkNumber(phone),
  // quem mandou SAIR nos disparos não recebe (com ou sem o 9 da frente)
  optedOut: (jid) => { const [a, b] = phoneVariants(jid.split('@')[0]); return !!db.prepare('SELECT 1 FROM broadcast_optout WHERE chat_id IN (?, ?)').get(`${a}@s.whatsapp.net`, `${b}@s.whatsapp.net`); },
  send: async (jid, text, opts = {}) => { // 116: opts.semHistorico (relatório do BI) não grava na conversa
    const sent = await wa.sendText(jid, text);
    if (!opts?.semHistorico && getChat(jid)) recordMessage({ chatId: jid, incoming: false, message: { id: sent.key.id, from_me: 1, type: 'text', body: text, author: 'Aviso automático', ts: Math.floor(Date.now() / 1000) } });
  },
  sendFile: sendFileWa('Aviso automático'),
});
avisos.startAvisos();
// régua de cobrança do Financeiro (088, docs/COBRANCA.md): desligada por padrão; usa o mesmo WhatsApp dos avisos e o e-mail do sistema
setInterval(() => runRegua({ deps: { whatsapp: avisos.getSender(), mail: { configured: reguaMailOk, send: reguaSendMail } } }).catch((err) => console.error('Régua de cobrança:', err.message)), 10 * 60 * 1000).unref();
startJuridicoAlertas(); // resumo diário do Jurídico por e-mail/WhatsApp (desligado até alguém ativar)
startGedAvisos(); // 106: tarefas de vencimento de documentos (SAL DOCS), só nas empresas que ligarem
startRecurring(); // 114: lançamentos recorrentes do Financeiro (só os modelos com "gerar sozinho")
startGovAvisos(); // 109: avisos de obrigações societárias e ações 5W2H vencendo (só nas empresas que ligarem)
// ---------- aviso de tarefa por WhatsApp para o colaborador (RH, docs/RH.md) — desligado por padrão ----------
rh.setWhatsappSender({
  connected: () => wa.getState().status === 'conectado',
  check: (phone) => wa.checkNumber(phone),
  send: async (jid, text) => {
    const sent = await wa.sendText(jid, text);
    if (getChat(jid)) recordMessage({ chatId: jid, incoming: false, message: { id: sent.key.id, from_me: 1, type: 'text', body: text, author: 'Aviso de tarefa (RH)', ts: Math.floor(Date.now() / 1000) } });
  },
});
rh.startTaskNotices();
app.get('/api/avisos', auth, admin, async (req, res) => {
  try { res.json({ settings: avisos.avisosSettings(), pending: await avisos.pending(), recent: avisos.recentNotices(100), whatsapp: wa.getState().status }); } catch (err) { res.status(500).json({ error: err.message }); }
});
app.put('/api/avisos', auth, admin, (req, res) => {
  try { res.json(avisos.saveAvisosSettings(req.body || {})); } catch (err) { res.status(err.status || 400).json({ error: err.message }); }
});
app.post('/api/avisos/enviar', auth, admin, async (req, res) => {
  try { res.json(await avisos.runAvisos({ force: true })); } catch (err) { res.status(500).json({ error: err.message }); }
});
app.get('/api/webchat/settings', auth, admin, (req, res) => res.json(webchat.webchatSettings()));
app.put('/api/webchat/settings', auth, admin, (req, res) => {
  try { res.json(webchat.saveWebchatSettings(req.body || {})); } catch (err) { res.status(err.status || 400).json({ error: err.message }); }
});

// ---------- mensagens agendadas ----------
app.get('/api/chats/:id/scheduled', auth, (req, res) => {
  res.json(db.prepare(`SELECT s.*, u.name AS user_name FROM scheduled_messages s LEFT JOIN users u ON u.id = s.user_id
    WHERE s.chat_id = ? AND s.status IN ('pendente', 'falhou') ORDER BY s.send_at`).all(req.params.id));
});
app.post('/api/chats/:id/scheduled', auth, (req, res) => {
  const chat = getChat(req.params.id);
  if (!chat) return res.status(404).json({ error: 'Conversa não encontrada' });
  const text = String(req.body?.text || '').trim().slice(0, 4000);
  const at = Math.floor(Number(req.body?.send_at));
  if (!text) return res.status(400).json({ error: 'Escreva a mensagem a agendar' });
  if (!at || at < Date.now() / 1000 + 30) return res.status(400).json({ error: 'Escolha uma data e hora no futuro' });
  db.prepare('INSERT INTO scheduled_messages (chat_id, user_id, body, send_at, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(chat.id, req.user.id, text, at, Math.floor(Date.now() / 1000));
  systemNote(chat.id, `${req.user.name} agendou uma mensagem para ${new Date(at * 1000).toLocaleString('pt-BR', { timeZone: getSetting('timezone') || 'America/Cuiaba', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}`);
  res.json({ ok: true });
});
app.delete('/api/scheduled/:id', auth, (req, res) => {
  const s = db.prepare('SELECT * FROM scheduled_messages WHERE id = ?').get(req.params.id);
  if (!s) return res.status(404).json({ error: 'Agendamento não encontrado' });
  db.prepare("UPDATE scheduled_messages SET status = 'cancelada' WHERE id = ?").run(s.id);
  systemNote(s.chat_id, `${req.user.name} cancelou uma mensagem agendada`);
  res.json({ ok: true });
});

// ---------- backup ----------
app.get('/api/backup', auth, admin, (req, res) => res.json({ ...backup.status(), teste_restauracao: backupEnsaio.statusTeste() }));
system.registrarChecagem(backupEnsaio.checagens); // 213: "Teste de restauração do backup" e "Chave dos documentos" na Saúde do sistema
app.post('/api/backup/teste-restauracao', auth, admin, wrap(async (req, res) => res.json(await backupEnsaio.testarRestauracao({ origem: 'manual', actor: { type: 'user', id: req.user.id, user: req.user }, companyId: companyOf(req.user) })))); // 213: restaura a última cópia numa pasta temporária e confere
app.post('/api/backup/run', auth, admin, wrap(async (req, res) => res.json(await backup.runBackup())));
app.post('/api/backup/arquivos/run', auth, admin, wrap(async (req, res) => {
  if (!backup.dropboxConnected()) throw Object.assign(new Error('Conecte o Dropbox primeiro'), { status: 400 });
  backup.arquivos.syncFiles().catch((err) => console.error('Backup dos arquivos:', err.message));
  res.json({ ok: true, started: true });
}));
app.get('/api/backup/chaves', auth, admin, (req, res) => {
  auditLog(companyOf(req.user), { type: 'user', id: req.user.id }, 'backup.chaves_baixadas', 'backup', null, {});
  res.set({ 'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': 'attachment; filename="zapdesk-sal-chaves-de-recuperacao.txt"', 'Cache-Control': 'no-store' });
  res.send(backup.arquivos.recoveryKit());
});
app.post('/api/backup/cifra', auth, admin, wrap(async (req, res) => { // 159: cifra da cópia do banco só depois de guardar as chaves (P-14)
  try { res.json(backup.definirCifraBanco({ type: 'user', user: req.user }, { ligar: req.body?.ligar === true, confirmo: req.body?.confirmo === true }, companyOf(req.user))); } catch (err) { res.status(err.status || 400).json({ error: err.message }); }
}));
app.get('/api/backup/download', auth, admin, wrap(async (req, res) => {
  const file = path.join(DATA_DIR, 'backups', `download-${Date.now()}.db`);
  await backup.snapshot(file);
  res.download(file, `zapdesk-backup-${new Date().toISOString().slice(0, 10)}.db`, () => fs.rmSync(file, { force: true }));
}));
app.post('/api/backup/dropbox/start', auth, admin, wrap(async (req, res) => res.json({ url: backup.dropboxStart(req.body?.app_key) })));
app.post('/api/backup/dropbox/finish', auth, admin, wrap(async (req, res) => {
  await backup.dropboxFinish(req.body?.code);
  res.json(await backup.runBackup()); // já faz o primeiro envio
}));
app.post('/api/backup/dropbox/disconnect', auth, admin, (req, res) => { backup.dropboxDisconnect(); res.json({ ok: true }); });

// ---------- setores ----------
app.get('/api/departments', auth, (req, res) => res.json(bot.departments(false)));
app.post('/api/departments', auth, admin, (req, res) => {
  const name = String(req.body?.name || '').trim();
  if (!name) return res.status(400).json({ error: 'Informe o nome do setor' });
  const pos = (db.prepare('SELECT MAX(position) AS m FROM departments').get().m || 0) + 1;
  db.prepare('INSERT INTO departments (name, position) VALUES (?, ?)').run(name, pos);
  res.json(bot.departments(false));
});
app.patch('/api/departments/:id', auth, admin, (req, res) => {
  const { name, active, position } = req.body || {};
  // dentro de qual setor do menu principal ele aparece (na segunda tela dele). Só um nível: quem tem setores dentro não fica dentro de outro
  if (req.body?.parent_id !== undefined) {
    const id = Number(req.params.id);
    const pai = req.body.parent_id === null || req.body.parent_id === '' ? null : Number(req.body.parent_id);
    if (pai !== null) {
      const p = Number.isInteger(pai) && pai !== id ? db.prepare('SELECT parent_id FROM departments WHERE id = ?').get(pai) : null;
      if (!p) return res.status(400).json({ error: 'Escolha um setor do menu principal' });
      if (p.parent_id) return res.status(400).json({ error: 'Esse setor já está dentro de outro. Só há um nível de setores' });
      if (db.prepare('SELECT 1 FROM departments WHERE parent_id = ?').get(id)) return res.status(400).json({ error: 'Este setor tem outros setores dentro dele' });
    }
    db.prepare('UPDATE departments SET parent_id = ? WHERE id = ?').run(pai, id);
  }
  if (name !== undefined && String(name).trim()) db.prepare('UPDATE departments SET name = ? WHERE id = ?').run(String(name).trim(), req.params.id);
  if (active !== undefined) db.prepare('UPDATE departments SET active = ? WHERE id = ?').run(active ? 1 : 0, req.params.id);
  if (Number.isInteger(position) && position > 0) db.prepare('UPDATE departments SET position = ? WHERE id = ?').run(position, req.params.id);
  if (req.body?.intake !== undefined) db.prepare('UPDATE departments SET intake = ? WHERE id = ?').run(req.body.intake === INTAKE_MANUTENCAO ? INTAKE_MANUTENCAO : null, req.params.id);
  res.json(bot.departments(false));
});
app.put('/api/users/:id/departments', auth, admin, (req, res) => {
  if (!req.user.is_superadmin && !db.prepare('SELECT 1 FROM users WHERE id = ? AND COALESCE(company_id, 1) = ?').get(Number(req.params.id), companyOf(req.user))) return res.status(404).json({ error: 'Usuário não encontrado' }); // 105
  const ids = (Array.isArray(req.body?.ids) ? req.body.ids : []).map(Number).filter(Number.isInteger).filter((d) => setorPertence(companyOf(req.user), d)); // 210: só setores desta empresa
  db.transaction(() => {
    db.prepare('DELETE FROM user_departments WHERE user_id = ?').run(req.params.id);
    for (const d of ids) db.prepare('INSERT OR IGNORE INTO user_departments (user_id, department_id) VALUES (?, ?)').run(req.params.id, d);
  })();
  res.json({ ok: true });
});

// Nota interna: fica na conversa, só a equipe vê, nunca vai para o cliente
app.post('/api/chats/:id/notes', auth, wrap(async (req, res) => {
  const chat = getChat(req.params.id);
  if (!chat) throw new Error('Conversa não encontrada');
  const text = String(req.body.text || '').trim().slice(0, 4000);
  if (!text) throw new Error('Nota vazia');
  const id = `note-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  db.prepare(`INSERT INTO messages (id, chat_id, from_me, user_id, type, body, ts) VALUES (?, ?, 1, ?, 'note', ?, ?)`)
    .run(id, chat.id, req.user.id, text, Math.floor(Date.now() / 1000));
  const message = getMessage(id);
  bus.emit('message', { chat: getChat(chat.id), message });
  res.json(message);
}));

// ---------- chat da equipe ----------
app.get('/api/team', auth, (req, res) => res.json(team.channels(req.user.id)));
// grupos do chat interno (antes de /api/team/:channel)
app.post('/api/team-groups', auth, wrap(async (req, res) => res.json(team.createGroup(req.user, req.body || {}))));
app.get('/api/team-groups/:id', auth, wrap(async (req, res) => res.json(team.groupDetails(Number(req.params.id), req.user))));
app.put('/api/team-groups/:id', auth, wrap(async (req, res) => res.json(team.updateGroup(req.user, Number(req.params.id), req.body || {}))));
app.post('/api/team-groups/:id/leave', auth, wrap(async (req, res) => { team.leaveGroup(req.user, Number(req.params.id)); res.json({ ok: true }); }));
app.delete('/api/team-groups/:id', auth, wrap(async (req, res) => { team.deleteGroup(req.user, Number(req.params.id)); res.json({ ok: true }); }));
app.get('/api/team/:channel', auth, (req, res) => {
  if (!team.members(req.params.channel, req.user.id)) return res.status(404).json({ error: 'Canal não encontrado' });
  res.json(team.messages(req.params.channel, req.user.id));
});
app.post('/api/team/:channel', auth, upload.single('file'), wrap(async (req, res) => {
  let file = null;
  if (req.file) {
    const mime = req.file.mimetype || 'application/octet-stream';
    const type = mime.startsWith('image/') ? 'image' : mime.startsWith('video/') ? 'video' : mime.startsWith('audio/') ? 'audio' : 'document';
    file = { type, file: req.file.filename, name: req.file.originalname };
  }
  try {
    res.json(team.send(req.params.channel, req.user, req.body?.text, null, file));
  } catch (err) {
    if (req.file) fs.rm(req.file.path, { force: true }, () => {}); // canal inválido: não deixa o arquivo sobrando
    throw err;
  }
}));
app.post('/api/team/:channel/contacts', auth, wrap(async (req, res) => {
  const list = cleanContacts(req.body?.contacts);
  res.json(team.send(req.params.channel, req.user, contactsBody(list), list.map((c) => ({ name: c.name, phones: [c.phone] }))));
}));
app.post('/api/team/:channel/read', auth, (req, res) => {
  if (team.members(req.params.channel, req.user.id)) team.markRead(req.params.channel, req.user.id);
  res.json({ ok: true });
});

app.post('/api/chats/:id/unread', auth, (req, res) => {
  const chat = getChat(req.params.id);
  if (!chat) return res.status(404).json({ error: 'Conversa não encontrada' });
  res.json(updateChat(chat.id, { unread: Math.max(1, chat.unread || 0) }));
});
app.post('/api/chats/:id/rename', auth, (req, res) => {
  const name = String(req.body.name || '').trim() || null;
  db.prepare('UPDATE chats SET name_locked = ? WHERE id = ?').run(name ? 1 : 0, req.params.id);
  res.json(updateChat(req.params.id, { name }));
});

// ---------- Claude ----------
app.post('/api/chats/:id/ai/suggest', auth, wrap(async (req, res) => {
  if (!ai.aiEnabled()) throw new Error('Cadastre a chave da Claude em Configurações › IA e geral');
  res.json({ text: await ai.suggestReply(req.params.id, String(req.body.instruction || '').trim()) });
}));
app.post('/api/chats/:id/ai/summary', auth, wrap(async (req, res) => {
  if (!ai.aiEnabled()) throw new Error('Cadastre a chave da Claude em Configurações › IA e geral');
  res.json({ text: await ai.summarize(req.params.id) });
}));

// ---------- notificações ----------
app.get('/api/push/key', auth, (req, res) => res.json({ key: push.publicKey() }));
app.post('/api/push/subscribe', auth, wrap(async (req, res) => {
  push.subscribe(req.user.id, req.body);
  res.json({ ok: true });
}));
app.post('/api/push/unsubscribe', auth, (req, res) => {
  if (req.body?.endpoint) push.unsubscribe(String(req.body.endpoint));
  res.json({ ok: true });
});

// ---------- respostas rápidas ----------
app.get('/api/quick-replies', auth, (req, res) => res.json(db.prepare('SELECT * FROM quick_replies ORDER BY shortcut').all()));
app.post('/api/quick-replies', auth, admin, (req, res) => {
  const { shortcut, text } = req.body || {};
  if (!shortcut || !text) return res.status(400).json({ error: 'Preencha atalho e texto' });
  const r = db.prepare('INSERT INTO quick_replies (shortcut, text) VALUES (?, ?)').run(String(shortcut).trim(), String(text));
  res.json({ id: r.lastInsertRowid });
});
app.delete('/api/quick-replies/:id', auth, admin, (req, res) => {
  db.prepare('DELETE FROM quick_replies WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// ---------- usuários ----------
app.get('/api/users', auth, (req, res) => {
  // 105: só a equipe da empresa de quem pede (a empresa vem do login, nunca do navegador)
  res.json(db.prepare('SELECT id, name, username, role, active, phone, permissions FROM users WHERE COALESCE(company_id, 1) = ? ORDER BY name').all(companyOf(req.user))
    .map((u) => ({ ...u, departments: userDepartments(u.id) })));
});
app.post('/api/users', auth, admin, (req, res) => {
  const { name, username, password, role, phone } = req.body || {};
  if (!name || !username || !password) return res.status(400).json({ error: 'Preencha nome, usuário e senha' });
  const ph = normPhone(phone);
  if (phone && !(ph?.length >= 12)) return res.status(400).json({ error: 'WhatsApp do usuário: informe o número com DDD' });
  try { seg.validatePassword(password, { username, companyId: companyOf(req.user) }); } catch (e) { return res.status(400).json({ error: e.message, code: e.code }); } // 093
  try {
    db.prepare('INSERT INTO users (name, username, password_hash, role, phone, company_id) VALUES (?, ?, ?, ?, ?, ?)') // 105: na empresa de quem cria
      .run(String(name).trim(), String(username).trim().toLowerCase(), bcrypt.hashSync(String(password), 10), role === 'admin' ? 'admin' : 'agent', ph || null, companyOf(req.user));
    res.json({ ok: true });
  } catch {
    res.status(400).json({ error: 'Esse usuário já existe' });
  }
});
app.patch('/api/users/:id', auth, (req, res) => {
  const id = Number(req.params.id);
  const isSelf = id === req.user.id;
  if (!isSelf && req.user.role !== 'admin') return res.status(403).json({ error: 'Apenas administradores' });
  // 105: administrador só mexe na equipe da própria empresa
  if (!isSelf && !req.user.is_superadmin && !db.prepare('SELECT 1 FROM users WHERE id = ? AND COALESCE(company_id, 1) = ?').get(id, companyOf(req.user))) return res.status(404).json({ error: 'Usuário não encontrado' });
  const { name, password, role, active, phone } = req.body || {};
  // 080: o celular recebe o código da verificação em duas etapas — só o administrador cadastra/troca (Ajustes › Usuários)
  if (phone !== undefined && (req.user.role !== 'admin' || (isSelf && req.user.home_company_id && companyOf(req.user) !== req.user.home_company_id))) return res.status(403).json({ error: 'Só o administrador cadastra ou troca o celular (Ajustes › Usuários)' });
  if (password) { try { seg.validatePassword(password, { username: db.prepare('SELECT username FROM users WHERE id = ?').get(id)?.username, companyId: companyOf(req.user) }); } catch (e) { return res.status(400).json({ error: e.message, code: e.code }); } } // 093
  // 105: trocar a PRÓPRIA senha exige a senha atual (o administrador trocando a de outra pessoa não precisa)
  if (password && isSelf) { const chk = seg.checkCurrentPassword(req.user, req.body?.current_password, bcrypt); if (!chk.ok) return res.status(chk.status).json({ error: chk.error, code: chk.code }); }
  if (active && req.user.role === 'admin' && !isSelf && db.prepare('SELECT active FROM users WHERE id = ?').pluck().get(id) === 0) { // 127: reativar conta no limite de usuários do plano do licenciado (empresa 1 e não licenciadas: nada muda)
    const lic = limiteUnitario(db.prepare('SELECT COALESCE(company_id, 1) FROM users WHERE id = ?').pluck().get(id), req.user, 'users', 'PATCH /api/users/:id');
    if (lic?.status) return res.status(lic.status).json({ error: lic.error, code: lic.code });
    if (lic?.aviso) res.set('X-Licenciamento-Aviso', encodeURIComponent(lic.aviso));
  }
  if (name) db.prepare('UPDATE users SET name = ? WHERE id = ?').run(String(name).trim(), id);
  if (phone !== undefined) {
    const ph = normPhone(phone);
    if (phone && !(ph?.length >= 12)) return res.status(400).json({ error: 'Informe o WhatsApp com DDD' });
    const before = db.prepare('SELECT phone FROM users WHERE id = ?').get(id)?.phone || null;
    db.prepare('UPDATE users SET phone = ? WHERE id = ?').run(ph || null, id);
    // 080: o celular recebe o código da verificação em duas etapas — troca fica na auditoria (sem o número inteiro)
    if ((before || null) !== (ph || null)) auditLog(companyOf(req.user), { type: 'user', id: req.user.id }, 'usuario.celular_alterado', 'user', id, { antes: before ? `•••-${before.slice(-4)}` : null, depois: ph ? `•••-${ph.slice(-4)}` : null, por_admin: !isSelf || undefined });
  }
  if (password) {
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(bcrypt.hashSync(String(password), 10), id);
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND ? = 0').run(id, isSelf ? 1 : 0);
    // 105: quem troca a própria senha sai dos OUTROS aparelhos (este continua)
    if (isSelf) seg.afterOwnPasswordChange(req);
    else auditLog(companyOf(req.user), { type: 'user', id: req.user.id }, 'usuario.senha_trocada_admin', 'user', id, {});
  }
  if (req.user.role === 'admin' && !isSelf) {
    if (role) db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role === 'admin' ? 'admin' : 'agent', id);
    if (active !== undefined) {
      db.prepare('UPDATE users SET active = ? WHERE id = ?').run(active ? 1 : 0, id);
      if (!active) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    }
  }
  kickDeadSockets(); // 105: senha trocada ou pessoa desativada cai na hora do tempo real
  res.json({ ok: true });
});

// ---------- setores: grupo e responsável por setor, caixa de saída (src/encaminhamento.js) ----------
// A lista de grupos é pedida ao WhatsApp toda vez que a tela abre (sem conexão, mostra a última lista gravada)
app.get('/api/encaminhamento', auth, admin, async (req, res) => {
  // Espera a lista do WhatsApp no máximo 8 segundos; se demorar, mostra a última lista gravada
  await Promise.race([wa.sincronizarGrupos().catch(() => null), new Promise((r) => setTimeout(r, 8000))]);
  res.json(encaminhamento.painel());
});
app.put('/api/encaminhamento/setores/:id', auth, admin, (req, res) => {
  try { encaminhamento.salvarSetor(Number(req.params.id), req.body || {}); res.json(encaminhamento.painel()); }
  catch (err) { res.status(400).json({ error: err.message }); }
});
app.post('/api/encaminhamento/setores/:id/teste', auth, admin, async (req, res) => {
  try { await encaminhamento.testarSetor(Number(req.params.id)); res.json(encaminhamento.painel()); }
  catch (err) { res.status(400).json({ error: err.message }); }
});
app.post('/api/encaminhamento/caixa/:id/reenviar', auth, admin, async (req, res) => {
  try { await encaminhamento.reenviar(Number(req.params.id)); res.json(encaminhamento.painel()); }
  catch (err) { res.status(400).json({ error: err.message }); }
});

// ---------- configurações e WhatsApp ----------
app.get('/api/settings', auth, admin, (req, res) => {
  let hours = {};
  try { hours = JSON.parse(getSetting('hours')); } catch { /* padrão */ }
  res.json({
    company_context: getSetting('company_context'), sign_messages: getSetting('sign_messages') === '1',
    include_groups: getSetting('include_groups') === '1', read_receipts: getSetting('read_receipts') === '1', privacy_mode: getSetting('privacy_mode') === '1', has_api_key: ai.aiEnabled(), ai_model: getSetting('ai_model'),
    menu_enabled: getSetting('menu_enabled') === '1', menu_text: ajusteComEmpresa('menu_text'), msg_dept_chosen: getSetting('msg_dept_chosen'),
    hours_enabled: getSetting('hours_enabled') === '1', hours, msg_after_hours: getSetting('msg_after_hours'), msg_handoff_closed: getSetting('msg_handoff_closed'),
    closing_enabled: getSetting('closing_enabled') === '1', msg_closing: ajusteComEmpresa('msg_closing'),
    rating_enabled: getSetting('rating_enabled') === '1', msg_rating: getSetting('msg_rating'), msg_rating_thanks: getSetting('msg_rating_thanks'),
    google_review_enabled: getSetting('google_review_enabled') === '1', google_review_url: getSetting('google_review_url') || '', google_review_min: Number(getSetting('google_review_min') || 4), msg_google_review: getSetting('msg_google_review') || REVIEW_DEFAULTS.msg_google_review,
    wait_alert_minutes: Number(getSetting('wait_alert_minutes') || 0),
    maint_destination: getSetting('maint_destination') || '',
    known_groups: db.prepare("SELECT id, name FROM chats WHERE id LIKE '%@g.us' ORDER BY name").all(),
    welcome_enabled: getSetting('welcome_enabled') === '1', msg_welcome: getSetting('msg_welcome'),
    lunch_enabled: getSetting('lunch_enabled') === '1', lunch_start: getSetting('lunch_start'), lunch_end: getSetting('lunch_end'), msg_lunch: getSetting('msg_lunch'),
    closing_warn_enabled: getSetting('closing_warn_enabled') === '1', closing_warn_minutes: Number(getSetting('closing_warn_minutes') || 0), msg_closing_warn: getSetting('msg_closing_warn'),
    auto_close_enabled: getSetting('auto_close_enabled') === '1',
    open_now: bot.isOpenNow(), lunch_now: bot.isLunchNow(),
  });
});
app.put('/api/settings', auth, admin, (req, res) => {
  const { company_context, sign_messages, include_groups, anthropic_api_key, ai_model } = req.body || {};
  if (req.body?.maint_destination && !destinoJid(req.body.maint_destination)) return res.status(400).json({ error: 'Destino inválido: informe DDD + número (ex.: 67 99999-0000) ou o ID de um grupo do WhatsApp (termina em @g.us).' });
  if (req.body?.google_review_url !== undefined && validReviewUrl(req.body.google_review_url) === null) return res.status(400).json({ error: 'Link do Google inválido: cole o endereço que começa com https://' });
  if (['economico', 'inteligente'].includes(ai_model)) setSetting('ai_model', ai_model);
  if (anthropic_api_key && String(anthropic_api_key).trim()) ai.saveApiKey(String(anthropic_api_key).trim(), req.user.id); // 116: cofre
  if (include_groups !== undefined) setSetting('include_groups', include_groups ? '1' : '0');
  if (req.body?.read_receipts !== undefined) setSetting('read_receipts', req.body.read_receipts ? '1' : '0');
  if (req.body?.privacy_mode !== undefined) setSetting('privacy_mode', req.body.privacy_mode ? '1' : '0');
  if (company_context !== undefined) setSetting('company_context', String(company_context));
  if (sign_messages !== undefined) setSetting('sign_messages', sign_messages ? '1' : '0');
  const b = req.body || {};
  if (b.google_review_url !== undefined) setSetting('google_review_url', validReviewUrl(b.google_review_url));
  if (b.google_review_enabled !== undefined) setSetting('google_review_enabled', b.google_review_enabled ? '1' : '0');
  if (b.google_review_min !== undefined) setSetting('google_review_min', String(Math.min(5, Math.max(1, Number(b.google_review_min) || 4))));
  if (typeof b.msg_google_review === 'string') setSetting('msg_google_review', b.msg_google_review.slice(0, 1000));
  for (const k of ['menu_enabled', 'hours_enabled', 'closing_enabled', 'rating_enabled', 'welcome_enabled', 'lunch_enabled', 'closing_warn_enabled', 'auto_close_enabled']) if (b[k] !== undefined) setSetting(k, b[k] ? '1' : '0');
  for (const k of ['menu_text', 'msg_dept_chosen', 'msg_after_hours', 'msg_handoff_closed', 'msg_closing', 'msg_rating', 'msg_rating_thanks', 'msg_welcome', 'msg_lunch', 'msg_closing_warn']) if (typeof b[k] === 'string') setSetting(k, b[k].slice(0, 2000));
  if (typeof b.maint_destination === 'string') setSetting('maint_destination', b.maint_destination.trim());
  for (const k of ['lunch_start', 'lunch_end']) if (/^\d{2}:\d{2}$/.test(b[k] || '')) setSetting(k, b[k]);
  if (b.closing_warn_minutes !== undefined) setSetting('closing_warn_minutes', String(Math.max(0, Math.min(120, Number(b.closing_warn_minutes) || 0))));
  if (b.wait_alert_minutes !== undefined) setSetting('wait_alert_minutes', String(Math.max(0, Math.min(240, Number(b.wait_alert_minutes) || 0))));
  if (b.hours && typeof b.hours === 'object') {
    const days = (b.hours.days || []).map(Number).filter((d) => d >= 0 && d <= 6);
    const t = (v, def) => (/^\d{2}:\d{2}$/.test(v) ? v : def);
    setSetting('hours', JSON.stringify({ days, start: t(b.hours.start, '08:00'), end: t(b.hours.end, '18:00') }));
  }
  res.json({ ok: true });
});
app.get('/api/whatsapp', auth, admin, (req, res) => res.json(wa.getState()));
app.post('/api/whatsapp/pair', auth, admin, wrap(async (req, res) => {
  let digits = String(req.body.phone || '').replace(/\D/g, '');
  if (digits.length === 10 || digits.length === 11) digits = `55${digits}`;
  res.json({ code: await wa.requestPairingCode(digits) });
}));
app.post('/api/whatsapp/logout', auth, admin, wrap(async (req, res) => {
  await wa.logoutWhatsApp();
  res.json({ ok: true });
}));

// ---------- arquivos ----------
// Link dos arquivos com uma chave temporária: funciona mesmo quando o celular abre o arquivo
// fora do app (no navegador, onde a pessoa não está logada)
if (!getSetting('media_secret')) setSetting('media_secret', crypto.randomBytes(32).toString('hex'));
const MEDIA_KEY_HOURS = 12;
const mediaSig = (uid, exp) => crypto.createHmac('sha256', getSetting('media_secret')).update(`${uid}.${exp}`).digest('base64url');
app.get('/api/media-key', auth, (req, res) => {
  const exp = Math.floor(Date.now() / 1000) + MEDIA_KEY_HOURS * 3600;
  res.json({ key: `${req.user.id}.${exp}.${mediaSig(req.user.id, exp)}`, expires: exp });
});
function mediaUser(req) {
  const fromCookie = userFromCookie(req.headers.cookie);
  if (fromCookie) return ativa.atendimentoDaEmpresa(fromCookie.company_id) ? fromCookie : null; // 111
  const [uid, exp, sig] = String(req.query.k || '').split('.');
  if (!uid || !exp || !sig || Number(exp) < Date.now() / 1000) return null;
  const good = mediaSig(Number(uid), Number(exp));
  if (sig.length !== good.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good))) return null;
  return db.prepare('SELECT id, name, role FROM users WHERE id = ? AND active = 1').get(Number(uid)) || null;
}
const MEDIA_INLINE_OK = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'ogg', 'oga', 'opus', 'mp3', 'm4a', 'aac', 'amr', 'wav', 'mp4', '3gp', 'mov', 'webm', 'pdf', 'txt']); // 138
const MEDIA_SCRIPT = new Set(['js', 'mjs', 'cjs', 'html', 'htm', 'xhtml', 'xht', 'svg', 'xml', 'css', 'wasm']); // 210
app.get('/media/:file', (req, res) => {
  if (!mediaUser(req)) return res.status(401).type('html').send('<meta name="viewport" content="width=device-width"><p style="font:16px sans-serif;padding:20px">Link expirado. Volte ao ZapDesk e toque no arquivo de novo.</p>');
  const file = path.basename(req.params.file);
  const full = path.join(MEDIA_DIR, file);
  if (!fs.existsSync(full)) return res.status(404).type('html').send('<meta name="viewport" content="width=device-width"><p style="font:16px sans-serif;padding:20px">Arquivo não encontrado no servidor.</p>');
  if (req.query.name) {
    // "inline": o celular mostra o arquivo (PDF, foto, planilha) com a opção de compartilhar/salvar
    res.attachment(String(req.query.name));
    res.set('Content-Disposition', res.get('Content-Disposition').replace(/^attachment/, req.query.dl === '1' ? 'attachment' : 'inline'));
  }
  // 138: arquivo recebido de fora (WhatsApp/chat do site) pode vir como .html/.svg/.xml — abrir no navegador rodaria
  // script com a sessão da equipe (XSS). Fora da lista de tipos seguros: sempre download e documento isolado (sandbox).
  // 210: o TIPO do conteúdo vem do arquivo guardado, nunca do nome pedido no link — "?name=pagina.html" (ou .svg) fazia
  // um arquivo guardado como .png/.pdf, mas com HTML dentro, abrir como página no endereço do painel.
  const ext210 = path.extname(file).slice(1).toLowerCase();
  if (req.query.name && ext210) res.type(ext210);
  if (!MEDIA_INLINE_OK.has(ext210)) {
    res.set('Content-Disposition', `attachment; filename="${encodeURIComponent(String(req.query.name || file))}"`);
    res.set('Content-Security-Policy', "default-src 'none'; sandbox");
    // 210: arquivo de script/página/estilo sai como dado puro — senão outra página do painel poderia carregá-lo com <script src>
    if (!ext210 || MEDIA_SCRIPT.has(ext210)) res.type('application/octet-stream');
  }
  res.sendFile(full);
});

// ---------- arquivos da conversa (fotos, vídeos, áudios, documentos) e download em .zip ----------
const MEDIA_KIND = { image: 'foto', gif: 'foto', sticker: 'foto', video: 'video', audio: 'audio', document: 'documento' };
function chatMedia(chatId, ids) {
  let rows = db.prepare(`SELECT id, type, media_file, media_name, ts, from_me FROM messages
    WHERE chat_id = ? AND media_file IS NOT NULL AND IFNULL(deleted, 0) NOT IN (1, 3) ORDER BY ts DESC`).all(chatId);
  if (ids) { const want = new Set(ids); rows = rows.filter((r) => want.has(r.id)); }
  return rows.map((r) => {
    const full = path.join(MEDIA_DIR, path.basename(r.media_file));
    let size = null;
    try { size = fs.statSync(full).size; } catch { return null; }
    return { ...r, kind: MEDIA_KIND[r.type] || 'documento', size, full };
  }).filter(Boolean);
}
app.get('/api/chats/:id/media', auth, (req, res) => {
  const chat = getChat(req.params.id);
  if (!chat || !privacy.canSee(req.user, chat)) return res.status(404).json({ error: 'Conversa não encontrada' });
  res.json(chatMedia(chat.id).map(({ full, ...r }) => r));
});
app.get('/api/chats/:id/media.zip', (req, res) => {
  const user = mediaUser(req);
  if (!user) return res.status(401).type('html').send('<p style="font:16px sans-serif;padding:20px">Link expirado. Volte ao ZapDesk e tente de novo.</p>');
  const chat = getChat(req.params.id);
  if (!chat || !privacy.canSee(user, chat)) return res.status(404).send('Conversa não encontrada');
  const ids = req.query.ids ? String(req.query.ids).split(',').filter(Boolean) : null;
  const files = chatMedia(chat.id, ids);
  if (!files.length) return res.status(404).type('html').send('<p style="font:16px sans-serif;padding:20px">Nenhum arquivo para baixar.</p>');
  const used = new Set();
  const entries = files.map((f) => {
    const d = new Date(f.ts * 1000);
    const stamp = d.toLocaleString('sv-SE', { timeZone: 'America/Cuiaba' }).replace(/[^0-9]/g, '').replace(/^(\d{8})(\d{4}).*/, '$1-$2');
    const ext = path.extname(f.media_file);
    const base = (f.media_name || `${f.kind}${ext}`).replace(/[\\/:*?"<>|]+/g, '_').slice(0, 80);
    let name = `${stamp} ${f.from_me ? 'enviado' : 'recebido'} - ${base}`;
    for (let i = 2; used.has(name); i++) name = `${stamp} (${i}) - ${base}`;
    used.add(name);
    return { path: f.full, name: `${f.kind}s/${name}`, date: d };
  });
  const who = String(chat.name || chat.phone || 'conversa').normalize('NFD').replace(/[^\w -]+/g, '').trim().slice(0, 40) || 'conversa';
  res.attachment(`arquivos - ${who}.zip`);
  res.type('application/zip');
  streamZip(res, entries).catch((err) => { console.error('zip', err); res.destroy(); });
});

// Sempre a versão atual: o navegador confere com o servidor antes de usar o que guardou,
// e a página aponta para os arquivos com um número de versão (evita misturar versão nova e antiga)
const BUILD = Date.now().toString(36);
const indexHtml = () => fs.readFileSync(path.resolve('public/index.html'), 'utf8')
  .replace('href="/style.css"', `href="/style.css?v=${BUILD}"`)
  .replace('src="/frota-revisao-lote.js"', `src="/frota-revisao-lote.js?v=${BUILD}"`).replace('href="/css/frente173.css"', `href="/css/frente173.css?v=${BUILD}"`) // 173: revisão em lote da Frota
  .replace('src="/flow-editor.js"', `src="/flow-editor.js?v=${BUILD}"`)
  .replace('src="/vistoria-184.js"', `src="/vistoria-184.js?v=${BUILD}"`).replace('href="/css/184.css"', `href="/css/184.css?v=${BUILD}"`) // 184: assinatura, laudo em PDF e cobrança de avaria na vistoria
  .replace('src="/patrimonio-170.js"', `src="/patrimonio-170.js?v=${BUILD}"`) // 170
  .replace('href="/css/170.css"', `href="/css/170.css?v=${BUILD}"`) // 170
  .replace('src="/ds.js"', `src="/ds.js?v=${BUILD}"`)
  .replace('href="/css/ds.css"', `href="/css/ds.css?v=${BUILD}"`)
  .replace('href="/css/f156.css"', `href="/css/f156.css?v=${BUILD}"`) // 156: parcela do prêmio e duplicados com apólice
  .replace('href="/css/bi-gerencial.css"', `href="/css/bi-gerencial.css?v=${BUILD}"`) // 139: favoritos do hub de relatórios
  .replace('href="/css/painel.css"', `href="/css/painel.css?v=${BUILD}"`) // 130
  .replace('src="/painel-exec.js"', `src="/painel-exec.js?v=${BUILD}"`) // 130
  .replace('src="/busca-global.js"', `src="/busca-global.js?v=${BUILD}"`) // 166
  .replace('src="/painel-integridade.js"', `src="/painel-integridade.js?v=${BUILD}"`) // 142
  .replace('href="/css/pessoas.css"', `href="/css/pessoas.css?v=${BUILD}"`) // 136
  .replace('src="/ds-chart.js"', `src="/ds-chart.js?v=${BUILD}"`)
  .replace('href="/css/relatorios.css"', `href="/css/relatorios.css?v=${BUILD}"`)
  .replace('href="/css/frota.css"', `href="/css/frota.css?v=${BUILD}"`) // 134: UX da frota, compras, estoque e patrimônio
  .replace('href="/css/comercial.css"', `href="/css/comercial.css?v=${BUILD}"`)
  .replace('src="/comercial-ux.js"', `src="/comercial-ux.js?v=${BUILD}"`)
  .replace('href="/css/lion.css"', `href="/css/lion.css?v=${BUILD}"`).replace('src="/lion-assistente.js"', `src="/lion-assistente.js?v=${BUILD}"`) // 132
  .replace('href="/css/financeiro.css"', `href="/css/financeiro.css?v=${BUILD}"`)
  .replace('href="/css/marca.css"', `href="/css/marca.css?v=${BUILD}"`) // 162: marca SAL oficial (docs/MARCA-SAL.md)
  .replace('src="/lion-gestao.js"', `src="/lion-gestao.js?v=${BUILD}"`) // 140
  .replace('src="/tarefas.js"', `src="/tarefas.js?v=${BUILD}"`)
  .replace('src="/empresas.js"', `src="/empresas.js?v=${BUILD}"`)
  .replace('src="/faturamento.js"', `src="/faturamento.js?v=${BUILD}"`)
  .replace('src="/faturamento-completo.js"', `src="/faturamento-completo.js?v=${BUILD}"`) // 168
  .replace('href="/css/168-faturamento.css"', `href="/css/168-faturamento.css?v=${BUILD}"`) // 168
  .replace('src="/contratos-extra.js"', `src="/contratos-extra.js?v=${BUILD}"`)
  .replace('src="/caixa.js"', `src="/caixa.js?v=${BUILD}"`)
  .replace('src="/cobranca.js"', `src="/cobranca.js?v=${BUILD}"`)
  .replace('src="/fin-gestao.js"', `src="/fin-gestao.js?v=${BUILD}"`)
  .replace('src="/fin-rotinas.js"', `src="/fin-rotinas.js?v=${BUILD}"`) // 114
  .replace('src="/despesas.js"', `src="/despesas.js?v=${BUILD}"`)
  .replace('src="/manutencao.js"', `src="/manutencao.js?v=${BUILD}"`)
  .replace('src="/sinistros.js"', `src="/sinistros.js?v=${BUILD}"`)
  .replace('src="/assistencia.js"', `src="/assistencia.js?v=${BUILD}"`)
  .replace('src="/combustivel.js"', `src="/combustivel.js?v=${BUILD}"`)
  .replace('src="/frota-gestao.js"', `src="/frota-gestao.js?v=${BUILD}"`)
  .replace('src="/frota-cuidados.js"', `src="/frota-cuidados.js?v=${BUILD}"`)
  .replace('src="/frota-r2.js"', `src="/frota-r2.js?v=${BUILD}"`).replace('href="/css/frota-r2.css"', `href="/css/frota-r2.css?v=${BUILD}"`) // 141: foto, calendário, CSV, impressão e lote
  .replace('href="/css/frota-r3.css"', `href="/css/frota-r3.css?v=${BUILD}"`) // 146: remarcar no calendário, gerar reserva do contrato público, Desfazer no aviso
  .replace('src="/ligacoes.js"', `src="/ligacoes.js?v=${BUILD}"`)
  .replace('src="/empresa-ativa.js"', `src="/empresa-ativa.js?v=${BUILD}"`) // 111
  .replace('src="/compras.js"', `src="/compras.js?v=${BUILD}"`)
  .replace('src="/suprimentos.js"', `src="/suprimentos.js?v=${BUILD}"`)
  .replace('src="/estoque-avancado.js"', `src="/estoque-avancado.js?v=${BUILD}"`)
  .replace('src="/rh.js"', `src="/rh.js?v=${BUILD}"`)
  .replace('src="/rh-pessoal.js"', `src="/rh-pessoal.js?v=${BUILD}"`)
  .replace('src="/rh-gestao.js"', `src="/rh-gestao.js?v=${BUILD}"`) // 104
  .replace('src="/juridico.js"', `src="/juridico.js?v=${BUILD}"`)
  .replace('src="/juridico-gestao.js"', `src="/juridico-gestao.js?v=${BUILD}"`)
  .replace('src="/contabilidade.js"', `src="/contabilidade.js?v=${BUILD}"`)
  .replace('src="/fiscal.js"', `src="/fiscal.js?v=${BUILD}"`)
  .replace('src="/orcamento.js"', `src="/orcamento.js?v=${BUILD}"`)
  .replace('src="/bi.js"', `src="/bi.js?v=${BUILD}"`)
  .replace('src="/precificacao.js"', `src="/precificacao.js?v=${BUILD}"`)
  .replace('src="/compliance.js"', `src="/compliance.js?v=${BUILD}"`)
  .replace('src="/seguranca.js"', `src="/seguranca.js?v=${BUILD}"`)
  .replace('src="/integracoes.js"', `src="/integracoes.js?v=${BUILD}"`)
  .replace('src="/qualidade.js"', `src="/qualidade.js?v=${BUILD}"`)
  .replace('src="/ged.js"', `src="/ged.js?v=${BUILD}"`)
  .replace('src="/licenciamento.js"', `src="/licenciamento.js?v=${BUILD}"`)
  .replace('src="/patrimonio.js"', `src="/patrimonio.js?v=${BUILD}"`)
  .replace('src="/marketing.js"', `src="/marketing.js?v=${BUILD}"`)
  .replace('src="/marketing-crescimento.js"', `src="/marketing-crescimento.js?v=${BUILD}"`)
  .replace('src="/alcadas.js"', `src="/alcadas.js?v=${BUILD}"`)
  .replace('src="/governanca.js"', `src="/governanca.js?v=${BUILD}"`)
  .replace('src="/email.js"', `src="/email.js?v=${BUILD}"`)
  .replace('src="/atendimento-avancado.js"', `src="/atendimento-avancado.js?v=${BUILD}"`)
  .replace('src="/atendimento-pesquisa-canal.js"', `src="/atendimento-pesquisa-canal.js?v=${BUILD}"`) // 119
  .replace('src="/menu-modulos.js"', `src="/menu-modulos.js?v=${BUILD}"`)
  .replace('src="/crm360.js"', `src="/crm360.js?v=${BUILD}"`)
  .replace('src="/crm-relacionamento.js"', `src="/crm-relacionamento.js?v=${BUILD}"`)
  .replace('src="/reserva-local.js"', `src="/reserva-local.js?v=${BUILD}"`)
  .replace('src="/rent.js"', `src="/rent.js?v=${BUILD}"`)
  .replace('src="/licitacoes-tender.js"', `src="/licitacoes-tender.js?v=${BUILD}"`)
  .replace('src="/migracao.js"', `src="/migracao.js?v=${BUILD}"`) // 118
  .replace('src="/fleet-master.js"', `src="/fleet-master.js?v=${BUILD}"`) // 167
  .replace('href="/css/fleet-master.css"', `href="/css/fleet-master.css?v=${BUILD}"`) // 167
  .replace('src="/tema-inicial.js"', `src="/tema-inicial.js?v=${BUILD}"`) // 144
  .replace('src="/form-campos.js"', `src="/form-campos.js?v=${BUILD}"`) // 144
  .replace('src="/cadastros-169.js"', `src="/cadastros-169.js?v=${BUILD}"`) // 169: telas da paridade LOCAVIA
  .replace('href="/css/cadastros-169.css"', `href="/css/cadastros-169.css?v=${BUILD}"`) // 169
  .replace('src="/migracao-locavia.js"', `src="/migracao-locavia.js?v=${BUILD}"`) // 171: migração do LOCAVIA (conferência, dados de origem, anexos)
  .replace('href="/css/171.css"', `href="/css/171.css?v=${BUILD}"`) // 171
  .replace('src="/frente174.js"', `src="/frente174.js?v=${BUILD}"`) // 174: mapa/kanban de reservas, substituir fatura, carteira e anexos do condutor
  .replace('href="/css/174.css"', `href="/css/174.css?v=${BUILD}"`) // 174
  .replace('src="/frente175.js"', `src="/frente175.js?v=${BUILD}"`) // 175: anexos/PDF/e-mail da reserva, fatura do master substituída
  .replace('href="/css/175.css"', `href="/css/175.css?v=${BUILD}"`) // 175
  .replace('src="/frente176.js"', `src="/frente176.js?v=${BUILD}"`).replace('href="/css/176.css"', `href="/css/176.css?v=${BUILD}"`)
  .replace('src="/frente183.js"', `src="/frente183.js?v=${BUILD}"`).replace('href="/css/183.css"', `href="/css/183.css?v=${BUILD}"`) // 183 // 176
  .replace('src="/locavia-186.js"', `src="/locavia-186.js?v=${BUILD}"`).replace('href="/css/186.css"', `href="/css/186.css?v=${BUILD}"`) // 186
  .replace('src="/carteira-196.js"', `src="/carteira-196.js?v=${BUILD}"`) // 196
  .replace('src="/locavia-187.js"', `src="/locavia-187.js?v=${BUILD}"`).replace('href="/css/187.css"', `href="/css/187.css?v=${BUILD}"`) // 187
  .replace('src="/frente-203.js"', `src="/frente-203.js?v=${BUILD}"`).replace('src="/frente-214.js"', `src="/frente-214.js?v=${BUILD}"`).replace('href="/css/203.css"', `href="/css/203.css?v=${BUILD}"`).replace('href="/css/204.css"', `href="/css/204.css?v=${BUILD}"`).replace('href="/css/205.css"', `href="/css/205.css?v=${BUILD}"`).replace('href="/css/226.css"', `href="/css/226.css?v=${BUILD}"`) // 203: enviar documento por e-mail, cliente do chamado, carro reservado
  .replace('src="/formato-201.js"', `src="/formato-201.js?v=${BUILD}"`).replace('href="/css/201.css"', `href="/css/201.css?v=${BUILD}"`) // 201: telefone com máscara, competência fiscal e leitura comum da auditoria
  .replace('href="/css/191.css"', `href="/css/191.css?v=${BUILD}"`) // 191: acabamentos (forma de pagamento no fechamento, Cadastros LOCAVIA no celular)
  .replace('src="/manual.js"', `src="/manual.js?v=${BUILD}"`).replace('href="/css/manual.css"', `href="/css/manual.css?v=${BUILD}"`) // 185: Manual da plataforma
  .replace('href="/css/formularios.css"', `href="/css/formularios.css?v=${BUILD}"`) // 144
  .replace('src="/app.js"', `src="/app.js?v=${BUILD}"`);
// 144: CSP rígida de scripts no painel — só arquivos do próprio servidor, nenhum script nem handler inline (onclick=…).
// 147: também connect/img/media/font/style restritos (cspPainel em src/core/csp.js); as demais páginas HTML do servidor
// (impressões, 2ª via, fatura/contrato públicos, ajuda) recebem script-src 'self' pelo cspHtmlRigida. /ds-guia.html recebe a do painel (145).
app.get(['/', '/index.html'], (req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Content-Security-Policy', cspPainel(req.headers.host));
  res.type('html').send(indexHtml());
});
// 145: o guia visual também com a CSP rígida (o script inline e o onsubmit= foram para public/ds-guia.js)
app.get('/ds-guia.html', (req, res) => { res.setHeader('Cache-Control', 'no-cache'); res.setHeader('Content-Security-Policy', cspPainel(req.headers.host)); res.sendFile('ds-guia.html', { root: path.resolve('public') }); });
app.use('/manual', auth); // 185: o conteúdo do Manual (public/manual/*.json) só para quem está logado
app.use(express.static(path.resolve('public'), {
  setHeaders: (res, file) => {
    if (/\.(html|css|js|webmanifest)$/.test(file)) res.setHeader('Cache-Control', 'no-cache');
  },
}));

// 210: última barreira de erro. Qualquer erro que escape de uma rota (função sem tratamento próprio) respondia a página
// padrão do Express: HTML em inglês, com a pilha e os caminhos de arquivo do servidor fora de produção. Agora: JSON em
// português, sem detalhe interno (o detalhe vai só para o log do servidor).
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  // envio de arquivo recusado pelo leitor de arquivos (acima do limite, campo a mais): antes virava erro 500
  if (err?.name === 'MulterError' || /^LIMIT_/.test(String(err?.code || ''))) {
    const grande = err.code === 'LIMIT_FILE_SIZE';
    return res.status(grande ? 413 : 400).json({ error: grande ? 'Arquivo grande demais para este envio. Reduza o tamanho e tente de novo.' : 'Envio de arquivo inválido. Confira o arquivo e tente de novo.', code: 'UPLOAD' });
  }
  const status = Number(err?.status || err?.statusCode);
  const st = status >= 400 && status < 500 ? status : 500;
  if (st >= 500) console.error('erro não tratado:', req.method, req.originalUrl, err);
  return res.status(st).json(st === 500
    ? { error: 'Erro interno. Tente de novo; se continuar, fale com o suporte.', code: 'ERRO_INTERNO' }
    : { error: st === 413 ? 'Os dados enviados são grandes demais para esta operação.' : 'Pedido inválido. Confira os dados e tente de novo.', code: 'PEDIDO_INVALIDO' });
});

// ---------- tempo real ----------
const server = http.createServer(app);
const io = new SocketServer(server);
ligarSocketPainel(io); // 142: aviso "o painel mudou" para as telas da empresa (sem dados; a tela busca de novo)
io.use((socket, next) => {
  const user = userFromCookie(socket.request.headers.cookie);
  if (!user) return next(new Error('unauthorized'));
  if (!ativa.atendimentoDaEmpresa(user.company_id)) return next(new Error('atendimento_da_empresa_principal')); // 111: conversas só na empresa principal
  socket.data.user = user;
  socket.data.tokenHash = hashToken(parseCookies(socket.request.headers.cookie)[COOKIE]); // 105: para derrubar quando a sessão acabar
  next();
});
// 105: sessão encerrada (por ela mesma, pelo administrador, por senha trocada, inatividade ou pessoa desativada) derruba na hora
// o tempo real daquela sessão. Só desconecta quem já não tem sessão válida; erro aqui nunca derruba ninguém.
function kickDeadSockets() {
  try {
    const minCreated = Date.now() - SESSION_DAYS * 864e5;
    const q = db.prepare('SELECT u.id, u.company_id FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND u.active = 1 AND s.created_at > ?');
    let n = 0;
    for (const s of io.sockets.sockets.values()) {
      if (!s.data.tokenHash) continue;
      const u = q.get(s.data.tokenHash, minCreated);
      if (u && seg.sessionAlive(s.data.tokenHash, u, { touch: false })) continue;
      s.emit('session:ended', { motivo: 'sessao_encerrada' });
      s.disconnect(true);
      n++;
    }
    return n;
  } catch (e) { console.error('Tempo real: conferência de sessões', e.message); return 0; }
}
seg.setSessionKicker(kickDeadSockets);
ativa.setSocketReset((th) => { for (const s of io.sockets.sockets.values()) if (s.data.tokenHash === th) s.disconnect(true); }); // 111: trocou de empresa → reconecta
setInterval(kickDeadSockets, 60_000).unref(); // pega também a inatividade (se a empresa ligou) e o vencimento de 30 dias
// ---------- online / ausente / offline ----------
// Cada um escolhe o seu status; quem está com o ZapDesk fechado aparece como offline.
const PRESENCES = ['online', 'ausente', 'offline'];
// 108: separada por empresa (src/core/presenca.js) — mesmo evento e mesmo formato, só a lista da empresa de cada um.
function presenceList(companyId = null) {
  return presenceFor(new Set([...io.sockets.sockets.values()].map((s) => s.data.user.id)), companyId);
}
let presenceTimer;
const broadcastPresence = () => { clearTimeout(presenceTimer); presenceTimer = setTimeout(() => emitPresenceByCompany(io.sockets.sockets.values()), 300); };
app.get('/api/presence', auth, (req, res) => res.json(presenceList(companyOf(req.user))));
app.put('/api/me/presence', auth, (req, res) => {
  const status = String(req.body?.status || '');
  if (!PRESENCES.includes(status)) return res.status(400).json({ error: 'Status inválido' });
  db.prepare('UPDATE users SET presence = ? WHERE id = ?').run(status, req.user.id);
  broadcastPresence();
  res.json({ ok: true, status });
});

io.on('connection', (socket) => {
  if (socket.data.user.role === 'admin') socket.emit('wa:status', wa.getState());
  else socket.emit('wa:status', { ...wa.getState(), qr: null });
  broadcastPresence();
  socket.on('disconnect', broadcastPresence);
});
// Cada um recebe em tempo real só o que pode ver (modo privado)
bus.on('message', (data) => {
  for (const s of io.sockets.sockets.values()) {
    if (privacy.canSee(s.data.user, data.chat)) s.emit('message', { ...data, chat: atdc.cartaoPara(s.data.user, data.chat) }); // 115
    else s.emit('chat', privacy.lockedView(data.chat));
  }
});
bus.on('msg-update', ({ chatId, message }) => {
  const chat = getChat(chatId);
  if (!chat || !message) return;
  for (const s of io.sockets.sockets.values()) if (privacy.canSee(s.data.user, chat)) s.emit('msg-update', { chatId, message });
});
bus.on('msg-status', (data) => {
  const chat = getChat(data.chatId);
  if (!chat) return;
  for (const s of io.sockets.sockets.values()) if (privacy.canSee(s.data.user, chat)) s.emit('msg-status', data);
});
bus.on('reaction', (data) => {
  const chat = data.chatId && getChat(data.chatId);
  if (!chat) return;
  for (const s of io.sockets.sockets.values()) if (privacy.canSee(s.data.user, chat)) s.emit('reaction', data);
});
bus.on('chat', (chat) => {
  for (const s of io.sockets.sockets.values()) s.emit('chat', atdc.cartaoPara(s.data.user, privacy.viewFor(s.data.user, chat))); // 115
});
bus.on('chat-request', ({ request, recipients }) => {
  for (const s of io.sockets.sockets.values()) if (recipients.includes(s.data.user.id)) s.emit('chat-request', request);
  push.notifyUsers(recipients, { title: `🙋 ${request.from_name} pediu uma conversa`, body: `Cliente: ${request.chat_name || `+${request.chat_phone || ''}`}. Abra o ZapDesk para liberar ou recusar.`, chatId: request.chat_id }).catch(() => {});
});
bus.on('chat-request-decided', ({ request, decider }) => {
  for (const s of io.sockets.sockets.values()) {
    if (s.data.user.id === request.from_user || s.data.user.role === 'admin' || s.data.user.id === request.to_user) s.emit('chat-request-decided', request);
  }
  const ok = request.status === 'aprovada';
  push.notifyUsers([request.from_user], { title: ok ? '✅ Conversa liberada' : '❌ Pedido recusado', body: `${request.chat_name || `+${request.chat_phone || ''}`} · por ${decider}`, chatId: ok ? request.chat_id : undefined }).catch(() => {});
});
bus.on('team-refresh', ({ users }) => {
  for (const s of io.sockets.sockets.values()) if (users.includes(s.data.user.id)) s.emit('team-refresh');
});
bus.on('team', ({ channel, message, recipients }) => {
  for (const s of io.sockets.sockets.values()) {
    if (recipients.includes(s.data.user.id)) s.emit('team', { channel, message });
  }
});
// Solicitações do site: tempo real para quem pode ver; no celular, nova solicitação avisa quem atende, resposta do cliente avisa o responsável
const portalViewers = () => db.prepare('SELECT * FROM users WHERE active = 1').all().filter((u) => userPermissions(u).has('solicitacoes.ver'));
bus.on('portal', (data) => {
  const viewers = new Set(portalViewers().map((u) => u.id));
  if (data.event === 'acesso') {
    // pedido de acesso à Minha conta: só administradores liberam
    const admins = new Set(adminIds());
    for (const s of io.sockets.sockets.values()) if (admins.has(s.data.user.id)) s.emit('portal', { event: 'acesso', request: null, access: data.access });
    const a = data.access || {};
    push.notifyUsers([...admins], { title: `🔑 Pedido de acesso ao site (${a.audience === 'fornecedor' ? 'fornecedor' : 'cliente'})`, body: `${a.name || ''}${a.with_doc ? ' · com documento' : ''} · libere em Solicitações › Acessos`.slice(0, 180) }).catch(() => {});
    return;
  }
  if (data.event === 'precadastro') {
    // pré-cadastro feito na tela de entrar do site (cliente vira lead no CRM; fornecedor fica "em análise")
    const g = data.signup || {};
    for (const s of io.sockets.sockets.values()) if (viewers.has(s.data.user.id)) s.emit('portal', { event: 'precadastro', request: null, signup: g });
    push.notifyUsers([...viewers], { title: `🆕 Pré-cadastro pelo site (${g.audience === 'fornecedor' ? 'fornecedor' : 'cliente'})`, body: `${g.name || ''} · ${g.audience === 'fornecedor' ? 'aprove em Solicitações › Fornecedores' : 'está no CRM como lead'}`.slice(0, 180) }).catch(() => {});
    return;
  }
  for (const s of io.sockets.sockets.values()) if (viewers.has(s.data.user.id)) s.emit('portal', { event: data.event, request: data.request, doc: data.doc || null });
  if (data.event === 'documento') {
    // cliente/fornecedor enviou arquivo para a pasta dele no Dropbox (área logada do site)
    const d = data.doc || {};
    const n = (d.files || []).length;
    push.notifyUsers([...viewers], { title: `📎 ${d.audience === 'fornecedor' ? 'Fornecedor' : 'Cliente'} enviou ${n} documento${n === 1 ? '' : 's'}`, body: `${d.name || ''} · ${(d.files || []).join(', ')}`.slice(0, 180) }).catch(() => {});
    return;
  }
  const r = data.request;
  let to = [];
  let title = '';
  if (data.event === 'nova') { to = [...viewers]; title = `${r.icon} Nova solicitação do site: ${r.type_label}`; }
  else if (data.event === 'resposta') { to = r.assigned_user_id ? [r.assigned_user_id] : [...viewers]; title = `💬 ${r.protocol}: o cliente respondeu`; }
  else if (data.event === 'atribuida') { to = data.to || []; title = `📌 ${r.protocol} ficou com você (por ${data.by})`; }
  if (to.length) push.notifyUsers(to, { title, body: `${r.name || ''}${r.plate ? ` · ${r.plate}` : ''} · ${r.summary || ''}`.slice(0, 180), portalId: r.id }).catch(() => {});
});
bus.on('broadcast', (data) => {
  for (const s of io.sockets.sockets.values()) if (s.data.user.role === 'admin') s.emit('broadcast', data);
});
bus.on('wa:status', (state) => {
  for (const s of io.sockets.sockets.values()) {
    s.emit('wa:status', s.data.user.role === 'admin' ? state : { ...state, qr: null });
  }
});

// Desligar com calma (atualização/reinício): termina de gravar a sessão do WhatsApp e o banco.
// Sem isso o servidor era cortado no meio e a sessão podia estragar (pedindo QR Code de novo).
let shuttingDown = false;
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`>> ${sig}: desligando com calma…`);
    const force = setTimeout(() => process.exit(0), 20000);
    try { await wa.stopWhatsApp(); } catch (err) { console.error(err); }
    try { io.close(); server.close(); } catch { /* ok */ }
    try { db.close(); } catch { /* ok */ }
    clearTimeout(force);
    process.exit(0);
  });
}

server.listen(PORT, () => {
  console.log(`>> ZapDesk rodando em http://localhost:${PORT}`);
  if (process.env.ZAPDESK_ROTAS_ARQUIVO) fs.writeFileSync(process.env.ZAPDESK_ROTAS_ARQUIVO, JSON.stringify(listRoutes(app))); // 138 (só nos testes)
  wa.startWhatsApp().catch((err) => console.error('Falha ao iniciar WhatsApp:', err));
});
