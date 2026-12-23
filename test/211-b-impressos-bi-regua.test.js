// Frente 211 (P-208n) — forma dos relatórios:
//  (a) DRE, balancete e razão IMPRESSOS com ponto de milhar (55.742,86); CSV e planilha continuam sem (viram número);
//  (b) relatório salvo do BI com PDF para baixar na hora (o mesmo do anexo do envio agendado);
//  (c) régua de cobrança: o botão da prévia diz o que faz e NÃO existe rota de "enviar agora" (disparo em massa pede decisão).
// Sem rede. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-211b-'));
const RAIZ = fileURLToPath(new URL('..', import.meta.url));
const ler = (rel) => fs.readFileSync(path.join(RAIZ, rel), 'utf8');
let db, ct, bi, emp, lotes;
const U = (id, role = 'agent', permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id: 1, permissions } });
const admin = U(1, 'admin');
const atendente = U(5);
const acc = (code) => db.prepare('SELECT id FROM acc_accounts WHERE company_id = 1 AND code = ?').pluck().get(code);
const L = (code, debit, credit) => ({ account_id: acc(code), debit: debit || '', credit: credit || '' });
const hoje = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
const SEM_MILHAR = /(?<![\d.,])\d{4,},\d{2}(?!\d)/; // 55742,86 (valor de mil ou mais sem o ponto)

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  ct = await import('../src/contabilidade.js');
  bi = await import('../src/bi.js');
  emp = await import('../src/empresas.js');
  lotes = await import('../src/contabil-lotes.js');
  for (const id of [1, 5]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, 1)").run(id, `U${id}`, `u${id}`, id === 1 ? 'admin' : 'agent');
  emp.defaultEntity(1);
  ct.seedSuggested(1, admin);
  const e = ct.createEntry(1, admin, { date: hoje(), history: 'Receita de locação do mês', lines: [L('1.1.1.02', '55.742,86'), L('3.1.01', '', '55.742,86')] });
  ct.postEntry(1, admin, e.id);
  const d = ct.createEntry(1, admin, { date: hoje(), history: 'Despesa do mês', lines: [L('5.3.02', '2.130,00'), L('1.1.1.02', '', '2.130,00')] });
  ct.postEntry(1, admin, d.id);
});
after(() => { try { db.close(); } catch { /* já fechado */ } fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); });

test('P-208n (a): DRE, balancete e razão impressos escrevem o valor com ponto de milhar', () => {
  const periodo = { from: hoje().slice(0, 8) + '01', to: hoje() };
  const dre = ct.reportFile(1, admin, 'dre', 'html', periodo).body;
  assert.match(dre, />55\.742,86</, 'receita com ponto de milhar');
  assert.match(dre, />2\.130,00</, 'despesa com ponto de milhar');
  assert.match(dre, />53\.612,86</, 'resultado com ponto de milhar');
  assert.doesNotMatch(dre.replace(/<style>[\s\S]*?<\/style>/, ''), SEM_MILHAR, 'nenhum valor de mil ou mais sem o ponto');
  assert.match(dre, /<td class="n">55\.742,86<\/td>/, 'o valor continua alinhado à direita');
  const bal = ct.reportFile(1, admin, 'balancete', 'html', periodo).body;
  assert.match(bal, />55\.742,86</);
  assert.doesNotMatch(bal.replace(/<style>[\s\S]*?<\/style>/, ''), SEM_MILHAR);
  const razao = ct.reportFile(1, admin, 'razao', 'html', { ...periodo, account_id: acc('1.1.1.02') }).body;
  assert.match(razao, />55\.742,86</);
  assert.match(razao, />53\.612,86</, 'saldo do razão');
  assert.doesNotMatch(razao.replace(/<style>[\s\S]*?<\/style>/, ''), SEM_MILHAR);
});

test('P-208n (a): o CSV e a planilha NÃO mudam (valor sem ponto de milhar no CSV, número no Excel)', async () => {
  const periodo = { from: hoje().slice(0, 8) + '01', to: hoje() };
  const csv = ct.reportFile(1, admin, 'dre', 'csv', periodo).body;
  assert.match(csv, /55742,86/);
  assert.doesNotMatch(csv, /55\.742,86/);
  const { readXlsx } = await import('../src/core/xlsx.js');
  const linhas = readXlsx(ct.reportFile(1, admin, 'dre', 'xlsx', periodo).body);
  assert.ok(linhas.some((l) => l.some((c) => Number(c) === 55742.86)), 'na planilha o valor é número');
});

test('P-208n (a): textos de tela com valor — ponto de milhar no resumo do lote contábil', () => {
  const fonte = ler('src/contabil-lotes.js');
  assert.match(fonte, /const dec = .*\\B\(\?=\(\\d\{3\}\)\+\(\?!\\d\)\)/, 'dec do lote contábil põe o ponto de milhar');
  assert.ok(lotes, 'módulo carrega');
  for (const arq of ['src/frota/logistica.js', 'src/migracao-locavia.js']) {
    const sem = ler(arq).split('\n').filter((l) => /R\$ \$\{[^}]*toFixed\(2\)\.replace\('\.', ','\)\}/.test(l));
    assert.deepEqual(sem, [], `${arq}: texto "R$ …" sem ponto de milhar`);
  }
});

test('P-208n (b): relatório salvo do BI baixa em PDF na hora — o mesmo PDF do anexo agendado', () => {
  const s = bi.createSaved(1, admin, { name: 'Faturas do mês', report_key: 'faturamento', period: 'mes_atual', shared: 1 });
  const f = bi.savedFile(1, admin, s.id, 'pdf');
  assert.equal(f.mime, 'application/pdf');
  assert.match(f.name, /^faturas_do_mes_\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}\.pdf$/);
  assert.equal(Buffer.from(f.body).subarray(0, 5).toString(), '%PDF-');
  const r = bi.runSaved(1, admin, s.id);
  const anexo = bi.attachmentFor({ name: s.name, company_id: 1 }, r, 'pdf');
  assert.equal(Buffer.from(f.body).length, anexo.content.length, 'mesmo gerador do anexo agendado');
  // fica na auditoria como as outras exportações
  const a = db.prepare("SELECT detail FROM audit_log WHERE action = 'relatorios.exportado' ORDER BY id DESC LIMIT 1").pluck().get();
  assert.match(String(a), /"formato":"pdf"/);
  // os outros formatos continuam; formato desconhecido é recusado; quem não vê relatórios não baixa
  assert.match(bi.savedFile(1, admin, s.id, 'csv').name, /\.csv$/);
  assert.throws(() => bi.savedFile(1, admin, s.id, 'html'), { code: 'FORMATO_INVALIDO' });
  assert.throws(() => bi.savedFile(1, atendente, s.id, 'pdf'));
  assert.throws(() => bi.savedFile(1, { type: 'lion' }, s.id, 'pdf'));
  assert.match(ler('public/bi.js'), /\/api\/bi\/salvos\/\$\{savedId\}\/exportar\.pdf/, 'botão ⬇️ PDF na tela do relatório salvo');
});

test('P-208n (c): régua — a prévia é fácil de achar, avisa que não envia, e não existe "enviar agora"', () => {
  const tela = ler('public/cobranca.js');
  assert.match(tela, /id="cbRgPrev"[^>]*>👀 Ver o que seria enviado agora</);
  assert.match(tela, /Prévia — nada foi enviado\./);
  assert.match(tela, /\/api\/cobranca\/regua\/previa/);
  const rotas = ler('src/cobranca-routes.js');
  assert.match(rotas, /r\.get\('\/regua\/previa'/, 'a prévia é só leitura (GET)');
  assert.doesNotMatch(rotas, /r\.post\('\/regua\/(enviar|disparar|rodar|executar)/, 'nenhuma rota dispara a régua na hora');
  assert.doesNotMatch(tela, /<button[^>]*>[^<]*(Enviar agora|Disparar agora)/i, 'nenhum botão de disparo imediato');
});
