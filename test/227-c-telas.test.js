// Frente 227 (P-226b) — o que as capturas das telas da frente 226 mostraram (1366×768 e 390, claro e escuro) e foi corrigido:
//   1. Gráfico dos relatórios de seminovos: o valor ia para a tela dividido por 100 DUAS vezes (o relatório mandava em
//      reais e o gráfico do hub espera centavos, como em todos os outros relatórios) — o carro de R$ 46.000,00 aparecia
//      como "R$ 460". O gráfico tem de receber o mesmo número em centavos que está na tabela.
//   2. Quadro "Faturas deste contrato": coluna Total cortada no cartão estreito; botão do número só "1" no celular.
//   3. Detalhe da linha do relatório no celular: abria da largura da tabela (metade fora da tela).
//   4. O QA de telas passa a abrir cada relatório novo e o quadro de faturas; o Manual ganha as duas imagens.
// Tudo com dados fictícios. Rodar: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-227c-'));
const raiz = path.resolve(import.meta.dirname, '..');
const existe = (p) => fs.existsSync(path.join(raiz, p));
const ler = (p) => fs.readFileSync(path.join(raiz, p), 'utf8');

let db, orc;
const admin = { type: 'user', user: { id: 1, name: 'Pessoa 1', role: 'admin', company_id: 1, permissions: '[]' } };
const ins = (sql, ...p) => Number(db.prepare(sql).run(...p).lastInsertRowid);
const hoje = () => new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);
const rel = (key) => orc.runReport(1, admin, key, { from: '2000-01-01', to: '2099-12-31' });

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  orc = await import('../src/orcamento.js');
  db.prepare("INSERT OR REPLACE INTO users (id, name, username, password_hash, role, company_id, permissions) VALUES (1, 'Pessoa 1', 'u227c_1', 'x', 'admin', 1, '[]')").run();
  const carro = (plate, status) => ins("INSERT INTO fleet_vehicles (company_id, plate, brand, model, year, km, color, status, created_at, updated_at) VALUES (1, ?, 'Marca', 'Modelo', 2024, 30000, 'Prata', ?, 0, 0)", plate, status);
  const aVenda = carro('TST7A01', 'a_venda'); const vendido1 = carro('TST7A02', 'vendido'); const vendido2 = carro('TST7A03', 'vendido');
  ins("INSERT INTO fleet_disposals (company_id, vehicle_id, plate, status, reason, asking_cents, ready_at, created_by, created_at, updated_at) VALUES (1, ?, 'TST7A01', 'anunciada', 'venda', 4600000, ?, 1, 0, 0)", aVenda, Math.floor(Date.now() / 1000) - 86400);
  const venda = (num, vendedor, midia, vid, valor) => {
    const id = ins("INSERT INTO p170_vehicle_sales (company_id, number, status, customer_doc, customer_name, sale_date, seller_user_id, seller_name, media_type, created_at, updated_at) VALUES (1, ?, 'aprovada', '52998224725', ?, ?, NULL, ?, ?, 0, 0)", num, `Comprador ${num}`, hoje(), vendedor, midia);
    db.prepare('INSERT INTO p170_vehicle_sale_items (sale_id, vehicle_id, value_cents) VALUES (?, ?, ?)').run(id, vid, valor);
  };
  venda(1, 'Vendedor Exemplo', 'portal', vendido1, 4050000);
  venda(2, 'Outro Vendedor Exemplo', 'indicacao', vendido2, 3790000);
});

test('227: o gráfico dos relatórios de seminovos recebe o valor em centavos, o mesmo da tabela', () => {
  // o gráfico do hub trata "R$" como centavos (divide por 100 para mostrar): é o contrato de todos os relatórios
  if (existe('public/ds-chart.js')) assert.match(ler('public/ds-chart.js'), /formato === 'brl' \? n \/ 100 : n/, 'o gráfico deixou de dividir centavos por 100: reveja este teste');
  const aVenda = rel('seminovos_a_venda');
  assert.equal(aVenda.chart_unit, 'R$');
  assert.equal(aVenda.rows.length, 1);
  const iLiq = aVenda.columns.findIndex((c) => c.label === 'Preço líquido');
  assert.equal(aVenda.rows[0][iLiq], 4600000, 'a tabela mostra R$ 46.000,00');
  assert.deepEqual(aVenda.chart, [{ label: 'TST7A01', value: 4600000 }], 'o gráfico recebe os mesmos centavos (antes: 46000, mostrado como "R$ 460")');
  for (const key of ['seminovos_por_vendedor', 'seminovos_por_midia']) {
    const r = rel(key);
    const iVal = r.columns.findIndex((c) => c.type === 'money');
    assert.equal(r.rows.length, 2, key);
    assert.deepEqual(r.chart.map((c) => c.value), r.rows.map((x) => x[iVal]), `${key}: gráfico = coluna de valor da tabela`);
    assert.deepEqual(r.chart.map((c) => c.value).sort(), [3790000, 4050000], key);
  }
  const pos = rel('posicao_frota');
  assert.equal(pos.chart_unit, 'carros', 'a posição da frota conta carros, não dinheiro');
  assert.equal(pos.chart.reduce((s, c) => s + c.value, 0), 3);
});

test('227: quadro de faturas do contrato e detalhe da linha do relatório cabem na tela (folha de estilo da frente)', { skip: !existe('public/css/226.css') }, () => {
  const css = ler('public/css/226.css');
  // quadro de faturas: aperta as células quando o cartão é estreito; o Total não quebra; no celular o botão diz "Nº" e tem 44 px
  assert.match(css, /\.ctx226-faturas \{ container-type: inline-size; \}/);
  assert.match(css, /@container \(max-width: 600px\) \{[^}]*\.ctx226-faturas \.ds-table th, \.ctx226-faturas \.ds-table td \{ padding-left: 6px; padding-right: 6px; \}/);
  assert.match(css, /\.ctx226-faturas td\.ds-num \{ white-space: nowrap; \}/);
  assert.match(css, /#comDlg \.ctx226-faturas \[data-ctx226-fat\] \{ min-height: 44px; \}/);
  assert.match(css, /\[data-ctx226-fat\]::before \{ content: 'Nº\\00a0'; \}/);
  // detalhe da linha: da largura do quadro visível, parado enquanto a tabela rola de lado
  assert.match(css, /\.ds-rel \.ds-table-wrap \{ container-type: inline-size; \}/);
  assert.match(css, /\.ds-detalhe-lista \{ position: sticky; left: 12px; width: calc\(100cqw - 26px\);/);
  // alvos de toque do relatório no celular
  assert.match(css, /\.ds-rel \.ds-rel-acoes \.btn, \.ds-rel \.ds-toolbar \.btn \{ min-height: 44px; \}/);
  assert.match(css, /\.ds-rel \.ds-table tr\.ds-click td \{ height: 44px; \}/);
  assert.match(css, /\.dsc-tabela > summary \{ min-height: 44px;/);
  // as telas continuam com as marcas que a folha usa
  if (existe('public/contratos-extra.js')) assert.match(ler('public/contratos-extra.js'), /class="btn small" data-ctx226-fat=/);
  if (existe('public/orcamento.js')) { const o = ler('public/orcamento.js'); assert.match(o, /class="ds-detalhe-lista"/); assert.match(o, /<div class="ds-rel"><div id="orcRHead">/); }
  if (existe('public/index.html')) assert.match(ler('public/index.html'), /href="\/css\/226\.css"/);
});

test('227: o QA de telas abre cada relatório novo e o quadro de faturas', { skip: !existe('scripts/qa-telas/roteiro.mjs') }, () => {
  const r = ler('scripts/qa-telas/roteiro.mjs');
  for (const k of ['seminovos_a_venda', 'seminovos_vendas', 'seminovos_por_vendedor', 'seminovos_por_midia', 'posicao_frota']) assert.ok(r.includes(`'${k}'`), `o roteiro do QA não abre o relatório ${k}`);
  assert.match(r, /nome: 'Relatório do BI'/);
  assert.match(r, /nome: 'Faturas do contrato \(cartão do contrato\)'/);
  assert.match(r, /\[data-ctx226\] \[data-ctx226-fat\]/, 'a ficha espera o quadro preenchido');
});

test('227: dados de exemplo e imagens do Manual das telas da frente 226', { skip: !existe('scripts/manual-capturas-dados.mjs') || !existe('scripts/manual-capturas-roteiro.mjs') }, () => {
  const dados = ler('scripts/manual-capturas-dados.mjs');
  assert.match(dados, /\/vendas\/\$\{venda\.id\}\/aprovar/, 'os dados de exemplo têm venda de seminovo aprovada');
  assert.match(dados, /media_type: midia/);
  const rot = ler('scripts/manual-capturas-roteiro.mjs');
  for (const arq of ['comercial-contrato-faturas', 'bi-relatorio-seminovos']) {
    assert.ok(rot.includes(`arquivo: '${arq}'`), `${arq} fora do roteiro de capturas`);
    if (existe('public/manual/img')) assert.ok(existe(`public/manual/img/${arq}.webp`), `${arq}.webp não foi gerada`);
    if (existe('docs/MANUAL-IMAGENS-217.md')) assert.ok(ler('docs/MANUAL-IMAGENS-217.md').includes(`| ${arq}.webp |`), `${arq}.webp sem linha no registro das imagens`);
  }
  if (existe('public/manual/comercial.json')) {
    const com = JSON.parse(ler('public/manual/comercial.json'));
    const tarefa = com.capitulos.flatMap((c) => c.tarefas || []).find((t) => t.titulo === 'Ver as faturas de um contrato');
    assert.equal(tarefa?.imagens?.[0]?.arquivo, 'comercial-contrato-faturas.webp');
    assert.ok(tarefa.imagens[0].alt && tarefa.imagens[0].legenda);
  }
  if (existe('public/manual/orcamento-bi.json')) {
    const bi = JSON.parse(ler('public/manual/orcamento-bi.json'));
    const cap = bi.capitulos.find((c) => c.id === 'relatorios');
    assert.ok(cap.imagens.some((i) => i.arquivo === 'bi-relatorio-seminovos.webp' && i.alt && i.legenda));
  }
});
