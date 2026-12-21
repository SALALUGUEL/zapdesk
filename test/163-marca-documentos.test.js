// Frente 163 — marca SAL nos documentos que saem para clientes, fornecedores e terceiros (docs/MARCA-SAL.md):
// logo oficial (public/marca/) embutido com proporção, 34 mm (≥ 30 mm do manual) e área de segurança de 3x;
// PDFs sem biblioteca com o logo vetorial nas cores oficiais; outra marca (Pantanal) e outras empresas ficam sem.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-marca163-'));

let marca, gpdf, bpdf, store, ad;
before(async () => {
  await import('../src/db.js');
  marca = await import('../src/core/marca.js');
  gpdf = await import('../src/ged/pdf.js');
  bpdf = await import('../src/bi-pdf.js');
  store = await import('../src/contracts/store.js');
  ad = await import('../src/contracts/aditivos.js');
});

const LOGO = '<div class="sal-marca"><svg';

test('marca: cores oficiais, logo oficial embutido e regra de quem leva o logo', () => {
  assert.equal(marca.SAL_VERMELHO, '#B62025');
  assert.equal(marca.SAL_AMARELO, '#FFD41B');
  const svg = marca.logoSvg();
  assert.match(svg, /^<svg [^>]*viewBox="307\.3 233\.3 227 128"/);
  assert.ok(svg.includes('fill="#B62025"') && svg.includes('fill="#FFD41B"'));
  assert.equal(svg, fs.readFileSync('public/marca/sal-logo.svg', 'utf8').trim(), 'é o arquivo oficial, sem redesenho');
  assert.ok(marca.logoSvg('branco-fundo-vermelho').includes('fill="#FFFFFF"') || /fill="#fff/i.test(marca.logoSvg('branco-fundo-vermelho')));
  // tamanho e área de segurança
  assert.ok(marca.LARGURA_MM >= 30, 'mínimo de impressão do manual: 30 mm');
  assert.ok(marca.AREA_MM >= (marca.LARGURA_MM * 3) / 22, 'área de segurança: 3x (x = 1/22 da largura)');
  assert.match(marca.MARCA_CSS, /\.sal-marca svg,\.sal-marca img\{[^}]*width:34mm[^}]*height:auto/);
  assert.doesNotMatch(marca.MARCA_CSS, /object-fit|rotate|skew/);
  // quem leva o logo
  assert.equal(marca.ehMarcaSal(1, 'SAL ALUGUEL DE CARROS LTDA'), true);
  assert.equal(marca.ehMarcaSal(undefined), true);
  assert.equal(marca.ehMarcaSal(1, 'Pantanal Locadora Ltda'), false, 'Pantanal é outra marca');
  assert.equal(marca.ehMarcaSal(2, 'Licenciado'), false, 'empresa de licenciado: sem logo SAL');
  assert.equal(marca.marcaDoc(false), '');
  assert.ok(marca.marcaDoc(true).includes(LOGO));
});

test('marca: logo vetorial no PDF com as cores oficiais e a proporção da viewBox', () => {
  const { ops, altura } = marca.logoPdf(10, 500, 100);
  assert.equal(Math.round(altura * 100) / 100, Math.round((128 / 227) * 100 * 100) / 100);
  assert.equal(ops.match(/^f$/gm).length, 19, 'os 19 caminhos do logo');
  assert.ok(ops.includes('0.7137 0.1255 0.1451 rg'), 'vermelho #B62025');
  assert.ok(ops.includes('1.0000 0.8314 0.1059 rg'), 'amarelo #FFD41B');
  const com = gpdf.buildPdf([{ kind: 'p', text: 'Texto de teste' }], { title: 'T', marca: true }).toString('latin1');
  const sem = gpdf.buildPdf([{ kind: 'p', text: 'Texto de teste' }], { title: 'T' }).toString('latin1');
  assert.ok(com.startsWith('%PDF-') && com.includes('0.7137 0.1255 0.1451 rg'));
  assert.ok(!sem.includes(' rg\n'), 'sem marca: PDF como antes');
  const t = bpdf.buildTablePdf({ title: 'Relatório', columns: [{ label: 'A', type: 'text' }], rows: [['x']], marca: true }).buffer.toString('latin1');
  assert.ok(t.startsWith('%PDF-') && t.includes('0.7137 0.1255 0.1451 rg'));
  assert.ok(!bpdf.buildTablePdf({ title: 'R', columns: [{ label: 'A', type: 'text' }], rows: [['x']] }).buffer.toString('latin1').includes('0.7137 0.1255 0.1451 rg'));
});

test('contrato e aditivo: logo SAL acima do texto (o texto com SHA-256 não muda); Pantanal e outra empresa sem logo', () => {
  const html = '<h1>CONTRATO DE LOCAÇÃO DE TESTE</h1><p>Cláusula fictícia.</p>';
  const base = { number: 'CT-TESTE', html, sha256: 'x', status: 'emitido' };
  const sal = store.contractPage({ ...base, company_id: 1, data_json: JSON.stringify({ empresa: { razao: 'Locadora Fictícia SAL' } }) });
  assert.ok(sal.includes(`<main class="ct-page">${LOGO}`));
  assert.ok(sal.includes(html), 'texto do contrato intacto');
  assert.ok(sal.includes('.sal-marca{'), 'CSS do logo na página');
  const pan = store.contractPage({ ...base, company_id: 1, data_json: JSON.stringify({ empresa: { razao: 'Pantanal Locadora (teste)' } }) });
  assert.ok(!pan.includes(LOGO));
  assert.ok(!store.contractPage({ ...base, company_id: 2 }).includes(LOGO));
  assert.ok(!store.contractPage({ ...base, marca_sal: false }).includes(LOGO));
  assert.ok(ad.amendmentPage({ ...base, number: 'AD-TESTE', company_id: 1, data_json: '{}' }).includes(`<main class="ct-page">${LOGO}`));
});

test('páginas e impressões: logo antigo e cores antigas da marca substituídos', () => {
  const ajuda = fs.readFileSync('public/ajuda.html', 'utf8');
  assert.ok(ajuda.includes('src="/marca/sal-logo-branco-fundo-vermelho.svg"'));
  assert.doesNotMatch(ajuda, /logo-sal\.jpg|sal-logo-fundo\.png|#bd322b|#a8291f|#ffce2b/i);
  assert.match(ajuda, /\.topo \{ background: var\(--sal-red\)/, 'logo branco/vermelho só sobre o vermelho oficial');
  const app = fs.readFileSync('public/app.js', 'utf8');
  assert.equal((app.match(/\/marca\/sal-logo\.svg/g) || []).length, 2, 'relatório de atendimentos e conversa impressa');
  assert.doesNotMatch(app, /icons\/logo-sal\.jpg/);
  assert.match(fs.readFileSync('src/webchat.js', 'utf8'), /webchat_color: '#B62025'/);
});
