// ---------------------------------------------------------------------------
// Frente 187 (bloco D) — documentos e relatórios:
// 12. Modelos EDITÁVEIS de carta e de e-mail para multas (manual 08): a empresa escreve o texto com campos
//     ({{placa}}, {{cliente}}…) e gera a carta em PDF ou o texto pronto para copiar. NADA é enviado por aqui (o envio
//     de e-mail depende do servidor de e-mail da empresa). O texto padrão é só um ponto de partida neutro: não cita lei
//     nem promete prazo — quem define o conteúdo é a empresa.
// 13. Relatório comparativo por cliente (dois períodos lado a lado) e relatório de medições (manual 10), sobre as
//     faturas e medições que já existem no Faturamento. Só leitura; CSV sem fórmula e PDF.
// ---------------------------------------------------------------------------
import { db } from './db.js';
import { migration } from './core/migrate.js';
import { audit } from './core/tenancy.js';
import { requirePerm, can, PermissionError } from './core/permissions.js';
import { scopeOf, vehicleInScope, notFound, unitClause } from './core/escopo.js';
import { localDate } from './core/horas-uteis.js';
import { comTeto, levarTeto, tetoDe } from './core/lista-teto.js'; // 222 (P-221a): o relatório de medições informa o corte
import { buildPdf } from './ged/pdf.js';
import { marcaPdf } from './core/marca.js';
import { nomeDaEmpresa } from './core/email-empresa-203.js'; // 204: {{empresa}} com o nome que o cliente conhece
import { INVOICE_UNIT_SQL } from './faturamento.js';
import { draftsParaMedicoes } from './faturamento-completo.js';
import { carteiraDe, sqlCarteiraPorDoc } from './crm/carteira-197.js'; // 197: comparativo de clientes sem os de outra carteira
import { EXTRA, now, fail, txt, person, uid, who, isAdmin, dateReq, brl, br, today, csvFile, pdfFile, truthy } from './locavia-187.js';

migration('187_d_modelos_multa', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS lv187_fine_templates (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL,
    kind TEXT NOT NULL,                          -- carta | email
    name TEXT NOT NULL, subject TEXT, body TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_by INTEGER, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_lv187_fine_tpl ON lv187_fine_templates(company_id, kind, active);`);
});

// ================================================================ 12. modelos de carta e e-mail de multa
export const TEMPLATE_KINDS = { carta: 'Carta (PDF para imprimir)', email: 'E-mail (texto para copiar)' };
export const FINE_FIELDS = {
  empresa: 'Nome da sua empresa', hoje: 'Data de hoje', cliente: 'Nome do cliente', documento: 'CPF/CNPJ do cliente', condutor: 'Nome do condutor informado',
  placa: 'Placa', veiculo: 'Marca e modelo do carro', ait: 'Número do auto (AIT)', orgao: 'Órgão autuador', data_infracao: 'Data da infração', hora_infracao: 'Hora da infração',
  local: 'Local da infração', descricao: 'Descrição da infração', codigo: 'Código da infração', pontos: 'Pontos', valor: 'Valor da multa',
  data_notificacao: 'Data da notificação', prazo_indicacao: 'Prazo para indicar o condutor', vencimento: 'Vencimento do boleto',
};
/** Ponto de partida quando a empresa ainda não gravou nenhum modelo. Texto neutro, editável; não é parecer jurídico. */
export const DEFAULT_TEMPLATES = [
  { kind: 'carta', name: 'Comunicação de multa ao cliente', subject: 'Comunicação de multa de trânsito — veículo {{placa}}',
    body: 'Prezado(a) {{cliente}},\n\nRecebemos uma notificação de multa de trânsito referente ao veículo {{veiculo}}, placa {{placa}}, no período em que ele estava sob a sua responsabilidade.\n\nAuto de infração: {{ait}}\nÓrgão autuador: {{orgao}}\nData e hora: {{data_infracao}} {{hora_infracao}}\nLocal: {{local}}\nInfração: {{descricao}}\nValor: {{valor}}\n\nPedimos que nos informe os dados do condutor até {{prazo_indicacao}}.\n\nFicamos à disposição para qualquer esclarecimento.\n\n{{empresa}}\n{{hoje}}' },
  { kind: 'email', name: 'Aviso de multa por e-mail', subject: 'Multa de trânsito — veículo {{placa}}',
    body: 'Olá, {{cliente}}.\n\nRecebemos uma notificação de multa do veículo placa {{placa}} ({{veiculo}}), de {{data_infracao}}, em {{local}}.\nInfração: {{descricao}} — valor {{valor}}.\n\nPor favor, responda com os dados do condutor até {{prazo_indicacao}}.\n\nObrigado,\n{{empresa}}' },
];
const tplEditor = (a) => { person(a); if (!isAdmin(a) && !can(a, 'frota.editar')) throw new PermissionError('Sem permissão: alterar os modelos de carta de multa (precisa editar a frota)'); };
const tplView = (r) => ({ id: r.id, kind: r.kind, kind_label: TEMPLATE_KINDS[r.kind], name: r.name, subject: r.subject, body: r.body, active: !!r.active, updated_at: r.updated_at });
function checkFields(text) {
  const bad = [...new Set([...String(text || '').matchAll(/\{\{\s*([^{}]*?)\s*\}\}/g)].map((m) => m[1]).filter((k) => !FINE_FIELDS[k]))];
  if (bad.length) throw fail('CAMPO_DESCONHECIDO', `Campo que não existe no modelo: ${bad.map((k) => `{{${k}}}`).join(', ')}. Use só os campos da lista.`);
}
function tplBody(b, cur = {}) {
  const kind = b.kind === undefined ? cur.kind : b.kind;
  if (!TEMPLATE_KINDS[kind]) throw fail('TIPO_INVALIDO', 'Escolha se o modelo é carta ou e-mail');
  const name = b.name === undefined ? cur.name : txt(b.name, 120); if (!name) throw fail('SEM_NOME', 'Dê um nome ao modelo');
  const subject = b.subject === undefined ? cur.subject : txt(b.subject, 200);
  const body = b.body === undefined ? cur.body : String(b.body ?? '').replace(/\r\n/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, 6000);
  if (!body || body.length < 20) throw fail('SEM_TEXTO', 'Escreva o texto do modelo (pelo menos 20 letras)');
  checkFields(subject); checkFields(body);
  return { kind, name, subject: subject || null, body, active: b.active === undefined ? (cur.active ?? 1) : (truthy(b.active) ? 1 : 0) };
}
export function fineTemplates(cid, actor) {
  person(actor); requirePerm(actor, 'frota.ver');
  const list = db.prepare('SELECT * FROM lv187_fine_templates WHERE company_id = ? ORDER BY active DESC, kind, name').all(cid).map(tplView);
  return { list, defaults: list.length ? [] : DEFAULT_TEMPLATES.map((t, i) => ({ ...t, id: `padrao-${i}`, kind_label: TEMPLATE_KINDS[t.kind], active: true, standard: true })),
    fields: FINE_FIELDS, kinds: TEMPLATE_KINDS, can_edit: isAdmin(actor) || can(actor, 'frota.editar') };
}
export function saveFineTemplate(cid, actor, id, b = {}) {
  tplEditor(actor);
  const t = now();
  if (!id) {
    const v = tplBody(b);
    if (db.prepare('SELECT COUNT(*) FROM lv187_fine_templates WHERE company_id = ?').pluck().get(cid) >= 60) throw fail('MUITOS', 'Limite de 60 modelos: desative ou reaproveite um existente');
    const nid = Number(db.prepare('INSERT INTO lv187_fine_templates (company_id, kind, name, subject, body, active, created_by, created_at, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(cid, v.kind, v.name, v.subject, v.body, v.active, uid(actor), t, uid(actor), t).lastInsertRowid);
    audit(cid, who(actor), 'frota.multa_modelo_criado', 'lv187_fine_template', nid, { nome: v.name, tipo: v.kind });
    return fineTemplates(cid, actor);
  }
  const cur = db.prepare('SELECT * FROM lv187_fine_templates WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!cur) throw notFound();
  const v = tplBody(b, cur);
  db.prepare('UPDATE lv187_fine_templates SET kind = ?, name = ?, subject = ?, body = ?, active = ?, updated_by = ?, updated_at = ? WHERE id = ?').run(v.kind, v.name, v.subject, v.body, v.active, uid(actor), t, cur.id);
  audit(cid, who(actor), 'frota.multa_modelo_alterado', 'lv187_fine_template', cur.id, { nome: v.name, ativo: !!v.active });
  return fineTemplates(cid, actor);
}
function fineFull(cid, actor, id) {
  const f = db.prepare('SELECT * FROM fleet_fines WHERE id = ? AND company_id = ?').get(Number(id), cid);
  const scope = scopeOf(actor, cid);
  if (!f || (scope && !vehicleInScope(cid, scope, f.vehicle_id))) throw notFound();
  return f;
}
/** 204: a multa, para quem pode vê-la (ver a frota + unidade do carro). Usada pela lista de envios da ficha. */
export function fineVisible(cid, actor, id) { person(actor); requirePerm(actor, 'frota.ver'); return fineFull(cid, actor, id); }
function templateOf(cid, ref) {
  const m = /^padrao-(\d)$/.exec(String(ref));
  if (m) {
    if (db.prepare('SELECT 1 FROM lv187_fine_templates WHERE company_id = ?').get(cid)) throw notFound(); // com modelo próprio, o padrão sai de cena
    const t = DEFAULT_TEMPLATES[Number(m[1])]; if (!t) throw notFound();
    return t;
  }
  const t = db.prepare('SELECT * FROM lv187_fine_templates WHERE id = ? AND company_id = ?').get(Number(ref), cid);
  if (!t) throw notFound();
  if (!t.active) throw fail('MODELO_INATIVO', 'Este modelo está desativado', 409);
  return t;
}
const fill = (text, v) => String(text || '').replace(/\{\{\s*([^{}]*?)\s*\}\}/g, (_, k) => (v[k] == null || v[k] === '' ? '—' : String(v[k])));
/** Gera o texto (e, na carta, o PDF) de uma multa a partir de um modelo. Não envia nada. */
export function fineLetter(cid, actor, fineId, templateRef, { pdf = false } = {}) {
  person(actor); requirePerm(actor, 'frota.ver');
  const f = fineFull(cid, actor, fineId);
  const t = templateOf(cid, templateRef);
  const car = f.vehicle_id ? db.prepare('SELECT brand, model FROM fleet_vehicles WHERE id = ? AND company_id = ?').get(f.vehicle_id, cid) : null;
  const v = {
    empresa: nomeDaEmpresa(cid), hoje: br(today()), cliente: f.customer_name, documento: f.doc, condutor: f.driver_name,
    placa: f.plate, veiculo: car ? [car.brand, car.model].filter(Boolean).join(' ') : null, ait: f.ait, orgao: f.organ, data_infracao: br(f.infraction_date), hora_infracao: f.infraction_time,
    local: f.place, descricao: f.description, codigo: f.code, pontos: f.points, valor: f.amount_cents == null ? null : `R$ ${brl(f.amount_cents)}`,
    data_notificacao: br(f.notified_at), prazo_indicacao: br(f.indication_due), vencimento: br(f.payment_due),
  };
  const subject = fill(t.subject, v); const body = fill(t.body, v);
  audit(cid, who(actor), 'frota.multa_carta_gerada', 'fleet_fine', f.id, { modelo: t.name, tipo: t.kind, pdf: !!pdf });
  if (!pdf) return { kind: t.kind, name: t.name, subject, body, missing: Object.keys(FINE_FIELDS).filter((k) => new RegExp(`\\{\\{\\s*${k}\\s*\\}\\}`).test(`${t.subject || ''} ${t.body}`) && (v[k] == null || v[k] === '')).map((k) => FINE_FIELDS[k]),
    note: 'Texto gerado. Para mandar daqui, use o botão "Enviar por e-mail" (a carta vai em PDF anexo); ou copie o texto para o seu e-mail, ou imprima a carta.' };
  const blocks = [{ kind: 'title', text: subject || t.name }];
  for (const par of body.split(/\n{2,}/)) for (const line of par.split('\n')) blocks.push({ kind: 'p', align: 'left', text: line || ' ' });
  return { filename: `multa-${String(f.plate).toLowerCase()}-${f.id}.pdf`, content: buildPdf(blocks, { footer: `Multa ${f.ait || f.id} · ${f.plate}`, ...marcaPdf(cid) }) };
}

// ================================================================ 13. comparativo por cliente e relatório de medições
const finViewer = (a) => { person(a); requirePerm(a, 'faturamento.ver', 'Sem permissão: ver o faturamento'); };
const digits = (v) => String(v ?? '').replace(/\D/g, '');
function period(from, to, label) {
  const a = dateReq(from, `${label}: data inicial`); const b = dateReq(to, `${label}: data final`);
  if (b < a) throw fail('PERIODO_INVALIDO', `${label}: a data final é anterior à inicial`);
  if ((Date.parse(b) - Date.parse(a)) / 86400000 > 1100) throw fail('PERIODO_INVALIDO', `${label}: período de no máximo 3 anos`);
  return [a, b];
}
/**
 * Faturas emitidas (não canceladas) por cliente, em dois períodos lado a lado, com a diferença. Respeita a unidade de
 * quem consulta (a mesma regra da lista de faturas). f: { from, to, from2, to2, doc }.
 */
export function customerComparative(cid, actor, f = {}) {
  finViewer(actor);
  const [a1, b1] = period(f.from, f.to, 'Período 1'); const [a2, b2] = period(f.from2, f.to2, 'Período 2');
  const uc = unitClause(scopeOf(actor, cid), INVOICE_UNIT_SQL('i'));
  const doc = digits(f.doc);
  const run = (a, b) => db.prepare(`SELECT i.customer_doc AS doc, MAX(i.customer_name) AS name, COUNT(*) AS n, SUM(i.total_cents) AS total, SUM(CASE WHEN i.status = 'paga' THEN i.total_cents ELSE 0 END) AS paid
    FROM invoices i WHERE i.company_id = ? AND i.status <> 'cancelada' AND i.issue_date BETWEEN ? AND ?${uc.sql}${doc ? ' AND i.customer_doc = ?' : ''} GROUP BY i.customer_doc`.replace(' GROUP BY', `${sqlCarteiraPorDoc(carteiraDe(cid, actor), cid, 'i.customer_doc')} GROUP BY`)).all(cid, a, b, ...uc.args, ...(doc ? [doc] : []));
  const map = new Map();
  for (const r of run(a1, b1)) map.set(r.doc, { doc: r.doc, name: r.name, n1: r.n, total1_cents: r.total, paid1_cents: r.paid, n2: 0, total2_cents: 0, paid2_cents: 0 });
  for (const r of run(a2, b2)) { const x = map.get(r.doc) || { doc: r.doc, name: r.name, n1: 0, total1_cents: 0, paid1_cents: 0 }; map.set(r.doc, { ...x, n2: r.n, total2_cents: r.total, paid2_cents: r.paid }); }
  const rows = [...map.values()].map((x) => ({ ...x, diff_cents: x.total2_cents - x.total1_cents, diff_pct: x.total1_cents ? Math.round(((x.total2_cents - x.total1_cents) / x.total1_cents) * 1000) / 10 : null }))
    .sort((x, y) => (y.total1_cents + y.total2_cents) - (x.total1_cents + x.total2_cents));
  const sum = (k) => rows.reduce((s, x) => s + x[k], 0);
  return { period1: { from: a1, to: b1 }, period2: { from: a2, to: b2 }, rows,
    totals: { n1: sum('n1'), total1_cents: sum('total1_cents'), n2: sum('n2'), total2_cents: sum('total2_cents'), diff_cents: sum('total2_cents') - sum('total1_cents') },
    note: 'Faturas emitidas no período (as canceladas não entram). Valores das faturas, sem juros nem multas de atraso.' };
}
const COMP_COLS = [['doc', 'CPF/CNPJ'], ['name', 'Cliente'], ['n1', 'Faturas (período 1)'], ['t1', 'Total (período 1)'], ['n2', 'Faturas (período 2)'], ['t2', 'Total (período 2)'], ['diff', 'Diferença'], ['pct', 'Variação %']];
const compRows = (d) => d.rows.map((x) => ({ doc: x.doc, name: x.name, n1: x.n1, t1: brl(x.total1_cents), n2: x.n2, t2: brl(x.total2_cents), diff: brl(x.diff_cents), pct: x.diff_pct == null ? '' : String(x.diff_pct).replace('.', ',') }));
export function customerComparativeFile(cid, actor, f = {}) {
  const d = customerComparative(cid, actor, f);
  audit(cid, who(actor), 'faturamento.comparativo_exportado', 'invoice', null, { periodo1: d.period1, periodo2: d.period2, formato: f.format === 'pdf' ? 'pdf' : 'csv' });
  if (f.format === 'pdf') return pdfFile(cid, 'comparativo-por-cliente', 'Comparativo de faturamento por cliente', `Período 1: ${br(d.period1.from)} a ${br(d.period1.to)} · Período 2: ${br(d.period2.from)} a ${br(d.period2.to)} · Total 1: R$ ${brl(d.totals.total1_cents)} · Total 2: R$ ${brl(d.totals.total2_cents)}`, COMP_COLS, compRows(d));
  return csvFile('comparativo-por-cliente', COMP_COLS, compRows(d));
}
export const MEASUREMENT_STATUS = { gerada: 'Aguardando o cliente', aprovada: 'Aprovada pelo cliente', reprovada: 'Reprovada pelo cliente', sem_validade: 'Sem validade (rascunho alterado depois)' };
/** Medições geradas no Faturamento (demonstrativos enviados para o cliente aprovar). f: { from, to, status, doc }. */
export function measurements(cid, actor, f = {}, teto = 2000) { // 222: teto 0 = todas (arquivo)
  finViewer(actor);
  const [a, b] = period(f.from, f.to, 'Período');
  const st = MEASUREMENT_STATUS[f.status] ? f.status : '';
  const doc = digits(f.doc);
  const rows = [];
  // 222 (P-221a): período, situação e CPF/CNPJ entram na consulta — antes o corte pegava as 2.000 medições de número mais alto da
  // empresa e só depois aplicava o filtro (medição antiga, ou de um cliente, sumia atrás delas). O período vai com um dia de folga
  // de cada lado (fuso) e o JavaScript abaixo confere o dia exato, como sempre.
  const where = ['company_id = ?', 'measurement_number IS NOT NULL', 'measurement_at BETWEEN ? AND ?']; const args = [cid, Date.parse(`${a}T00:00:00Z`) / 1000 - 86400, Date.parse(`${b}T00:00:00Z`) / 1000 + 2 * 86400];
  if (st === 'sem_validade') where.push("(measurement_status IS NULL OR measurement_status = '')"); else if (st) { where.push('measurement_status = ?'); args.push(st); }
  if (doc) { where.push('customer_doc = ?'); args.push(doc); }
  const brutas = comTeto(`SELECT id FROM invoice_drafts WHERE ${where.join(' AND ')} ORDER BY measurement_number DESC`, args, teto);
  // 227 (P-225b): só o que o relatório usa, em blocos (antes abria a ficha completa de cada medição: 6 leituras por linha)
  let fichas = []; try { fichas = draftsParaMedicoes(cid, brutas.map((r) => r.id), actor); } catch (e) { if (e?.status !== 403) throw e; } // sem a permissão de ver o faturamento: relatório vazio, como antes
  for (const d of fichas) { // fica de fora o que está fora da unidade de quem consulta
    const day = d.measurement_at ? localDate(d.measurement_at) : null;
    const status = d.measurement_status || 'sem_validade';
    if (!day || day < a || day > b || (st && status !== st) || (doc && d.customer_doc !== doc)) continue;
    rows.push({ draft_id: d.id, number: d.measurement_number, date: day, status, status_label: MEASUREMENT_STATUS[status], customer_name: d.customer_name, customer_doc: d.customer_doc, plate: d.plate, contract_number: d.contract_number || d.contract_master_number,
      competence: d.competence, total_cents: d.total_cents, reason: d.measurement_reason, draft_status: d.status_label, invoice_number: d.invoice?.number ?? null, invoice_status: d.invoice?.status ?? null });
  }
  const by = (s) => rows.filter((x) => x.status === s);
  const corte = tetoDe(levarTeto(brutas, rows)); // restrito à unidade (filtro em JavaScript): cortada sem total
  return { period: { from: a, to: b }, rows, ...corte, statuses: MEASUREMENT_STATUS,
    totals: Object.fromEntries(Object.keys(MEASUREMENT_STATUS).map((s) => [s, { n: by(s).length, total_cents: by(s).reduce((t, x) => t + x.total_cents, 0) }])) };
}
const MEAS_COLS = [['number', 'Medição nº'], ['date', 'Data'], ['status_label', 'Situação'], ['customer_name', 'Cliente'], ['customer_doc', 'CPF/CNPJ'], ['plate', 'Placa'], ['contract_number', 'Contrato'], ['competence', 'Competência'], ['total', 'Valor'], ['invoice', 'Fatura'], ['reason', 'Motivo (reprovação)']];
export function measurementsFile(cid, actor, f = {}) {
  const d = measurements(cid, actor, f, 0); // 222: o arquivo leva todas as do filtro
  const rows = d.rows.map((x) => ({ ...x, date: br(x.date), total: brl(x.total_cents), invoice: x.invoice_number ? `${x.invoice_number} (${x.invoice_status})` : '' }));
  audit(cid, who(actor), 'faturamento.medicoes_exportado', 'invoice_draft', null, { periodo: d.period, formato: f.format === 'pdf' ? 'pdf' : 'csv' });
  if (f.format === 'pdf') return pdfFile(cid, 'relatorio-de-medicoes', 'Relatório de medições', `Período: ${br(d.period.from)} a ${br(d.period.to)} · ${d.rows.length} medição(ões)`, MEAS_COLS, rows);
  return csvFile('relatorio-de-medicoes', MEAS_COLS, rows);
}

EXTRA.meta.push(() => ({ fine_fields: FINE_FIELDS, template_kinds: TEMPLATE_KINDS, measurement_status: MEASUREMENT_STATUS }));
EXTRA.routes.push(({ r, auth, wrap, send, A, body }) => {
  r.get('/multas-modelos', auth, wrap((req) => fineTemplates(...A(req))));
  r.post('/multas-modelos', auth, wrap((req) => saveFineTemplate(...A(req), null, body(req))));
  r.put('/multas-modelos/:id', auth, wrap((req) => saveFineTemplate(...A(req), req.params.id, body(req))));
  r.get('/multas/:id/carta/:tid', auth, wrap((req) => fineLetter(...A(req), req.params.id, req.params.tid)));
  r.get('/multas/:id/carta/:tid/carta.pdf', auth, send((req) => fineLetter(...A(req), req.params.id, req.params.tid, { pdf: true })));
  r.get('/relatorios/comparativo-clientes', auth, wrap((req) => customerComparative(...A(req), req.query)));
  r.get('/relatorios/comparativo-clientes/arquivo', auth, send((req) => customerComparativeFile(...A(req), req.query)));
  r.get('/relatorios/medicoes', auth, wrap((req) => measurements(...A(req), req.query)));
  r.get('/relatorios/medicoes/arquivo', auth, send((req) => measurementsFile(...A(req), req.query)));
});
