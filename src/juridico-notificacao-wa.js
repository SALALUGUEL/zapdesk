// ---------------------------------------------------------------------------
// Jurídico — envio da notificação extrajudicial por WhatsApp com PDF gerado no servidor
// (migração 112_juridico_notificacao_wa; complementa src/juridico-gestao.js, migração 096).
//
//  - PDF NO SERVIDOR: o texto congelado da notificação (HTML + SHA-256) vira um PDF A4 pelo gerador próprio do
//    SAL DOCS (src/ged/pdf.js, sem biblioteca nova). O rodapé traz o código NOT-00000 e o SHA-256 do texto. O PDF é
//    determinístico (o mesmo texto gera o mesmo arquivo); o rascunho sai marcado "RASCUNHO — NÃO APROVADA".
//  - ENVIO POR WHATSAPP: só de notificação APROVADA por pessoa (fluxo de 096), só por pessoa com "Jurídico:
//    gerenciar" (HUMAN_ONLY — o Lion nunca envia) e com confirmação expressa ("confirmo"). Antes de enviar, confere
//    de novo se as contas continuam em aberto e se o texto confere com o SHA-256. O número é informado/conferido
//    pela pessoa (sugestão: telefone da ficha do cliente). O WhatsApp é injetável (setNoticeWhatsapp): os testes
//    não usam rede.
//  - COMPROVANTE: cada tentativa fica em legal_notice_sends (data, número, id da mensagem no WhatsApp, SHA-256 do
//    PDF e cópia cifrada do PDF enviado). Deu certo: a notificação passa a "enviada" (canal whatsapp, id da mensagem
//    no campo de rastreio) e, se estiver ligada a um processo, o comprovante entra nos andamentos do processo.
//    Falhou: continua aprovada, com o erro registrado.
// Documentação: docs/JURIDICO.md (seção "Envio por WhatsApp com PDF").
// ---------------------------------------------------------------------------
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, DATA_DIR } from './db.js';
import { migration } from './core/migrate.js';
import { audit, companyOf } from './core/tenancy.js';
import { normPhone, fmtDoc, ValidationError } from './core/validate.js';
import { PermissionError, requirePerm, can } from './core/permissions.js';
import { encrypt, decrypt } from './crm/documents.js';
import { buildPdf } from './ged/pdf.js';
import { marcaPdf } from './core/marca.js'; // 163: logo oficial SAL no PDF da notificação
import { noticeCode, assertStillOpen } from './juridico-gestao.js';
import { today } from './juridico.js';

migration('112_juridico_notificacao_wa', (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS legal_notice_sends (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    notice_id INTEGER NOT NULL,
    channel TEXT NOT NULL DEFAULT 'whatsapp',
    phone TEXT NOT NULL,                         -- número informado pela pessoa (só dígitos, com DDI)
    jid TEXT,                                    -- endereço do WhatsApp conferido
    status TEXT NOT NULL,                        -- enviando | enviado | falhou
    message_id TEXT,                             -- id da mensagem devolvido pelo WhatsApp (comprovante)
    pdf_sha256 TEXT NOT NULL, pdf_size INTEGER, pdf_file TEXT,   -- cópia cifrada do PDF enviado (pasta juridico/)
    text_sha256 TEXT NOT NULL,                   -- SHA-256 do texto da notificação no momento do envio
    error TEXT,
    sent_by INTEGER NOT NULL, created_at INTEGER NOT NULL, sent_at INTEGER
  )`);
  d.exec('CREATE INDEX IF NOT EXISTS idx_lns_notice ON legal_notice_sends(company_id, notice_id)');
});

// ---------------------------------------------------------------- WhatsApp (injetável)
let wa = null;
/** Servidor (e testes): { connected(), check(phone) → jid|null, sendPdf(jid, buffer, fileName, caption) → { id } }. */
export function setNoticeWhatsapp(x) { wa = x || null; }

// 116 (auditoria de segurança): o WhatsApp do sistema é o da empresa principal (ATD_COMPANY de src/core/empresa-ativa.js;
// não importado aqui para não mudar a ordem das migrações). Notificação de outra empresa não sai pelo número da
// principal nem entra no histórico de conversas dela (vazaria dados do licenciado para o atendimento da matriz).
const WA_COMPANY = 1;
const waDaEmpresa = (cid) => Number(cid) === WA_COMPANY;
const DIR = path.join(DATA_DIR, 'juridico');
const now = () => Math.floor(Date.now() / 1000);
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const fail = (code, msg, status = 400) => Object.assign(new ValidationError(code, msg), { status });
const who = (u) => ({ type: 'user', id: u.id });
const truthy = (v) => v === true || v === 1 || v === '1' || v === 'true' || v === 'on' || v === 'sim';

function human(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Somente funcionários acessam o Jurídico. O Lion não envia notificações.');
  return actor.user;
}
function viewer(actor) {
  const u = human(actor);
  if (!can(actor, 'juridico.ver') && !can(actor, 'juridico.gerenciar')) throw new PermissionError('Sem permissão: ver o Jurídico');
  return u;
}
function manager(actor) {
  const u = human(actor);
  requirePerm(actor, 'juridico.gerenciar', 'Sem permissão: precisa de "Jurídico: gerenciar"');
  return u;
}
function noticeRow(cid, id) {
  const x = db.prepare('SELECT * FROM legal_notices WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!x) throw fail('NAO_ENCONTRADO', 'Notificação não encontrada', 404);
  return x;
}

// ---------------------------------------------------------------- PDF
const ENT = { '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ', '&amp;': '&' };
/** HTML do modelo → blocos do gerador de PDF (h1 = título, h2 = subtítulo, parágrafos e quebras de linha). */
export function htmlToBlocks(html) {
  const s = String(html || '')
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
    .replace(/<h1[^>]*>/gi, '\n\n\u0001T').replace(/<h2[^>]*>/gi, '\n\n\u0001S').replace(/<h3[^>]*>/gi, '\n\n\u0001S')
    .replace(/<li[^>]*>/gi, '\n• ').replace(/<\/(h1|h2|h3|p|div|ul|ol|table)>/gi, '\n\n').replace(/<\/tr>/gi, '\n').replace(/<\/t[dh]>/gi, '  ')
    .replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')
    .replace(/&(lt|gt|quot|#39|nbsp|amp);/g, (m) => ENT[m]);
  return s.split(/\n\s*\n/).map((p) => p.replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').trim()).filter((p) => p && p !== '\u0001T' && p !== '\u0001S')
    .map((p) => (p.startsWith('\u0001T') ? { kind: 'title', text: p.slice(2).trim() } : p.startsWith('\u0001S') ? { kind: 'subtitle', text: p.slice(2).trim() } : { kind: 'p', text: p }));
}
/** PDF da notificação (Buffer). Rascunho/cancelada saem marcadas. */
export function noticePdf(x) {
  const code = noticeCode(x.number);
  const blocks = [];
  if (x.status === 'rascunho') blocks.push({ kind: 'subtitle', text: 'RASCUNHO — NÃO APROVADA: NÃO ENVIE' });
  if (x.status === 'cancelada') blocks.push({ kind: 'subtitle', text: 'NOTIFICAÇÃO CANCELADA' });
  blocks.push(...htmlToBlocks(x.html));
  blocks.push({ kind: 'small', text: `${code} · gerada em ${new Date(x.created_at * 1000).toLocaleString('pt-BR', { timeZone: 'America/Cuiaba' })} · código de conferência (SHA-256 do texto): ${x.sha256}` });
  // 163: logo oficial SAL no alto (fora do texto com SHA-256); notificação de outra marca (Pantanal) fica sem
  const ent = (x.entity_id && db.prepare('SELECT razao, fantasia FROM legal_entities WHERE id = ?').get(x.entity_id)) || {};
  const marca = marcaPdf(x.company_id, [ent.razao, ent.fantasia]); // 176
  return buildPdf(blocks, { title: `Notificação extrajudicial ${code}`, footer: `${code} · SHA-256 ${String(x.sha256).slice(0, 16)}…`, ...marca });
}
export function noticePdfFile(cid, actor, id) {
  const u = viewer(actor);
  const x = noticeRow(cid, id);
  audit(cid, who(u), 'juridico.notificacao_pdf', 'legal_notice', x.id, null);
  return { mime: 'application/pdf', name: `${noticeCode(x.number)}.pdf`, buffer: noticePdf(x) };
}

// ---------------------------------------------------------------- envio por WhatsApp
function sendShape(s) {
  const { pdf_file, ...rest } = s; // eslint-disable-line no-unused-vars
  return { ...rest, has_pdf: !!pdf_file, sent_by_name: db.prepare('SELECT name FROM users WHERE id = ?').pluck().get(s.sent_by) || null };
}
/** Tela de envio: telefone sugerido (ficha do cliente), WhatsApp conectado e histórico de tentativas. */
export function whatsappInfo(cid, actor, id) {
  viewer(actor);
  const x = noticeRow(cid, id);
  const cu = (x.customer_id && db.prepare('SELECT phone FROM customers WHERE id = ? AND company_id = ?').get(x.customer_id, cid))
    || db.prepare('SELECT phone FROM customers WHERE company_id = ? AND doc = ? AND anonymized_at IS NULL').get(cid, x.doc) || {};
  return {
    notice_id: x.id, code: noticeCode(x.number), status: x.status, name: x.name, doc_fmt: fmtDoc(x.doc),
    phone_suggested: cu.phone || null, connected: waDaEmpresa(cid) && !!(wa && wa.connected()), can_send: waDaEmpresa(cid) && can(actor, 'juridico.gerenciar') && x.status === 'aprovada',
    ...(waDaEmpresa(cid) ? {} : { aviso: 'O WhatsApp do sistema é da empresa principal: envie esta notificação por outro meio (PDF).' }),
    sends: db.prepare('SELECT * FROM legal_notice_sends WHERE company_id = ? AND notice_id = ? ORDER BY id DESC').all(cid, x.id).map(sendShape),
  };
}

/** Envia a notificação APROVADA por WhatsApp, com o PDF gerado no servidor. Ato humano com confirmação expressa. */
export async function sendNoticeWhatsapp(cid, actor, id, b = {}) {
  const u = manager(actor);
  const x = noticeRow(cid, id);
  if (!waDaEmpresa(cid)) throw fail('WHATSAPP_DA_EMPRESA_PRINCIPAL', 'O WhatsApp do sistema é da empresa principal: esta empresa não envia notificação por ele (use o PDF)', 403);
  if (x.status !== 'aprovada') throw fail('NAO_APROVADA', x.status === 'rascunho' ? 'A notificação precisa ser aprovada por uma pessoa antes do envio' : 'Esta notificação não está pronta para envio', 409);
  if (!truthy(b.confirmo)) throw fail('CONFIRMAR', 'Confirme que confere o número e autoriza o envio desta notificação por WhatsApp (a decisão é sua)');
  if (sha(x.html) !== x.sha256) throw fail('TEXTO_ALTERADO', 'O texto não confere com o código SHA-256: gere outra notificação', 409);
  assertStillOpen(cid, x);
  const phone = normPhone(b.phone);
  if (!phone) throw fail('TELEFONE_INVALIDO', 'Informe o WhatsApp do notificado (DDD + número)');
  if (!wa || !wa.connected()) throw fail('WHATSAPP_DESCONECTADO', 'O WhatsApp do ZapDesk não está conectado', 409);
  const pdf = noticePdf(x);
  const pdfSha = sha(pdf);
  // trava: uma tentativa por vez por notificação
  const sendId = db.transaction(() => {
    if (db.prepare("SELECT 1 FROM legal_notice_sends WHERE company_id = ? AND notice_id = ? AND status IN ('enviando','enviado')").get(cid, x.id)) return null;
    return Number(db.prepare(`INSERT INTO legal_notice_sends (company_id, notice_id, channel, phone, status, pdf_sha256, pdf_size, text_sha256, sent_by, created_at)
      VALUES (?, ?, 'whatsapp', ?, 'enviando', ?, ?, ?, ?, ?)`).run(cid, x.id, phone, pdfSha, pdf.length, x.sha256, u.id, now()).lastInsertRowid);
  })();
  if (!sendId) throw fail('ENVIO_EM_ANDAMENTO', 'Já existe um envio desta notificação em andamento ou concluído', 409);
  const failed = (msg) => {
    db.prepare("UPDATE legal_notice_sends SET status = 'falhou', error = ? WHERE id = ?").run(String(msg).slice(0, 300), sendId);
    db.prepare('UPDATE legal_notices SET send_error = ?, updated_at = ? WHERE id = ?').run(String(msg).slice(0, 300), now(), x.id);
    audit(cid, who(u), 'juridico.notificacao_whatsapp_falhou', 'legal_notice', x.id, { envio: sendId });
  };
  let jid; let sent;
  try {
    jid = await wa.check(phone);
    if (!jid) { failed('o número não tem WhatsApp'); throw fail('SEM_WHATSAPP', 'Este número não tem WhatsApp: confira com o cliente', 400); }
    const ent = (x.entity_id && db.prepare('SELECT razao, fantasia FROM legal_entities WHERE id = ?').get(x.entity_id)) || {};
    const caption = `Notificação extrajudicial ${noticeCode(x.number)}${ent.fantasia || ent.razao ? ` — ${ent.fantasia || ent.razao}` : ''}. Código de conferência (SHA-256 do texto): ${x.sha256}`;
    sent = await wa.sendPdf(jid, pdf, `${noticeCode(x.number)}.pdf`, caption);
    if (!sent?.id) throw new Error('o WhatsApp não devolveu o id da mensagem');
  } catch (err) {
    if (err.code === 'SEM_WHATSAPP') throw err;
    failed(err.message);
    throw fail('ENVIO_FALHOU', `Não foi possível enviar pelo WhatsApp: ${err.message}`, 502);
  }
  const t = now();
  // comprovante: cópia cifrada do PDF exatamente como saiu
  let file = null;
  try {
    fs.mkdirSync(DIR, { recursive: true });
    file = `notif-wa-${cid}-${x.id}-${sendId}-${crypto.randomBytes(4).toString('hex')}.bin`;
    fs.writeFileSync(path.join(DIR, file), encrypt(pdf, `juridico:${file}`));
  } catch (err) { console.error('Jurídico (cópia do PDF enviado):', err.message); file = null; }
  db.transaction(() => {
    db.prepare("UPDATE legal_notice_sends SET status = 'enviado', jid = ?, message_id = ?, sent_at = ?, pdf_file = ? WHERE id = ?").run(jid, String(sent.id).slice(0, 120), t, file, sendId);
    db.prepare("UPDATE legal_notices SET status = 'enviada', sent_channel = 'whatsapp', sent_at = ?, sent_by = ?, sent_to = ?, tracking = ?, send_error = NULL, updated_at = ? WHERE id = ? AND status = 'aprovada'")
      .run(t, u.id, `+${phone}`, `WhatsApp ${String(sent.id).slice(0, 50)}`, t, x.id);
    if (x.case_id) {
      const quando = new Date(t * 1000).toLocaleString('pt-BR', { timeZone: 'America/Cuiaba' });
      db.prepare("INSERT INTO legal_events (company_id, case_id, kind, date, body, user_id, created_at) VALUES (?, ?, 'sistema', ?, ?, ?, ?)")
        .run(cid, x.case_id, today(), `📲 Notificação ${noticeCode(x.number)} enviada por WhatsApp em ${quando} para +${phone} · id da mensagem ${sent.id} · PDF SHA-256 ${pdfSha}`, u.id, t);
    }
  })();
  audit(cid, who(u), 'juridico.notificacao_whatsapp', 'legal_notice', x.id, { envio: sendId, message_id: String(sent.id), pdf_sha256: pdfSha });
  return whatsappInfo(cid, actor, x.id);
}

/** PDF guardado de um envio (comprovante). */
export function sentPdfFile(cid, actor, sendId) {
  const u = viewer(actor);
  const s = db.prepare('SELECT * FROM legal_notice_sends WHERE id = ? AND company_id = ?').get(Number(sendId), cid);
  if (!s || !s.pdf_file) throw fail('NAO_ENCONTRADO', 'Comprovante não encontrado', 404);
  const buffer = decrypt(fs.readFileSync(path.join(DIR, s.pdf_file)), `juridico:${s.pdf_file}`);
  audit(cid, who(u), 'juridico.notificacao_comprovante', 'legal_notice_send', s.id, null);
  const x = db.prepare('SELECT number FROM legal_notices WHERE id = ?').get(s.notice_id);
  return { mime: 'application/pdf', name: `${noticeCode(x?.number || 0)}-enviada.pdf`, buffer };
}

// ---------------------------------------------------------------- rotas (/api/juridico)
export function juridicoNotificacaoWaRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 && status !== 502) console.error('Jurídico (WhatsApp):', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const send = (fn) => (req, res) => {
    try {
      const f = fn(req);
      res.set({ 'Content-Type': f.mime, 'Content-Disposition': `${req.query.view === '1' ? 'inline' : 'attachment'}; filename="${encodeURIComponent(f.name)}"`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
      res.send(f.buffer);
    } catch (err) { res.status(err.status || 404).json({ error: err.message, code: err.code || null }); }
  };
  r.get('/notificacoes/:id/pdf', auth, send((req) => noticePdfFile(cid(req), actor(req), req.params.id)));
  r.get('/notificacoes/:id/whatsapp', auth, wrap((req) => whatsappInfo(cid(req), actor(req), req.params.id)));
  r.post('/notificacoes/:id/whatsapp', auth, wrap((req) => sendNoticeWhatsapp(cid(req), actor(req), req.params.id, req.body || {})));
  r.get('/notificacoes-envios/:id/pdf', auth, send((req) => sentPdfFile(cid(req), actor(req), req.params.id)));
  return r;
}
