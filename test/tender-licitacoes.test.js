// SAL TENDER (migração 095): prazos sugeridos pela Lei 14.133 e agenda (.ics), checklist de habilitação ligado às
// certidões e aos documentos das Empresas (sem copiar), composição de preço, empenhos, medições que viram nota,
// saldo e atestados, busca/importação no PNCP com fetch falso (sem rede), permissões, isolamento e Lion bloqueado.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-tender-'));

let db, s, t, pncp, perms, server, base;
const A = { type: 'user', user: { id: 1, role: 'admin', company_id: 1 } };
const B = { type: 'user', user: { id: 5, role: 'admin', company_id: 2 } };
const today = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
const day = (n) => new Date(Date.parse(`${today()}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
let fakeFetch = null;

// ---- PNCP falso (formato real da API pública de consulta)
const pncpItem = (seq, objeto, extra = {}) => ({
  numeroControlePNCP: `03347101000121-1-${String(seq).padStart(6, '0')}/2026`, anoCompra: 2026, sequencialCompra: seq, numeroCompra: String(seq).padStart(2, '0'),
  processo: `PROC-${seq}`, objetoCompra: objeto, modalidadeNome: 'Pregão - Eletrônico', srp: true, situacaoCompraNome: 'Divulgada no PNCP',
  dataAberturaProposta: '2026-12-20T08:00:00', dataEncerramentoProposta: '2027-01-15T09:00:00', valorTotalEstimado: 1234567.89,
  linkSistemaOrigem: 'https://bllcompras.com/Process/ProcessView?x=1',
  orgaoEntidade: { cnpj: '03347101000121', razaoSocial: 'MUNICIPIO DE RONDONOPOLIS' }, unidadeOrgao: { nomeUnidade: 'SECRETARIA DE SAUDE', municipioNome: 'Rondonópolis', ufSigla: 'MT' }, ...extra,
});
const PAGE1 = [pncpItem(1, 'LOCAÇÃO DE VEÍCULOS TIPO PICK-UP'), pncpItem(2, 'Aquisição de material de escritório')];
const PAGE2 = [pncpItem(3, 'Locação de automóveis sem motorista'), pncpItem(4, 'Serviço de limpeza')];
function makeFetch(log = []) {
  return async (url) => {
    log.push(url);
    const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
    if (url.includes('/contratacoes/proposta')) {
      const p = Number(new URL(url).searchParams.get('pagina'));
      return json({ data: p === 1 ? PAGE1 : PAGE2, totalRegistros: 4, totalPaginas: 2, paginasRestantes: p === 1 ? 1 : 0 });
    }
    const m = /orgaos\/(\d+)\/compras\/(\d+)\/(\d+)$/.exec(url);
    if (m) { const it = [...PAGE1, ...PAGE2].find((x) => x.sequencialCompra === Number(m[3])); return it ? json(it) : json({}, 404); }
    return json({}, 404);
  };
}

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  s = await import('../src/licitacoes/store.js');
  t = await import('../src/licitacoes/tender.js');
  pncp = await import('../src/licitacoes/pncp.js');
  perms = await import('../src/core/permissions.js');
  const { licitacoesRouter } = await import('../src/licitacoes/routes.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = {
    1: A.user, 5: B.user,
    2: { id: 2, role: 'agent', company_id: 1, permissions: '["licitacoes.ver"]' },
    3: { id: 3, role: 'agent', company_id: 1, permissions: '[]' },
  };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/licitacoes', licitacoesRouter({ auth, fetchImpl: (...a) => fakeFetch(...a) }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());
const call = (user, url, opts = {}) => fetch(base + url, { ...opts, body: opts.body ? JSON.stringify(opts.body) : undefined, headers: { 'x-user': String(user), ...(opts.body ? { 'content-type': 'application/json' } : {}) } });

test('prazos: dias úteis (sem fim de semana), sugestão pela Lei 14.133 e alerta do recurso', () => {
  // 11/03/2027 é quinta: 3 dias úteis antes = segunda 08/03; resultado sexta 12/03 + 3 dias úteis = quarta 17/03
  assert.equal(t.shiftBusinessDays('2027-03-11', -3), '2027-03-08');
  assert.equal(t.shiftBusinessDays('2027-03-12', 3), '2027-03-17');
  assert.equal(t.shiftBusinessDays('2027-03-15', -1), '2027-03-12', 'segunda menos 1 dia útil = sexta');
  const b = s.createBid(1, A, { organ: 'Prefeitura de Cuiabá', session_at: '2027-03-11T09:00', result_at: '2027-03-12', status: 'disputa' });
  const sug = t.suggestDeadlines(1, b.id, { interposicao: '2027-03-17' });
  assert.equal(sug.suggested.impugnation_due, '2027-03-08');
  assert.equal(sug.suggested.clarification_due, '2027-03-08');
  assert.equal(sug.suggested.appeal_due, '2027-03-17');
  assert.equal(sug.suggested.counter_appeal_due, '2027-03-22');
  assert.match(sug.source, /14\.133/);
  assert.equal(s.getBid(1, b.id).appeal_due, null, 'sugestão não grava nada');
  assert.throws(() => t.suggestDeadlines(2, b.id), /não encontrada/);
  const r = s.updateBid(1, A, b.id, { appeal_due: day(2), status: 'recurso' });
  assert.ok(r.alerts.some((a) => a.kind === 'appeal_due' && /recurso em 2 dias/.test(a.text)));
});

test('checklist de habilitação: lista-base, liga certidão e documento da empresa e confere validade na sessão', () => {
  const tt = Math.floor(Date.now() / 1000);
  const ent = Number(db.prepare("INSERT INTO legal_entities (company_id, razao, cnpj, is_default, active, created_at, updated_at) VALUES (1, 'SAL Locadora Ltda', '11222333000181', 0, 1, ?, ?)").run(tt, tt).lastInsertRowid);
  const ent2 = Number(db.prepare("INSERT INTO legal_entities (company_id, razao, cnpj, is_default, active, created_at, updated_at) VALUES (2, 'Outra Ltda', '11444777000161', 0, 1, ?, ?)").run(tt, tt).lastInsertRowid);
  const doc = Number(db.prepare("INSERT INTO entity_documents (entity_id, type, number, created_at, updated_at) VALUES (?, 'contrato_social', '7ª alteração', ?, ?)").run(ent, tt, tt).lastInsertRowid);
  const fed = s.saveCertificate(1, A, null, { kind: 'federal', valid_until: day(5), entity_id: ent });
  const fgts = s.saveCertificate(1, A, null, { kind: 'fgts', valid_until: day(60) });
  assert.throws(() => s.saveCertificate(1, A, null, { kind: 'federal', entity_id: ent2 }), /Empresa/, 'CNPJ de outra empresa não');
  const b = s.createBid(1, A, { organ: 'Governo de MT', number: '9/2027', session_at: `${day(10)}T09:00`, status: 'analise', entity_id: ent });
  assert.match(b.entity_name, /SAL Locadora Ltda \(11\.222\.333\/0001-81\)/);
  let ck = t.addDefaultChecklist(1, A, b.id);
  assert.equal(ck.added, t.DEFAULT_CHECKLIST.length);
  assert.equal(t.addDefaultChecklist(1, A, b.id).added, 0, 'não repete');
  const item = (txt) => ck.items.find((i) => i.description.startsWith(txt));
  assert.equal(item('Regularidade com a Fazenda federal').source.id, fed.id);
  assert.equal(item('Regularidade com a Fazenda federal').situation.code, 'vence_antes');
  assert.equal(item('Regularidade com o FGTS').source.id, fgts.id, 'certidão sem CNPJ vale para todos');
  assert.equal(item('Ato constitutivo').source.type, 'documento_empresa');
  assert.equal(item('Ato constitutivo').source.id, doc);
  assert.equal(item('Ato constitutivo').source.url, null, 'arquivo continua em Empresas');
  assert.equal(item('Inscrição no CNPJ').source, null);
  assert.equal(ck.summary.pronto, false);
  assert.ok(ck.sources.some((x) => x.type === 'documento_empresa'));
  // pendência: documento vence antes da sessão
  assert.ok(s.pendencias(1).some((p) => p.kind === 'habilitacao_docs' && p.id === b.id));
  // renova a certidão e confere tudo
  s.saveCertificate(1, A, fed.id, { valid_until: day(90) });
  for (const i of t.checklist(1, b.id).items) ck = t.updateRequirement(1, A, i.id, { status: i.source ? 'ok' : 'nao_aplica' });
  assert.equal(ck.summary.pronto, true);
  assert.ok(!s.pendencias(1).some((p) => p.id === b.id && p.kind.startsWith('habilitacao')));
  // item manual, vínculo inválido, isolamento
  assert.throws(() => t.addRequirement(1, A, b.id, { description: '' }), /Descreva/);
  assert.throws(() => t.addRequirement(1, A, b.id, { description: 'X', source_type: 'certidao', source_id: 99999 }), /não encontrado/);
  const outraCert = s.saveCertificate(2, B, null, { kind: 'federal', valid_until: day(30) });
  assert.throws(() => t.addRequirement(1, A, b.id, { description: 'X', source_type: 'certidao', source_id: outraCert.id }), /não encontrado/);
  assert.throws(() => t.checklist(2, b.id), /não encontrada/);
  assert.throws(() => t.updateRequirement(2, B, ck.items[0].id, { status: 'ok' }), /não encontrado/);
  ck = t.addRequirement(1, A, b.id, { section: 'proposta', description: 'Planilha de custos assinada', edital_ref: 'Edital 8.2' });
  const n = ck.items.length;
  ck = t.removeRequirement(1, A, ck.items.at(-1).id);
  assert.equal(ck.items.length, n - 1);
  assert.ok(db.prepare("SELECT COUNT(*) FROM audit_log WHERE action = 'licitacao.habilitacao_item'").pluck().get() > 0);
});

test('composição de preço: só valores informados, tributos e margem por dentro, aplica como nosso valor', () => {
  const b = s.createBid(1, A, { organ: 'Câmara de Várzea Grande', vehicles: 10, estimated: '300.000,00', status: 'analise' });
  let c = t.composition(1, b.id);
  assert.equal(c.result, null, 'sem custo nenhum, nada calculado');
  assert.throws(() => t.applyComposition(1, A, b.id), /Falta informar|Lance os custos/);
  t.addCost(1, A, b.id, { kind: 'veiculo_mes', description: 'Depreciação', value: '1.000,00' });
  t.addCost(1, A, b.id, { kind: 'veiculo_unico', description: 'Adesivagem', value: '1200' });
  t.addCost(1, A, b.id, { kind: 'contrato_mes', description: 'Preposto', value: '2.000,00' });
  c = t.composition(1, b.id);
  assert.deepEqual(c.missing, ['duração em meses']);
  assert.equal(c.result, null);
  s.updateBid(1, A, b.id, { months: 12 });
  t.addCost(1, A, b.id, { kind: 'tributo_pct', description: 'ISS + PIS/COFINS', pct: '10' });
  c = t.addCost(1, A, b.id, { kind: 'margem_pct', description: 'Margem', pct: '10' });
  // custo = 1000 + 1200/12 + 2000/10 = 1300; preço = 1300 / 0,8 = 1625; mensal 16.250; global 195.000
  assert.equal(c.result.custo_veiculo_mes_cents, 130000);
  assert.equal(c.result.preco_veiculo_mes_cents, 162500);
  assert.equal(c.result.mensal_cents, 1625000);
  assert.equal(c.result.global_cents, 19500000);
  assert.equal(c.result.tributos_veiculo_mes_cents, 16250);
  assert.equal(c.result.vs_estimado_pct, -35);
  assert.throws(() => t.addCost(1, A, b.id, { kind: 'margem_pct', description: 'x', pct: '100' }), /entre 0 e 99/);
  const big = t.addCost(1, A, b.id, { kind: 'margem_pct', description: 'Margem extra', pct: '85' });
  assert.match(big.error, /100%/);
  t.removeCost(1, A, big.items.at(-1).id);
  c = t.updateCost(1, A, c.items[0].id, { value: '1.100,00' });
  assert.equal(c.result.custo_veiculo_mes_cents, 140000);
  c = t.applyComposition(1, A, b.id);
  assert.equal(s.getBid(1, b.id).our_cents, c.result.global_cents);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'licitacao.preco_aplicado'").get());
  assert.throws(() => t.composition(2, b.id), /não encontrada/);
  assert.throws(() => t.updateCost(2, B, c.items[0].id, { value: 1 }), /não encontrado/);
});

test('contrato: empenhos com saldo, medição → atesto → nota, saldo contratual e atestado', () => {
  let c = s.createContract(1, A, { organ: 'SES-MT', number: 'CT 5/2026', start_date: day(-400), end_date: day(200), monthly: '10.000,00', total: '130.000,00', vehicles: 10, payment_days: 30 });
  assert.ok(c.alerts.some((a) => a.kind === 'atestado'), 'mais de 1 ano sem atestado');
  c = t.addCommitment(1, A, c.id, { number: '2026NE000123', kind: 'estimativo', issued_at: day(-30), amount: '25.000,00' });
  assert.equal(c.commitments[0].balance_cents, 2500000);
  assert.equal(c.commitments[0].fiscal_year, Number(day(-30).slice(0, 4)));
  assert.throws(() => t.addCommitment(1, A, c.id, { number: 'X', amount: '10', cancelled: '20' }), /anulação/);
  // medição: sugestão pró-rata (10 veículos × 30 dias = 300 veículos-dia; 285 disponíveis)
  const p = '2026-09';
  c = t.addMeasurement(1, A, c.id, { period: '09/2026', vehicle_days: 285, glosa: '100,00', glosa_reason: 'Veículo parado 1 dia sem reserva' });
  let m = c.measurements[0];
  assert.equal(m.period, p); assert.equal(m.days_in_period, 30); assert.equal(m.gross_cents, 950000); assert.equal(m.net_cents, 940000);
  assert.throws(() => t.addMeasurement(1, A, c.id, { period: '09/2026' }), /Já existe/);
  assert.throws(() => t.addMeasurement(1, A, c.id, { period: '10/2026', glosa: '5' }), /motivo da glosa/);
  assert.throws(() => t.invoiceFromMeasurement(1, A, m.id, {}), /atestada/);
  assert.throws(() => t.updateMeasurement(1, A, m.id, { status: 'atestada' }), /Não dá para passar/);
  t.updateMeasurement(1, A, m.id, { status: 'enviada' });
  assert.throws(() => t.updateMeasurement(1, A, m.id, { status: 'atestada' }), /quem atestou/);
  c = t.updateMeasurement(1, A, m.id, { status: 'atestada', attested_by: 'Fiscal Maria' });
  assert.throws(() => t.updateMeasurement(1, A, m.id, { gross: '1' }), /não muda de valor/);
  const ne = c.commitments[0].id;
  c = t.invoiceFromMeasurement(1, A, m.id, { number: 'NF 900', issued_at: day(-5), commitment_id: ne });
  m = c.measurements[0];
  assert.equal(m.status, 'faturada');
  const inv = c.invoices.find((i) => i.id === m.invoice_id);
  assert.equal(inv.amount_cents, 940000); assert.equal(inv.measurement_id, m.id); assert.equal(inv.commitment_id, ne);
  assert.equal(c.commitments[0].balance_cents, 2500000 - 940000);
  // empenho de outro contrato não vale
  const c2 = s.createContract(1, A, { organ: 'Outro órgão', monthly: '1000' });
  assert.throws(() => s.addInvoice(1, A, c2.id, { period: '10/2026', amount: '10', commitment_id: ne }), /Empenho/);
  // nota direta consome saldo do empenho → alerta de reforço e de saldo contratual
  c = s.addInvoice(1, A, c.id, { period: '10/2026', amount: '110.000,00', issued_at: day(-1), commitment_id: ne });
  assert.ok(c.alerts.some((a) => a.kind === 'empenho' && a.level === 'vencido'));
  assert.equal(c.balance.remaining_cents, 13000000 - 940000 - 11000000);
  assert.ok(c.alerts.some((a) => a.kind === 'saldo'));
  // medição do mês passado: só cobra de quem usa medição
  const prev = (() => { const [y, mo] = today().split('-').map(Number); return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, '0')}`; })();
  assert.equal(c.alerts.some((a) => a.kind === 'medicao'), !c.invoices.some((i) => i.period === prev));
  assert.ok(!s.getContract(1, c2.id).alerts.some((a) => a.kind === 'medicao'));
  // atestado ligado ao contrato some com o alerta
  assert.throws(() => s.saveCertificate(2, B, null, { kind: 'atestado', contract_id: c.id }), /Contrato não encontrado/);
  s.saveCertificate(1, A, null, { kind: 'atestado', name: 'Atestado SES-MT', contract_id: c.id, issued_at: today() });
  c = s.getContract(1, c.id);
  assert.equal(c.attestations.length, 1);
  assert.ok(!c.alerts.some((a) => a.kind === 'atestado'));
  // isolamento
  assert.throws(() => t.addCommitment(2, B, c.id, { number: 'X', amount: '1' }), /não encontrado/);
  assert.throws(() => t.updateMeasurement(2, B, m.id, { notes: 'x' }), /não encontrada/);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'contrato_publico.medicao_faturada'").get());
});

test('agenda: junta prazos, sessões, vigências e certidões; .ics válido', () => {
  const b = s.createBid(1, A, { organ: 'Detran-MT', session_at: `${day(3)}T10:30`, clarification_due: day(1), status: 'proposta' });
  const cal = t.calendar(1, { dias: 100 });
  const mine = cal.list.filter((e) => e.area === 'licitacao' && e.id === b.id);
  assert.deepEqual(mine.map((e) => e.kind), ['clarification_due', 'session_at']);
  assert.equal(mine[1].time, '10:30');
  assert.ok(cal.list.every((e, i, a) => !i || a[i - 1].date <= e.date), 'ordenada');
  assert.ok(cal.list.some((e) => e.area === 'certidao'));
  assert.ok(!t.calendar(2, { dias: 30 }).list.some((e) => e.id === b.id && e.area === 'licitacao'), 'isolada');
  const ics = t.calendarIcs(1, { dias: 30 });
  assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
  assert.match(ics, /SUMMARY:Sessão de abertura — Detran-MT/);
  const [hh, mm] = ['14', '30']; // 10:30 em Cuiabá (UTC−4) = 14:30Z
  assert.match(ics, new RegExp(`DTSTART:${day(3).replace(/-/g, '')}T${hh}${mm}00Z`));
  assert.ok(ics.trim().endsWith('END:VCALENDAR'));
});

test('PNCP: busca filtra veículos, importa uma vez, relê no portal e registra falha', async () => {
  const log = [];
  const r = await pncp.search(1, { uf: 'mt' }, makeFetch(log));
  assert.equal(log.length, 2, 'leu as duas páginas');
  assert.match(log[0], /tamanhoPagina=50/); assert.match(log[0], /uf=MT/);
  assert.deepEqual(r.list.map((x) => x.number), ['01/2026', '03/2026']);
  assert.equal(r.list[0].estimated_cents, 123456789);
  assert.equal(r.list[0].pncp_url, 'https://pncp.gov.br/app/editais/03347101000121/2026/1');
  const q = await pncp.search(1, { uf: 'MT', q: 'limpeza' }, makeFetch());
  assert.deepEqual(q.list.map((x) => x.number), ['04/2026']);
  await assert.rejects(pncp.search(1, { uf: 'XX' }, makeFetch()), /UF inválida/);
  await assert.rejects(pncp.importOne(1, A, 'abc', makeFetch()), /inválido/);
  const bid = await pncp.importOne(1, A, r.list[0].pncp_id, makeFetch());
  assert.equal(bid.status, 'prospeccao'); assert.equal(bid.pncp_id, r.list[0].pncp_id);
  assert.equal(bid.proposal_due, '2027-01-15T09:00'); assert.equal(bid.estimated_cents, 123456789);
  assert.equal(bid.platform, 'bllcompras.com'); assert.match(bid.organ, /RONDONOPOLIS — SECRETARIA DE SAUDE/);
  const again = await pncp.importOne(1, A, r.list[0].pncp_id, makeFetch());
  assert.equal(again.already, true); assert.equal(again.id, bid.id);
  assert.equal((await pncp.search(1, {}, makeFetch())).list[0].imported_bid_id, bid.id);
  // outra empresa pode importar a mesma contratação (isolamento por empresa)
  const other = await pncp.importOne(2, B, r.list[0].pncp_id, makeFetch());
  assert.notEqual(other.id, bid.id);
  await assert.rejects(pncp.importOne(1, A, '03347101000121-1-000099/2026', makeFetch()), /não encontrada|respondeu 404/);
  await assert.rejects(pncp.search(1, {}, async () => { throw new Error('ECONNRESET'); }), /Não foi possível consultar/);
  assert.ok(db.prepare("SELECT 1 FROM integration_logs WHERE integration_key = 'pncp' AND ok = 0 AND company_id = 1").get());
  assert.ok(db.prepare("SELECT 1 FROM integration_logs WHERE integration_key = 'pncp' AND ok = 1").get());
});

test('rotas: permissões, isolamento entre empresas e Lion bloqueado', async () => {
  fakeFetch = makeFetch();
  assert.equal(perms.can({ type: 'lion' }, 'licitacoes.ver'), false);
  assert.equal(perms.can({ type: 'lion' }, 'licitacoes.editar'), false);
  assert.ok(perms.HUMAN_ONLY.has('licitacoes.editar'));
  const b = (await (await call(1, '/api/licitacoes/licitacoes', { method: 'POST', body: { organ: 'Prefeitura de Sinop', vehicles: 4, months: 12, session_at: `${day(20)}T09:00` } })).json());
  // sem permissão: 403 em tudo
  for (const [m, u] of [['GET', `/licitacoes/${b.id}/habilitacao`], ['GET', '/calendario'], ['GET', '/pncp/buscar'], ['POST', `/licitacoes/${b.id}/habilitacao/padrao`]]) {
    assert.equal((await call(3, `/api/licitacoes${u}`, { method: m })).status, 403, `${m} ${u}`);
  }
  // só ver: lê, não altera
  assert.equal((await call(2, `/api/licitacoes/licitacoes/${b.id}/habilitacao`)).status, 200);
  assert.equal((await call(2, `/api/licitacoes/licitacoes/${b.id}/composicao`)).status, 200);
  assert.equal((await call(2, `/api/licitacoes/licitacoes/${b.id}/prazos-sugeridos`)).status, 200);
  assert.equal((await call(2, `/api/licitacoes/licitacoes/${b.id}/habilitacao/padrao`, { method: 'POST' })).status, 403);
  assert.equal((await call(2, `/api/licitacoes/licitacoes/${b.id}/composicao`, { method: 'POST', body: { kind: 'veiculo_mes', description: 'x', value: 1 } })).status, 403);
  assert.equal((await call(2, '/api/licitacoes/pncp/importar', { method: 'POST', body: { pncp_id: '03347101000121-1-000003/2026' } })).status, 403);
  // outra empresa: 404
  assert.equal((await call(5, `/api/licitacoes/licitacoes/${b.id}/habilitacao`)).status, 404);
  assert.equal((await call(5, `/api/licitacoes/licitacoes/${b.id}/composicao/aplicar`, { method: 'POST' })).status, 404);
  // editor: fluxo pela API
  const ck = await (await call(1, `/api/licitacoes/licitacoes/${b.id}/habilitacao/padrao`, { method: 'POST' })).json();
  assert.equal(ck.added, t.DEFAULT_CHECKLIST.length);
  assert.equal((await call(5, `/api/licitacoes/habilitacao/${ck.items[0].id}`, { method: 'DELETE' })).status, 404);
  const cal = await call(1, '/api/licitacoes/calendario.ics');
  assert.equal(cal.status, 200); assert.match(cal.headers.get('content-type'), /text\/calendar/);
  const busca = await (await call(2, '/api/licitacoes/pncp/buscar?uf=MT')).json();
  assert.equal(busca.list.length >= 2, true);
  const imp = await call(1, '/api/licitacoes/pncp/importar', { method: 'POST', body: { pncp_id: '03347101000121-1-000003/2026' } });
  assert.equal(imp.status, 200);
  const meta = await (await call(2, '/api/licitacoes/meta')).json();
  assert.ok(meta.cost_kinds.veiculo_mes && meta.req_sections.fiscal && meta.measurement_status.atestada);
  assert.ok(meta.entities.some((e) => /SAL Locadora/.test(e.name)));
  assert.ok(!(await (await call(5, '/api/licitacoes/meta')).json()).entities.some((e) => /SAL Locadora/.test(e.name)), 'empresas de outra empresa não aparecem');
});
