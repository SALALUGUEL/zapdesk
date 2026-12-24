// Frente 220 — fecha P-218a e a parte de nomes da P-218b.
//   P-218a  "Abrir esta tela" do Manual no celular: Ajustes e Cadastros LOCAVIA escondem a barra de abas inteira e põem
//           um seletor no lugar. O Manual exigia o botão da aba à vista: dizia "esta aba não está disponível para você" e
//           deixava a pessoa na primeira aba (WhatsApp, Reservas). O teste roda a regra do próprio public/manual.js com
//           elementos de mentira (sem navegador); a conferência na tela, capítulo por capítulo, é do roteiro com Playwright.
//   P-218b  as mensagens de tela dizem a permissão que falta pelo NOME (o de Compliance › Perfis e acessos), não pelo
//           código ("fleet.faturar"), e o campo do modelo de defesa da multa aparece com o nome comum ao lado.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.DATA_DIR = process.env.DATA_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-220a-')); // nunca a pasta data/ da raiz
const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ler = (p) => fs.readFileSync(path.join(RAIZ, p), 'utf8');
const temTelas = fs.existsSync(path.join(RAIZ, 'public', 'manual.js'));

// ------------------------------------------------------------------------------------------------ P-218a
/** Monta as funções abaNoSeletor/abaAlcancavel do próprio public/manual.js, com um getComputedStyle de mentira. */
function regraDoManual() {
  const fonte = ler('public/manual.js');
  const ini = fonte.indexOf('const idsDaAba =');
  const fim = fonte.indexOf('const achaAba =');
  assert.ok(ini > 0 && fim > ini, 'public/manual.js: a regra da aba alcançável (idsDaAba … achaAba) não foi encontrada');
  const attr = fonte.match(/const ABA_ATTR = (\/[^\n]+?\/i);/);
  assert.ok(attr, 'ABA_ATTR');
  // eslint-disable-next-line no-new-func
  return new Function('getComputedStyle', `const ABA_ATTR = ${attr[1]};\n${fonte.slice(ini, fim)}\nreturn { abaNoSeletor, abaAlcancavel };`)((el) => ({ display: el.display }));
}
const classes = (...nomes) => ({ contains: (n) => nomes.includes(n) });
/** Uma janela com barra de abas e (opcional) o seletor que a substitui no celular. */
function janela({ barraVisivel, seletor }) {
  const selects = seletor ? [{ getClientRects: () => (seletor.visivel ? [1] : []), options: seletor.valores.map((value) => ({ value })) }] : [];
  const dlg = { querySelectorAll: (s) => (s === 'select' ? selects : []) };
  const barra = { display: barraVisivel ? 'flex' : 'none' };
  const aba = (id, { classe = [], display = 'block', attr = 'pane' } = {}) => ({
    dataset: { [attr]: id }, classList: classes(...classe), display, parentElement: barra, closest: () => dlg,
    getClientRects: () => (barraVisivel && display !== 'none' && !classe.includes('hidden') && !classe.includes('fin-grp-off') ? [1] : []),
  });
  return { aba };
}

test('220 (P-218a): no celular, a aba cuja barra virou seletor conta como alcançável; aba sem permissão continua fora', { skip: !temTelas }, () => {
  const { abaAlcancavel, abaNoSeletor } = regraDoManual();
  // computador: barra à vista
  const pc = janela({ barraVisivel: true, seletor: { visivel: false, valores: ['paneWa', 'paneLion'] } });
  assert.equal(abaAlcancavel(pc.aba('paneLion')), true, 'aba à vista');
  assert.equal(abaNoSeletor(pc.aba('paneLion')), false);
  assert.equal(abaAlcancavel(pc.aba('paneUsers', { display: 'none' })), false, 'computador: aba escondida para quem não é administrador');
  // celular — Ajustes (#adminTabs some, entra "Ir para") e Cadastros LOCAVIA (nav.ds-tabs some, entra "Aba")
  const cel = janela({ barraVisivel: false, seletor: { visivel: true, valores: ['paneWa', 'paneLion', 'fro'] } });
  assert.equal(abaAlcancavel(cel.aba('paneLion')), true, 'Ajustes no celular: ANTES dava "esta aba não está disponível para você"');
  assert.equal(abaAlcancavel(cel.aba('fro', { attr: 'lv186tab' })), true, 'Cadastros LOCAVIA › Frota no celular: ANTES ficava em Reservas');
  assert.equal(abaAlcancavel(cel.aba('paneUsers', { display: 'none' })), false, 'aba escondida pelo estilo próprio (não é administrador): fora');
  assert.equal(abaAlcancavel(cel.aba('paneLion', { classe: ['hidden'] })), false, 'aba com a classe hidden (sem permissão): fora');
  assert.equal(abaAlcancavel(cel.aba('paneBackup')), false, 'aba que o seletor não oferece: fora');
  assert.equal(abaAlcancavel(cel.aba('x', { attr: 'outra' })), false, 'botão que não é aba: fora');
  // barra escondida SEM seletor à vista (a janela inteira está fechada ou a seção está recolhida): fora
  assert.equal(abaAlcancavel(janela({ barraVisivel: false, seletor: { visivel: false, valores: ['paneLion'] } }).aba('paneLion')), false);
  assert.equal(abaAlcancavel(janela({ barraVisivel: false }).aba('paneLion')), false);
  // 206: aba recolhida num grupo do Financeiro continua valendo
  assert.equal(abaAlcancavel(pc.aba('finImport', { classe: ['fin-grp-off'], attr: 'fpane' })), true);
  assert.equal(abaAlcancavel(pc.aba('finImport', { classe: ['fin-grp-off', 'hidden'], attr: 'fpane' })), false);
});

test('220 (P-218a): as duas janelas que trocam a barra por seletor no celular oferecem as mesmas abas no seletor', { skip: !temTelas }, () => {
  // a regra acima depende disto: barra com display:none no celular + seletor com um <option value> por aba
  assert.match(ler('public/css/pessoas.css'), /#adminDlg\.p-adm > nav#adminTabs \{ display: none; \}/);
  assert.match(ler('public/app.js'), /pick\.innerHTML = ADM_GROUPS\.map\([^\n]+<option value="\$\{x\.dataset\.pane\}">/, 'Ajustes: o seletor "Ir para" lista as abas visíveis pelo id');
  assert.match(ler('public/css/191.css'), /#lv186Dlg > nav\.ds-tabs \{ display: none; \}/);
  const lv = ler('public/locavia-186.js');
  assert.match(lv, /<select id="lv191TabSel"[^\n]+TABS\.map\(\(\[k, l\]\) => `<option value="\$\{k\}">/, 'Cadastros LOCAVIA: o seletor "Aba" lista as abas pelo id');
  assert.match(lv, /const o = document\.createElement\('option'\); o\.value = key;/, 'aba acrescentada por outra frente também entra no seletor');
  const m = ler('public/manual.js');
  assert.match(m, /filter\(\(b\) => b\.getClientRects\(\)\.length \|\| abaNoSeletor\(b\)\)/, 'o botão "❓ Manual" da janela acha a aba ativa também no celular');
  assert.match(m, /if \(!mexeu && !agora\.classList\.contains\('active'\)\) agora\.click\(\);/, 'a aba de dentro é escolhida de novo se a tela redesenhar logo depois de abrir');
});

// ------------------------------------------------------------------------------------------------ P-218b (nomes)
test('220 (P-218b): nomeDaPermissao devolve o nome da tela de permissões, sem o número interno', async () => {
  const { nomeDaPermissao, PERMISSIONS } = await import('../src/core/permissions.js');
  assert.equal(nomeDaPermissao('migracao.importar'), PERMISSIONS['migracao.importar'].replace(' (118)', ''));
  assert.ok(nomeDaPermissao('fleet.faturar').startsWith('Contrato Master Fleet/CaaS: calcular'));
  assert.ok(!/\(\d{2,3}\):/.test(nomeDaPermissao('fleet.faturar')));
  assert.equal(nomeDaPermissao('nao.existe'), 'nao.existe');
});

test('220 (P-218b): nenhuma mensagem de tela chama a permissão pelo código', { skip: !temTelas }, async () => {
  const { PERMISSIONS } = await import('../src/core/permissions.js');
  const chaves = Object.keys(PERMISSIONS).map((k) => k.replace(/\./g, '\\.')).join('|');
  // dentro de um texto de tela: "permissão fleet.faturar", 'permissão "migracao.importar"' …
  const re = new RegExp(`[Pp]ermiss(?:ão|ões)[^\\n'"\`<(]{0,12}["“']?(?:${chaves})(?![\\w.])`);
  const achados = [];
  const olhar = (arq) => ler(arq).split('\n').forEach((linha, i) => {
    const semComentario = linha.replace(/^\s*(\/\/|\*|\/\*).*$/, '').replace(/\s\/\/ .*$/, '');
    const m = semComentario.match(re);
    if (m && !/title="código interno/.test(m[0])) achados.push(`${arq}:${i + 1}: ${m[0]}`);
  });
  for (const f of fs.readdirSync(path.join(RAIZ, 'public')).filter((n) => n.endsWith('.js'))) olhar(`public/${f}`);
  for (const f of ['src/faturamento.js', 'src/migracao.js', 'src/migracao-locavia.js', 'src/fleet-master/store.js']) olhar(f);
  assert.deepEqual(achados, [], 'mensagem com o código da permissão: use o nome (nomeDaPermissao no servidor, permNome na tela)');
  assert.match(ler('public/fleet-master.js'), /Sem a permissão "\$\{esc\(permNome\(fm\.meta\.perm_nomes\?\.faturar/);
  assert.match(ler('public/migracao.js'), /falta a permissão "\$\{esc\(permNome\(mg\.meta\.perm_importar/);
});

test('220 (P-218b): Fleet e Migração informam o nome da permissão à tela; a ficha da multa mostra o campo do modelo com o nome comum', async () => {
  const { modulosNoMesmoBanco } = await import('./e2e-servidor.js');
  await modulosNoMesmoBanco(process.env.DATA_DIR);
  const { nomeDaPermissao } = await import('../src/core/permissions.js');
  const { db } = await import('../src/db.js');
  const adm = { type: 'user', user: db.prepare("SELECT * FROM users WHERE role = 'admin' ORDER BY id LIMIT 1").get() };
  const fleet = await import('../src/fleet-master/store.js');
  assert.equal(fleet.meta(1, adm).perm_nomes.faturar, nomeDaPermissao('fleet.faturar'));
  const mig = await import('../src/migracao.js');
  assert.equal(mig.meta(1, adm).perm_importar, nomeDaPermissao('migracao.importar'));
  // ficha da multa sem modelo de defesa cadastrado: o texto de ajuda traz "nome comum — {{campo}}"
  const multas = await import('../src/frota/multas.js');
  const lig = await import('../src/ligacoes.js');
  const t = Math.floor(Date.now() / 1000);
  db.prepare("INSERT INTO fleet_vehicles (company_id, plate, brand, model, status, created_at, updated_at) VALUES (1, 'QZX1A23', 'Fiat', 'Mobi', 'disponivel', ?, ?)").run(t, t);
  const fine = multas.createFine(1, adm, { plate: 'QZX1A23', infraction_date: new Date(Date.now() - 5 * 864e5).toISOString().slice(0, 10), ait: 'AIT220', organ: 'DETRAN-MT', description: 'Avançar o sinal vermelho', amount: '293,47', code: '6050' });
  const x = lig.fineLegal(1, adm, fine.id);
  assert.equal(x.templates.length, 0);
  assert.match(x.note, /AIT da multa ligada — \{\{multa\.ait\}\} · Placa da multa — \{\{multa\.placa\}\} · Órgão autuador — \{\{multa\.orgao\}\}/);
  assert.ok(!/campos como \{\{multa\.ait\}\}/.test(x.note), 'ANTES: só o identificador, sem o nome comum');
});

test('220 (P-218b): textos do servidor que aparecem na tela não mandam ler arquivo docs/*.md', () => {
  // Contabilidade › Fechamento mostrava "Layout genérico (docs/CONTABILIDADE.md)": o texto vem do servidor, e o teste da
  // frente 218 só olhava public/*.js
  for (const [arq, re] of [['src/contabil-lotes.js', /const P18 = '[^']*docs\//], ['src/contabilidade.js', /fail\('SEM_COLUNA', '[^']*docs\//], ['src/lion/payments.js', /AVISO_P05 = '[^']*docs\//]]) {
    assert.doesNotMatch(ler(arq), re, `${arq}: texto de tela citando docs/*.md`);
  }
});
