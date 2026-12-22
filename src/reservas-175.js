// ---------------------------------------------------------------------------
// Frente 175 (P-174d) — Reserva: anexos, impressão em PDF com a marca SAL e envio por e-mail ao cliente.
//
//  1. ANEXOS DA RESERVA: arquivos ligados ao pedido (CNH, documento, comprovante de endereço, comprovante de pagamento,
//     outro). Guardados CIFRADOS na mesma pasta e com a mesma chave dos documentos do CRM (src/crm/documents.js:
//     encrypt/decrypt, DATA_DIR/docs — que já entra no backup de arquivos, cifrado). Ver: reservas.ver; anexar e
//     retirar: reservas.criar. Retirar mantém o registro (e o arquivo); apagar o arquivo é só do administrador.
//     Cada visualização fica na auditoria. LGPD: anonimizar o cliente apaga os arquivos das reservas dele.
//  2. IMPRESSÃO EM PDF: o pedido com cliente, veículo, período, local de retirada/devolução (074), carro separado (174)
//     e os MESMOS valores e avisos da proposta enviada pelo WhatsApp (proposalText de src/lion/routes.js) — nenhuma
//     regra comercial nova. PDF de src/ged/pdf.js com o logo oficial SAL (docs/MARCA-SAL.md); emissor Pantanal ou outra
//     empresa: sem a marca (ehMarcaSal).
//  3. ENVIO POR E-MAIL AO CLIENTE: o PDF (e, se a pessoa escolher, anexos da reserva) pelo sendMail de
//     src/core/mailer.js (texto + versão HTML com a marca, frente 173). É comunicação ao cliente: só disparado por
//     PESSOA com reservas.criar, clicando no botão — nunca automático, nunca pelo Lion (o Lion tem reservas.criar, por
//     isso a checagem de pessoa é explícita). Sem SMTP configurado: erro claro, nada enviado. Cada envio (ou falha) fica
//     em reservation_emails, no histórico do pedido e na auditoria.
// Escopo de unidade (src/core/escopo.js): fora das suas unidades, o pedido "não existe" (404).
// Documentação: docs/LOCACOES.md › "Anexos, PDF e e-mail da reserva (175)".
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import multer from 'multer';
import { db, DATA_DIR } from './db.js';
import { migration, hasColumn } from './core/migrate.js';
import { audit, companyOf } from './core/tenancy.js';
import { requirePerm, can, PermissionError } from './core/permissions.js';
import { isEmail } from './core/validate.js';
import { scopeOf, reservationVisible } from './core/escopo.js';
import { docsKey, encrypt, decrypt, sniffMime, MAX_BYTES } from './crm/documents.js';
import { anonymizeHooks } from './crm/hooks.js';
import { buildPdf } from './ged/pdf.js';
import { ehMarcaSal, marcaPdf } from './core/marca.js';
import { requestDetail, STATUS } from './lion/reservations.js';
import { calendarFaixas193 } from './lion/pricing.js'; // 193 (P-183h): acréscimo de calendário aberto no PDF e no e-mail da reserva
import { KINDS } from './reservas-174.js';
import * as mailerMod from './core/mailer.js'; // sendMail com a marca (173); nos testes, _setMailer

export const RESV_DOC_TYPES = { cnh: 'CNH', documento: 'Documento de identidade (RG/CPF)', comprovante_endereco: 'Comprovante de endereço', comprovante_pagamento: 'Comprovante de pagamento', outro: 'Outro' };
const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };
const DOCS_DIR = path.join(DATA_DIR, 'docs');
const MAX_EMAIL_ANEXOS = 4; // + o PDF da reserva = 5 (limite do mailer)

migration('175_b_reserva_anexos_email', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS reservation_attachments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    request_id INTEGER NOT NULL,                -- reservation_requests.id
    type TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'ativo',       -- ativo | retirado
    file TEXT, mime TEXT NOT NULL, size INTEGER NOT NULL, sha256 TEXT NOT NULL, key_id TEXT NOT NULL,
    original_name TEXT, notes TEXT,
    uploaded_by INTEGER, created_at INTEGER NOT NULL,
    removed_by INTEGER, removed_at INTEGER, remove_reason TEXT, file_deleted_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_resv_attach ON reservation_attachments(company_id, request_id);
  CREATE TABLE IF NOT EXISTS reservation_emails (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    request_id INTEGER NOT NULL,
    to_email TEXT NOT NULL, subject TEXT NOT NULL,
    attachments_json TEXT,                      -- nomes dos arquivos enviados (sem conteúdo)
    ok INTEGER NOT NULL, error TEXT,
    user_id INTEGER NOT NULL, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_resv_emails ON reservation_emails(company_id, request_id);`);
});

const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const txt = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const brl = (c) => `R$ ${((Number(c) || 0) / 100).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
const brDT = (ts) => { if (!ts) return ''; const s = new Date((ts - 4 * 3600) * 1000).toISOString(); return `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)} ${s.slice(11, 16)}`; };

/** Só pessoa da equipe (o Lion e as rotinas nunca), com a permissão pedida. */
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
function logEvent(r, u, action, text) {
  db.prepare(`INSERT INTO reservation_events (request_id, company_id, actor_type, actor_id, actor_name, action, from_status, to_status, version, justification, at)
    VALUES (?, ?, 'user', ?, ?, ?, ?, ?, ?, ?, ?)`).run(r.id, r.company_id, String(u.id), u.name || null, action, r.status, r.status, r.version, String(text || '').slice(0, 500), now());
}

// ------------------------------------------------------------------ anexos
const pub = (a) => { const { file, sha256, key_id, ...p } = a; return { ...p, has_file: !!file, type_label: RESV_DOC_TYPES[a.type] || a.type }; };
function attachRow(cid, actor, aid) {
  const a = db.prepare('SELECT * FROM reservation_attachments WHERE id = ? AND company_id = ?').get(Number(aid), cid);
  if (!a) throw fail('NAO_ENCONTRADO', 'Anexo não encontrado', 404);
  requestRow(cid, actor, a.request_id); // escopo de unidade
  return a;
}
export function listAttachments(cid, actor, id) {
  pessoa(actor, 'reservas.ver');
  const r = requestRow(cid, actor, id);
  return db.prepare(`SELECT a.*, u.name AS uploader_name, x.name AS remover_name FROM reservation_attachments a LEFT JOIN users u ON u.id = a.uploaded_by LEFT JOIN users x ON x.id = a.removed_by
    WHERE a.company_id = ? AND a.request_id = ? ORDER BY a.status, a.created_at DESC, a.id DESC`).all(cid, r.id).map(pub);
}
export function saveAttachment(cid, actor, id, { type, buffer, originalName, notes } = {}) {
  const u = pessoa(actor, 'reservas.criar', 'Somente um funcionário anexa arquivos à reserva. O Lion não.');
  const r = requestRow(cid, actor, id);
  if (!RESV_DOC_TYPES[type]) throw fail('TIPO_INVALIDO', 'Escolha o tipo do anexo');
  if (!buffer?.length) throw fail('ARQUIVO_VAZIO', 'Envie o arquivo');
  if (buffer.length > MAX_BYTES) throw fail('ARQUIVO_GRANDE', 'Arquivo maior que 15 MB');
  const mime = sniffMime(buffer);
  if (!EXT[mime]) throw fail('FORMATO_INVALIDO', 'Envie foto (JPG, PNG, WEBP) ou PDF');
  const sha = crypto.createHash('sha256').update(buffer).digest('hex');
  if (db.prepare("SELECT 1 FROM reservation_attachments WHERE company_id = ? AND request_id = ? AND sha256 = ? AND status = 'ativo' AND file IS NOT NULL").get(cid, r.id, sha)) {
    throw fail('ANEXO_REPETIDO', 'Este mesmo arquivo já está anexado a esta reserva');
  }
  fs.mkdirSync(DOCS_DIR, { recursive: true, mode: 0o700 });
  const file = `${crypto.randomBytes(16).toString('hex')}.bin`;
  fs.writeFileSync(path.join(DOCS_DIR, file), encrypt(buffer, file), { mode: 0o600 });
  let aid;
  try {
    aid = db.transaction(() => {
      const nid = Number(db.prepare(`INSERT INTO reservation_attachments (company_id, request_id, type, status, file, mime, size, sha256, key_id, original_name, notes, uploaded_by, created_at)
        VALUES (?, ?, ?, 'ativo', ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(cid, r.id, type, file, mime, buffer.length, sha, docsKey().id, txt(originalName, 120) || null, txt(notes, 300) || null, u.id, now()).lastInsertRowid);
      logEvent(r, u, 'anexo_incluido', `${RESV_DOC_TYPES[type]}${originalName ? ` (${txt(originalName, 80)})` : ''}`);
      audit(cid, { type: 'user', id: u.id }, 'reserva.anexo', 'reservation_attachment', nid, { reserva: r.id, code: r.code, tipo: type });
      return nid;
    })();
  } catch (err) { try { fs.unlinkSync(path.join(DOCS_DIR, file)); } catch { /* nada */ } throw err; }
  return pub(db.prepare('SELECT * FROM reservation_attachments WHERE id = ?').get(aid));
}
function readFile(a) {
  if (!a.file) throw fail('ARQUIVO_APAGADO', 'O arquivo deste anexo já foi apagado (LGPD ou administrador)');
  if (a.key_id !== docsKey().id) throw fail('CHAVE_DIFERENTE', 'O anexo foi guardado com outra chave de criptografia', 500);
  return decrypt(fs.readFileSync(path.join(DOCS_DIR, a.file)), a.file);
}
const fileName = (a) => `${String(RESV_DOC_TYPES[a.type] || 'anexo').normalize('NFD').replace(/[^\w]+/g, '-').replace(/-+$/, '').toLowerCase()}-reserva-${a.request_id}-${a.id}.${EXT[a.mime] || 'bin'}`;
export function readAttachment(cid, actor, aid) {
  const u = pessoa(actor, 'reservas.ver');
  const a = attachRow(cid, actor, aid);
  const buffer = readFile(a);
  audit(cid, { type: 'user', id: u.id }, 'reserva.anexo_visualizado', 'reservation_attachment', a.id, { reserva: a.request_id });
  return { buffer, mime: a.mime, name: fileName(a) };
}
function purge(a) {
  if (a.file) { try { fs.unlinkSync(path.join(DOCS_DIR, a.file)); } catch { /* já não existe */ } }
  db.prepare('UPDATE reservation_attachments SET file = NULL, original_name = NULL, file_deleted_at = ? WHERE id = ?').run(now(), a.id);
}
/** Retira o anexo da lista (o registro e o arquivo ficam; apagar o arquivo é só do administrador). */
export function removeAttachment(cid, actor, aid, b = {}) {
  const u = pessoa(actor, 'reservas.criar', 'Somente um funcionário retira anexos da reserva. O Lion não.');
  const a = attachRow(cid, actor, aid);
  const why = txt(b.motivo ?? b.reason, 300);
  if (why.length < 3) throw fail('MOTIVO', 'Escreva o motivo');
  const apagar = b.apagar_arquivo === true || b.apagar_arquivo === '1';
  if (apagar && u.role !== 'admin' && !u.is_superadmin) throw new PermissionError('Só o administrador apaga o arquivo do anexo.');
  if (a.status === 'retirado' && !apagar) throw fail('JA_RETIRADO', 'Este anexo já foi retirado');
  const r = requestRow(cid, actor, a.request_id);
  db.transaction(() => {
    const t = now();
    if (a.status !== 'retirado') db.prepare("UPDATE reservation_attachments SET status = 'retirado', removed_by = ?, removed_at = ?, remove_reason = ? WHERE id = ?").run(u.id, t, why, a.id);
    if (apagar) purge(a);
    logEvent(r, u, apagar ? 'anexo_apagado' : 'anexo_retirado', `${RESV_DOC_TYPES[a.type] || a.type}: ${why}`);
    audit(cid, { type: 'user', id: u.id }, apagar ? 'reserva.anexo_apagado' : 'reserva.anexo_retirado', 'reservation_attachment', a.id, { reserva: a.request_id, motivo: why });
  })();
  return pub(db.prepare('SELECT * FROM reservation_attachments WHERE id = ?').get(a.id));
}
// LGPD: anonimizar o cliente apaga os arquivos anexados às reservas dele (o registro fica, sem o arquivo)
anonymizeHooks.push((companyId, customerId) => {
  if (!hasColumn('reservation_requests', 'customer_id')) return;
  for (const a of db.prepare(`SELECT a.* FROM reservation_attachments a JOIN reservation_requests r ON r.id = a.request_id
      WHERE a.company_id = ? AND a.file IS NOT NULL AND r.customer_id = ?`).all(companyId, customerId)) purge(a);
});

// ------------------------------------------------------------------ PDF da reserva
/** Empresa emissora: a da unidade do pedido (unidade ou loja de retirada); sem unidade, a empresa padrão do grupo. */
function entityOfReservation(cid, r) {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'legal_entities'").get()) return null;
  const unitId = r.unit_id || r.pickup_unit_id || null;
  const byUnit = unitId ? db.prepare('SELECT e.* FROM units u JOIN legal_entities e ON e.id = u.entity_id WHERE u.id = ? AND u.company_id = ?').get(unitId, cid) : null;
  return byUnit || db.prepare('SELECT * FROM legal_entities WHERE company_id = ? AND active = 1 ORDER BY is_default DESC, id LIMIT 1').get(cid) || null;
}

/** Conteúdo da reserva (o mesmo da proposta do WhatsApp, src/lion/routes.js › proposalText), para o PDF e o e-mail. */
export function reservationSummary(cid, actor, id) {
  pessoa(actor, 'reservas.ver');
  const r = requestRow(cid, actor, id);
  const d = requestDetail(cid, r.id);
  const q = d.quote || {}; const v = q.vehicle || {};
  const e = entityOfReservation(cid, r);
  const veh = r.vehicle_id ? db.prepare('SELECT plate, brand, model FROM fleet_vehicles WHERE id = ? AND company_id = ?').get(r.vehicle_id, cid) : null;
  const lines = [
    // 193 (P-183h): com acréscimo de calendário, a locação aparece aberta (diária base + acréscimo por faixa); a soma é a mesma
    ...(q.rental?.calendar
      ? [[q.rental.season || (q.rental.tier && q.rental.tier !== 'diaria') ? 'Locação (sem o acréscimo de calendário)' : `Locação (diária base ${brl(q.rental.dailyCents)} × ${q.days})`, brl(q.rental.cents - q.rental.calendar.cents)],
        ...calendarFaixas193(q.rental.calendar).map((f) => [`Acréscimo de calendário — ${f.nome} +${String(f.pct).replace('.', ',')}% em ${f.diarias} diária(s)`, brl(f.cents)])]
      : [['Locação', brl(q.rental?.cents)]]),
    ['Quilometragem', brl(q.km?.cents)],
    ...(q.discount?.cents ? [[`Desconto (${q.discount.pct}%)`, `−${brl(q.discount.cents)}`]] : []),
    q.protection ? [`Proteção ${q.protection.name}`, brl(q.protection.cents)] : ['Proteção', 'não incluída'],
    ...(q.fees || []).map((f) => [f.name, brl(f.cents)]),
  ];
  const confirmada = r.status === 'confirmada';
  return {
    id: r.id, company_id: cid, code: r.code, version: r.version, status: r.status, status_label: STATUS[r.status] || r.status,
    customer: { name: r.customer_name, doc: r.customer_doc, phone: r.customer_phone, email: r.customer_email },
    entity: e ? { id: e.id, razao: e.razao, fantasia: e.fantasia, cnpj: e.cnpj } : null,
    marca: ehMarcaSal(cid, e?.razao, e?.fantasia),
    vehicle: `${v.brand || ''} ${v.model || ''}${v.year ? ` ${v.year}` : ''}`.trim() + (v.category ? ` — ${v.category} ou similar` : ''),
    reservation_kind: r.reservation_kind ? KINDS[r.reservation_kind] || r.reservation_kind : null,
    vehicle_plate: veh ? `${veh.plate} · ${`${veh.brand || ''} ${veh.model || ''}`.trim()}` : null,
    start: brDT(q.period?.start_at || r.start_at), end: brDT(q.period?.end_at || r.end_at),
    days: q.days || null, km: q.km ? `${q.km.label}${q.km.franchiseKm ? ` (franquia total de ${Number(q.km.franchiseKm).toLocaleString('pt-BR')} km)` : ''}` : null,
    pickup: d.local?.pickup?.text || null, return: d.local?.return?.text || null,
    delivery_fee: d.local?.delivery_fee_label || null, local_notes: d.local?.notes || null,
    lines, total: brl(q.totalCents ?? r.total_cents),
    approved: d.approved_version ? { version: d.approved_version, at: brDT(d.approved_at), total: brl(d.approved_total_cents), until: brDT(d.approval_expires_at), by: d.approver_name || null } : null,
    // o mesmo aviso da proposta (proposalText); reserva confirmada não leva o "sujeito à aprovação"
    aviso: confirmada ? null : `Valores sujeitos à disponibilidade e à aprovação da reserva pela nossa equipe.${q.validity_hours ? ` Proposta válida por ${q.validity_hours} horas.` : ''}`,
    notes: r.notes || null,
  };
}
function summaryText(s) {
  return [
    `Reserva ${s.code} (versão ${s.version}) — ${s.status_label}`,
    s.entity ? `${s.entity.razao}${s.entity.cnpj ? ` — CNPJ ${s.entity.cnpj}` : ''}` : null,
    '',
    `Cliente: ${s.customer.name}${s.customer.doc ? ` — ${s.customer.doc}` : ''}`,
    `Veículo: ${s.vehicle}`,
    s.reservation_kind ? `Tipo da reserva: ${s.reservation_kind}${s.vehicle_plate ? ` · carro ${s.vehicle_plate}` : ''}` : null,
    s.start ? `Retirada: ${s.start}` : null, s.end ? `Devolução: ${s.end}` : null,
    s.days ? `${s.days} diária${s.days > 1 ? 's' : ''}` : null, s.km ? `Quilometragem: ${s.km}` : null,
    s.pickup ? `Retirada: ${s.pickup}` : null, s.return ? `Devolução: ${s.return}` : null,
    s.delivery_fee ? `Taxa de entrega informada: ${s.delivery_fee}` : null,
    '',
    ...s.lines.map(([k, v]) => `${k}: ${v}`),
    `Total: ${s.total}`,
    s.approved ? `Aprovada (versão ${s.approved.version}) em ${s.approved.at}: ${s.approved.total}${s.approved.until && s.status !== 'confirmada' ? ` · válida até ${s.approved.until}` : ''}` : null,
    s.aviso ? ['', s.aviso] : null,
  ].flat().filter((l) => l !== null).join('\n');
}
function pdfOf(s) {
  const blocks = [
    { kind: 'title', text: `Reserva ${s.code}` },
    ...(s.entity ? [{ kind: 'small', text: `${s.entity.razao}${s.entity.cnpj ? ` — CNPJ ${s.entity.cnpj}` : ''}` }] : []),
    { kind: 'small', text: `Situação: ${s.status_label} · versão ${s.version}` },
    { kind: 'subtitle', text: 'Cliente' },
    { kind: 'p', text: [s.customer.name, s.customer.doc ? `CPF/CNPJ ${s.customer.doc}` : null, s.customer.phone ? `Telefone ${s.customer.phone}` : null, s.customer.email].filter(Boolean).join(' · ') },
    { kind: 'subtitle', text: 'Veículo e período' },
    { kind: 'p', text: [s.vehicle, s.reservation_kind ? `Tipo da reserva: ${s.reservation_kind}${s.vehicle_plate ? ` · carro ${s.vehicle_plate}` : ''}` : null,
      s.start ? `Retirada: ${s.start}` : null, s.end ? `Devolução: ${s.end}` : null, s.days ? `${s.days} diária${s.days > 1 ? 's' : ''}` : null, s.km ? `Quilometragem: ${s.km}` : null].filter(Boolean).join('\n') },
  ];
  if (s.pickup || s.return || s.delivery_fee || s.local_notes) {
    blocks.push({ kind: 'subtitle', text: 'Retirada e devolução' }, { kind: 'p', text: [s.pickup ? `Retirada: ${s.pickup}` : null, s.return ? `Devolução: ${s.return}` : null,
      s.delivery_fee ? `Taxa de entrega informada: ${s.delivery_fee}` : null, s.local_notes ? `Observações: ${s.local_notes}` : null].filter(Boolean).join('\n') });
  }
  blocks.push({ kind: 'subtitle', text: 'Valores' }, { kind: 'p', text: [...s.lines.map(([k, v]) => `${k}: ${v}`)].join('\n') }, { kind: 'subtitle', text: `Total: ${s.total}` });
  if (s.approved) blocks.push({ kind: 'small', text: `Aprovada (versão ${s.approved.version}) em ${s.approved.at}${s.approved.by ? ` por ${s.approved.by}` : ''}: ${s.approved.total}${s.approved.until && s.status !== 'confirmada' ? ` · válida até ${s.approved.until}` : ''}` });
  if (s.aviso) blocks.push({ kind: 'small', text: s.aviso });
  return buildPdf(blocks, { title: `Reserva ${s.code}`, footer: `Reserva ${s.code} · emitido em ${brDT(now())}`, ...marcaPdf(s.company_id, [s.entity?.razao, s.entity?.fantasia]) }); // 176: logo SAL ou logo próprio do emissor
}
/** PDF da reserva (impressão). */
export function reservationPdf(cid, actor, id) {
  const u = pessoa(actor, 'reservas.ver');
  const s = reservationSummary(cid, actor, id);
  audit(cid, { type: 'user', id: u.id }, 'reserva.pdf', 'reservation', s.id, { code: s.code, versao: s.version });
  return { filename: `reserva-${s.code}.pdf`, content: pdfOf(s) };
}

// ------------------------------------------------------------------ e-mail ao cliente
/**
 * Envia a reserva por e-mail ao cliente: o PDF e, se escolhidos, anexos ativos da reserva (até 4). Só pessoa com
 * reservas.criar, clicando no botão (nunca automático, nunca o Lion). b: { to?, mensagem?, anexo_ids? }.
 * Sem SMTP: erro 409 claro, nada enviado. `mailer` injetável nos testes (default: src/core/mailer.js).
 */
export async function sendReservationEmail(cid, actor, id, b = {}, { mailer = null } = {}) {
  const u = pessoa(actor, 'reservas.criar', 'O e-mail da reserva é comunicação ao cliente: só um funcionário envia, clicando no botão. O Lion e as rotinas não.');
  const r = requestRow(cid, actor, id);
  const to = txt(b.to, 200).toLowerCase() || String(r.customer_email || '').trim().toLowerCase();
  if (!to) throw fail('EMAIL_OBRIGATORIO', 'Informe o e-mail do cliente (o pedido não tem e-mail cadastrado)');
  if (!isEmail(to)) throw fail('EMAIL_INVALIDO', 'E-mail do cliente inválido');
  const ids = [...new Set((Array.isArray(b.anexo_ids) ? b.anexo_ids : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  if (ids.length > MAX_EMAIL_ANEXOS) throw fail('ANEXOS_DEMAIS', `Escolha no máximo ${MAX_EMAIL_ANEXOS} anexos (o PDF da reserva vai junto)`);
  const mail = mailer || mailerMod;
  if (!mail.mailConfigured()) throw fail('SMTP_NAO_CONFIGURADO', 'O e-mail do sistema não está configurado (Ajustes › Portal do site › E-mail). Nada foi enviado ao cliente.', 409);
  const s = reservationSummary(cid, actor, r.id);
  const files = [{ filename: `reserva-${s.code}.pdf`, content: pdfOf(s), contentType: 'application/pdf' }];
  for (const aid of ids) {
    const a = attachRow(cid, actor, aid);
    if (a.request_id !== r.id || a.status !== 'ativo') throw fail('ANEXO_INVALIDO', `O anexo #${aid} não é um anexo ativo desta reserva`);
    files.push({ filename: fileName(a), content: readFile(a), contentType: a.mime });
  }
  const extra = txt(b.mensagem, 1000);
  const subject = `Reserva ${s.code}${s.entity?.fantasia ? ` — ${s.entity.fantasia}` : ''}`;
  const text = [`Olá, ${s.customer.name}.`, '', extra || 'Segue em anexo o PDF da sua reserva.', '', summaryText(s)].join('\n');
  const names = files.map((f) => f.filename);
  const record = (ok, error) => db.prepare('INSERT INTO reservation_emails (company_id, request_id, to_email, subject, attachments_json, ok, error, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(cid, r.id, to, subject, JSON.stringify(names), ok ? 1 : 0, error ? String(error).slice(0, 300) : null, u.id, now());
  try {
    await mail.sendMail({ companyId: cid, emissor: [s.entity?.razao, s.entity?.fantasia], to, subject, text, attachments: files });
  } catch (err) {
    record(false, err.message);
    audit(cid, { type: 'user', id: u.id }, 'reserva.email_falhou', 'reservation', r.id, { code: r.code, erro: String(err.message).slice(0, 200) });
    throw fail(err.code || 'EMAIL_FALHOU', `O e-mail não foi enviado: ${err.message}`, err.status && err.status < 500 ? err.status : 502);
  }
  db.transaction(() => {
    record(true, null);
    logEvent(r, u, 'email_enviado', `PDF da reserva enviado para ${to}${ids.length ? ` com ${ids.length} anexo(s)` : ''}`);
    audit(cid, { type: 'user', id: u.id }, 'reserva.email_enviado', 'reservation', r.id, { code: r.code, para: to, anexos: names.length });
  })();
  return { ok: true, to, arquivos: names };
}

/** Tudo do cartão "📎 Anexos, PDF e e-mail" do pedido. */
export function reservationDocs(cid, actor, id) {
  pessoa(actor, 'reservas.ver');
  const r = requestRow(cid, actor, id);
  let smtp = false;
  try { smtp = !!mailerMod.mailConfigured(); } catch { smtp = false; }
  return {
    id: r.id, code: r.code, customer_email: r.customer_email || null, tipos: RESV_DOC_TYPES,
    anexos: listAttachments(cid, actor, r.id),
    emails: db.prepare('SELECT e.id, e.to_email, e.subject, e.attachments_json, e.ok, e.error, e.created_at, u.name AS user_name FROM reservation_emails e LEFT JOIN users u ON u.id = e.user_id WHERE e.company_id = ? AND e.request_id = ? ORDER BY e.id DESC LIMIT 50')
      .all(cid, r.id).map((e) => ({ ...e, arquivos: JSON.parse(e.attachments_json || '[]'), attachments_json: undefined })),
    email_configurado: smtp,
    pode: { anexar: can(actor, 'reservas.criar'), enviar: can(actor, 'reservas.criar'), apagar: actor.user.role === 'admin' || !!actor.user.is_superadmin },
  };
}

// ------------------------------------------------------------------ rotas (/api/reservas-175)
export function reservas175Router({ auth }) {
  const r = express.Router();
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_BYTES + 1024, files: 1 } });
  const up = (req, res, next) => upload.single('file')(req, res, (err) => (err ? res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'Arquivo maior que 15 MB' : 'Falha no envio do arquivo', code: 'UPLOAD' }) : next()));
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const status = (err) => err.status || (err.name === 'PermissionError' ? 403 : 400);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      if (status(err) >= 500) console.error('Reservas 175:', err);
      res.status(status(err)).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  r.get('/reservas/:id/documentos', auth, wrap((req) => reservationDocs(cid(req), actor(req), req.params.id)));
  r.get('/reservas/:id/anexos', auth, wrap((req) => ({ list: listAttachments(cid(req), actor(req), req.params.id) })));
  r.post('/reservas/:id/anexos', auth, up, wrap((req) => saveAttachment(cid(req), actor(req), req.params.id, {
    type: req.body?.type, buffer: req.file?.buffer, originalName: req.file?.originalname, notes: req.body?.notes,
  })));
  r.post('/anexos/:aid/retirar', auth, wrap((req) => removeAttachment(cid(req), actor(req), req.params.aid, req.body || {})));
  r.get('/anexos/:aid/arquivo', auth, (req, res) => {
    try {
      const f = readAttachment(cid(req), actor(req), req.params.aid);
      res.setHeader('Content-Disposition', `inline; filename="${f.name}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      res.type(f.mime).send(f.buffer);
    } catch (err) { res.status(status(err)).json({ error: err.message, code: err.code || null }); }
  });
  r.get('/reservas/:id/pdf', auth, (req, res) => {
    try {
      const f = reservationPdf(cid(req), actor(req), req.params.id);
      res.setHeader('Content-Disposition', `${req.query.baixar === '1' ? 'attachment' : 'inline'}; filename="${f.filename}"`);
      res.setHeader('Cache-Control', 'private, no-store');
      res.type('application/pdf').send(f.content);
    } catch (err) { res.status(status(err)).json({ error: err.message, code: err.code || null }); }
  });
  r.post('/reservas/:id/email', auth, wrap((req) => sendReservationEmail(cid(req), actor(req), req.params.id, req.body || {})));
  return r;
}
