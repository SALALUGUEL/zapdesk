// ---------------------------------------------------------------------------
// Frente 187 — as 16 lacunas das telas do LOCAVIA que sobraram depois da frente 186 e não dependem de terceiros
// (docs/COMPARATIVO-LOCAVIA-SAL.md, docs/LOCAVIA-187.md). Ordem do dono de 22/12/2026: construir tudo o que o
// LOCAVIA tem. Este arquivo traz os REGISTROS (bloco A) e monta as rotas de todos os blocos:
//
//  1. Anexos da multa (auto de infração, notificação, comprovante) — manual 08.
//  2. Replicar a taxa do veículo para outro exercício ou outras placas — manual 04.
//  3. Requisição de compra em PDF antes de virar pedido — manual 03.
//  4. Canal de venda do vendedor e carteira de seminovos — manual 09.
//  5. Observação livre no contrato já emitido (anotação com autor e data; não muda cláusula nem valor) — manual 17.
//  6. Forma de pagamento registrada no encerramento da locação (só registro; não cobra nem baixa) — manual 23.
//
// Os demais itens ficam nos arquivos locavia-187-*.js e entram aqui só pelas rotas.
// Regras de sempre: só PESSOAS escrevem (o Lion e as rotinas não); empresa em toda consulta; unidade do usuário
// restrito (fora dela a resposta é 404); nada é apagado; nada aqui gera cobrança, conta a pagar ou mensagem.
// ---------------------------------------------------------------------------
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import { db, DATA_DIR } from './db.js';
import { migration } from './core/migrate.js';
import { audit, companyOf } from './core/tenancy.js';
import { requirePerm, can, PermissionError } from './core/permissions.js';
import { isoDate } from './core/validate.js';
import { scopeOf, reservationVisible, vehicleInScope, notFound, reservationScopeSql } from './core/escopo.js';
import { comTeto, levarTeto, comLista } from './core/lista-teto.js'; // 222 (P-221a)
import { localDate } from './core/horas-uteis.js';
import { anonymizeHooks } from './crm/hooks.js';
import { buildPdf } from './ged/pdf.js';
import { marcaPdf } from './core/marca.js';
import * as B from './frota/p170-base.js';
import { taxDetail, createTax } from './frota/cadastro-locavia.js';
import { purchaseDetail } from './compras.js';
import { LOOKUP_KINDS } from './locavia-186.js';

migration('187_a_registros', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS lv187_fine_files (          -- o que é cada anexo da multa (o arquivo fica em p170_files, kind 'multa')
    file_id INTEGER PRIMARY KEY, company_id INTEGER NOT NULL, fine_id INTEGER NOT NULL,
    doc_kind TEXT NOT NULL DEFAULT 'outro', removed_by INTEGER, remove_reason TEXT
  );
  CREATE TABLE IF NOT EXISTS lv187_sellers (             -- canal de venda de cada vendedor (usuário)
    user_id INTEGER NOT NULL, company_id INTEGER NOT NULL, channel_id INTEGER,
    updated_by INTEGER, updated_at INTEGER NOT NULL, PRIMARY KEY (company_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS lv187_contract_notes (      -- observação livre no contrato já emitido
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL, contract_id INTEGER NOT NULL,
    body TEXT, created_by INTEGER NOT NULL, created_at INTEGER NOT NULL,
    removed_by INTEGER, removed_at INTEGER, remove_reason TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_lv187_cnotes ON lv187_contract_notes(company_id, contract_id);
  CREATE TABLE IF NOT EXISTS lv187_closing_payments (    -- forma de pagamento informada no encerramento (registro)
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL, closing_id INTEGER NOT NULL,
    method TEXT NOT NULL, amount_cents INTEGER NOT NULL, note TEXT,
    created_by INTEGER NOT NULL, created_at INTEGER NOT NULL, removed_by INTEGER, removed_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_lv187_cpay ON lv187_closing_payments(company_id, closing_id);`);
});

// ---------------------------------------------------------------- utilitários (os mesmos da frente 186)
export const now = () => Math.floor(Date.now() / 1000);
export const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
export const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
export const longTxt = (v, max = 4000) => { const s = String(v ?? '').replace(/\r\n/g, '\n').trim(); return s ? s.slice(0, max) : null; };
export const truthy = (v) => v === true || v === 1 || v === '1' || v === 'true' || v === 'on' || v === 'sim';
export const person = (actor) => { if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só uma pessoa faz isto (o Lion e as rotinas não)'); };
export const uid = (actor) => actor.user.id;
export const who = (actor) => ({ type: 'user', id: actor.user.id });
export const isAdmin = (actor) => actor?.user?.role === 'admin' || !!actor?.user?.is_superadmin;
export const dateOrNull = (v, label) => { if (v == null || v === '') return null; const d = isoDate(v); if (!d) throw fail('DATA_INVALIDA', `${label}: data inválida`); return d; };
export const dateReq = (v, label) => dateOrNull(v, label) ?? (() => { throw fail('DATA_INVALIDA', `${label}: informe a data`); })();
export const intOrNull = (v, label, max = 1e9) => { if (v == null || v === '') return null; const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > max) throw fail('VALOR_INVALIDO', `${label}: número inválido`); return n; };
/** Dinheiro em reais ("1.234,56", "1234.56" ou número) → centavos. Vazio = null. */
export function cents(v, label = 'Valor') {
  if (v == null || v === '') return null;
  let s = String(v).trim().replace(/[R$\s]/g, '');
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0 || n > 1e10) throw fail('VALOR_INVALIDO', `${label}: valor inválido`);
  return Math.round(n * 100);
}
// 227 (P-225b): um formatador só. `toLocaleString` com opções monta um formatador novo a cada chamada (0,69 s para os 30.000
// valores do arquivo de medições); `Intl.NumberFormat#format` com a mesma localidade e as mesmas opções devolve o MESMO texto.
const FMT_BRL = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const brl = (c) => (c == null ? '' : FMT_BRL.format(c / 100));
export const br = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
export const today = () => localDate(now());
export const ids = (v, max = 200) => [...new Set((Array.isArray(v) ? v : String(v ?? '').split(',')).map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, max);
/** Célula do CSV: separador ";", aspas, e fórmula neutralizada (=, +, -, @). */
const csvCell = (v) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export const csvFile = (name, cols, rows) => ({ filename: `${name}.csv`, content: `\uFEFF${[cols.map(([, l]) => l).join(';'), ...rows.map((x) => cols.map(([k]) => csvCell(x[k])).join(';'))].join('\r\n')}\r\n` });
export function pdfFile(cid, name, title, sub, cols, rows) {
  const blocks = [{ kind: 'title', text: title }, { kind: 'small', text: sub }];
  for (const x of rows.slice(0, 1000)) blocks.push({ kind: 'small', text: cols.map(([k, l]) => (x[k] !== '' && x[k] != null ? `${l}: ${x[k]}` : null)).filter(Boolean).join(' · ') });
  if (rows.length > 1000) blocks.push({ kind: 'small', text: `… mais ${rows.length - 1000} linha(s): use o CSV.` });
  return { filename: `${name}.pdf`, content: buildPdf(blocks, { footer: title, ...marcaPdf(cid) }) };
}
const hasTable = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
const userName = (id) => (id ? db.prepare('SELECT name FROM users WHERE id = ?').pluck().get(id) ?? null : null);

// ================================================================ 1. anexos da multa
B.FILE_KINDS.multa = 'Multa'; // mesmo cofre cifrado dos anexos da frente 170 (DATA_DIR/patrimonio-170, já no backup)
export const FINE_DOC_KINDS = { auto: 'Auto de infração', notificacao: 'Notificação de autuação', penalidade: 'Notificação de penalidade', boleto: 'Boleto / guia', comprovante: 'Comprovante de pagamento', recurso: 'Recurso / defesa', outro: 'Outro' };
function fine(cid, actor, id) {
  const f = db.prepare('SELECT id, plate, vehicle_id, ait, organ, status, customer_id FROM fleet_fines WHERE id = ? AND company_id = ?').get(Number(id), cid);
  const scope = scopeOf(actor, cid);
  if (!f || (scope && !vehicleInScope(cid, scope, f.vehicle_id))) throw notFound();
  return f;
}
export function fineFiles(cid, actor, fineId) {
  requirePerm(actor, 'frota.ver');
  const f = fine(cid, actor, fineId);
  const list = db.prepare(`SELECT p.id, p.name, p.mime, p.size, p.at, u.name AS user_name, x.doc_kind FROM p170_files p LEFT JOIN lv187_fine_files x ON x.file_id = p.id LEFT JOIN users u ON u.id = p.user_id
    WHERE p.company_id = ? AND p.kind = 'multa' AND p.ref_id = ? AND p.removed_at IS NULL ORDER BY p.id`).all(cid, f.id)
    .map((a) => ({ ...a, doc_kind: a.doc_kind || 'outro', doc_kind_label: FINE_DOC_KINDS[a.doc_kind] || FINE_DOC_KINDS.outro }));
  return { fine_id: f.id, plate: f.plate, ait: f.ait, organ: f.organ, files: list, kinds: FINE_DOC_KINDS, can_edit: can(actor, 'frota.editar') };
}
export function addFineFile(cid, actor, fineId, file, b = {}) {
  person(actor); requirePerm(actor, 'frota.editar');
  const f = fine(cid, actor, fineId);
  const kind = b.doc_kind || 'outro';
  if (!Object.hasOwn(FINE_DOC_KINDS, kind)) throw fail('VALOR_INVALIDO', 'Escolha o tipo do documento');
  if (db.prepare("SELECT COUNT(*) FROM p170_files WHERE company_id = ? AND kind = 'multa' AND ref_id = ? AND removed_at IS NULL").pluck().get(cid, f.id) >= 20) throw fail('ANEXOS_DEMAIS', 'Limite de 20 anexos por multa');
  db.transaction(() => {
    const { id } = B.addFile(cid, actor, 'multa', f.id, file);
    db.prepare('INSERT INTO lv187_fine_files (file_id, company_id, fine_id, doc_kind) VALUES (?, ?, ?, ?)').run(id, cid, f.id, kind);
  })();
  return fineFiles(cid, actor, f.id);
}
export function readFineFile(cid, actor, fineId, fileId) {
  requirePerm(actor, 'frota.ver');
  const f = fine(cid, actor, fineId);
  return B.readFile(cid, 'multa', f.id, fileId);
}
/** Retira o anexo da lista (o registro fica; o arquivo só é apagado na anonimização do cliente — LGPD). */
export function removeFineFile(cid, actor, fineId, fileId, b = {}) {
  person(actor); requirePerm(actor, 'frota.editar');
  const f = fine(cid, actor, fineId);
  const reason = txt(b.reason, 300); if (!reason) throw fail('SEM_MOTIVO', 'Diga o motivo de retirar o anexo');
  const r = db.prepare("UPDATE p170_files SET removed_at = ? WHERE id = ? AND company_id = ? AND kind = 'multa' AND ref_id = ? AND removed_at IS NULL").run(now(), Number(fileId), cid, f.id);
  if (!r.changes) throw notFound();
  db.prepare('UPDATE lv187_fine_files SET removed_by = ?, remove_reason = ? WHERE file_id = ?').run(uid(actor), reason, Number(fileId));
  audit(cid, who(actor), 'multa.anexo_retirado', 'fleet_fine', f.id, { file_id: Number(fileId), motivo: reason });
  return fineFiles(cid, actor, f.id);
}
// LGPD: anonimizar o cliente apaga do disco os anexos das multas dele (o registro fica, sem o arquivo)
anonymizeHooks.push((companyId, customerId) => {
  if (!hasTable('p170_files') || !hasTable('fleet_fines')) return;
  for (const a of db.prepare("SELECT p.id, p.file FROM p170_files p JOIN fleet_fines f ON f.id = p.ref_id AND f.company_id = p.company_id WHERE p.company_id = ? AND p.kind = 'multa' AND f.customer_id = ?").all(companyId, customerId)) {
    try { fs.rmSync(path.join(DATA_DIR, 'patrimonio-170', path.basename(a.file)), { force: true }); } catch { /* arquivo já não existe */ }
    db.prepare("UPDATE p170_files SET removed_at = COALESCE(removed_at, ?), name = 'apagado (LGPD)' WHERE id = ?").run(now(), a.id);
  }
});

// ================================================================ 2. replicar taxa do veículo
/**
 * Copia a taxa (com os valores) para outro exercício e/ou outras placas. Padrão do LOCAVIA: a cópia nasce igual à
 * origem; aqui os vencimentos andam a mesma quantidade de anos do exercício e TODO valor nasce "pendente" (sem conta
 * a pagar). Recusa quando o carro de destino já tem taxa ativa do mesmo tipo naquele exercício (sem taxa em dobro).
 * b: { exercise_year, vehicle_ids? (vazio = o mesmo carro), issue_date? }.
 */
export function replicateTax(cid, actor, taxId, b = {}) {
  person(actor); requirePerm(actor, 'frota.editar');
  const src = taxDetail(cid, actor, taxId); // confere empresa e unidade da origem
  if (src.status !== 'ativa') throw fail('SITUACAO_INVALIDA', 'Taxa cancelada não é replicada', 409);
  const year = intOrNull(b.exercise_year, 'Exercício', 2100);
  if (!year || year < 1990) throw fail('EXERCICIO_INVALIDO', 'Informe o exercício (ano) de destino');
  const targets = ids(b.vehicle_ids, 100); if (!targets.length) targets.push(src.vehicle_id);
  const values = src.values.filter((v) => v.status !== 'cancelado' && v.status !== 'estornado');
  if (!values.length) throw fail('SEM_VALORES', 'Esta taxa não tem valores para copiar');
  const delta = year - src.exercise_year;
  const shift = (iso) => { const [y, m, d] = iso.split('-').map(Number); const last = new Date(Date.UTC(y + delta, m, 0)).getUTCDate(); return `${y + delta}-${String(m).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`; };
  const issue = dateOrNull(b.issue_date, 'Data de emissão') || today();
  const scope = scopeOf(actor, cid);
  const created = [];
  db.transaction(() => {
    for (const vid of targets) {
      const v = db.prepare('SELECT id, plate FROM fleet_vehicles WHERE id = ? AND company_id = ?').get(vid, cid);
      if (!v || !vehicleInScope(cid, scope, v.id)) throw notFound();
      if (v.id === src.vehicle_id && year === src.exercise_year) throw fail('MESMA_TAXA', 'Escolha outro exercício ou outra placa: o destino é a própria taxa', 409);
      const dup = db.prepare(`SELECT tt.name FROM fleet_taxes t JOIN fleet_tax_values tv ON tv.tax_id = t.id AND tv.status NOT IN ('cancelado','estornado') JOIN fleet_tax_types tt ON tt.id = tv.type_id
        WHERE t.company_id = ? AND t.vehicle_id = ? AND t.exercise_year = ? AND t.status = 'ativa' AND tv.type_id IN (${values.map(() => '?').join(',')}) LIMIT 1`).pluck().get(cid, v.id, year, ...values.map((x) => x.type_id));
      if (dup) throw fail('JA_EXISTE', `${v.plate} já tem ${dup} lançado em ${year}`, 409);
      const n = createTax(cid, actor, { vehicle_id: v.id, issue_date: issue, exercise_year: year, notes: `Replicada da taxa #${src.id} (${src.plate}, ${src.exercise_year})`,
        values: values.map((x) => ({ type_id: x.type_id, amount: x.amount_cents / 100, due_date: delta ? shift(x.due_date) : x.due_date, supplier_id: x.supplier_id || undefined, supplier_name: x.supplier_name, supplier_doc: x.supplier_doc || undefined, expense_nature: x.expense_nature || undefined })) });
      created.push({ id: n.id, plate: v.plate, exercise_year: year, total_cents: n.total_cents, values: n.values.length });
    }
  })();
  audit(cid, who(actor), 'frota.taxa_replicada', 'fleet_tax', src.id, { exercicio: year, destinos: created.map((c) => c.plate) });
  return { source_id: src.id, created };
}

// ================================================================ 3. requisição de compra em PDF
/** PDF da requisição em qualquer situação (antes de virar pedido sai como "Requisição de compra"). Mesma permissão e unidade da tela de Compras. */
/** `paraFornecedor` (204): a via que vai por e-mail ao fornecedor não leva as cotações dos concorrentes nem as assinaturas internas. */
export function requisitionPdf(cid, actor, id, { paraFornecedor = false } = {}) {
  person(actor);
  const p = purchaseDetail(cid, actor, id);
  const blocks = [{ kind: 'title', text: p.po_code ? `Pedido de compra ${p.po_code}` : `Requisição de compra ${p.code}` },
    { kind: 'small', text: `Situação: ${p.status_label} · Aberta por ${p.created_by_name || '—'} em ${br(localDate(p.created_at))}${p.unit_name ? ` · Unidade: ${p.unit_name}` : ''}` },
    { kind: 'p', align: 'left', text: `Descrição: ${p.title}` },
    { kind: 'small', text: `Preciso até: ${br(p.needed_by) || '—'} · Local de entrega: ${p.location_name || '—'} · Fornecedor: ${p.supplier_name || 'ainda não escolhido'}${p.supplier_doc ? ` (${p.supplier_doc})` : ''}` },
    { kind: 'subtitle', text: 'Itens' }];
  p.items.forEach((i, k) => blocks.push({ kind: 'small', text: `${k + 1}. ${i.description} — ${String(i.qty).replace('.', ',')} ${i.unit} × R$ ${brl(i.unit_cents)} = R$ ${brl(i.total_cents)}` }));
  blocks.push({ kind: 'p', align: 'left', text: `Total estimado: R$ ${brl(p.total_cents)}` });
  if (p.quotes.length && !paraFornecedor) { blocks.push({ kind: 'subtitle', text: 'Cotações' }); for (const q of p.quotes) blocks.push({ kind: 'small', text: `${q.supplier_name || 'Fornecedor'} — R$ ${brl(q.total_cents)}${q.chosen ? ' (escolhida)' : ''}` }); }
  if (p.notes) blocks.push({ kind: 'small', text: `Observações: ${p.notes}` });
  if (!paraFornecedor) blocks.push({ kind: 'small', text: ' ' }, { kind: 'small', text: 'Solicitante: ______________________________      Aprovação: ______________________________' });
  blocks.push({ kind: 'small', text: p.po_code ? '' : (paraFornecedor ? 'Este documento é um pedido de cotação: ainda não é pedido de compra e não autoriza a entrega.' : 'Este documento é uma requisição interna: ainda não é pedido de compra e não autoriza o fornecedor a entregar.') });
  audit(cid, who(actor), 'compras.requisicao_impressa', 'purchase', p.id, { code: p.code, ...(paraFornecedor ? { via: 'fornecedor' } : {}) });
  return { filename: `${(p.po_code || p.code).toLowerCase()}.pdf`, content: buildPdf(blocks.filter((x) => x.text), { footer: p.po_code || p.code, ...marcaPdf(cid) }) };
}

// ================================================================ 4. canal de venda do vendedor e carteira de seminovos
LOOKUP_KINDS.canal_venda = 'Canais de venda (vendedores)'; // tabela da empresa, cadastrada na aba Tabelas da frente 186
/**
 * Vendedores da empresa: canal de venda, clientes da carteira, contratos de locação desses clientes e seminovos
 * vendidos por ele (Frota › Venda de veículos). Ver: crm.ver. Os seminovos só entram para quem vê a frota.
 */
export function sellers(cid, actor, q = {}) {
  person(actor); requirePerm(actor, 'crm.ver');
  const frota = can(actor, 'frota.ver') && hasTable('p170_vehicle_sales');
  const scope = scopeOf(actor, cid);
  const users = db.prepare(`SELECT u.id, u.name, u.active, s.channel_id, l.name AS channel_name FROM users u LEFT JOIN lv187_sellers s ON s.user_id = u.id AND s.company_id = u.company_id
    LEFT JOIN lv186_lookups l ON l.id = s.channel_id WHERE u.company_id = ? ORDER BY u.active DESC, u.name`).all(cid);
  const cli = new Map(db.prepare('SELECT owner_id, COUNT(*) AS n FROM customers WHERE company_id = ? AND anonymized_at IS NULL AND owner_id IS NOT NULL GROUP BY owner_id').all(cid).map((r) => [r.owner_id, r.n]));
  const ctr = new Map(db.prepare(`SELECT c.owner_id, COUNT(*) AS n, COALESCE(SUM(k.total_cents), 0) AS v FROM contracts k JOIN customers c ON c.id = k.customer_id AND c.company_id = k.company_id
    WHERE k.company_id = ? AND k.status != 'cancelado' AND c.owner_id IS NOT NULL GROUP BY c.owner_id`).all(cid).map((r) => [r.owner_id, r]));
  const salesOf = (userId) => (!frota ? [] : db.prepare(`SELECT s.id, s.number, s.sale_date, s.status, s.media_type,
      (SELECT COALESCE(SUM(i.value_cents), 0) FROM p170_vehicle_sale_items i WHERE i.sale_id = s.id AND i.removed_at IS NULL) AS total_cents,
      (SELECT GROUP_CONCAT(v.plate, ', ') FROM p170_vehicle_sale_items i JOIN fleet_vehicles v ON v.id = i.vehicle_id WHERE i.sale_id = s.id AND i.removed_at IS NULL) AS plates
    FROM p170_vehicle_sales s WHERE s.company_id = ? AND s.seller_user_id = ? AND s.status != 'cancelada' ORDER BY s.number DESC`).all(cid, userId)
    .filter((s) => !scope || db.prepare('SELECT vehicle_id FROM p170_vehicle_sale_items WHERE sale_id = ? AND removed_at IS NULL').pluck().all(s.id).every((vid) => vehicleInScope(cid, scope, vid))));
  const list = users.map((u) => { const sv = salesOf(u.id); return { id: u.id, name: u.name, active: !!u.active, channel_id: u.channel_id, channel_name: u.channel_name || null,
    clientes: cli.get(u.id) || 0, contratos: ctr.get(u.id)?.n || 0, contratos_cents: ctr.get(u.id)?.v || 0, seminovos: frota ? sv.length : null, seminovos_cents: frota ? sv.reduce((a, s) => a + s.total_cents, 0) : null }; })
    .filter((u) => u.active || u.channel_id || u.clientes || u.seminovos);
  let detail = null;
  if (q.user_id) {
    const u = list.find((x) => x.id === Number(q.user_id)); if (!u) throw notFound();
    detail = { ...u, sales: salesOf(u.id).map((s) => ({ ...s, number_label: `VD-${String(s.number).padStart(5, '0')}` })) };
  }
  return { list, detail, channels: db.prepare("SELECT id, name, active FROM lv186_lookups WHERE company_id = ? AND kind = 'canal_venda' ORDER BY active DESC, name").all(cid), can_edit: can(actor, 'crm.carteira') || isAdmin(actor), sees_fleet: frota };
}
/** Define o canal de venda do vendedor. Quem pode: quem transfere carteira (crm.carteira) ou o administrador. */
export function setSellerChannel(cid, actor, userId, b = {}) {
  person(actor);
  if (!isAdmin(actor)) requirePerm(actor, 'crm.carteira', 'Só quem gerencia a carteira de vendedores (ou o administrador) define o canal de venda');
  const u = db.prepare('SELECT id, name FROM users WHERE id = ? AND company_id = ?').get(Number(userId), cid);
  if (!u) throw notFound();
  let channel = null;
  if (b.channel_id) {
    channel = db.prepare("SELECT id, name, active FROM lv186_lookups WHERE id = ? AND company_id = ? AND kind = 'canal_venda'").get(Number(b.channel_id), cid);
    if (!channel || !channel.active) throw fail('OPCAO_INVALIDA', 'Canal de venda inválido ou desativado (cadastre na aba Tabelas)');
  }
  db.prepare(`INSERT INTO lv187_sellers (user_id, company_id, channel_id, updated_by, updated_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(company_id, user_id) DO UPDATE SET channel_id = excluded.channel_id, updated_by = excluded.updated_by, updated_at = excluded.updated_at`).run(u.id, cid, channel?.id ?? null, uid(actor), now());
  audit(cid, who(actor), 'crm.vendedor_canal', 'user', u.id, { canal: channel?.name || null });
  return { user_id: u.id, channel_id: channel?.id ?? null, channel_name: channel?.name ?? null };
}

// ================================================================ 5. observação livre no contrato emitido
function contract(cid, actor, ref) {
  const byId = /^\d+$/.test(String(ref));
  const k = db.prepare(`SELECT id, number, status, reservation_id, customer_id, total_cents FROM contracts WHERE ${byId ? 'id' : 'upper(number)'} = ? AND company_id = ?`).get(byId ? Number(ref) : String(ref).trim().toUpperCase(), cid);
  if (!k || !reservationVisible(cid, scopeOf(actor, cid), k.reservation_id)) throw notFound();
  return k;
}
export function contractNotes(cid, actor, ref) {
  requirePerm(actor, 'contratos.ver');
  const k = contract(cid, actor, ref);
  const notes = db.prepare(`SELECT n.id, n.body, n.created_at, n.removed_at, n.remove_reason, u.name AS author, x.name AS removed_by_name FROM lv187_contract_notes n
    LEFT JOIN users u ON u.id = n.created_by LEFT JOIN users x ON x.id = n.removed_by WHERE n.contract_id = ? AND n.company_id = ? ORDER BY n.id DESC`).all(k.id, cid);
  const customer = db.prepare('SELECT customer_name FROM reservation_requests WHERE id = ?').pluck().get(k.reservation_id);
  return { contract_id: k.id, number: k.number, status: k.status, customer_name: customer || null, notes, can_edit: can(actor, 'contratos.emitir') };
}
/** Anotação no contrato: NÃO altera o texto congelado, as cláusulas nem os valores — é um registro com autor e data. */
export function addContractNote(cid, actor, ref, b = {}) {
  person(actor); requirePerm(actor, 'contratos.emitir', 'Só quem emite contratos anota no contrato');
  const k = contract(cid, actor, ref);
  const body = longTxt(b.body, 2000); if (!body || body.length < 3) throw fail('SEM_TEXTO', 'Escreva a observação');
  const t = now();
  db.transaction(() => {
    const id = Number(db.prepare('INSERT INTO lv187_contract_notes (company_id, contract_id, body, created_by, created_at) VALUES (?, ?, ?, ?, ?)').run(cid, k.id, body, uid(actor), t).lastInsertRowid);
    db.prepare("INSERT INTO contract_events (contract_id, actor_type, actor_id, actor_name, action, detail, at) VALUES (?, 'user', ?, ?, 'observacao', ?, ?)").run(k.id, String(uid(actor)), actor.user.name || null, 'Observação registrada (o texto do contrato não mudou)', t);
    audit(cid, who(actor), 'contrato.observacao', 'contract', k.id, { nota: id });
  })();
  return contractNotes(cid, actor, k.id);
}
/** Retira a observação (fica riscada, com quem retirou e o motivo). Só o autor ou o administrador. */
export function removeContractNote(cid, actor, ref, noteId, b = {}) {
  person(actor); requirePerm(actor, 'contratos.emitir');
  const k = contract(cid, actor, ref);
  const n = db.prepare('SELECT * FROM lv187_contract_notes WHERE id = ? AND contract_id = ? AND company_id = ?').get(Number(noteId), k.id, cid);
  if (!n) throw notFound();
  if (n.removed_at) throw fail('JA_RETIRADA', 'Esta observação já foi retirada', 409);
  if (n.created_by !== uid(actor) && !isAdmin(actor)) throw new PermissionError('Só quem escreveu a observação ou o administrador a retira');
  const reason = txt(b.reason, 300); if (!reason) throw fail('SEM_MOTIVO', 'Diga o motivo de retirar a observação');
  db.prepare('UPDATE lv187_contract_notes SET removed_by = ?, removed_at = ?, remove_reason = ? WHERE id = ?').run(uid(actor), now(), reason, n.id);
  audit(cid, who(actor), 'contrato.observacao_retirada', 'contract', k.id, { nota: n.id, motivo: reason });
  return contractNotes(cid, actor, k.id);
}
// LGPD: anonimizar o cliente apaga o texto das observações dos contratos dele (fica o registro de que houve a nota)
anonymizeHooks.push((companyId, customerId) => {
  if (!hasTable('lv187_contract_notes') || !hasTable('contracts')) return;
  db.prepare('UPDATE lv187_contract_notes SET body = NULL WHERE company_id = ? AND contract_id IN (SELECT id FROM contracts WHERE company_id = ? AND customer_id = ?)').run(companyId, companyId, customerId);
});

// ================================================================ 6. forma de pagamento no encerramento da locação
export const PAY_METHODS = B.METHODS;
function closing(cid, actor, id) {
  const c = db.prepare(`SELECT c.id, c.reservation_id, c.status, c.net_cents, c.fin_entry_id, c.closed_at, r.code AS reservation_code, r.customer_name, f.status AS fin_status
    FROM rent_closings c JOIN reservation_requests r ON r.id = c.reservation_id LEFT JOIN fin_entries f ON f.id = c.fin_entry_id WHERE c.id = ? AND c.company_id = ?`).get(Number(id), cid);
  if (!c || !reservationVisible(cid, scopeOf(actor, cid), c.reservation_id)) throw notFound();
  return c;
}
const closingPays = (cid, id) => db.prepare(`SELECT p.id, p.method, p.amount_cents, p.note, p.created_at, u.name AS user_name FROM lv187_closing_payments p LEFT JOIN users u ON u.id = p.created_by
  WHERE p.closing_id = ? AND p.company_id = ? AND p.removed_at IS NULL ORDER BY p.id`).all(id, cid).map((p) => ({ ...p, method_label: PAY_METHODS[p.method] || p.method }));
export function closingPayment(cid, actor, closingId) {
  // 229 (P-228a): só PESSOA com a permissão de ver reservas — devolve cliente, valor líquido e as formas de pagamento do
  // fechamento. O Lion tem "reservas.ver" para cotar, mas não lê pagamento (a mesma regra de closingsWithPayment, frente 228).
  person(actor); requirePerm(actor, 'reservas.ver');
  const c = closing(cid, actor, closingId);
  const payments = closingPays(cid, c.id);
  return { closing_id: c.id, reservation_code: c.reservation_code, customer_name: c.customer_name, status: c.status, net_cents: c.net_cents, fin_entry_id: c.fin_entry_id, fin_status: c.fin_status,
    payments, informed_cents: payments.reduce((a, p) => a + p.amount_cents, 0), methods: PAY_METHODS, can_edit: can(actor, 'locacoes.fechar') && c.status === 'fechado' };
}
/**
 * Grava como o cliente disse que paga o encerramento. É só REGISTRO: não cria cobrança, não dá baixa e não muda a
 * conta a receber do fechamento (a baixa continua no Financeiro). b.payments: [{ method, amount, note }] — a lista
 * enviada substitui a anterior; a soma não pode passar do valor a receber do fechamento.
 */
export function setClosingPayment(cid, actor, closingId, b = {}) {
  person(actor); requirePerm(actor, 'locacoes.fechar', 'Só quem fecha locações registra a forma de pagamento do encerramento');
  const c = closing(cid, actor, closingId);
  if (c.status !== 'fechado') throw fail('SITUACAO_INVALIDA', 'Fechamento cancelado: não há o que registrar', 409);
  const list = (Array.isArray(b.payments) ? b.payments : []).slice(0, 10).map((p, i) => {
    if (!Object.hasOwn(PAY_METHODS, p.method)) throw fail('VALOR_INVALIDO', `Forma ${i + 1}: escolha a forma de pagamento`);
    const amount = cents(p.amount, `Forma ${i + 1}: valor`);
    if (!(amount > 0)) throw fail('VALOR_INVALIDO', `Forma ${i + 1}: informe o valor`);
    return { method: p.method, amount, note: txt(p.note, 200) };
  });
  const sum = list.reduce((a, p) => a + p.amount, 0);
  if (sum > Math.max(c.net_cents, 0)) throw fail('SOMA_MAIOR', `As formas somam R$ ${brl(sum)} e o encerramento tem R$ ${brl(Math.max(c.net_cents, 0))} a receber`);
  const t = now();
  db.transaction(() => {
    db.prepare('UPDATE lv187_closing_payments SET removed_by = ?, removed_at = ? WHERE closing_id = ? AND company_id = ? AND removed_at IS NULL').run(uid(actor), t, c.id, cid);
    const ins = db.prepare('INSERT INTO lv187_closing_payments (company_id, closing_id, method, amount_cents, note, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
    for (const p of list) ins.run(cid, c.id, p.method, p.amount, p.note, uid(actor), t);
  })();
  audit(cid, who(actor), 'locacao.fechamento_forma_pagamento', 'rent_closing', c.id, { formas: list.map((p) => p.method), total_cents: sum });
  return closingPayment(cid, actor, c.id);
}
/** Fechamentos recentes com a forma informada (para a aba). */
export function closingsWithPayment(cid, actor) {
  // 228 (P-227a): só PESSOA com a permissão de ver reservas — a lista traz cliente, valor líquido e forma de pagamento do
  // fechamento. O Lion tem "reservas.ver" para cotar, mas não lê esta lista (antes só a rota o barrava).
  person(actor); requirePerm(actor, 'reservas.ver');
  const scope = scopeOf(actor, cid);
  // 222 (P-221a): o escopo de unidade entra na consulta — antes o corte pegava os 200 fechamentos mais recentes da EMPRESA e só
  // depois tirava os de outra unidade (a pessoa restrita recebia menos do que existe dela, até zero)
  const rows = comTeto(`SELECT c.id, c.reservation_id, c.status, c.net_cents, c.closed_at, r.code AS reservation_code, r.customer_name FROM rent_closings c JOIN reservation_requests r ON r.id = c.reservation_id
    WHERE c.company_id = ?${reservationScopeSql(scope, 'r')} ORDER BY c.closed_at DESC`, [cid], 200);
  return levarTeto(rows, rows.filter((c) => reservationVisible(cid, scope, c.reservation_id))
    .map((c) => ({ ...c, payments: closingPays(cid, c.id).map((p) => `${p.method_label} R$ ${brl(p.amount_cents)}`).join(' + ') || null })));
}

// ================================================================ meta e rotas
export const EXTRA = { meta: [], routes: [] }; // os outros arquivos da frente 187 acrescentam aqui
export function meta(cid, actor) {
  const perms = ['frota.ver', 'frota.editar', 'crm.ver', 'crm.carteira', 'contratos.ver', 'contratos.emitir', 'reservas.ver', 'locacoes.fechar', 'locacoes.gerenciar', 'compras.solicitar', 'compras.gerenciar', 'compras.aprovar',
    'manutencao.ver', 'manutencao.editar', 'manutencao.aprovar', 'estoque.ver', 'faturamento.ver', 'financeiro.ver', 'precos.gerenciar', 'fornecedores.aprovar'];
  const out = { can: Object.fromEntries(perms.map((k) => [k, can(actor, k)])), admin: isAdmin(actor), fine_doc_kinds: FINE_DOC_KINDS, pay_methods: PAY_METHODS, today: today() };
  for (const fn of EXTRA.meta) Object.assign(out, fn(cid, actor));
  return out;
}

const multerUp = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1 } });
export function locavia187Router({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const status = (err) => err.status || (err.name === 'PermissionError' ? 403 : err.code === 'NAO_ENCONTRADO' ? 404 : 400);
  const reply = (res, err) => { if (status(err) >= 500) console.error('Frente 187:', err); res.status(status(err)).json({ error: err.message || 'Erro', code: err.code || null }); };
  const wrap = (fn) => (req, res) => { try { res.json(fn(req)); } catch (err) { reply(res, err); } };
  const send = (fn) => (req, res) => {
    try {
      const out = fn(req);
      const type = out.filename.endsWith('.pdf') ? 'application/pdf' : out.filename.endsWith('.csv') ? 'text/csv; charset=utf-8' : 'text/plain; charset=utf-8';
      res.setHeader('Content-Disposition', `attachment; filename="${out.filename}"`);
      res.type(type).send(out.content);
    } catch (err) { reply(res, err); }
  };
  const upload = (req, res, next) => multerUp.single('file')(req, res, (err) => (err ? res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'Arquivo acima de 10 MB' : 'Falha no envio do arquivo', code: 'UPLOAD' }) : next()));
  const A = (req) => [cid(req), actor(req)];
  const body = (req) => req.body || {};
  const H = { r, auth, wrap, send, upload, A, body, reply };

  r.get('/meta', auth, wrap((req) => meta(...A(req))));
  // 1. anexos da multa
  r.get('/multas/:id/anexos', auth, wrap((req) => fineFiles(...A(req), req.params.id)));
  r.post('/multas/:id/anexos', auth, upload, wrap((req) => addFineFile(...A(req), req.params.id, req.file, body(req))));
  r.get('/multas/:id/anexos/:fid', auth, (req, res) => {
    try {
      const x = readFineFile(...A(req), req.params.id, req.params.fid);
      res.set({ 'Content-Type': x.mime, 'Content-Disposition': `${req.query.view === '1' ? 'inline' : 'attachment'}; filename="${encodeURIComponent(x.name)}"`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox" }).send(x.buffer);
    } catch (err) { reply(res, err); }
  });
  r.post('/multas/:id/anexos/:fid/retirar', auth, wrap((req) => removeFineFile(...A(req), req.params.id, req.params.fid, body(req))));
  // 2. replicar taxa
  r.post('/taxas/:id/replicar', auth, wrap((req) => replicateTax(...A(req), req.params.id, body(req))));
  // 3. requisição em PDF
  r.get('/requisicoes/:id.pdf', auth, send((req) => requisitionPdf(...A(req), req.params.id)));
  // 4. vendedores
  r.get('/vendedores', auth, wrap((req) => sellers(...A(req), req.query || {})));
  r.put('/vendedores/:id', auth, wrap((req) => setSellerChannel(...A(req), req.params.id, body(req))));
  // 5. observação no contrato
  r.get('/contratos/:id/observacoes', auth, wrap((req) => contractNotes(...A(req), req.params.id)));
  r.post('/contratos/:id/observacoes', auth, wrap((req) => addContractNote(...A(req), req.params.id, body(req))));
  r.post('/contratos/:id/observacoes/:nid/retirar', auth, wrap((req) => removeContractNote(...A(req), req.params.id, req.params.nid, body(req))));
  // 6. forma de pagamento no encerramento
  r.get('/fechamentos', auth, wrap((req) => { const list = closingsWithPayment(...A(req)); return req.query.com_total === '1' ? comLista(list) : list; })); // 222 (P-221a): ?com_total=1 → { list, total, limite, cortada }
  r.get('/fechamentos/:id/pagamento', auth, wrap((req) => closingPayment(...A(req), req.params.id)));
  r.put('/fechamentos/:id/pagamento', auth, wrap((req) => setClosingPayment(...A(req), req.params.id, body(req))));
  for (const fn of EXTRA.routes) fn(H);
  return r;
}
