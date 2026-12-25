// ---------------------------------------------------------------------------
// Contabilidade › LOTE MENSAL ao escritório de contabilidade (frente SAL ACCOUNTING, migração 097).
//  Em vez de baixar arquivos soltos, a pessoa gera um LOTE por CNPJ e mês: um .zip com os lançamentos LANÇADOS
//  (CSV e Excel, layout genérico de docs/CONTABILIDADE.md), o plano de contas, o balancete e a DRE do mês, as
//  retenções das notas de serviços tomados (Fiscal, se houver) e um LEIA-ME com totais, situação do mês e o
//  SHA-256 de cada arquivo. O lote fica REGISTRADO (versão, quem gerou, totais, hash) e pode ser baixado de novo
//  igual; quem envia marca "enviado" (por onde, quando, observação). Gerar de novo o mesmo mês cria a versão
//  seguinte e marca a anterior "substituída"; se a anterior já tinha sido enviada, é preciso dizer o motivo.
//  Avisa (não bloqueia) quando o mês não está fechado, tem rascunhos, origens ainda não geradas ou divergências:
//  o lote sai marcado "PROVISÓRIO".
//  O nome do escritório (ex.: Agilize) é um ajuste da empresa. O LAYOUT ESPECÍFICO do sistema do escritório não é
//  inventado: depende do escritório confirmar (P-18). Nada é enviado pelo sistema — o envio é feito pela pessoa.
//  Permissões: ver/baixar com contabil.ver; gerar, marcar enviado e o nome do escritório com contabil.lancar ou
//  contabil.fechar. Só pessoas (HUMAN_ONLY): o Lion não vê nem gera.
// Documentação: docs/CONTABILIDADE.md › "Lote mensal ao escritório".
// ---------------------------------------------------------------------------
import express from 'express';
import crypto from 'node:crypto';
import { db } from './db.js';
import { preparada as pq } from './core/preparada.js'; // 227: consulta preparada uma vez
import { comTeto, levarTeto, comLista, tetoDe } from './core/lista-teto.js'; // 221 (P-219a): listas com teto informam o total
import { migration } from './core/migrate.js';
import { audit, companyOf } from './core/tenancy.js';
import { isoDate, fmtDoc, ValidationError } from './core/validate.js';
import { PermissionError, can } from './core/permissions.js';
import { writeXlsx } from './core/xlsx.js';
import { zipBuffer } from './zip.js';
import { exportData, planCsv, reportCsv, periodReadiness, toCsv, today } from './contabilidade.js';
import { retentionRows, rowsToCsv } from './fiscal-retencoes.js';

migration('097_contabil_lotes', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS acc_export_batches (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    entity_id INTEGER NOT NULL,                 -- CNPJ do grupo (legal_entities)
    period TEXT NOT NULL,                       -- AAAA-MM
    version INTEGER NOT NULL,                   -- 1, 2, 3... por CNPJ e mês
    status TEXT NOT NULL DEFAULT 'gerado',      -- gerado | enviado | substituido
    provisional INTEGER NOT NULL DEFAULT 0,     -- mês aberto, rascunhos, origens não geradas ou divergências
    office TEXT,                                -- escritório de contabilidade (ex.: Agilize)
    readiness_json TEXT NOT NULL,               -- situação do mês na hora (rascunhos, pendências, fechado)
    files_json TEXT NOT NULL,                   -- [{name, sha256, bytes, rows}]
    content_sha256 TEXT NOT NULL,               -- SHA-256 dos lançamentos (compara versões)
    zip_sha256 TEXT NOT NULL,
    zip BLOB NOT NULL,
    entries INTEGER NOT NULL, lines INTEGER NOT NULL, debit_cents INTEGER NOT NULL, credit_cents INTEGER NOT NULL,
    reason TEXT,                                -- motivo da nova versão (quando a anterior já tinha sido enviada)
    created_by INTEGER NOT NULL, created_at INTEGER NOT NULL,
    sent_at INTEGER, sent_by INTEGER, sent_date TEXT, sent_via TEXT, sent_note TEXT,
    replaced_by_id INTEGER, replaced_at INTEGER,
    UNIQUE (company_id, entity_id, period, version)
  );
  CREATE INDEX IF NOT EXISTS idx_acc_batches ON acc_export_batches(company_id, entity_id, period);`);
});

export const BATCH_STATUS = { gerado: 'Gerado (ainda não enviado)', enviado: 'Enviado ao escritório', substituido: 'Substituído por versão nova' };
export const SEND_CHANNELS = { email: 'E-mail', portal: 'Portal/app do escritório', whatsapp: 'WhatsApp', drive: 'Pasta compartilhada (Drive/Dropbox)', pessoalmente: 'Entregue pessoalmente', outro: 'Outro' };
// 220 (P-218b): o texto aparece em Contabilidade › Fechamento e no LEIA-ME do lote — sem citar arquivo que a pessoa não tem
const P18 = 'Layout genérico. O layout específico do sistema do escritório depende de confirmação com o contador.';

const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new ValidationError(code, msg), { status });
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const truthy = (v) => v === true || v === 1 || v === '1' || v === 'true' || v === 'on' || v === 'sim';
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const dec = (c) => (Number(c || 0) / 100).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.'); // 211 (P-208n): ponto de milhar
const brMonth = (p) => String(p).split('-').reverse().join('/');
const monthEnd = (p) => { const [y, m] = p.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
const fmtWhen = (unix) => new Date(unix * 1000).toLocaleString('pt-BR', { timeZone: 'America/Cuiaba' });

function human(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Somente funcionários acessam a Contabilidade. O Lion não vê nem gera lotes.');
  return actor.user;
}
function viewer(actor) {
  const u = human(actor);
  if (!['contabil.ver', 'contabil.lancar', 'contabil.fechar'].some((p) => can(actor, p))) throw new PermissionError('Sem permissão: ver a Contabilidade');
  return u;
}
function sender(actor) {
  const u = human(actor);
  if (!['contabil.lancar', 'contabil.fechar'].some((p) => can(actor, p))) throw new PermissionError('Sem permissão: gerar e registrar o lote ao escritório (precisa de "Contabilidade: lançar" ou "Contabilidade: fechar")');
  return u;
}
const who = (u) => ({ type: 'user', id: u.id });
function entityRow(cid, id) {
  const e = id === '' || id == null ? db.prepare('SELECT * FROM legal_entities WHERE company_id = ? AND is_default = 1').get(cid) : db.prepare('SELECT * FROM legal_entities WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!e) throw fail('EMPRESA_INVALIDA', 'Empresa do grupo (CNPJ) não encontrada');
  return e;
}
const entityName = (e) => (e ? `${e.fantasia || e.razao} · ${fmtDoc(e.cnpj)}` : '');
function periodArg(v) {
  const p = String(v || '').trim();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(p)) throw fail('PERIODO_INVALIDO', 'Mês: informe AAAA-MM');
  if (p > today().slice(0, 7)) throw fail('PERIODO_FUTURO', 'Não dá para gerar lote de mês futuro');
  return p;
}

// ========================================================================== ESCRITÓRIO (ajuste)
export function officeOf(cid) { return db.prepare("SELECT value FROM acc_settings WHERE company_id = ? AND key = 'escritorio_contabil'").pluck().get(cid) || null; }
export function saveOffice(cid, actor, b = {}) {
  const u = sender(actor);
  const name = txt(b.office, 120);
  db.prepare(`INSERT INTO acc_settings (company_id, key, value, updated_by, updated_at) VALUES (?, 'escritorio_contabil', ?, ?, ?)
    ON CONFLICT(company_id, key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`).run(cid, name, u.id, now());
  audit(cid, who(u), 'contabil.escritorio_ajustado', 'acc_settings', null, { escritorio: name });
  return { office: name };
}

// ========================================================================== CONFERÊNCIA DO MÊS
function warningsOf(r) {
  const w = [];
  if (!r.fechado) w.push('O mês ainda não está fechado para este CNPJ (o lote sai PROVISÓRIO)');
  if (r.rascunhos) w.push(`${r.rascunhos} rascunho(s) no mês ainda não lançado(s) — não entram no lote`);
  if (r.nao_gerados) w.push(`${r.nao_gerados} origem(ns) do Financeiro/caixa/faturas ainda não gerada(s) em rascunho (aba ⚙️ Gerar do Financeiro)`);
  if (r.pendentes) w.push(`${r.pendentes} origem(ns) pendente(s) por falta de conta no de-para`);
  if (r.divergencias) w.push(`${r.divergencias} divergência(s) entre a Contabilidade e a origem (estornar ou descartar)`);
  if (!r.lancados) w.push('Nenhum lançamento lançado no mês');
  return w;
}
/** Situação do mês antes de gerar: avisos, últimas versões e o escritório. */
export function checkBatch(cid, actor, b = {}) {
  viewer(actor);
  const e = entityRow(cid, b.entity_id);
  const period = periodArg(b.period);
  const readiness = periodReadiness(cid, `${period}-01`, monthEnd(period), e.id);
  const warnings = warningsOf(readiness);
  return { entity: { id: e.id, name: entityName(e) }, period, readiness, warnings, provisional: warnings.length > 0, office: officeOf(cid),
    batches: listBatches(cid, actor, { entity_id: e.id, period }), note: P18 };
}

// ========================================================================== GERAR
function buildFiles(cid, actor, e, period) {
  const from = `${period}-01`; const to = monthEnd(period);
  const csvData = exportData(cid, from, to, e.id, false);
  const xlsData = exportData(cid, from, to, e.id, true);
  const files = [
    { name: 'lancamentos.csv', data: Buffer.from(toCsv(csvData.data), 'utf8'), rows: csvData.rows.length },
    { name: 'lancamentos.xlsx', data: writeXlsx(xlsData.data, 'Lancamentos'), rows: csvData.rows.length },
    { name: 'plano_de_contas.csv', data: Buffer.from(planCsv(cid, actor), 'utf8') },
    { name: 'balancete.csv', data: Buffer.from(reportCsv(cid, actor, 'balancete', { from, to, entity_id: e.id }), 'utf8') },
    { name: 'dre.csv', data: Buffer.from(reportCsv(cid, actor, 'dre', { from, to, entity_id: e.id }), 'utf8') },
  ];
  const ret = retentionRows(cid, { entity_id: e.id, period });
  if (ret.length > 1) files.push({ name: 'retencoes_servicos_tomados.csv', data: Buffer.from(rowsToCsv(ret), 'utf8'), rows: ret.length - 1 });
  const entries = new Set(csvData.rows.map((r) => r.number)).size;
  const debit = csvData.rows.reduce((s, r) => s + r.debit_cents, 0);
  const credit = csvData.rows.reduce((s, r) => s + r.credit_cents, 0);
  return { files, entries, lines: csvData.rows.length, debit, credit, contentSha: sha(files[0].data) };
}
function readme({ e, period, version, office, u, readiness, warnings, files, entries, lines, debit, credit, reason }) {
  return [
    `LOTE CONTÁBIL MENSAL — ${e.razao} (CNPJ ${fmtDoc(e.cnpj)})`,
    `Competência: ${brMonth(period)} · versão ${version}${warnings.length ? ' · PROVISÓRIO' : ''}`,
    office ? `Para: ${office}` : 'Para: escritório de contabilidade (nome não informado nos ajustes)',
    `Gerado em ${fmtWhen(now())} por ${u.name || u.username || `usuário ${u.id}`}`,
    reason ? `Motivo da nova versão: ${reason}` : null,
    '',
    'TOTAIS (só lançamentos LANÇADOS)',
    `Lançamentos: ${entries} · partidas: ${lines} · débitos: R$ ${dec(debit)} · créditos: R$ ${dec(credit)}${debit === credit ? ' (fecham)' : ' (NÃO FECHAM — conferir)'}`,
    `Mês fechado no sistema: ${readiness.fechado ? 'sim' : 'NÃO'} · rascunhos fora do lote: ${readiness.rascunhos}`,
    '',
    warnings.length ? 'AVISOS' : 'Sem avisos.',
    ...warnings.map((w) => `- ${w}`),
    '',
    'ARQUIVOS (SHA-256)',
    ...files.map((f) => `- ${f.name}: ${f.sha256}${f.rows != null ? ` (${f.rows} linha(s))` : ''}`),
    '',
    'lancamentos.csv: data;lancamento;cnpj;empresa;conta_codigo;conta_nome;conta_referencial;debito;credito;historico;documento;origem;estorno_de',
    'CSV com ";", vírgula decimal, UTF-8 com BOM. conta_referencial = código da conta no plano do escritório (de-para).',
    P18,
    'Contabilidade GERENCIAL: não substitui a escrituração do escritório; o sistema não transmite nada (SPED/ECD/ECF).',
  ].filter((x) => x != null).join('\r\n');
}
/**
 * Gera o lote do CNPJ e mês. Se os lançamentos não mudaram desde a última versão válida (mesmo SHA-256 e mesma
 * situação), devolve a mesma versão (unchanged) — a menos que b.forcar. Versão nova substitui a anterior; se a
 * anterior já foi enviada, exige o motivo.
 */
export function generateBatch(cid, actor, b = {}) {
  const u = sender(actor);
  const e = entityRow(cid, b.entity_id);
  const period = periodArg(b.period);
  const readiness = periodReadiness(cid, `${period}-01`, monthEnd(period), e.id);
  const warnings = warningsOf(readiness);
  const built = buildFiles(cid, actor, e, period);
  const last = db.prepare("SELECT * FROM acc_export_batches WHERE company_id = ? AND entity_id = ? AND period = ? AND status <> 'substituido' ORDER BY version DESC LIMIT 1").get(cid, e.id, period);
  if (last && last.content_sha256 === built.contentSha && last.provisional === (warnings.length ? 1 : 0) && !truthy(b.forcar)) {
    return { unchanged: true, batch: shape(last), warnings };
  }
  let reason = txt(b.motivo, 300);
  if (last?.status === 'enviado' && (!reason || reason.length < 5)) throw fail('MOTIVO_NOVA_VERSAO', `A versão ${last.version} já foi enviada ao escritório em ${last.sent_date ? last.sent_date.split('-').reverse().join('/') : fmtWhen(last.sent_at)}: explique por que vai gerar outra (ex.: lançamento corrigido depois do envio)`);
  if (!last || last.status !== 'enviado') reason = reason || null;
  const version = (db.prepare('SELECT MAX(version) FROM acc_export_batches WHERE company_id = ? AND entity_id = ? AND period = ?').pluck().get(cid, e.id, period) || 0) + 1;
  const office = officeOf(cid);
  const files = built.files.map((f) => ({ ...f, sha256: sha(f.data), bytes: f.data.length }));
  const leia = readme({ e, period, version, office, u, readiness, warnings, files, entries: built.entries, lines: built.lines, debit: built.debit, credit: built.credit, reason });
  const all = [...files, { name: 'LEIA-ME.txt', data: Buffer.from(`\ufeff${leia}`, 'utf8') }];
  const zip = zipBuffer(all.map((f) => ({ name: f.name, data: f.data })));
  const t = now();
  let id;
  db.transaction(() => {
    id = Number(db.prepare(`INSERT INTO acc_export_batches (company_id, entity_id, period, version, status, provisional, office, readiness_json, files_json, content_sha256, zip_sha256, zip, entries, lines, debit_cents, credit_cents, reason, created_by, created_at)
      VALUES (?, ?, ?, ?, 'gerado', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(cid, e.id, period, version, warnings.length ? 1 : 0, office, JSON.stringify({ ...readiness, avisos: warnings }),
      JSON.stringify(files.map(({ name, sha256, bytes, rows }) => ({ name, sha256, bytes, rows: rows ?? null }))), built.contentSha, sha(zip), zip, built.entries, built.lines, built.debit, built.credit, reason, u.id, t).lastInsertRowid);
    if (last) db.prepare("UPDATE acc_export_batches SET status = 'substituido', replaced_by_id = ?, replaced_at = ? WHERE id = ?").run(id, t, last.id);
    audit(cid, who(u), 'contabil.lote_gerado', 'acc_export_batch', id, { entity_id: e.id, periodo: period, versao: version, provisorio: !!warnings.length, partidas: built.lines, substitui: last?.id || null, motivo: reason });
  })();
  return { unchanged: false, batch: shape(db.prepare('SELECT * FROM acc_export_batches WHERE id = ?').get(id)), warnings };
}

// ========================================================================== CONSULTAR, BAIXAR, MARCAR ENVIADO
function shape(x) {
  const e = pq('SELECT razao, fantasia, cnpj FROM legal_entities WHERE id = ?').get(x.entity_id); // 227: preparadas uma vez (eram três por lote da lista)
  const name = (id) => (id ? pq('SELECT name FROM users WHERE id = ?', true).get(id) : null);
  const { zip, ...rest } = x;
  return { ...rest, entity_name: entityName(e), status_label: BATCH_STATUS[x.status], provisional: !!x.provisional, files: JSON.parse(x.files_json), readiness: JSON.parse(x.readiness_json),
    created_by_name: name(x.created_by), sent_by_name: name(x.sent_by), sent_via_label: SEND_CHANNELS[x.sent_via] || null, files_json: undefined, readiness_json: undefined };
}
function batchRow(cid, id) {
  const x = db.prepare('SELECT * FROM acc_export_batches WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!x) throw fail('LOTE_NAO_ENCONTRADO', 'Lote não encontrado', 404);
  return x;
}
/**
 * 227 (P-225b): a lista NÃO LÊ O ARQUIVO de cada lote. Ela fazia `SELECT *`, que traz o zip (4 a 7 MB por lote) só para
 * jogá-lo fora em shape(): 200 lotes = mais de 1 GB lido do banco para montar uma lista de 300 KB (7,6 s). Tirar o zip do
 * SELECT não basta: a linha é guardada em sequência, e para chegar às colunas que vêm DEPOIS do zip o banco percorre o
 * arquivo inteiro (0,46 s). Por isso a lista lê da tabela só as colunas de antes do zip e busca as de depois num índice
 * (idx227_acc_batches_resto, src/core/indices-227.js). Os campos saem na ordem da tabela, como antes — a resposta é a
 * mesma, byte a byte. Sem o índice (ou com coluna nova que ele não tem), lê tudo da tabela: mais lento, mesmo resultado.
 * O arquivo só é lido por quem o baixa (batchFile).
 */
// O nome fica escrito aqui (e não importado de indices-227.js) de propósito: importar aquele arquivo daqui registraria a
// migração do índice ANTES da migração que cria esta tabela, e numa instalação nova o índice nunca seria criado.
const IDX_LOTES_RESTO = 'idx227_acc_batches_resto';
function colunasDoLote() {
  const todas = pq("SELECT name FROM pragma_table_info('acc_export_batches')", true).all();
  const iz = todas.indexOf('zip');
  const noIndice = new Set(pq(`SELECT name FROM pragma_index_info('${IDX_LOTES_RESTO}')`, true).all()); // vazio quando o índice não existe
  const depois = todas.slice(iz + 1);
  const q = (l) => l.map((c) => `"${c}"`).join(', ');
  return { semZip: q(todas.filter((c) => c !== 'zip')), antes: q(todas.slice(0, iz)), depois: q(depois), peloIndice: iz > 0 && depois.length > 0 && noIndice.has('id') && depois.every((c) => noIndice.has(c)) };
}
export function listBatches(cid, actor, { entity_id = '', period = '', year = '' } = {}) {
  viewer(actor);
  const where = ['company_id = ?']; const args = [cid];
  if (entity_id) { where.push('entity_id = ?'); args.push(Number(entity_id)); }
  if (/^\d{4}-\d{2}$/.test(period)) { where.push('period = ?'); args.push(period); }
  if (/^\d{4}$/.test(year)) { where.push('substr(period, 1, 4) = ?'); args.push(year); }
  const C = colunasDoLote();
  const brutas = comTeto(`SELECT ${C.peloIndice ? C.antes : C.semZip} FROM acc_export_batches WHERE ${where.join(' AND ')} ORDER BY period DESC, version DESC`, args, 200);
  if (!C.peloIndice) return levarTeto(brutas, brutas.map(shape));
  const resto = new Map(pq(`SELECT "id", ${C.depois} FROM acc_export_batches INDEXED BY ${IDX_LOTES_RESTO} WHERE id IN (SELECT value FROM json_each(?))`).all(JSON.stringify(brutas.map((x) => x.id))).map((x) => [x.id, x]));
  return levarTeto(brutas, brutas.map((x) => shape({ ...x, ...resto.get(x.id) })));
}
export function batchFile(cid, actor, id) {
  const u = viewer(actor);
  const x = batchRow(cid, id);
  const e = db.prepare('SELECT cnpj FROM legal_entities WHERE id = ?').get(x.entity_id);
  audit(cid, who(u), 'contabil.lote_baixado', 'acc_export_batch', x.id, { versao: x.version, periodo: x.period });
  return { name: `lote_contabil_${e?.cnpj || x.entity_id}_${x.period}_v${x.version}.zip`, body: x.zip, sha256: x.zip_sha256 };
}
/** Registra o envio ao escritório (feito fora do sistema pela pessoa). */
export function markSent(cid, actor, id, b = {}) {
  const u = sender(actor);
  const x = batchRow(cid, id);
  if (x.status === 'substituido') throw fail('LOTE_SUBSTITUIDO', `A versão ${x.version} foi substituída: envie a versão mais nova`);
  if (x.status === 'enviado') throw fail('JA_ENVIADO', 'Este lote já está marcado como enviado');
  if (!SEND_CHANNELS[b.via]) throw fail('SEM_CANAL', 'Por onde foi enviado? (e-mail, portal do escritório, WhatsApp...)');
  const date = isoDate(b.date) || today();
  if (date > today()) throw fail('DATA_FUTURA', 'A data do envio não pode ser no futuro');
  db.prepare("UPDATE acc_export_batches SET status = 'enviado', sent_at = ?, sent_by = ?, sent_date = ?, sent_via = ?, sent_note = ? WHERE id = ?").run(now(), u.id, date, b.via, txt(b.note, 300), x.id);
  audit(cid, who(u), 'contabil.lote_enviado', 'acc_export_batch', x.id, { versao: x.version, periodo: x.period, via: b.via, data: date });
  return shape(batchRow(cid, x.id));
}
export function meta(cid, actor) {
  viewer(actor);
  return { status: BATCH_STATUS, channels: SEND_CHANNELS, office: officeOf(cid), can_send: ['contabil.lancar', 'contabil.fechar'].some((p) => can(actor, p)), note: P18, today: today() };
}

export function lotesRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Contabilidade (lotes):', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const b = (req) => req.body || {};
  const qs = (req) => Object.fromEntries(Object.entries(req.query || {}).map(([k, v]) => [k, String(v ?? '')]));
  r.get('/meta', auth, wrap((req) => meta(cid(req), actor(req))));
  r.put('/escritorio', auth, wrap((req) => saveOffice(cid(req), actor(req), b(req))));
  r.get('/conferir', auth, wrap((req) => checkBatch(cid(req), actor(req), qs(req))));
  r.get('/', auth, wrap((req) => comLista(listBatches(cid(req), actor(req), qs(req)))));
  r.post('/', auth, wrap((req) => generateBatch(cid(req), actor(req), b(req))));
  r.post('/:id/enviado', auth, wrap((req) => markSent(cid(req), actor(req), req.params.id, b(req))));
  r.get('/:id/arquivo.zip', auth, (req, res) => {
    try {
      const f = batchFile(cid(req), actor(req), req.params.id);
      res.set({ 'Content-Type': 'application/zip', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'X-Content-SHA256': f.sha256, 'Content-Disposition': `attachment; filename="${encodeURIComponent(f.name)}"` });
      res.send(f.body);
    } catch (err) { res.status(err.status || 400).json({ error: err.message, code: err.code || null }); }
  });
  return r;
}
