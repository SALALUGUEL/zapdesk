// ---------------------------------------------------------------------------
// Frente 184 — Vistoria completa: assinatura do cliente na tela, laudo em PDF e rascunho de cobrança de avaria.
// Pedido do dono em 22/12/2026 (pendência P-182f). Documentação: docs/VISTORIA.md.
//
//  A) ASSINATURA NA TELA. Na vistoria de saída e na de devolução o cliente assina com o dedo (imagem PNG), informa o
//     nome e, se quiser, o CPF/documento. A imagem fica cifrada na mesma pasta das fotos da vistoria (DATA_DIR/vistorias,
//     que já entra no backup de arquivos), com data/hora e quem registrou. O cliente pode se recusar: fica "cliente não
//     assinou", com o motivo. Depois disso a vistoria não muda: só entram fotos e observações posteriores, marcadas
//     "após a assinatura". É um registro de ciência do estado do carro, NÃO um contrato: o texto é uma frase neutra,
//     editável por quem configura o checklist (frota.checklist). Pendência: o jurídico revisa o texto.
//  B) LAUDO EM PDF. O mesmo gerador sem biblioteca dos outros PDFs (src/ged/pdf.js) com o cabeçalho de marca
//     (src/core/marca.js): veículo, tipo, data/hora, km, combustível, quem fez, quem acompanhou, checklist item a item,
//     fotos em miniatura, assinatura e, na devolução, a comparação com a saída. Baixar ou enviar pelo WhatsApp — o envio
//     é sempre de uma pessoa que clicou (nunca o Lion nem rotina), só pelo WhatsApp da própria empresa (P-49).
//  C) RASCUNHO DE COBRANÇA DE AVARIA. Dos itens que pioraram da saída para a devolução nasce um rascunho com uma linha
//     por item e VALOR EM BRANCO. Nada é cobrado, faturado nem enviado: quem tem faturamento.emitir informa os valores e
//     confirma, e a confirmação cria as cobranças avulsas "avaria" que JÁ EXISTEM no Faturamento (createCharge, 168) —
//     não há segundo caminho de cobrança. Locação com reserva (RAC) não gera rascunho aqui: as avarias dela já entram no
//     fechamento da locação (src/rent/fechamento.js); gerar outro seria cobrar em dobro.
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import express from 'express';
import multer from 'multer';
import { db, DATA_DIR } from '../db.js';
import { comTeto, levarTeto, comLista, tetoDe } from '../core/lista-teto.js'; // 221 (P-219a): listas com teto informam o total
import { requirePerm, can, PermissionError } from '../core/permissions.js';
import { audit, companyOf } from '../core/tenancy.js';
import { normPhone } from '../core/validate.js';
import { unitScope, vehicleInScope, keepInScope } from '../core/escopo.js';
import { whatsappDaEmpresa, exigirWhatsappDaEmpresa } from '../core/canal-empresa.js';
import { encrypt, decrypt, sniffMime } from '../crm/documents.js';
import { anonymizeHooks } from '../crm/hooks.js';
import { buildPdf } from '../ged/pdf.js';
import { marcaPdf } from '../core/marca.js';
import { lerImagem, imagemPdf } from '../sistema-176.js';
import { createCharge } from '../faturamento-completo.js';
import { motivoAvariaNoFleet } from './avaria-trava-191.js'; // 191 (P-184d): o encerramento do Fleet já lançou a avaria → não gera outra aqui
import { cents } from './p170-base.js';
import { getInspection, photo, KINDS } from './vistoria.js';

/** Frase padrão (neutra). Não é texto jurídico: é a ciência do estado do carro. Editável por empresa. */
export const STATEMENT_DEFAULT = 'Declaro que acompanhei a vistoria e confiro o estado do veículo descrito acima.';
export const SIG_MAX_BYTES = 300 * 1024;
export const SIG_STATUS = { assinada: 'Assinada pelo cliente', recusada: 'Cliente não assinou' };
export const DRAFT_STATUS = { rascunho: 'Rascunho (aguarda os valores e a confirmação do financeiro)', confirmado: 'Confirmado (cobranças criadas no Faturamento)', descartado: 'Descartado' };
/** No PDF: quantas fotos entram e o tamanho total quando não há como reduzir a foto no servidor. */
export const PDF_MAX_PHOTOS = 30;
const PDF_RAW_BUDGET = 8 * 1024 * 1024;

const DIR = path.join(DATA_DIR, 'vistorias');
const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const truthy = (v) => v === true || v === 1 || v === '1' || v === 'true' || v === 'on' || v === 'sim';
const brDT = (ts) => (ts ? new Date(ts * 1000).toLocaleString('pt-BR', { timeZone: 'America/Cuiaba', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).replace(',', ' às') : '');
const userName = (id) => (id ? db.prepare('SELECT name FROM users WHERE id = ?').pluck().get(id) || null : null);
const mascarar = (fone) => { const d = String(fone || '').replace(/\D/g, ''); return d ? `•••• ${d.slice(-4)}` : null; };

/** Só pessoa: o Lion e as rotinas não assinam, não enviam e não geram cobrança. */
function pessoa(actor, perm, msg) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError(msg || 'Somente funcionários fazem isto na vistoria. O Lion e as rotinas não.');
  requirePerm(actor, perm);
  return actor.user;
}
function inspRow(cid, id) {
  const i = db.prepare('SELECT * FROM fleet_inspections WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!i) throw fail('NAO_ENCONTRADA', 'Vistoria não encontrada', 404);
  return i;
}
const sigRow = (inspectionId) => db.prepare('SELECT * FROM fleet_inspection_signatures WHERE inspection_id = ?').get(inspectionId) || null;

// ================================================================ A) ASSINATURA

/** Texto da declaração que o cliente lê antes de assinar (o da empresa ou o padrão). */
export function statementOf(cid) {
  return db.prepare('SELECT statement FROM fleet_inspection_settings WHERE company_id = ?').pluck().get(cid) || STATEMENT_DEFAULT;
}
/** Troca o texto (quem configura o checklist; só pessoa). Vazio volta ao padrão. Vale para as próximas assinaturas. */
export function saveStatement(cid, actor, b = {}) {
  const u = pessoa(actor, 'frota.checklist', 'Só pessoas da equipe alteram o texto da assinatura (o Lion não)');
  const raw = String(b.statement ?? '').replace(/\s+/g, ' ').trim();
  if (raw && raw.length < 10) throw fail('TEXTO_CURTO', 'O texto precisa ter pelo menos 10 letras (ou deixe em branco para voltar ao padrão)');
  if (raw.length > 600) throw fail('TEXTO_LONGO', 'O texto pode ter no máximo 600 letras');
  db.prepare(`INSERT INTO fleet_inspection_settings (company_id, statement, updated_by, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(company_id) DO UPDATE SET statement = excluded.statement, updated_by = excluded.updated_by, updated_at = excluded.updated_at`).run(cid, raw || null, u.id, now());
  audit(cid, { type: 'user', id: u.id }, 'frota.vistoria_declaracao_alterada', 'fleet_inspection_settings', cid, { padrao: !raw });
  return { statement: statementOf(cid), padrao: !raw, default: STATEMENT_DEFAULT };
}

function signable(i) {
  if (i.kind !== 'saida' && i.kind !== 'devolucao') throw fail('TIPO_SEM_ASSINATURA', 'A assinatura do cliente é da vistoria de saída e da de devolução');
}
/** Confere a imagem da assinatura: PNG comum, até 300 KB, tamanho razoável e com algum traço. Devolve as dimensões. */
function checkSignatureImage(buffer) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) throw fail('SEM_ASSINATURA', 'Peça ao cliente para assinar no quadro (ou registre que ele não assinou)');
  if (buffer.length > SIG_MAX_BYTES) throw fail('ASSINATURA_GRANDE', 'A imagem da assinatura passa de 300 KB. Limpe o quadro e assine de novo.');
  if (sniffMime(buffer) !== 'image/png') throw fail('ASSINATURA_INVALIDA', 'A assinatura precisa ser uma imagem PNG (a que o quadro de assinatura gera)');
  const info = lerImagem(buffer);
  if (!info || info.mime !== 'image/png') throw fail('ASSINATURA_INVALIDA', 'A imagem da assinatura está corrompida. Assine de novo.');
  if (info.width < 120 || info.height < 40 || info.width > 2400 || info.height > 1600) throw fail('ASSINATURA_TAMANHO', 'A imagem da assinatura tem tamanho fora do esperado (de 120×40 a 2400×1600 pixels)');
  let pdf;
  try { pdf = imagemPdf(buffer, info); } catch { throw fail('ASSINATURA_INVALIDA', 'A imagem da assinatura não pôde ser lida. Assine de novo.'); }
  // quadro em branco: conta os pontos escuros e opacos (o traço)
  const rgb = zlib.inflateSync(pdf.dados); const alfa = pdf.alfa ? zlib.inflateSync(pdf.alfa) : null;
  let traco = 0;
  for (let p = 0, n = info.width * info.height; p < n && traco < 30; p++) {
    let min = 255;
    for (let k = 0; k < pdf.cores; k++) min = Math.min(min, rgb[p * pdf.cores + k]);
    if (min < 128 && (!alfa || alfa[p] > 128)) traco += 1;
  }
  if (traco < 30) throw fail('ASSINATURA_EM_BRANCO', 'O quadro de assinatura está em branco. Peça ao cliente para assinar (ou registre que ele não assinou).');
  return info;
}

/**
 * Registra a assinatura do cliente. b: { signer_name, signer_doc? }; file: { buffer } (PNG do quadro).
 * Uma vistoria tem uma assinatura só. Se antes foi registrado "não assinou", o cliente ainda pode assinar depois.
 */
export function signInspection(cid, actor, id, b = {}, file = null) {
  const u = pessoa(actor, 'frota.editar', 'A assinatura é colhida por uma pessoa da equipe, com o cliente presente. O Lion e as rotinas não registram assinatura.');
  const i = inspRow(cid, id);
  signable(i);
  const cur = sigRow(i.id);
  if (cur?.status === 'assinada') throw fail('JA_ASSINADA', `Esta vistoria já foi assinada${cur.signer_name ? ` por ${cur.signer_name}` : ''} em ${brDT(cur.created_at)}. Depois de assinada ela não muda.`, 409);
  const name = txt(b.signer_name, 160);
  if (!name || name.length < 3) throw fail('NOME_OBRIGATORIO', 'Informe o nome de quem está assinando');
  const doc = txt(b.signer_doc, 30);
  if (doc && String(doc).replace(/\D/g, '').length < 5) throw fail('DOCUMENTO_INVALIDO', 'CPF/documento: confira o número (ou deixe em branco)');
  const info = checkSignatureImage(file?.buffer);
  const fileName = `ass-${crypto.randomBytes(16).toString('hex')}.bin`;
  const sha = crypto.createHash('sha256').update(file.buffer).digest('hex');
  const statement = statementOf(cid);
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(DIR, fileName), encrypt(file.buffer, `vistoria:${fileName}`), { mode: 0o600 });
  try {
    db.transaction(() => {
      if (cur) db.prepare('DELETE FROM fleet_inspection_signatures WHERE id = ?').run(cur.id); // a recusa anterior fica na auditoria
      db.prepare(`INSERT INTO fleet_inspection_signatures (company_id, inspection_id, status, signer_name, signer_doc, statement, file, mime, size, sha256, created_by, created_at)
        VALUES (?, ?, 'assinada', ?, ?, ?, ?, 'image/png', ?, ?, ?, ?)`).run(cid, i.id, name, doc, statement, fileName, file.buffer.length, sha, u.id, now());
    })();
  } catch (err) {
    fs.rmSync(path.join(DIR, fileName), { force: true });
    if (/UNIQUE/i.test(err.message)) throw fail('JA_ASSINADA', 'Esta vistoria já foi assinada. Depois de assinada ela não muda.', 409);
    throw err;
  }
  audit(cid, { type: 'user', id: u.id }, 'frota.vistoria_assinada', 'fleet_inspection', i.id, { sha256: sha, largura: info.width, altura: info.height, com_documento: !!doc, depois_de_recusa: !!cur });
  return extras(cid, actor, i.id);
}

/** O cliente não quis (ou não pôde) assinar: fica registrado, com o motivo. */
export function refuseSignature(cid, actor, id, b = {}) {
  const u = pessoa(actor, 'frota.editar', 'Só uma pessoa da equipe registra que o cliente não assinou. O Lion e as rotinas não.');
  const i = inspRow(cid, id);
  signable(i);
  const cur = sigRow(i.id);
  if (cur) throw fail(cur.status === 'assinada' ? 'JA_ASSINADA' : 'JA_REGISTRADA', cur.status === 'assinada' ? 'Esta vistoria já foi assinada pelo cliente' : 'Já está registrado que o cliente não assinou', 409);
  const reason = txt(b.reason, 500);
  if (!reason || reason.length < 5) throw fail('MOTIVO_OBRIGATORIO', 'Diga por que o cliente não assinou (pelo menos 5 letras)');
  try {
    db.prepare(`INSERT INTO fleet_inspection_signatures (company_id, inspection_id, status, signer_name, refusal_reason, statement, created_by, created_at)
      VALUES (?, ?, 'recusada', ?, ?, ?, ?, ?)`).run(cid, i.id, txt(b.signer_name, 160), reason, statementOf(cid), u.id, now());
  } catch (err) { if (/UNIQUE/i.test(err.message)) throw fail('JA_REGISTRADA', 'Já existe um registro de assinatura nesta vistoria', 409); throw err; }
  audit(cid, { type: 'user', id: u.id }, 'frota.vistoria_sem_assinatura', 'fleet_inspection', i.id, { motivo: reason });
  return extras(cid, actor, i.id);
}

/** Imagem da assinatura (decifrada). */
export function signatureImage(cid, actor, id) {
  requirePerm(actor, 'frota.ver');
  const i = inspRow(cid, id);
  const s = sigRow(i.id);
  if (!s || s.status !== 'assinada' || !s.file) throw fail('SEM_ASSINATURA', 'Esta vistoria não tem assinatura guardada', 404);
  const full = path.join(DIR, path.basename(s.file));
  if (!fs.existsSync(full)) throw fail('ARQUIVO_APAGADO', 'Arquivo não encontrado', 404);
  return { buffer: decrypt(fs.readFileSync(full), `vistoria:${s.file}`), mime: 'image/png', name: `vistoria-${i.id}-assinatura.png` };
}

/** Observação posterior (a vistoria em si não é alterada). Depois da assinatura sai marcada "após a assinatura". */
export function addAddendum(cid, actor, id, b = {}) {
  const u = pessoa(actor, 'frota.editar');
  const i = inspRow(cid, id);
  const text = String(b.text ?? '').trim().slice(0, 1000);
  if (text.length < 3) throw fail('TEXTO_OBRIGATORIO', 'Escreva a observação');
  const after = sigRow(i.id) ? 1 : 0;
  const nid = Number(db.prepare('INSERT INTO fleet_inspection_addenda (company_id, inspection_id, text, after_signature, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(cid, i.id, text, after, u.id, now()).lastInsertRowid);
  audit(cid, { type: 'user', id: u.id }, 'frota.vistoria_observacao_posterior', 'fleet_inspection', i.id, { adendo: nid, apos_assinatura: !!after });
  return extras(cid, actor, i.id);
}
const addendaOf = (inspectionId) => db.prepare(`SELECT a.id, a.text, a.after_signature, a.created_at, u.name AS user_name FROM fleet_inspection_addenda a LEFT JOIN users u ON u.id = a.created_by
  WHERE a.inspection_id = ? ORDER BY a.id`).all(inspectionId);

function signatureView(i) {
  const s = sigRow(i.id);
  if (!s) return null;
  return { status: s.status, status_label: SIG_STATUS[s.status], signer_name: s.signer_name || null, signer_doc: s.signer_doc || null, refusal_reason: s.refusal_reason || null,
    statement: s.statement || null, has_image: !!s.file, created_at: s.created_at, created_by_name: userName(s.created_by), anonymized_at: s.anonymized_at || null };
}

// LGPD: ao anonimizar o cliente, a assinatura das vistorias das locações dele perde a imagem, o nome e o documento
// (fica só que houve assinatura/recusa e quando). Guarda legal da assinatura: pendência para o jurídico/dono.
anonymizeHooks.push((companyId, customerId) => {
  const rows = db.prepare(`SELECT s.* FROM fleet_inspection_signatures s JOIN fleet_inspections i ON i.id = s.inspection_id JOIN fleet_uses u ON u.id = i.use_id
    WHERE s.company_id = ? AND u.customer_id = ? AND s.anonymized_at IS NULL`).all(companyId, customerId);
  for (const s of rows) {
    if (s.file) fs.rmSync(path.join(DIR, path.basename(s.file)), { force: true });
    db.prepare("UPDATE fleet_inspection_signatures SET file = NULL, size = NULL, sha256 = NULL, signer_name = CASE WHEN signer_name IS NULL THEN NULL ELSE 'Cliente anonimizado' END, signer_doc = NULL, refusal_reason = NULL, anonymized_at = ? WHERE id = ?").run(now(), s.id);
  }
  // rascunho de cobrança de avaria: tira o nome e o documento de quem pagaria
  db.prepare("UPDATE fleet_inspection_charge_drafts SET customer_name = 'Cliente anonimizado', customer_doc = NULL WHERE company_id = ? AND customer_id = ?").run(companyId, customerId);
});

// ================================================================ B) LAUDO EM PDF

// Miniaturas: quando o servidor tem a biblioteca "sharp" (vem junto com a do WhatsApp), a foto é reduzida antes de
// entrar no PDF. Sem ela, a foto JPG/PNG entra como está, até o limite de tamanho; o resto é só citado no laudo.
let thumbnailer; // undefined = ainda não procurou; null = sem redutor; função(buffer) → Promise<Buffer JPEG>
async function getThumbnailer() {
  if (thumbnailer !== undefined) return thumbnailer;
  try {
    const sharp = (await import('sharp')).default;
    thumbnailer = (buf) => sharp(buf).rotate().resize(520, 520, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 72 }).toBuffer();
  } catch { thumbnailer = null; }
  return thumbnailer;
}
/** Testes: troca (ou desliga, com null) o redutor de fotos. */
export function _setThumbnailer(fn) { thumbnailer = fn; }

function rawImage(buf) {
  const info = lerImagem(buf);
  if (!info) return null;
  if (info.mime === 'image/png' && info.width * info.height > 4_000_000) return null; // PNG enorme: descompactar custa memória demais
  try { return { ...imagemPdf(buf, info), largura: info.width, altura: info.height }; } catch { return null; }
}
async function pdfImage(buf, budget) {
  const t = await getThumbnailer();
  if (t) {
    try { const small = await t(buf); const img = rawImage(small); if (img) return img; } catch { /* formato que o redutor não abre: tenta como está */ }
  }
  if (buf.length > budget.left) return null;
  const img = rawImage(buf);
  if (img) budget.left -= buf.length;
  return img;
}

/** Empresa (CNPJ) emissora do laudo: a da unidade do carro; sem unidade, a empresa padrão do grupo. */
function emissor(cid, vehicleId) {
  const has = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
  if (!has('legal_entities')) return null;
  let e = null;
  try {
    const unitId = db.prepare('SELECT unit_id FROM fleet_vehicles WHERE id = ?').pluck().get(vehicleId);
    if (unitId && has('units')) e = db.prepare('SELECT e.* FROM units u JOIN legal_entities e ON e.id = u.entity_id WHERE u.id = ? AND u.company_id = ?').get(unitId, cid) || null;
  } catch { e = null; }
  return e || db.prepare('SELECT * FROM legal_entities WHERE company_id = ? AND active = 1 ORDER BY is_default DESC, id LIMIT 1').get(cid) || null;
}

/** Monta o laudo. Devolve { filename, content (Buffer PDF), fotos_incluidas, fotos_fora }. */
export async function laudoPdf(cid, actor, id) {
  requirePerm(actor, 'frota.ver');
  const x = getInspection(cid, id);
  const e = emissor(cid, x.vehicle_id);
  const sig = signatureView(x);
  const car = [x.vehicle.brand, x.vehicle.model, x.vehicle.year].filter(Boolean).join(' ');
  const blocks = [
    { kind: 'title', text: `Laudo de vistoria — ${x.kind_label}` },
    ...(e ? [{ kind: 'small', text: `${e.razao}${e.cnpj ? ` — CNPJ ${e.cnpj}` : ''}` }] : []),
    { kind: 'subtitle', text: 'Veículo' },
    { kind: 'p', align: 'left', text: `${car ? `${car} — ` : ''}placa ${x.vehicle.plate}` },
    { kind: 'subtitle', text: 'Vistoria' },
    { kind: 'p', align: 'left', text: [
      `Tipo: ${x.kind_label}${x.source === 'motorista' ? ` (enviada pelo motorista${x.review_label ? ` — ${x.review_label.toLowerCase()}` : ''})` : ''}`,
      `Data e hora: ${brDT(x.created_at)}`,
      `Km: ${x.km != null ? x.km.toLocaleString('pt-BR') : 'não informado'}`,
      `Combustível: ${x.fuel_label || 'não informado'}`,
      `Feita por: ${x.created_by_name || (x.source === 'motorista' ? 'motorista (portal)' : 'não informado')}`,
      `Cliente que acompanhou: ${x.customer_name || 'não informado'}`,
      x.use ? `Locação: ${x.use.customer_name || 'cliente não informado'}${x.use.start_date ? ` — saída em ${x.use.start_date.split('-').reverse().join('/')}` : ''}` : null,
    ].filter(Boolean).join('\n') },
    { kind: 'subtitle', text: 'Checklist' },
    { kind: 'p', align: 'left', text: x.items.length ? x.items.map((i) => `${i.s_label.toUpperCase()} — ${i.label}${i.n ? ` (${i.n})` : ''}`).join('\n') : 'Checklist não preenchido.' },
  ];
  if (x.notes) blocks.push({ kind: 'subtitle', text: 'Observações' }, { kind: 'p', text: x.notes });
  const c = x.comparison;
  if (x.kind === 'devolucao' && c) {
    const piorou = c.changes.filter((k) => k.worse);
    blocks.push({ kind: 'subtitle', text: `Comparação com a ${c.previous.kind_label.toLowerCase()} de ${brDT(c.previous.created_at)}` }, { kind: 'p', align: 'left', text: [
      // sem seta: a fonte do PDF (WinAnsi) não tem o caractere
      piorou.length ? `O que piorou:\n${piorou.map((k) => `• ${k.label}: era ${k.before}, voltou ${k.after}${k.note ? ` (${k.note})` : ''}`).join('\n')}` : 'Nenhum item do checklist piorou.',
      c.km_driven != null ? `Km rodados: ${c.km_driven.toLocaleString('pt-BR')} (saída com ${c.previous.km.toLocaleString('pt-BR')}, devolução com ${x.km.toLocaleString('pt-BR')})` : 'Km rodados: não foi possível calcular (falta o km de uma das vistorias).',
      c.previous.fuel_label && x.fuel_label ? `Combustível: saiu com ${c.previous.fuel_label}, voltou com ${x.fuel_label}${c.fuel_diff ? ` (${c.fuel_diff > 0 ? '+' : ''}${c.fuel_diff}/8)` : ''}` : 'Combustível: não foi possível comparar.',
    ].join('\n') });
  }
  // fotos em miniatura
  const budget = { left: PDF_RAW_BUDGET }; const itens = []; let fora = 0;
  for (const p of x.photos.slice(0, PDF_MAX_PHOTOS)) {
    let img = null;
    try { img = await pdfImage(photo(cid, p.id).buffer, budget); } catch { img = null; }
    if (img) itens.push({ img, legenda: `${p.position_label}${p.note ? ` — ${p.note}` : ''}${p.after_signature ? ' (após a assinatura)' : ''}` }); else fora += 1;
  }
  fora += Math.max(0, x.photos.length - PDF_MAX_PHOTOS);
  blocks.push({ kind: 'subtitle', text: `Fotos (${x.photos.length})` });
  if (itens.length) blocks.push({ kind: 'imagens', itens, colunas: 3, altura: 112 });
  if (!x.photos.length) blocks.push({ kind: 'p', text: 'Vistoria sem fotos.' });
  if (fora) blocks.push({ kind: 'small', text: `${fora} foto(s) não entraram neste PDF (formato ou tamanho). Estão guardadas no sistema, na vistoria nº ${x.id}.` });
  const adendos = addendaOf(x.id);
  if (adendos.length) blocks.push({ kind: 'subtitle', text: 'Registros posteriores' }, { kind: 'p', align: 'left', text: adendos.map((a) => `${brDT(a.created_at)}${a.user_name ? ` — ${a.user_name}` : ''}${a.after_signature ? ' (após a assinatura)' : ''}: ${a.text}`).join('\n') });
  // assinatura
  blocks.push({ kind: 'subtitle', text: 'Assinatura do cliente' });
  if (sig?.status === 'assinada') {
    if (sig.statement) blocks.push({ kind: 'p', text: sig.statement });
    let img = null;
    if (sig.has_image) { try { img = rawImage(signatureImage(cid, actor, x.id).buffer); } catch { img = null; } }
    if (img) blocks.push({ kind: 'imagens', itens: [{ img }], colunas: 2, altura: 80 });
    blocks.push({ kind: 'small', text: `${sig.signer_name || 'Cliente'}${sig.signer_doc ? ` — documento ${sig.signer_doc}` : ''} — assinado na tela em ${brDT(sig.created_at)}${sig.created_by_name ? `, registrado por ${sig.created_by_name}` : ''}${img ? '' : ' (imagem da assinatura não disponível)'}` });
  } else if (sig?.status === 'recusada') {
    blocks.push({ kind: 'p', text: `Cliente não assinou.${sig.refusal_reason ? ` Motivo: ${sig.refusal_reason}` : ''}` }, { kind: 'small', text: `Registrado em ${brDT(sig.created_at)}${sig.created_by_name ? ` por ${sig.created_by_name}` : ''}` });
  } else blocks.push({ kind: 'p', text: 'Sem assinatura registrada.' });
  const content = buildPdf(blocks, { title: `Vistoria ${x.id} — ${x.vehicle.plate}`, footer: `Vistoria nº ${x.id} · ${x.vehicle.plate} · emitido em ${brDT(now())}`, ...marcaPdf(cid, [e?.razao, e?.fantasia]) });
  audit(cid, { type: actor?.type || 'user', id: actor?.user?.id }, 'frota.vistoria_pdf', 'fleet_inspection', x.id, { fotos: itens.length, fora });
  return { filename: `vistoria-${x.id}-${x.vehicle.plate}.pdf`, content, fotos_incluidas: itens.length, fotos_fora: fora };
}

/**
 * Envia o laudo em PDF pelo WhatsApp, como documento. b: { phone?, confirmo }.
 * sender: { connected(), check(phone) → jid|null, sendPdf(jid, buffer, nome, legenda) → { id } }.
 */
export async function sendLaudoWhatsapp(cid, actor, id, sender, b = {}) {
  const u = pessoa(actor, 'frota.editar', 'O laudo da vistoria é comunicação ao cliente: só um funcionário envia, clicando no botão. O Lion e as rotinas não.');
  const i = inspRow(cid, id);
  exigirWhatsappDaEmpresa(cid); // P-49: vistoria de outra empresa não sai pelo WhatsApp da principal
  if (!truthy(b.confirmo)) throw fail('CONFIRMAR', 'Confirme o envio do laudo ao cliente pelo WhatsApp');
  const usePhone = i.use_id ? db.prepare('SELECT phone FROM fleet_uses WHERE id = ?').pluck().get(i.use_id) : null;
  const informado = b.phone != null && String(b.phone).trim() !== '';
  const phone = normPhone(informado ? b.phone : usePhone);
  if (!phone) throw fail(informado ? 'TELEFONE_INVALIDO' : 'SEM_WHATSAPP', informado ? 'Informe o WhatsApp do cliente com DDD (ex.: 65 99999-0000)' : 'Informe o WhatsApp do cliente');
  let conectado = false;
  try { conectado = !!(sender && sender.sendPdf && sender.connected()); } catch { conectado = false; }
  if (!conectado) throw fail('WHATSAPP_DESCONECTADO', 'O WhatsApp não está conectado. Conecte o WhatsApp em Ajustes (leia o QR Code) e tente de novo. Nada foi enviado ao cliente.', 409);
  const pdf = await laudoPdf(cid, actor, i.id);
  const sha = crypto.createHash('sha256').update(pdf.content).digest('hex');
  const registrar = (ok, jid, messageId, error) => Number(db.prepare(`INSERT INTO fleet_inspection_pdf_sends (company_id, inspection_id, phone, jid, file_name, pdf_sha256, pdf_size, ok, message_id, error, user_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(cid, i.id, phone, jid || null, pdf.filename, sha, pdf.content.length, ok ? 1 : 0, messageId || null, error ? String(error).slice(0, 300) : null, u.id, now()).lastInsertRowid);
  let jid = null; let sent;
  try {
    jid = await sender.check(phone);
    if (!jid) { registrar(false, null, null, 'o número não tem WhatsApp'); throw fail('SEM_WHATSAPP', 'Este número não tem WhatsApp: confira com o cliente. Nada foi enviado.'); }
    sent = await sender.sendPdf(jid, pdf.content, pdf.filename, `Laudo da vistoria de ${KINDS[i.kind].toLowerCase()} — ${pdf.filename.replace(/^vistoria-\d+-|\.pdf$/g, '')}`, u.name || 'Equipe');
    if (!sent?.id) throw new Error('o WhatsApp não devolveu o id da mensagem');
  } catch (err) {
    if (err.code === 'SEM_WHATSAPP') throw err;
    const sid = registrar(false, jid, null, err.message);
    audit(cid, { type: 'user', id: u.id }, 'frota.vistoria_pdf_falhou', 'fleet_inspection', i.id, { envio: sid });
    throw fail('ENVIO_FALHOU', `O laudo não foi enviado pelo WhatsApp: ${err.message}`, 502);
  }
  const sid = registrar(true, jid, sent.id, null);
  db.prepare('UPDATE fleet_inspections SET sent_at = ? WHERE id = ?').run(now(), i.id);
  audit(cid, { type: 'user', id: u.id }, 'frota.vistoria_pdf_enviado', 'fleet_inspection', i.id, { envio: sid, sha256: sha });
  return { ok: true, arquivo: pdf.filename, para: mascarar(phone), extras: extras(cid, actor, i.id) };
}

// ================================================================ C) RASCUNHO DE COBRANÇA DE AVARIA

/** O que piorou da saída DESTA locação para a devolução, e por onde a avaria deve ser cobrada. */
function chargeBasis(cid, i) {
  if (i.kind !== 'devolucao') return { ok: false, code: 'SO_DEVOLUCAO', motivo: 'O rascunho de cobrança de avaria sai da vistoria de devolução.' };
  const use = i.use_id ? db.prepare('SELECT * FROM fleet_uses WHERE id = ? AND company_id = ?').get(i.use_id, cid) : null;
  if (!use) return { ok: false, code: 'SEM_LOCACAO', motivo: 'Esta devolução não está ligada a uma locação registrada na Frota: não há de quem cobrar.' };
  const x = getInspection(cid, i.id);
  const prev = x.comparison ? db.prepare('SELECT id, kind, use_id FROM fleet_inspections WHERE id = ?').get(x.comparison.previous.id) : null;
  if (!prev || prev.kind !== 'saida' || prev.use_id !== i.use_id) {
    return { ok: false, code: 'SEM_SAIDA', motivo: 'Não há vistoria de saída desta mesma locação para comparar: sem ela não dá para apontar o que é avaria nova.' };
  }
  const diffs = x.comparison.changes.filter((k) => k.worse);
  // locação com reserva/contrato (RAC): as avarias já são linhas do fechamento da locação — um caminho só
  const reservationId = use.reservation_id || (use.contract_id ? db.prepare('SELECT reservation_id FROM contracts WHERE id = ? AND company_id = ?').pluck().get(use.contract_id, cid) : null) || null;
  if (reservationId) {
    const code = db.prepare('SELECT code FROM reservation_requests WHERE id = ?').pluck().get(reservationId) || null;
    return { ok: false, code: 'USE_O_FECHAMENTO', status: 409, caminho: 'fechamento', reservation_id: reservationId, reservation_code: code, diffs,
      motivo: `Esta devolução é da locação${code ? ` ${code}` : ''}: as avarias dela já entram no fechamento da locação (Comercial › Locações › Fechamento), onde a pessoa informa o valor de cada uma. Não gere outra cobrança aqui, para não cobrar em dobro.` };
  }
  // 191 (P-184d): contratinho do Fleet desta locação já encerrado COM avaria → a cobrança está lá
  const fm = motivoAvariaNoFleet(cid, use.id);
  if (fm) return { ok: false, code: 'AVARIA_JA_COBRADA', status: 409, caminho: 'fleet', fm_contract_id: fm.contrato.id, diffs, motivo: fm.motivo };
  if (!diffs.length) return { ok: false, code: 'SEM_DIFERENCAS', motivo: 'Nenhum item virou Avaria ou Falta da saída para a devolução: não há o que cobrar.' };
  return { ok: true, use, diffs, plate: x.vehicle.plate };
}
function draftView(d) {
  if (!d) return null;
  const lines = db.prepare('SELECT id, k, label, before_label, after_label, note, amount_cents, charge_id FROM fleet_inspection_charge_lines WHERE draft_id = ? ORDER BY id').all(d.id);
  return { id: d.id, inspection_id: d.inspection_id, vehicle_id: d.vehicle_id, plate: d.plate, use_id: d.use_id, customer_id: d.customer_id, customer_name: d.customer_name, customer_doc: d.customer_doc,
    contract_ref: d.contract_ref, status: d.status, status_label: DRAFT_STATUS[d.status], note: d.note, created_at: d.created_at, created_by_name: userName(d.created_by),
    decided_at: d.decided_at, decided_by_name: userName(d.decided_by), lines, total_cents: lines.reduce((s, l) => s + (l.amount_cents || 0), 0) };
}
const liveDraft = (inspectionId) => db.prepare("SELECT * FROM fleet_inspection_charge_drafts WHERE inspection_id = ? AND status <> 'descartado'").get(inspectionId) || null;

/** Gera o rascunho (uma linha por item que piorou, valor em branco). Uma vistoria tem no máximo um rascunho vivo. */
export function createChargeDraft(cid, actor, id) {
  const u = pessoa(actor, 'frota.editar', 'O rascunho de cobrança de avaria é gerado por uma pessoa da equipe. O Lion e as rotinas não geram cobrança.');
  const i = inspRow(cid, id);
  const cur = liveDraft(i.id);
  if (cur) throw fail('JA_EXISTE', `Esta vistoria já tem um rascunho de cobrança de avaria (nº ${cur.id}, ${cur.status === 'confirmado' ? 'confirmado' : 'aguardando o financeiro'}). Cada vistoria gera um só.`, 409);
  const base = chargeBasis(cid, i);
  if (!base.ok) throw fail(base.code, base.motivo, base.status || 400);
  const use = base.use;
  const cust = use.customer_id ? db.prepare('SELECT name, doc FROM customers WHERE id = ? AND company_id = ?').get(use.customer_id, cid) : null;
  let draftId;
  try {
    draftId = db.transaction(() => {
      // 195 (P-191a): consulta refeita dentro da gravação (trava de escrita): o contratinho pode ter sido encerrado com a avaria neste instante
      const fmAgora = motivoAvariaNoFleet(cid, use.id);
      if (fmAgora) throw Object.assign(fail('AVARIA_JA_COBRADA', fmAgora.motivo, 409), { onde: 'fleet', fm_contract_id: fmAgora.contrato.id });
      const nid = Number(db.prepare(`INSERT INTO fleet_inspection_charge_drafts (company_id, inspection_id, vehicle_id, plate, use_id, customer_id, customer_name, customer_doc, contract_ref, status, created_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'rascunho', ?, ?)`).run(cid, i.id, i.vehicle_id, base.plate, use.id, use.customer_id || null, use.customer_name || cust?.name || null,
        String(use.doc || cust?.doc || '').replace(/\D/g, '') || null, use.contract_ref || null, u.id, now()).lastInsertRowid);
      const ins = db.prepare('INSERT INTO fleet_inspection_charge_lines (draft_id, k, label, before_label, after_label, note, amount_cents) VALUES (?, ?, ?, ?, ?, ?, NULL)');
      for (const k of base.diffs) ins.run(nid, k.k, k.label, k.before, k.after, k.note || null);
      return nid;
    }).immediate();
  } catch (err) {
    if (/UNIQUE/i.test(err.message)) throw fail('JA_EXISTE', 'Esta vistoria já tem um rascunho de cobrança de avaria. Cada vistoria gera um só.', 409);
    throw err;
  }
  audit(cid, { type: 'user', id: u.id }, 'frota.vistoria_cobranca_rascunho', 'fleet_inspection', i.id, { rascunho: draftId, itens: base.diffs.length });
  return draftView(db.prepare('SELECT * FROM fleet_inspection_charge_drafts WHERE id = ?').get(draftId));
}

function draftRow(cid, actor, draftId) {
  const d = db.prepare('SELECT * FROM fleet_inspection_charge_drafts WHERE id = ? AND company_id = ?').get(Number(draftId), cid);
  if (!d || !vehicleInScope(cid, actor?.type === 'user' ? unitScope(actor.user, cid) : null, d.vehicle_id)) throw fail('NAO_ENCONTRADO', 'Rascunho não encontrado', 404);
  return d;
}

/**
 * Confirma o rascunho: só pessoa com faturamento.emitir. b: { lines: [{ id, amount }], customer_doc, customer_name }.
 * Toda linha precisa de valor (0 = não cobrar). Cada linha com valor vira UMA cobrança avulsa "avaria" pendente no
 * Faturamento (billing_charges) — nada é faturado, lançado no Financeiro nem enviado ao cliente aqui.
 */
export function confirmChargeDraft(cid, actor, draftId, b = {}) {
  const u = pessoa(actor, 'faturamento.emitir', 'Só uma pessoa do financeiro (permissão de emitir faturas) confirma a cobrança de avaria. O Lion e as rotinas não.');
  const d = draftRow(cid, actor, draftId);
  if (d.status !== 'rascunho') throw fail('SITUACAO', d.status === 'confirmado' ? 'Este rascunho já foi confirmado' : 'Este rascunho foi descartado', 409);
  // 191 (P-184d): entre gerar e confirmar, o contratinho do Fleet pode ter sido encerrado com a avaria
  const fm = motivoAvariaNoFleet(cid, d.use_id);
  if (fm) throw Object.assign(fail('AVARIA_JA_COBRADA', `${fm.motivo} Descarte este rascunho.`, 409), { onde: 'fleet', fm_contract_id: fm.contrato.id });
  const lines = db.prepare('SELECT * FROM fleet_inspection_charge_lines WHERE draft_id = ? ORDER BY id').all(d.id);
  const given = new Map((Array.isArray(b.lines) ? b.lines : []).map((l) => [Number(l?.id), l?.amount]));
  const values = lines.map((l) => {
    const v = given.get(l.id);
    if (v === undefined || v === null || String(v).trim() === '') throw fail('VALOR_EM_BRANCO', `Informe o valor de "${l.label}" (0 = não cobrar este item)`);
    let c;
    try { c = cents(v, l.label); } catch (err) { throw fail('VALOR_INVALIDO', err.message); }
    if (c > 100_000_000) throw fail('VALOR_INVALIDO', `${l.label}: valor alto demais`);
    return c;
  });
  const total = values.reduce((s, c) => s + c, 0);
  const doc = String(b.customer_doc ?? d.customer_doc ?? '').replace(/\D/g, '');
  const name = txt(b.customer_name, 160) || d.customer_name;
  if (total > 0 && !doc) throw fail('DOCUMENTO', 'Informe o CPF/CNPJ de quem paga');
  if (total > 0 && !name) throw fail('NOME', 'Informe o nome de quem paga');
  db.transaction(() => {
    // 195 (P-191a): consulta refeita dentro da gravação (trava de escrita) — confirmação simultânea com o encerramento do Fleet
    const fmAgora = motivoAvariaNoFleet(cid, d.use_id);
    if (fmAgora) throw Object.assign(fail('AVARIA_JA_COBRADA', `${fmAgora.motivo} Descarte este rascunho.`, 409), { onde: 'fleet', fm_contract_id: fmAgora.contrato.id });
    lines.forEach((l, n) => {
      let chargeId = null;
      if (values[n] > 0) {
        chargeId = createCharge(cid, actor, { kind: 'avaria', payer: 'cliente', customer_doc: doc, customer_name: name, amount: values[n] / 100, plate: d.plate, contract_number: d.contract_ref,
          description: `Avaria: ${l.label} (${l.before_label} → ${l.after_label}) — vistoria nº ${d.inspection_id}${d.plate ? ` — ${d.plate}` : ''}` }).id;
      }
      db.prepare('UPDATE fleet_inspection_charge_lines SET amount_cents = ?, charge_id = ? WHERE id = ?').run(values[n], chargeId, l.id);
    });
    const r = db.prepare("UPDATE fleet_inspection_charge_drafts SET status = 'confirmado', customer_doc = ?, customer_name = ?, note = ?, decided_by = ?, decided_at = ? WHERE id = ? AND status = 'rascunho'")
      .run(doc || d.customer_doc, name, txt(b.note, 500), u.id, now(), d.id);
    if (!r.changes) throw fail('SITUACAO', 'Este rascunho já foi confirmado ou descartado', 409);
  }).immediate();
  audit(cid, { type: 'user', id: u.id }, 'frota.vistoria_cobranca_confirmada', 'fleet_inspection', d.inspection_id, { rascunho: d.id, total_cents: total, cobrancas: values.filter((c) => c > 0).length });
  return draftView(db.prepare('SELECT * FROM fleet_inspection_charge_drafts WHERE id = ?').get(d.id));
}

/** Descarta o rascunho ainda não confirmado (quem gera ou quem confirma), com motivo. Depois disso a vistoria pode gerar outro. */
export function discardChargeDraft(cid, actor, draftId, b = {}) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só pessoas da equipe descartam o rascunho. O Lion e as rotinas não.');
  if (!can(actor, 'faturamento.emitir')) requirePerm(actor, 'frota.editar');
  const d = draftRow(cid, actor, draftId);
  if (d.status !== 'rascunho') throw fail('SITUACAO', d.status === 'confirmado' ? 'Rascunho já confirmado: cancele as cobranças no Faturamento (cobranças avulsas)' : 'Este rascunho já foi descartado', 409);
  const reason = txt(b.reason, 500);
  if (!reason || reason.length < 5) throw fail('MOTIVO_OBRIGATORIO', 'Informe o motivo (pelo menos 5 letras)');
  db.prepare("UPDATE fleet_inspection_charge_drafts SET status = 'descartado', note = ?, decided_by = ?, decided_at = ? WHERE id = ? AND status = 'rascunho'").run(reason, actor.user.id, now(), d.id);
  audit(cid, { type: 'user', id: actor.user.id }, 'frota.vistoria_cobranca_descartada', 'fleet_inspection', d.inspection_id, { rascunho: d.id, motivo: reason });
  return draftView(db.prepare('SELECT * FROM fleet_inspection_charge_drafts WHERE id = ?').get(d.id));
}

/** Rascunhos da empresa (para o financeiro achar o que espera valor). O escopo de unidade é filtrado na rota. */
export function listChargeDrafts(cid, actor, q = {}) {
  requirePerm(actor, 'frota.ver');
  const st = DRAFT_STATUS[q.status] ? q.status : 'rascunho';
  return ((brutas) => levarTeto(brutas, brutas.map(draftView)))(comTeto('SELECT * FROM fleet_inspection_charge_drafts WHERE company_id = ? AND status = ? ORDER BY id DESC', [cid, st], 300));
}

// ================================================================ o que a tela da vistoria precisa (uma chamada)
export function extras(cid, actor, id, sender = null) {
  requirePerm(actor, 'frota.ver');
  const i = inspRow(cid, id);
  const sig = signatureView(i);
  const pessoaReal = actor?.type === 'user' && !!actor.user?.id;
  const editar = pessoaReal && can(actor, 'frota.editar');
  const draft = draftView(liveDraft(i.id));
  let base = null;
  if (i.kind === 'devolucao') { const cb = chargeBasis(cid, i); base = { ok: cb.ok, code: cb.code || null, motivo: cb.motivo || null, caminho: cb.caminho || null, reservation_id: cb.reservation_id || null, reservation_code: cb.reservation_code || null, itens: (cb.diffs || []).length }; }
  const daEmpresa = whatsappDaEmpresa(cid);
  let conectado = false;
  try { conectado = !!(daEmpresa && sender && sender.sendPdf && sender.connected()); } catch { conectado = false; }
  return {
    inspection_id: i.id, kind: i.kind,
    assinavel: i.kind === 'saida' || i.kind === 'devolucao',
    signature: sig,
    statement: sig?.statement || statementOf(cid),
    pode_assinar: editar && (i.kind === 'saida' || i.kind === 'devolucao') && sig?.status !== 'assinada',
    pode_recusar: editar && (i.kind === 'saida' || i.kind === 'devolucao') && !sig,
    fechada: !!sig, // depois da assinatura (ou da recusa) só entram fotos e observações marcadas "após a assinatura"
    adendos: addendaOf(i.id),
    pode_adendo: editar,
    pdf: { pode_enviar: editar, whatsapp_da_empresa: daEmpresa, conectado, telefone: i.use_id ? db.prepare('SELECT phone FROM fleet_uses WHERE id = ?').pluck().get(i.use_id) || null : null,
      envios: db.prepare(`SELECT s.id, s.phone, s.ok, s.error, s.created_at, u.name AS user_name FROM fleet_inspection_pdf_sends s LEFT JOIN users u ON u.id = s.user_id
        WHERE s.company_id = ? AND s.inspection_id = ? ORDER BY s.id DESC LIMIT 20`).all(cid, i.id).map((s) => ({ ...s, phone: mascarar(s.phone) })) },
    cobranca: i.kind === 'devolucao' ? { draft, base, pode_gerar: editar && !draft && !!base?.ok, pode_confirmar: pessoaReal && can(actor, 'faturamento.emitir'), pode_descartar: editar || (pessoaReal && can(actor, 'faturamento.emitir')) } : null,
  };
}

// ================================================================ rotas (montadas dentro de /api/frota, depois das guardas de escopo)
const sigUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: SIG_MAX_BYTES, files: 1 } });

export function vistoria184Router({ auth, sender = null }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const status = (err) => err.status || (err.name === 'PermissionError' ? 403 : 400);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      if (status(err) >= 500 && status(err) !== 502) console.error('Vistoria 184:', err);
      res.status(status(err)).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  // upload da assinatura: erro do multer (arquivo grande, campo errado) vira 400 em português
  const assinatura = (req, res, next) => sigUpload.single('assinatura')(req, res, (err) => {
    if (!err) return next();
    const grande = err.code === 'LIMIT_FILE_SIZE';
    return res.status(400).json({ error: grande ? 'A imagem da assinatura passa de 300 KB. Limpe o quadro e assine de novo.' : 'Envio da assinatura inválido: mande só a imagem do quadro de assinatura.', code: grande ? 'ASSINATURA_GRANDE' : 'ENVIO_INVALIDO' });
  });

  r.get('/vistoria/declaracao', auth, wrap((req) => { requirePerm(actor(req), 'frota.ver'); return { statement: statementOf(cid(req)), default: STATEMENT_DEFAULT, can_edit: can(actor(req), 'frota.checklist') }; }));
  r.put('/vistoria/declaracao', auth, wrap((req) => saveStatement(cid(req), actor(req), req.body || {})));

  r.get('/vistorias/:id/extras', auth, wrap((req) => extras(cid(req), actor(req), req.params.id, sender)));
  r.post('/vistorias/:id/assinatura', auth, assinatura, wrap((req) => { signInspection(cid(req), actor(req), req.params.id, req.body || {}, req.file || null); return extras(cid(req), actor(req), req.params.id, sender); }));
  r.post('/vistorias/:id/assinatura/recusa', auth, wrap((req) => { refuseSignature(cid(req), actor(req), req.params.id, req.body || {}); return extras(cid(req), actor(req), req.params.id, sender); }));
  r.get('/vistorias/:id/assinatura.png', auth, (req, res) => {
    try {
      const f = signatureImage(cid(req), actor(req), req.params.id);
      res.set({ 'Content-Type': f.mime, 'Content-Disposition': `inline; filename="${f.name}"`, 'Cache-Control': 'private, no-store', 'Content-Security-Policy': "default-src 'none'; img-src 'self'; sandbox" });
      res.send(f.buffer);
    } catch (err) { res.status(status(err)).json({ error: err.message, code: err.code || null }); }
  });
  r.post('/vistorias/:id/adendos', auth, wrap((req) => { addAddendum(cid(req), actor(req), req.params.id, req.body || {}); return extras(cid(req), actor(req), req.params.id, sender); }));
  r.get('/vistorias/:id/laudo.pdf', auth, async (req, res) => {
    try {
      const f = await laudoPdf(cid(req), actor(req), req.params.id);
      res.set({ 'Content-Disposition': `${req.query.download === '1' ? 'attachment' : 'inline'}; filename="${f.filename}"`, 'Cache-Control': 'private, no-store' });
      res.type('application/pdf').send(f.content);
    } catch (err) {
      if (status(err) >= 500) console.error('Vistoria 184 (PDF):', err);
      res.status(status(err)).json({ error: err.message || 'Erro', code: err.code || null });
    }
  });
  r.post('/vistorias/:id/laudo/whatsapp', auth, wrap(async (req) => { const out = await sendLaudoWhatsapp(cid(req), actor(req), req.params.id, sender, req.body || {}); return { ...out, extras: extras(cid(req), actor(req), req.params.id, sender) }; }));

  r.post('/vistorias/:id/cobranca', auth, wrap((req) => { createChargeDraft(cid(req), actor(req), req.params.id); return extras(cid(req), actor(req), req.params.id, sender); }));
  r.get('/vistoria-cobrancas', auth, wrap((req) => ({ ...((l) => comLista(levarTeto(l, keepInScope(cid(req), unitScope(req.user, cid(req)), l))))(listChargeDrafts(cid(req), actor(req), req.query || {})), status: DRAFT_STATUS, pode_confirmar: can(actor(req), 'faturamento.emitir') })));
  r.post('/vistoria-cobrancas/:id/confirmar', auth, wrap((req) => confirmChargeDraft(cid(req), actor(req), req.params.id, req.body || {})));
  r.post('/vistoria-cobrancas/:id/descartar', auth, wrap((req) => discardChargeDraft(cid(req), actor(req), req.params.id, req.body || {})));
  return r;
}
