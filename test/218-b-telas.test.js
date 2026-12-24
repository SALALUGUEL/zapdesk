// Frente 218 (P-217c e P-217f) — defeitos de tela vistos nas imagens do Manual (docs/MANUAL-IMAGENS-217.md) e o nome do
// módulo Compliance. Cada teste trava a CAUSA corrigida (a regra de estilo, a classe, o texto), lendo os arquivos da tela.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.DATA_DIR = process.env.DATA_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-218b-')); // 211-e: nunca a pasta data/ da raiz
const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ler = (p) => fs.readFileSync(path.join(RAIZ, p), 'utf8');
const manual = (id) => JSON.parse(ler(`public/manual/${id}.json`));
const { buscarManual } = await import('../src/manual.js');

test('218: nenhuma tela manda ler um arquivo docs/*.md (o usuário não tem esses arquivos)', () => {
  const achados = [];
  for (const f of fs.readdirSync(path.join(RAIZ, 'public')).filter((n) => n.endsWith('.js'))) {
    ler(`public/${f}`).split('\n').forEach((linha, i) => {
      for (const m of linha.matchAll(/docs\/[A-Za-z0-9_-]+\.md/g)) {
        const antes = linha.slice(0, m.index);
        if (/(^|\s)\/\/|^\s*\*|\/\*/.test(antes)) continue; // comentário de quem programa: não aparece na tela
        achados.push(`public/${f}:${i + 1}: ${m[0]}`);
      }
    });
  }
  assert.deepEqual(achados, [], 'texto de tela citando docs/*.md — escreva o que a pessoa precisa saber ou use o atalho data-mn-ir para o capítulo do Manual');
});

test('218: o atalho de tela para o Manual (data-mn-ir) aponta para capítulo que existe', () => {
  assert.match(ler('public/manual.js'), /closest\?\.\('\[data-mn-ir\]'\)/, 'public/manual.js deixou de tratar o atalho data-mn-ir');
  const alvos = [];
  for (const f of fs.readdirSync(path.join(RAIZ, 'public')).filter((n) => n.endsWith('.js') && n !== 'manual.js')) for (const m of ler(`public/${f}`).matchAll(/data-mn-ir="([^"$]+)"/g)) alvos.push([f, m[1]]);
  assert.ok(alvos.length >= 2, 'os atalhos de Webhooks e de Locações › Opções sumiram');
  for (const [f, alvo] of alvos) {
    const [mod, cap] = alvo.split('/');
    assert.ok(fs.existsSync(path.join(RAIZ, 'public', 'manual', `${mod}.json`)), `${f}: módulo "${mod}" não existe no Manual`);
    assert.ok(manual(mod).capitulos.some((c) => c.id === cap), `${f}: capítulo "${alvo}" não existe no Manual`);
  }
});

test('218: a regra da senha junta as exigências com "e" (não "uma letra, um número.")', () => {
  const s = ler('public/frente176.js');
  assert.ok(!/exigencias\.join\(', '\)/.test(s), 'a frase voltou a juntar as exigências só com vírgula');
  assert.equal((s.match(/juntarE\(s\.exigencias\)/g) || []).length, 2);
  const m = /const juntarE = (.+);/.exec(s);
  assert.ok(m, 'não achei juntarE em public/frente176.js');
  const juntarE = new Function(`return ${m[1]}`)();
  assert.equal(juntarE(['uma letra', 'um número']), 'uma letra e um número');
  assert.equal(juntarE(['uma letra maiúscula', 'uma letra minúscula', 'um número']), 'uma letra maiúscula, uma letra minúscula e um número');
  assert.equal(juntarE(['um número']), 'um número');
});

test('218: causas de leiaute corrigidas continuam corrigidas', () => {
  // Indicadores › Relatórios: a caixa "Relatório" não passa mais por cima do campo "De"
  const rel = ler('public/css/relatorios.css');
  assert.match(rel, /\.ds-rel \.ds-toolbar \.ds-filter \{ grid-template-columns: minmax\(0, 1fr\); \}/);
  assert.match(rel, /\.ds-rel \.ds-toolbar \.ds-filter select \{ min-width: 0; max-width: 100%; \}/);
  // Fleet › Faturar: a caixa de marcar fica na linha do texto
  assert.match(ler('public/css/fleet-master.css'), /\.fm-filtros label\.fm-check \{ display: flex;/);
  // Compliance › Sessões: a caixa de marcar ocupa a linha inteira, com o texto ao lado
  assert.match(ler('public/seguranca.js'), /<label class="check" style="grid-column:1\/-1"><input type="checkbox" name="alerta_login"/);
  // Compliance › Retenção: campos de anos e meses com a unidade escrita, numa linha só
  const cmp = ler('public/compliance.js');
  assert.match(cmp, /<span class="cmp-prazo"><input data-ret-y=.*aria-label="Anos" \/> anos <input data-ret-m=.*aria-label="Meses" \/> meses<\/span>/);
  assert.ok(!/placeholder="anos"/.test(cmp));
  const pes = ler('public/css/pessoas.css');
  assert.match(pes, /#cmpDlg \.cmp-prazo \{[^}]*white-space: nowrap/);
  // RH › Contabilidade: a coluna Observações tem largura mínima (a linha não fica alta e em branco)
  assert.match(ler('public/rh-pessoal.js'), /class="table com-table ds-table rh-ctb-eventos"/);
  assert.match(pes, /#rhDlg \.rh-ctb-eventos :is\(th, td\):last-child \{ min-width: \d+px; \}/);
  // Comercial › Precificação: a coluna Situação tem largura mínima e os títulos podem quebrar
  const com = ler('public/css/comercial.css');
  assert.match(com, /#comDlg #pxCats th \{ white-space: normal; \}/);
  assert.match(com, /#comDlg #pxCats :is\(th, td\):last-child \{ min-width: \d+px; \}/);
  // ficha da multa (e os outros quadros de ligação): quadro padrão, não a caixa da tela de entrada (barra vermelha solta)
  assert.ok(!/class="card"/.test(ler('public/ligacoes.js')), 'public/ligacoes.js voltou a usar a classe "card" (caixa da tela de entrada)');
  // Financeiro/Faturamento: a barra de abas gruda abaixo do cabeçalho medido (não fica cortada ao rolar)
  assert.match(ler('public/css/financeiro.css'), /\.fin-ux > nav\.ds-tabs \{ position: sticky; top: var\(--fin-head-h, 49px\);/);
  assert.match(ler('public/caixa.js'), /setProperty\('--fin-head-h'/);
  // Patrimônio › Rascunhos: CNPJ/CPF com pontuação
  assert.match(ler('public/patrimonio-170.js'), /esc\(fmtDocJs\(d\.doc\)\)/);
  // Cadastros LOCAVIA › Frota: situação do carro com nome de tela
  assert.match(ler('public/locavia-186.js'), /e\(v\.status_label \|\| v\.status\)/);
});

test('218 (P-217f): o Manual chama o módulo pelo nome da janela e a busca acha pelas duas formas', () => {
  const tela = /<header class="dlg-head"><strong>🛡️ ([^<]+)<\/strong>/.exec(ler('public/index.html').split('id="cmpDlg"')[1] || '');
  assert.ok(tela, 'não achei o título da janela do Compliance em public/index.html');
  const cmp = manual('compliance');
  assert.equal(cmp.titulo, tela[1], 'o título do módulo no Manual tem de ser o da janela');
  assert.equal(cmp.titulo, 'Compliance e riscos');
  assert.equal(JSON.stringify(cmp).split('Compliance e segurança').length - 1, 1, 'a outra forma do nome é citada uma vez só (no resumo)');
  assert.ok(cmp.resumo.includes('Compliance e segurança'));
  for (const termo of ['Compliance e riscos', 'Compliance e segurança', 'compliance e seguranca']) {
    const r = buscarManual(termo, { limite: 5 });
    assert.equal(r[0]?.modulo, 'compliance', `"${termo}" → o primeiro resultado é ${r[0]?.modulo}/${r[0]?.capitulo}`);
  }
  // o botão Ajustes abre a janela "Configurações": o Manual diz isso e a busca acha os capítulos pelas duas palavras
  const aj = manual('ajustes');
  assert.match(aj.resumo, /\*\*⚙️ Ajustes\*\* abre a janela \*\*Configurações\*\*/);
  for (const termo of ['Ajustes', 'Configurações']) {
    const caps = new Set(buscarManual(termo, { limite: 60 }).filter((x) => x.modulo === 'ajustes').map((x) => x.capitulo));
    assert.equal(caps.size, aj.capitulos.length, `"${termo}" acha ${caps.size} de ${aj.capitulos.length} capítulos dos Ajustes entre os 60 primeiros`);
  }
  assert.ok(!/Janela Ajustes[,.]/.test(JSON.stringify(manual('primeiros-passos'))), 'a janela aberta pelo botão Ajustes se chama Configurações');
});
