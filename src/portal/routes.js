// Rotas do portal do cliente e do fornecedor. Regras em ./store.js. Documentação: docs/PORTAL.md
//
// Públicas (chamadas pelo site www.aluguenasal.com.br; liberadas só para os "sites autorizados" do chat do site):
//  GET  /portal/api/types                 formulários (campos, opções) e situações
//  POST /portal/api/requests              nova solicitação (multipart: campos + files[]) → { protocol, key }
//  POST /portal/api/track                 { protocol, key } → andamento (mensagens públicas)
//  POST /portal/api/reply                 { protocol, key, text } + files[] → andamento
//  GET  /portal/api/file/:id?p=&k=        baixar um anexo público
//
// Área logada (Fase B — ver ./accounts.js). Sessão no cabeçalho "Authorization: Bearer <token>":
//  POST /portal/api/login/start           { audience, doc } → { options: [{channel: whatsapp|email, hint}], has_password }
//  POST /portal/api/login/code            { audience, doc, channel } → envia código de 6 dígitos pelo WhatsApp ou e-mail do cadastro
//  POST /portal/api/login/verify          { audience, doc, code } → { token, account }
//  POST /portal/api/login/password        { audience, doc, password } → { token, account }
//  POST /portal/api/logout
//  GET  /portal/api/me                    conta, dados para os formulários e "Meus pedidos"
//  GET  /portal/api/me/requests/:protocol andamento;  POST .../reply  responder (texto + files[])
//  GET  /portal/api/me/file/:id?p=        baixar anexo de uma solicitação própria
//  POST /portal/api/me/password           { password, current } criar/trocar senha;  POST /me/password/remove
//  GET  /portal/api/me/reservas           pedidos de reserva do cliente (pelo CPF/CNPJ da conta) e, se liberado, Pix/link para pagar
//  GET  /portal/api/me/docs               arquivos da pasta no Dropbox
//  POST /portal/api/me/docs               enviar arquivos (files[]) — nunca sobrescreve
//  POST /portal/api/me/docs/link          { id } → link temporário para baixar
//  (não existe rota de apagar documento)
//
// Equipe (login do ZapDesk):  /api/portal/*  — ver portalRouter()
import express from 'express';
import { comLista, tetoDe } from '../core/lista-teto.js'; // 221 (P-219a)
import multer from 'multer';
import * as store from './store.js';
import * as accounts from './accounts.js';
import * as mailer from '../core/mailer.js';
import * as importar from './importar.js';
import * as acesso from './acesso.js';
import * as dropbox from './dropbox.js';
import * as portais from './portais.js';
import * as cliente from './cliente.js';
import * as repasse from './proprietario-repasse.js'; // 119: repasse "o que seria devido" e documentos do proprietário
import * as fin from '../financeiro.js';
import { minhasReservas } from '../lion/payments.js';
import { allowedOrigins } from '../webchat.js';
import { companyOf } from '../core/tenancy.js';
import { requirePerm, can } from '../core/permissions.js';
import { db } from '../db.js';
import { exigirVer, veCliente, recusarOutraCarteira } from '../crm/carteira-197.js'; // 197: restrição por carteira (leitura)

// planilha do sistema de locação (Ajustes › Importar cadastros)
const sheetFile = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024, files: 1, fields: 5 } });
const clientIp = (req) => String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket?.remoteAddress || '';
// defParamCharset utf8: nomes de arquivo com acento chegam certos (o padrão do multer é latin1)
const files = multer({ storage: multer.memoryStorage(), defParamCharset: 'utf8', limits: { fileSize: store.MAX_FILE_BYTES, files: store.MAX_FILES, fields: 80, fieldSize: 16 * 1024 } });

// Limite simples por chave (IP, protocolo) em memória
const hits = new Map();
export function limited(key, max, windowS) {
  const t = Date.now();
  const list = (hits.get(key) || []).filter((x) => t - x < windowS * 1000);
  list.push(t);
  hits.set(key, list);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.length || t - v[v.length - 1] > 3600 * 1000) hits.delete(k);
  return list.length > max;
}
export const _resetLimits = () => hits.clear();

function sendError(res, err) {
  const status = err.status || (err.code === 'LIMIT_FILE_SIZE' || err.code === 'LIMIT_FILE_COUNT' ? 400 : 500);
  if (!err.status && status >= 500) console.error('Portal:', err);
  else if (err.detail) console.warn('Portal (Dropbox):', err.message, String(err.detail).slice(0, 300));
  const msg = err.code === 'LIMIT_FILE_SIZE' ? `Cada arquivo pode ter até ${store.MAX_FILE_BYTES / 1024 / 1024} MB`
    : err.code === 'LIMIT_FILE_COUNT' ? `Envie no máximo ${store.MAX_FILES} arquivos`
      : String(err.code || '').startsWith('DROPBOX') && status >= 500 ? 'Não conseguimos acessar a pasta de documentos agora. Tente de novo em instantes ou fale conosco pelo WhatsApp.'
        : status >= 500 && !err.status ? 'Erro no servidor. Tente de novo em instantes.' : err.message;
  res.status(status).json({ error: msg, code: err.code || null, errors: err.errors || undefined });
}

/** Lê multipart (campos + arquivos) sem derrubar a rota quando o envio passa dos limites. */
const withFiles = (req, res, next) => files.array('files', store.MAX_FILES)(req, res, (err) => (err ? sendError(res, err) : next()));
// Pasta de documentos: até 10 arquivos de 25 MB por envio
const docFiles = multer({ storage: multer.memoryStorage(), defParamCharset: 'utf8', limits: { fileSize: accounts.DOC_MAX_BYTES, files: accounts.DOC_MAX_FILES, fields: 10 } });
const withDocs = (req, res, next) => docFiles.array('files', accounts.DOC_MAX_FILES)(req, res, (err) => {
  if (err?.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: `Cada arquivo pode ter até ${accounts.DOC_MAX_BYTES / 1024 / 1024} MB`, code: err.code });
  if (err?.code === 'LIMIT_FILE_COUNT') return res.status(400).json({ error: `Envie no máximo ${accounts.DOC_MAX_FILES} arquivos de cada vez`, code: err.code });
  return err ? sendError(res, err) : next();
});
const bearer = (req) => (/^Bearer\s+(\S+)$/i.exec(req.get('authorization') || '') || [])[1] || '';

// Campos de múltipla escolha chegam como "categories" repetido ou "categories[]"
function formBody(body = {}) {
  const out = {};
  for (const [k, v] of Object.entries(body)) out[k.replace(/\[\]$/, '')] = v;
  return out;
}

/** 187: rotas extras da conta logada do portal — fn({ r, logged, send, limited, tooMany }). Registradas antes de mountPortal. */
export const portalMeHooks = [];
export function mountPortal(app) {
  const r = express.Router();
  // CORS: só os sites autorizados (os mesmos do chat do site, em Ajustes › Chat do site)
  r.use((req, res, next) => {
    const origin = req.get('origin');
    if (origin) {
      const ok = allowedOrigins().includes(origin.replace(/\/+$/, ''));
      if (ok) { res.set('Access-Control-Allow-Origin', origin); res.set('Vary', 'Origin'); }
      if (req.method === 'OPTIONS') {
        if (!ok) return res.status(403).end();
        res.set({ 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Max-Age': '600' });
        return res.status(204).end();
      }
      if (!ok && req.method !== 'GET') return res.status(403).json({ error: 'Envio permitido só pelo site oficial.' });
    }
    res.set('Cache-Control', 'no-store');
    next();
  });
  const send = (fn) => async (req, res) => { try { res.json(await fn(req, res)); } catch (err) { sendError(res, err); } };
  const tooMany = (res, msg) => res.status(429).json({ error: msg || 'Muitas tentativas. Aguarde alguns minutos e tente de novo.', code: 'LIMITE' });

  r.get('/api/types', send(() => store.publicTypes()));

  // logado (opcional): a solicitação já fica na conta
  const optionalAccount = (req) => { try { return bearer(req) ? accounts.sessionAccount(bearer(req)) : null; } catch { return null; } };
  r.post('/api/requests', (req, res, next) => (limited(`new:${clientIp(req)}`, 6, 600) ? tooMany(res, 'Muitos envios seguidos. Aguarde 10 minutos ou fale conosco pelo WhatsApp.') : next()),
    withFiles, send((req) => store.createRequest(formBody(req.body), req.files || [], { ip: clientIp(req), ua: req.get('user-agent'), page: req.get('referer'), account: optionalAccount(req) })));

  const keyCheck = (req, res, next) => {
    const b = formBody(req.body || {});
    const p = String(b.protocol || req.query.p || '').toUpperCase().slice(0, 20);
    if (limited(`trk:${clientIp(req)}`, 40, 600) || limited(`trkp:${p}`, 15, 3600)) return tooMany(res);
    next();
  };
  r.post('/api/track', (req, res, next) => files.none()(req, res, (err) => (err ? sendError(res, err) : next())), keyCheck, send((req) => { const b = formBody(req.body); return store.trackRequest(b.protocol, b.key); }));
  r.post('/api/reply', withFiles, keyCheck, (req, res, next) => (limited(`rep:${clientIp(req)}`, 15, 600) ? tooMany(res) : next()),
    send((req) => { const b = formBody(req.body); return store.customerReply(b.protocol, b.key, b.text, req.files || []); }));
  r.get('/api/file/:id', keyCheck, (req, res) => {
    try {
      const f = store.publicAttachment(req.query.p, req.query.k, req.params.id);
      res.set({ 'Content-Type': f.mime, 'Content-Disposition': `attachment; filename="${encodeURIComponent(f.name)}"`, 'Cache-Control': 'private, no-store' });
      res.send(f.buffer);
    } catch (err) { sendError(res, err); }
  });

  // ---------------- área logada
  const fields = (req, res, next) => (req.is('multipart/form-data') ? files.none()(req, res, (err) => (err ? sendError(res, err) : next())) : next());
  const docKey = (req) => String(formBody(req.body || {}).doc || '').replace(/\D/g, '').slice(0, 14);
  const meta = (req) => ({ ip: clientIp(req), ua: req.get('user-agent') });
  r.post('/api/login/start', fields, (req, res, next) => (limited(`sta:${clientIp(req)}`, 30, 900) ? tooMany(res) : next()),
    send((req) => { const b = formBody(req.body); return accounts.loginStart(b.audience, b.doc); }));
  r.post('/api/login/code', fields, (req, res, next) => (limited(`cod:${clientIp(req)}`, 10, 900) || limited(`codd:${docKey(req)}`, 3, 900)
    ? tooMany(res, 'Muitos códigos pedidos. Aguarde 15 minutos ou entre com senha.') : next()),
  send((req) => { const b = formBody(req.body); return accounts.requestCode(b.audience, b.doc, b.channel); }));
  r.post('/api/login/verify', fields, (req, res, next) => (limited(`ver:${clientIp(req)}`, 20, 900) ? tooMany(res) : next()),
    send((req) => { const b = formBody(req.body); return accounts.verifyCode(b.audience, b.doc, b.code, meta(req)); }));
  r.post('/api/login/password', fields, (req, res, next) => (limited(`pwd:${clientIp(req)}`, 15, 900) || limited(`pwdd:${docKey(req)}`, 8, 900) ? tooMany(res) : next()),
    send((req) => { const b = formBody(req.body); return accounts.loginPassword(b.audience, b.doc, b.password, meta(req)); }));
  r.post('/api/logout', send((req) => accounts.logout(bearer(req))));
  // Pedido de acesso (cadastro sem WhatsApp/e-mail confirmado, ou contato que mudou): o administrador libera
  r.post('/api/access/start', fields, (req, res, next) => (limited(`acs:${clientIp(req)}`, 6, 900) || limited(`acsd:${docKey(req)}`, 3, 900)
    ? tooMany(res, 'Muitos pedidos seguidos. Aguarde 15 minutos.') : next()),
  send((req) => acesso.startAccess(formBody(req.body), meta(req))));
  const accessFiles = multer({ storage: multer.memoryStorage(), defParamCharset: 'utf8', limits: { fileSize: store.MAX_FILE_BYTES, files: acesso.MAX_FILES, fields: 10 } });
  r.post('/api/access/verify', (req, res, next) => (limited(`acv:${clientIp(req)}`, 20, 900) ? tooMany(res) : next()),
    (req, res, next) => accessFiles.array('files', acesso.MAX_FILES)(req, res, (err) => (err ? sendError(res, err.code === 'LIMIT_FILE_COUNT' ? Object.assign(new Error(`Envie no máximo ${acesso.MAX_FILES} fotos ou PDFs`), { status: 400, code: err.code }) : err) : next())),
    send((req) => acesso.verifyAccess(formBody(req.body), req.files || [])));

  // pré-cadastro na tela de entrar (quem ainda não tem cadastro)
  r.post('/api/signup/start', fields, (req, res, next) => (limited(`sgs:${clientIp(req)}`, 6, 900) || limited(`sgsd:${docKey(req)}`, 3, 900)
    ? tooMany(res, 'Muitas tentativas seguidas. Aguarde 15 minutos.') : next()),
  send((req) => acesso.startSignup(formBody(req.body), meta(req))));
  r.post('/api/signup/verify', fields, (req, res, next) => (limited(`sgv:${clientIp(req)}`, 20, 900) ? tooMany(res) : next()),
    send((req) => acesso.verifySignup(formBody(req.body), meta(req))));

  const logged = (req, res, next) => {
    try { req.account = accounts.sessionAccount(bearer(req)); } catch (err) { return sendError(res, err); }
    if (limited(`me:${req.account.id}`, 300, 600)) return tooMany(res);
    next();
  };
  r.get('/api/me', logged, send((req) => ({
    account: { ...accounts.accountView(req.account), finance_enabled: fin.hasFinance(store.COMPANY, req.account, accounts.supplierOf(req.account)) },
    prefill: accounts.prefill(req.account), requests: accounts.myRequests(req.account),
    // M19: perfis extras da mesma conta (cliente de frota, motorista, proprietário) — ver ./portais.js
    portais: portais.profilesOf(req.account),
  })));
  r.get('/api/me/finance', logged, send((req) => fin.myFinance(store.COMPANY, req.account, accounts.supplierOf(req.account))));
  for (const fn of portalMeHooks) fn({ r, logged, send, limited, tooMany }); // 187: requisição lançada pelo fornecedor (src/locavia-187-portal.js)
  // 083: pedidos de reserva do cliente (pelo CPF/CNPJ da conta) com o botão "Pagar" quando a equipe liberou — src/lion/payments.js
  r.get('/api/me/reservas', logged, send((req) => minhasReservas(store.COMPANY, req.account)));
  r.get('/api/me/finance/:id/file', logged, (req, res) => {
    try {
      const f = fin.myFile(store.COMPANY, req.account, accounts.supplierOf(req.account), req.params.id);
      res.set({ 'Content-Type': f.mime, 'Content-Disposition': `attachment; filename="${encodeURIComponent(f.name)}"`, 'Cache-Control': 'private, no-store' });
      res.send(f.buffer);
    } catch (err) { sendError(res, err); }
  });
  r.get('/api/me/requests/:protocol', logged, send((req) => store.publicView(accounts.myRequest(req.account, req.params.protocol))));
  r.post('/api/me/requests/:protocol/reply', logged, withFiles, (req, res, next) => (limited(`rep:${clientIp(req)}`, 15, 600) ? tooMany(res) : next()),
    send((req) => store.replyAs(accounts.myRequest(req.account, req.params.protocol), formBody(req.body).text, req.files || [])));
  r.get('/api/me/file/:id', logged, (req, res) => {
    try {
      const f = store.attachmentOf(accounts.myRequest(req.account, req.query.p), req.params.id);
      res.set({ 'Content-Type': f.mime, 'Content-Disposition': `attachment; filename="${encodeURIComponent(f.name)}"`, 'Cache-Control': 'private, no-store' });
      res.send(f.buffer);
    } catch (err) { sendError(res, err); }
  });
  r.post('/api/me/password', logged, fields, (req, res, next) => (limited(`setpw:${req.account.id}`, 8, 900) ? tooMany(res) : next()),
    send((req) => accounts.setPassword(req.account, formBody(req.body))));
  r.post('/api/me/password/remove', logged, fields, (req, res, next) => (limited(`setpw:${req.account.id}`, 8, 900) ? tooMany(res) : next()),
    send((req) => accounts.removePassword(req.account, formBody(req.body))));
  r.get('/api/me/docs', logged, send((req) => accounts.listDocs(req.account)));
  r.post('/api/me/docs', logged, (req, res, next) => (limited(`doc:${req.account.id}`, 30, 3600) ? tooMany(res, 'Muitos envios em pouco tempo. Aguarde um pouco.') : next()),
    withDocs, send((req) => accounts.uploadDocs(req.account, req.files || [])));
  r.post('/api/me/docs/link', logged, fields, send((req) => accounts.docLink(req.account, formBody(req.body).id)));

  // ---------------- Portais M19 (mesma sessão; cada função confere o perfil da conta logada) — docs/PORTAIS.md
  //  GET  /portal/api/me/frota                    resumo + carros com o cliente agora
  //  GET  /portal/api/me/frota/contratos | faturas | multas | pedagios | agenda | ocorrencias | motoristas
  //  GET  /portal/api/me/frota/faturas/:id/imprimir  ·  /recibos/:id/imprimir   (HTML para imprimir/PDF)
  //  GET  /portal/api/me/frota/relatorio.csv?de=&ate=
  //  POST /portal/api/me/frota/motoristas  (novo)  ·  POST .../motoristas/:id (editar)  ·  .../acesso {grant}  ·  .../carro {vehicle_id}
  //       .../ativo {active}  ·  .../cnh (arquivo)  ·  GET .../cnh
  //  GET  /portal/api/me/motorista                ·  POST /portal/api/me/motorista/ocorrencia (campos + files[])
  //  POST /portal/api/me/motorista/checklist (101: km, fuel, items JSON, notes, positions JSON + photos[])
  //  GET  /portal/api/me/proprietario?periodo=90|180|365|ano|mes
  const html = (fn) => async (req, res) => {
    try { const page = await fn(req); res.set({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'self'; script-src-attr 'none'; img-src data:" }); res.send(page); } catch (err) { sendError(res, err); }
  };
  const cnhFile = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 5 } });
  const withCnh = (req, res, next) => cnhFile.single('file')(req, res, (err) => (err ? sendError(res, err.code === 'LIMIT_FILE_SIZE' ? Object.assign(new Error('O arquivo passa de 10 MB'), { status: 400, code: err.code }) : err) : next()));
  const fb = (req) => formBody(req.body || {});
  const checkPhotos = multer({ storage: multer.memoryStorage(), limits: { fileSize: 12 * 1024 * 1024, files: 12, fields: 20 } });
  const withPhotos = (req, res, next) => checkPhotos.array('photos', 12)(req, res, (err) => (err ? sendError(res, ['LIMIT_FILE_SIZE', 'LIMIT_FILE_COUNT'].includes(err.code) ? Object.assign(new Error(err.code === 'LIMIT_FILE_SIZE' ? 'Uma das fotos passa de 12 MB' : 'No máximo 12 fotos'), { status: 400, code: err.code }) : err) : next()));
  r.get('/api/me/frota', logged, send((req) => portais.fleetOverview(req.account)));
  r.get('/api/me/frota/contratos', logged, send((req) => portais.fleetContracts(req.account)));
  r.get('/api/me/frota/faturas', logged, send((req) => portais.fleetInvoices(req.account)));
  r.get('/api/me/frota/faturas/:id/imprimir', logged, html((req) => portais.fleetPrint(req.account, 'fatura', req.params.id)));
  r.get('/api/me/frota/recibos/:id/imprimir', logged, html((req) => portais.fleetPrint(req.account, 'recibo', req.params.id)));
  r.get('/api/me/frota/multas', logged, send((req) => portais.fleetFines(req.account)));
  r.get('/api/me/frota/pedagios', logged, send((req) => portais.fleetTolls(req.account)));
  r.get('/api/me/frota/agenda', logged, send((req) => portais.fleetAgenda(req.account)));
  r.get('/api/me/frota/ocorrencias', logged, send((req) => portais.fleetIncidents(req.account)));
  r.get('/api/me/frota/relatorio.csv', logged, (req, res) => {
    try {
      const f = portais.fleetUsageCsv(req.account, { from: req.query.de, to: req.query.ate });
      res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${f.name}"`, 'Cache-Control': 'private, no-store' });
      res.send(f.csv);
    } catch (err) { sendError(res, err); }
  });
  r.get('/api/me/frota/motoristas', logged, send((req) => portais.fleetDrivers(req.account)));
  r.post('/api/me/frota/motoristas', logged, fields, send((req) => portais.fleetSaveDriver(req.account, null, fb(req))));
  r.post('/api/me/frota/motoristas/:id', logged, fields, send((req) => portais.fleetSaveDriver(req.account, req.params.id, fb(req))));
  r.post('/api/me/frota/motoristas/:id/acesso', logged, fields, send((req) => portais.fleetDriverAccess(req.account, req.params.id, [true, 'true', '1', 1].includes(fb(req).grant))));
  r.post('/api/me/frota/motoristas/:id/carro', logged, fields, send((req) => portais.fleetDriverVehicle(req.account, req.params.id, fb(req).vehicle_id || null)));
  r.post('/api/me/frota/motoristas/:id/ativo', logged, fields, send((req) => portais.fleetDriverActive(req.account, req.params.id, [true, 'true', '1', 1].includes(fb(req).active))));
  r.post('/api/me/frota/motoristas/:id/cnh', logged, (req, res, next) => (limited(`cnh:${req.account.id}`, 30, 3600) ? tooMany(res) : next()), withCnh,
    send((req) => portais.fleetDriverDoc(req.account, req.params.id, req.file)));
  r.get('/api/me/frota/motoristas/:id/cnh', logged, (req, res) => {
    try {
      const f = portais.fleetDriverDocFile(req.account, req.params.id);
      res.set({ 'Content-Type': f.mime, 'Content-Disposition': `attachment; filename="${encodeURIComponent(f.name)}"`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
      res.send(f.buffer);
    } catch (err) { sendError(res, err); }
  });
  r.get('/api/me/motorista', logged, send((req) => portais.driverView(req.account)));
  r.post('/api/me/motorista/ocorrencia', logged, (req, res, next) => (limited(`ocor:${req.account.id}`, 10, 3600) ? tooMany(res, 'Muitas ocorrências seguidas. Fale conosco pelo WhatsApp.') : next()),
    withFiles, send((req) => portais.driverIncident(req.account, fb(req), req.files || [], meta(req))));
  // 101: checklist de retirada pelo celular (vistoria de saída para a equipe conferir) — fotos JPG/PNG/WEBP
  r.post('/api/me/motorista/checklist', logged, (req, res, next) => (limited(`chk:${req.account.id}`, 10, 3600) ? tooMany(res, 'Muitos envios seguidos. Fale conosco pelo WhatsApp.') : next()),
    withPhotos, send((req) => portais.driverChecklist(req.account, fb(req), req.files || [])));
  r.get('/api/me/proprietario', logged, send((req) => portais.ownerView(req.account, { preset: String(req.query.periodo || '90') })));
  r.get('/api/me/proprietario/extrato.csv', logged, (req, res) => {
    try {
      const f = portais.ownerMonthCsv(req.account, String(req.query.mes || ''));
      res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${f.name}"`, 'Cache-Control': 'private, no-store' });
      res.send(f.csv);
    } catch (err) { sendError(res, err); }
  });

  // 119: o que seria devido (estimativa, sem pagamento) e documentos liberados pela equipe
  r.get('/api/me/proprietario/repasse', logged, send((req) => repasse.ownerRepasse(req.account, String(req.query.mes || ''))));
  r.get('/api/me/proprietario/documentos', logged, send((req) => repasse.ownerDocs(req.account)));
  r.get('/api/me/proprietario/documentos/:id', logged, (req, res) => {
    try {
      const f = repasse.ownerDocFile(req.account, req.params.id);
      res.set({ 'Content-Type': f.mime, 'Content-Disposition': `attachment; filename="${encodeURIComponent(f.name)}"`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
      res.send(f.buffer);
    } catch (err) { sendError(res, err); }
  });

  // ---------------- SAL CLIENT: Minhas locações (092) — ./cliente.js, docs/PORTAIS.md
  //  GET  /portal/api/me/locacoes  ·  GET .../locacoes/:id/contrato (2ª via, HTML)
  //  POST .../locacoes/:id/prorrogacao { action, new_date, details }  ·  POST .../locacoes/:id/avaliar { score, comment }
  r.get('/api/me/locacoes', logged, send((req) => cliente.myRentals(req.account)));
  r.get('/api/me/locacoes/:id/contrato', logged, html((req) => cliente.myContractPage(req.account, req.params.id)));
  r.post('/api/me/locacoes/:id/prorrogacao', logged, fields, (req, res, next) => (limited(`prorr:${req.account.id}`, 5, 3600) ? tooMany(res, 'Muitos pedidos seguidos. Fale conosco pelo WhatsApp.') : next()),
    send((req) => cliente.requestExtension(req.account, req.params.id, fb(req), meta(req))));
  r.post('/api/me/locacoes/:id/avaliar', logged, fields, (req, res, next) => (limited(`nps:${req.account.id}`, 20, 3600) ? tooMany(res) : next()),
    send((req) => cliente.rateRental(req.account, req.params.id, fb(req))));

  app.use('/portal', r);
}

// ---------------------------------------------------------------- equipe

export function portalRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => { try { res.json(await fn(req, res)); } catch (err) { sendError(res, err); } };
  const perm = (p) => (req, res, next) => { try { requirePerm(actor(req), p); next(); } catch (err) { res.status(403).json({ error: err.message, code: err.code }); } };
  const ver = perm('solicitacoes.ver');
  const atender = perm('solicitacoes.atender');
  const admin = (req, res, next) => (req.user.role === 'admin' || req.user.is_superadmin ? next() : res.status(403).json({ error: 'Só administradores' }));
  // 138: site, e-mail (SMTP) e Dropbox do portal são da INSTALAÇÃO (tabela settings, sem company_id): só o administrador
  // com a empresa principal ativa altera — o administrador de outra empresa (licenciado) recebe 403.
  const principal = (req, res, next) => (Number(cid(req)) === 1 /* ATD_COMPANY de src/core/empresa-ativa.js (não importado aqui por causa da ordem das migrações) */ ? next() : res.status(403).json({ error: 'Configuração do site, do e-mail e do Dropbox: só na empresa principal', code: 'SO_EMPRESA_PRINCIPAL' }));

  // 144: servidor/usuário do e-mail (SMTP), conta e pastas do Dropbox são da INSTALAÇÃO: só o administrador da empresa principal
  // (quem pode alterá-los) os vê. Os demais recebem só o que a tela de solicitações usa (ligado/desligado, e-mail pronto).
  const portalSettingsFor = (req) => {
    const st = store.settings();
    const pode = Number(cid(req)) === 1 && (req.user.role === 'admin' || !!req.user.is_superadmin);
    if (pode) return { ...st, mail: mailer.mailSettings(), mail_ready: mailer.mailConfigured(), dbx_company: dropbox.companyStatus(), pode_configurar: true };
    const { docs_root: _r, docs_root_clientes: _c, docs_root_fornecedores: _f, ...publico } = st;
    return { ...publico, mail_ready: mailer.mailConfigured(), dbx_company: { connected: !!dropbox.companyStatus().connected }, pode_configurar: false };
  };
  r.get('/meta', auth, ver, wrap((req) => ({
    types: Object.fromEntries(Object.entries(store.TYPES).map(([k, t]) => [k, { label: t.label, icon: t.icon, audience: t.audience, sla: t.sla }])),
    statuses: store.STATUSES, open_statuses: store.OPEN_STATUSES, priorities: store.PRIORITIES,
    supplier_statuses: store.SUPPLIER_STATUSES, supplier_categories: store.SUPPLIER_CATEGORIES,
    users: db.prepare('SELECT id, name FROM users WHERE active = 1 AND company_id = ? ORDER BY name').all(cid(req)),
    can_attend: can(actor(req), 'solicitacoes.atender'), can_approve: can(actor(req), 'fornecedores.aprovar'),
    settings: portalSettingsFor(req),
  })));
  const summary = (req) => ({ ...store.summary(cid(req), req.user.id), acessos_pendentes: req.user.role === 'admin' || req.user.is_superadmin ? acesso.pendingCount(cid(req)) : 0 });
  r.get('/summary', auth, ver, wrap((req) => summary(req)));
  // Pedidos de acesso à Minha conta (só administradores liberam)
  r.get('/access', auth, admin, wrap((req) => acesso.listAccess(cid(req), req.query)));
  r.get('/access/:id/file/:n', auth, admin, (req, res) => {
    try {
      const f = acesso.accessFile(cid(req), req.params.id, req.params.n);
      res.set({ 'Content-Type': f.mime, 'Content-Disposition': `inline; filename="${encodeURIComponent(f.name)}"`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
      res.send(f.buffer);
    } catch (err) { sendError(res, err); }
  });
  r.post('/access/:id/approve', auth, admin, wrap((req) => acesso.approveAccess(cid(req), actor(req), req.params.id)));
  r.post('/access/:id/reject', auth, admin, wrap((req) => acesso.rejectAccess(cid(req), actor(req), req.params.id, req.body?.reason)));
  r.get('/requests', auth, ver, wrap((req) => comLista(store.listRequests(cid(req), req.user.id, req.query), { summary: summary(req) })));
  const withAccess = (d) => ({ ...d, portal_access: accounts.staffRequestInfo(store.getRaw(d.id)) });
  /** 197: a solicitação continua visível (balcão); os dados do cadastro do cliente de outra carteira não vão junto para quem é restrito. */
  const semFicha197 = (req, d) => (d?.customer && !veCliente(cid(req), actor(req), d.customer.id) ? { ...d, customer: null } : d);
  // equipe abre solicitação em nome do cliente/fornecedor
  r.get('/forms', auth, atender, wrap(() => ({ forms: store.staffForms() })));
  r.get('/lookup', auth, atender, wrap((req) => {
    const audience = req.query.audience === 'fornecedor' ? 'fornecedor' : 'cliente';
    const doc = String(req.query.doc || '').replace(/\D/g, '');
    if (doc.length !== 11 && doc.length !== 14) return { found: false };
    const rec = accounts.recordsFor(audience, doc);
    if (rec?.customer_id) recusarOutraCarteira(cid(req), actor(req), rec.customer_id, 'abrir solicitação em nome dele'); // 197: restrito à própria carteira
    return rec ? { found: true, name: rec.name, phone: rec.phone, email: rec.email, customer_id: rec.customer_id, supplier_id: rec.supplier_id } : { found: false };
  }));
  r.post('/requests', auth, atender, withFiles, wrap(async (req) => store.staffCreateRequest(cid(req), actor(req), formBody(req.body), req.files || [])));
  r.get('/requests/:id', auth, ver, wrap((req) => semFicha197(req, withAccess(store.requestDetail(cid(req), req.params.id)))));
  r.post('/requests/:id/folder', auth, atender, wrap((req) => accounts.staffEnsureFolder(cid(req), actor(req), { requestId: req.params.id })));
  r.put('/requests/:id', auth, atender, wrap(async (req) => semFicha197(req, withAccess(await store.updateRequest(cid(req), actor(req), req.params.id, req.body || {})))));
  r.post('/requests/:id/messages', auth, atender, withFiles, wrap(async (req) => withAccess(await store.staffMessage(cid(req), actor(req), req.params.id, formBody(req.body), req.files || []))));
  r.post('/requests/:id/link-customer', auth, atender, perm('crm.editar'), wrap(async (req) => withAccess(await store.linkCustomer(cid(req), actor(req), req.params.id))));
  r.post('/requests/:id/new-key', auth, atender, wrap((req) => store.regenerateKey(cid(req), actor(req), req.params.id)));
  r.get('/files/:id', auth, ver, (req, res) => {
    try {
      const f = store.staffAttachment(cid(req), req.params.id);
      const inline = req.query.view === '1' && /^image\/(jpeg|png|webp)$|^application\/pdf$/.test(f.mime);
      res.set({ 'Content-Type': f.mime, 'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${encodeURIComponent(f.name)}"`, 'Cache-Control': 'private, no-store', 'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox" });
      res.send(f.buffer);
    } catch (err) { sendError(res, err); }
  });
  r.get('/suppliers', auth, ver, wrap((req) => comLista(store.listSuppliers(cid(req), req.query))));
  r.get('/suppliers/:id', auth, ver, wrap((req) => { const s = store.supplierDetail(cid(req), req.params.id); return { ...s, portal_access: accounts.staffSupplierInfo(s) }; }));
  r.post('/suppliers/:id/folder', auth, atender, wrap((req) => accounts.staffEnsureFolder(cid(req), actor(req), { supplierId: req.params.id })));
  r.put('/accounts/:id', auth, atender, wrap((req) => accounts.staffSetAccountActive(cid(req), actor(req), req.params.id, !!req.body?.active)));
  // M19 — perfis do portal no cadastro do CRM e proprietário do carro na Frota (ações humanas, auditadas)
  r.use('/perfis/clientes/:id', auth, (req, res, next) => { try { exigirVer(cid(req), actor(req), req.params.id); next(); } catch (err) { res.status(404).json({ error: err.message, code: err.code }); } }); // 197: cliente de outra carteira = 404
  r.get('/perfis/clientes/:id', auth, wrap((req) => portais.staffCustomerPortal(cid(req), actor(req), req.params.id)));
  r.put('/perfis/clientes/:id/:kind', auth, wrap((req) => portais.staffSetProfile(cid(req), actor(req), req.params.id, req.params.kind, !!req.body?.active, req.body?.note)));
  r.put('/perfis/clientes/:id/motoristas/:driver', auth, wrap((req) => portais.staffDriverAccess(cid(req), actor(req), req.params.id, req.params.driver, !!req.body?.grant)));
  r.get('/perfis/motoristas/:driver/cnh', auth, (req, res) => {
    try {
      const f = portais.staffDriverDoc(cid(req), actor(req), req.params.driver);
      res.set({ 'Content-Type': f.mime, 'Content-Disposition': `inline; filename="${encodeURIComponent(f.name)}"`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox" });
      res.send(f.buffer);
    } catch (err) { res.status(err.status || 400).json({ error: err.message, code: err.code || null }); }
  });
  r.get('/proprietario/veiculos/:id', auth, wrap((req) => portais.staffVehicleOwner(cid(req), actor(req), req.params.id)));
  r.put('/proprietario/veiculos/:id', auth, wrap((req) => portais.staffSetVehicleOwner(cid(req), actor(req), req.params.id, req.body || {})));
  // 119: regra da parceria por carro, documentos que o proprietário vê e relatório do que seria devido (sem gerar nada)
  r.get('/proprietario/veiculos/:id/repasse', auth, wrap((req) => repasse.staffRule(cid(req), actor(req), req.params.id)));
  r.put('/proprietario/veiculos/:id/repasse', auth, wrap((req) => repasse.staffSaveRule(cid(req), actor(req), req.params.id, req.body || {})));
  r.get('/proprietario/veiculos/:id/documentos', auth, wrap((req) => repasse.staffDocs(cid(req), actor(req), req.params.id)));
  r.put('/proprietario/documentos/:id', auth, wrap((req) => repasse.staffSetDocVisible(cid(req), actor(req), req.params.id, !!req.body?.visivel)));
  r.get('/proprietario/repasse', auth, wrap((req) => repasse.staffRepasseReport(cid(req), actor(req), String(req.query.mes || ''))));
  r.post('/docs/test', auth, admin, principal, wrap(() => accounts.testDocs()));
  // Pastas da empresa no Dropbox (conexão separada da do backup; só as pastas de clientes e fornecedores)
  r.post('/dbx/start', auth, admin, principal, wrap((req) => ({ url: dropbox.companyStart(req.body?.app_key) })));
  r.post('/dbx/finish', auth, admin, principal, wrap(async (req) => {
    // 210: sem o código (ou sem conseguir falar com o Dropbox) a resposta era um 500 genérico
    if (!String(req.body?.code || '').trim()) throw store.fail('CODIGO_OBRIGATORIO', 'Cole o código que o Dropbox mostrou.');
    let st;
    try { st = await dropbox.companyFinish(req.body.code); } catch (err) {
      if (err.status) throw err;
      throw Object.assign(new Error('Não foi possível falar com o Dropbox agora. Tente de novo em instantes.'), { status: 502, code: 'DROPBOX_INDISPONIVEL' });
    }
    accounts._clearRootCache();
    return { ...st, test: await accounts.testDocs() };
  }));
  r.post('/dbx/disconnect', auth, admin, principal, wrap(() => { accounts._clearRootCache(); return dropbox.companyDisconnect(); }));
  // Importar a listagem de clientes ou de fornecedores do sistema de locação (.xlsx)
  r.post('/import', auth, admin, (req, res, next) => sheetFile.single('file')(req, res, (err) => (err ? res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'Planilha grande demais (até 25 MB).' : 'Envie a planilha .xlsx.' }) : next())),
    wrap((req) => {
      if (!req.file) throw store.fail('SEM_ARQUIVO', 'Escolha a planilha .xlsx exportada do sistema.');
      return importar.importXlsx(cid(req), { type: 'user', id: req.user.id, user: req.user }, String(req.body?.kind || ''), req.file.buffer); // 230 (P-229a): com a ficha — a função confere "administrador" por dentro
    }));
  r.put('/suppliers/:id', auth, atender, wrap(async (req) => { const s = await store.updateSupplier(cid(req), actor(req), req.params.id, req.body || {}, { canApprove: can(actor(req), 'fornecedores.aprovar') }); return { ...s, portal_access: accounts.staffSupplierInfo(s) }; }));
  r.put('/settings', auth, admin, principal, wrap((req) => {
    const b = req.body || {};
    if (b.mail && typeof b.mail === 'object') mailer.saveMailSettings(b.mail, req.user.id);
    const saved = store.saveSettings(b);
    accounts._clearRootCache();
    return { ...saved, mail: mailer.mailSettings(), mail_ready: mailer.mailConfigured(), dbx_company: dropbox.companyStatus() };
  }));
  // "Testar e-mail": manda um e-mail de teste para o endereço informado (ou o do usuário)
  r.post('/mail/test', auth, admin, principal, wrap(async (req) => {
    const to = String(req.body?.to || '').trim().toLowerCase();
    try {
      await mailer.sendMail({ companyId: cid(req), to, subject: 'Teste do ZapDesk: e-mail funcionando', text: 'Este é um teste do envio de e-mail do ZapDesk (códigos de acesso do site).\n\nSe chegou, está tudo certo.' });
      return { ok: true };
    } catch (err) { return { ok: false, error: err.message }; }
  }));
  return r;
}
