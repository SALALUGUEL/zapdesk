// ---------------------------------------------------------------------------
// Frente 176 — duas lacunas pequenas fechadas com o que já existia:
//
//  A) RESERVA: PDF PELO WHATSAPP (P-175a). O mesmo PDF da impressão (src/reservas-175.js › reservationPdf) vai como
//     DOCUMENTO pelo WhatsApp do atendimento, com o mesmo envio de mídia das conversas (wa.sendMedia, ligado em
//     src/server.js por setReservaWhatsapp) e fica gravado na conversa do cliente, quando ela existe.
//      - Só por AÇÃO DE UMA PESSOA com "reservas.criar", clicando no botão: nunca automático, nunca o Lion (o Lion tem
//        reservas.criar, por isso a checagem de pessoa é explícita) e nunca rotina.
//      - Destino: a conversa do WhatsApp ligada ao pedido; sem conversa, o telefone do pedido — ou o número que a pessoa
//        digitar e conferir. O número é conferido no WhatsApp antes do envio.
//      - Sem WhatsApp conectado: erro claro em português (409) e nada enviado. O WhatsApp é o da empresa principal:
//        outra empresa não envia por ele (403), como nas demais comunicações (P-49).
//      - Cada tentativa (enviada ou não) fica em reservation_whatsapp_sends, no histórico do pedido e na auditoria.
//     Nenhuma regra comercial muda: o conteúdo é o do PDF que já existia.
//
//  B) FINANCEIRO: "PARECE PARCELA DA APÓLICE" NA LISTA (lacuna da 156). A mesma detecção da Frota
//     (src/frota/apolice-pagamentos.js › paymentSuggestions) aparece como selo na lista de lançamentos do 💰 Financeiro,
//     com o botão de ligar para quem pode (a rota de ligar continua a da 156: Frota editar + Financeiro editar). Só
//     sugere: o sistema não liga sozinho. Ver = "financeiro.ver"; o número da apólice só aparece para quem vê a Frota ou
//     os Sinistros; carros fora das unidades da pessoa não entram.
// Documentação: docs/LOCACOES.md › "PDF da reserva pelo WhatsApp (176)"; docs/FINANCEIRO.md › "Parcela da apólice na lista".
// ---------------------------------------------------------------------------
import express from 'express';
import crypto from 'node:crypto';
import { db } from './db.js';
import { migration } from './core/migrate.js';
import { audit, companyOf } from './core/tenancy.js';
import { requirePerm, can, PermissionError } from './core/permissions.js';
import { normPhone } from './core/validate.js';
import { scopeOf, reservationVisible, visibleVehicleIds } from './core/escopo.js';
import { whatsappDaEmpresa } from './core/canal-empresa.js';
import { isIndividualChat } from './lion/reservations.js';

/** Conversa de WhatsApp de uma pessoa (não grupo, não chat do site). */
const conversaWhatsapp = (id) => isIndividualChat(id) && !/@web$/.test(String(id));
import { reservationPdf } from './reservas-175.js';
import { paymentSuggestions } from './frota/apolice-pagamentos.js';

migration('176_e_reserva_whatsapp', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS reservation_whatsapp_sends (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    request_id INTEGER NOT NULL,
    phone TEXT,                           -- número informado (só dígitos, com DDI) quando não foi pela conversa
    jid TEXT,                             -- conversa/endereço do WhatsApp usado
    via TEXT NOT NULL,                    -- conversa | telefone
    file_name TEXT NOT NULL, pdf_sha256 TEXT NOT NULL, pdf_size INTEGER NOT NULL,
    ok INTEGER NOT NULL, message_id TEXT, error TEXT,
    user_id INTEGER NOT NULL, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_resv_wa_sends ON reservation_whatsapp_sends(company_id, request_id);`);
});

const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const truthy = (v) => v === true || v === 1 || v === '1' || v === 'true' || v === 'on' || v === 'sim';

// ---------------------------------------------------------------- WhatsApp (injetável)
let wa = null;
/** Servidor (e testes): { connected(), check(phone) → jid|null, sendPdf(jid, buffer, fileName, caption, autor) → { id } }. */
export function setReservaWhatsapp(x) { wa = x || null; }

function pessoa(actor, perm, msg) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError(msg || 'Somente funcionários. O Lion e as rotinas não.');
  requirePerm(actor, perm);
  return actor.user;
}
function requestRow(cid, actor, id) {
  const r = db.prepare('SELECT * FROM reservation_requests WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!r || !reservationVisible(cid, scopeOf(actor, cid), r.id)) throw fail('NAO_ENCONTRADO', 'Pedido não encontrado', 404);
  return r;
}
const mascarar = (fone) => { const d = String(fone || '').replace(/\D/g, ''); return d ? `•••• ${d.slice(-4)}` : null; };

/** O que a tela precisa para o botão "Enviar PDF pelo WhatsApp". */
export function reservaWhatsappInfo(cid, actor, id) {
  pessoa(actor, 'reservas.ver');
  const r = requestRow(cid, actor, id);
  const daEmpresa = whatsappDaEmpresa(cid);
  let conectado = false;
  try { conectado = !!(daEmpresa && wa && wa.connected()); } catch { conectado = false; }
  return {
    id: r.id, code: r.code,
    pode_enviar: can(actor, 'reservas.criar'), whatsapp_da_empresa: daEmpresa, conectado,
    tem_conversa: !!r.chat_id && conversaWhatsapp(r.chat_id), telefone: r.customer_phone || null,
    envios: db.prepare(`SELECT s.id, s.via, s.phone, s.ok, s.error, s.created_at, u.name AS user_name FROM reservation_whatsapp_sends s LEFT JOIN users u ON u.id = s.user_id
      WHERE s.company_id = ? AND s.request_id = ? ORDER BY s.id DESC LIMIT 30`).all(cid, r.id).map((s) => ({ ...s, phone: mascarar(s.phone) })),
  };
}

/**
 * Envia o PDF da reserva pelo WhatsApp, como documento. b: { phone?, confirmo }.
 * Só pessoa com reservas.criar; exige confirmação expressa (a decisão de mandar ao cliente é de quem clica).
 */
export async function sendReservationWhatsapp(cid, actor, id, b = {}) {
  const u = pessoa(actor, 'reservas.criar', 'O PDF da reserva é comunicação ao cliente: só um funcionário envia, clicando no botão. O Lion e as rotinas não.');
  const r = requestRow(cid, actor, id);
  if (!whatsappDaEmpresa(cid)) throw fail('WHATSAPP_DA_EMPRESA_PRINCIPAL', 'O WhatsApp do sistema é da empresa principal: esta empresa não envia a reserva por ele. Baixe o PDF e envie pelo canal da própria empresa.', 403);
  if (!truthy(b.confirmo)) throw fail('CONFIRMAR', 'Confirme o envio do PDF da reserva ao cliente pelo WhatsApp');
  const informado = b.phone != null && String(b.phone).trim() !== '';
  const phone = informado ? normPhone(b.phone) : null;
  if (informado && !phone) throw fail('TELEFONE_INVALIDO', 'Informe o WhatsApp do cliente com DDD (ex.: 65 99999-0000)');
  const conversa = !informado && r.chat_id && conversaWhatsapp(r.chat_id) ? r.chat_id : null;
  const fone = phone || (!conversa ? normPhone(r.customer_phone) : null);
  if (!conversa && !fone) throw fail('SEM_DESTINO', 'Este pedido não está ligado a uma conversa do WhatsApp nem tem telefone válido. Informe o WhatsApp do cliente.');
  let conectado = false;
  try { conectado = !!(wa && wa.connected()); } catch { conectado = false; }
  if (!conectado) throw fail('WHATSAPP_DESCONECTADO', 'O WhatsApp não está conectado. Conecte o WhatsApp em Ajustes (leia o QR Code) e tente de novo. Nada foi enviado ao cliente.', 409);

  const pdf = reservationPdf(cid, actor, r.id); // o mesmo PDF da impressão (audita reserva.pdf)
  const sha = crypto.createHash('sha256').update(pdf.content).digest('hex');
  const via = conversa ? 'conversa' : 'telefone';
  const registrar = (ok, jid, messageId, error) => Number(db.prepare(`INSERT INTO reservation_whatsapp_sends (company_id, request_id, phone, jid, via, file_name, pdf_sha256, pdf_size, ok, message_id, error, user_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(cid, r.id, fone || null, jid || null, via, pdf.filename, sha, pdf.content.length, ok ? 1 : 0, messageId || null, error ? String(error).slice(0, 300) : null, u.id, now()).lastInsertRowid);
  const falhou = (jid, msg) => {
    const sid = registrar(false, jid, null, msg);
    audit(cid, { type: 'user', id: u.id }, 'reserva.whatsapp_pdf_falhou', 'reservation', r.id, { code: r.code, envio: sid, via });
  };
  let jid = conversa; let sent;
  try {
    if (!jid) {
      jid = await wa.check(fone);
      if (!jid) { falhou(null, 'o número não tem WhatsApp'); throw fail('SEM_WHATSAPP', 'Este número não tem WhatsApp: confira com o cliente. Nada foi enviado.', 400); }
    }
    sent = await wa.sendPdf(jid, pdf.content, pdf.filename, `Reserva ${r.code}`, u.name || 'Equipe');
    if (!sent?.id) throw new Error('o WhatsApp não devolveu o id da mensagem');
  } catch (err) {
    if (err.code === 'SEM_WHATSAPP') throw err;
    falhou(jid, err.message);
    throw fail('ENVIO_FALHOU', `O PDF não foi enviado pelo WhatsApp: ${err.message}`, 502);
  }
  db.transaction(() => {
    const sid = registrar(true, jid, sent.id, null);
    db.prepare(`INSERT INTO reservation_events (request_id, company_id, actor_type, actor_id, actor_name, action, from_status, to_status, version, justification, at)
      VALUES (?, ?, 'user', ?, ?, 'whatsapp_pdf_enviado', ?, ?, ?, ?, ?)`).run(r.id, cid, String(u.id), u.name || null, r.status, r.status, r.version,
      `PDF da reserva enviado pelo WhatsApp (${via === 'conversa' ? 'conversa do cliente' : `número ${mascarar(fone)}`})`, now());
    audit(cid, { type: 'user', id: u.id }, 'reserva.whatsapp_pdf_enviado', 'reservation', r.id, { code: r.code, versao: r.version, envio: sid, via, sha256: sha });
  })();
  return { ok: true, via, arquivo: pdf.filename };
}

// ---------------------------------------------------------------- Financeiro: "parece parcela da apólice" na lista
/** Sugestões por lançamento, para a lista do Financeiro: { sugestoes: { [id do lançamento]: {...} }, pode_ligar }. */
export function sugestoesApoliceFinanceiro(cid, actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Somente funcionários. O Lion não mexe no Financeiro.');
  requirePerm(actor, 'financeiro.ver');
  const vis = visibleVehicleIds(cid, scopeOf(actor, cid));
  const veApolice = can(actor, 'frota.ver') || can(actor, 'sinistros.ver');
  const sugestoes = {};
  for (const s of paymentSuggestions(cid, { vis })) {
    sugestoes[s.entry.id] = veApolice
      ? { policy_id: s.policy_id, policy_number: s.policy_number, insurer_name: s.insurer_name, plate: s.plate, motivo: s.reason_label, texto: s.text, outras: s.others.length }
      : { policy_id: null, policy_number: null, plate: s.plate, motivo: null, texto: 'Parece parcela do prêmio de uma apólice de seguro — peça a quem cuida da Frota para ligar (evita contar o seguro em dobro no custo do carro)', outras: 0 };
  }
  return { sugestoes, total: Object.keys(sugestoes).length, pode_ligar: veApolice && can(actor, 'frota.editar') && can(actor, 'financeiro.editar') };
}

// ---------------------------------------------------------------- rotas
export function frente176Router({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const status = (err) => err.status || (err.name === 'PermissionError' ? 403 : 400);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      if (status(err) >= 500 && status(err) !== 502) console.error('Frente 176:', err);
      res.status(status(err)).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  r.get('/reservas/:id/whatsapp', auth, wrap((req) => reservaWhatsappInfo(cid(req), actor(req), req.params.id)));
  r.post('/reservas/:id/whatsapp', auth, wrap((req) => sendReservationWhatsapp(cid(req), actor(req), req.params.id, req.body || {})));
  r.get('/financeiro/sugestoes-apolice', auth, wrap((req) => sugestoesApoliceFinanceiro(cid(req), actor(req))));
  return r;
}
