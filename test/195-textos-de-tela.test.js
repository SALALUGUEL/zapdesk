// Frente 195 (P-192c/d/e) — textos de tela sem código interno e pequenos defeitos de tela:
//   • nenhum código de pendência ("P-05", "(P-11)") nem nome técnico de permissão ("fleet.aprovar") em texto de tela;
//   • diálogos da caução com o título certo; "Caução capturada" só no cartão ("Caução retida" no dinheiro/Pix);
//   • "Já existe fornecedor com este documento" como aviso de atenção; justificativa vazia em "Decidir" não fecha;
//   • Patrimônio da frota › OS procura pelo número da OS ou pela placa (a busca no servidor está em 195-relatorios-escopo).
// Lê só public/ e src/ (o que existe na imagem do servidor). Rodar: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ler = (f) => fs.readFileSync(f, 'utf8');
/** Tira comentários de código (// … e /* … *\/): o código interno pode ficar neles, não no texto que a pessoa lê. */
const semComentario = (s) => s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' '))
  .split('\n').map((l) => { const i = l.search(/(^|[\s;{}),])\/\/ /); return i >= 0 ? l.slice(0, i + 1) : l; });
const CODIGO = /\bP-\d{2,3}[a-z]?\b/;

test('195 textos: nenhuma tela (public/*.js, *.html) mostra código interno de pendência', () => {
  const achados = [];
  for (const f of fs.readdirSync('public').filter((x) => /\.(js|html)$/.test(x))) {
    semComentario(ler(path.join('public', f))).forEach((l, n) => { if (CODIGO.test(l)) achados.push(`public/${f}:${n + 1}: ${l.trim().slice(0, 140)}`); });
  }
  assert.deepEqual(achados, []);
});

test('195 textos: mensagens do servidor que vão para a tela não trazem o código da pendência', async () => {
  // textos fixos que as telas mostram (identificadores de máquina como pending: "P-09" continuam, e não são exibidos)
  for (const [f, re] of [['src/frota/caucao.js', /aguardando P-\d+/], ['src/lion/payments.js', /aguardando P-\d+/], ['src/integracoes-testar.js', /aguardando P-\d+/],
    ['src/fiscal.js', /label: '[^']*P-\d+/], ['src/core/escopo-p55.js', /\(decisão P-\d+\)/], ['src/portal/proprietario-repasse.js', /\(P-\d+\)/], ['src/seguranca.js', /\(P-\d+/],
    ['src/pagamentos/index.js', /\(P-\d+\)/], ['src/ged/store.js', /\(P-\d+\)/], ['src/contabil-lotes.js', /\(P-\d+\)/], ['src/licenciamento-regras.js', /\(P-\d+\)/]]) {
    assert.doesNotMatch(semComentario(ler(f)).join('\n'), re, f);
  }
  assert.doesNotMatch(ler('src/integracoes.js'), /`aguardando \$\{p\}/, 'a Central de integrações diz o que falta, sem o código');
  const tela = ler('public/integracoes.js');
  assert.doesNotMatch(tela, /sal\/PENDENCIAS\.md/);
  assert.match(tela, /O que falta/);
});

test('195 textos: permissão aparece pelo nome em português (não "fleet.aprovar" / "faturamento.emitir")', () => {
  const fm = semComentario(ler('public/fleet-master.js')).join('\n');
  assert.doesNotMatch(fm, /"fleet\.aprovar"|permissão fleet\.aprovar|"faturamento\.emitir"/);
  assert.match(fm, /Contrato Master Fleet: aprovar o rascunho/);
  assert.doesNotMatch(fm, /Boleto \(P-05\)|NFS-e \(P-11\)/);
});

test('195 caução: diálogos com o título certo e "Caução capturada" só no cartão', () => {
  const s = ler('public/contratos-extra.js');
  const cau = s.slice(s.lastIndexOf('caução da locação (085'));
  assert.ok(cau.length > 500);
  assert.doesNotMatch(cau, /titulo: 'Contratos'/, 'nenhum diálogo da caução com o título "Contratos"');
  assert.match(cau, /'Capturar caução do cartão' : 'Reter caução'/);
  assert.match(cau, /d\.method === 'cartao' \? 'Caução capturada' : 'Caução retida'/);
  assert.match(cau, /'Devolver caução ao cliente'/);
  assert.match(cau, /'Caução devolvida ao cliente'/);
  assert.doesNotMatch(cau, /aguardando P-05/);
});

test('195 fornecedor repetido: aviso de atenção (não de sucesso)', () => {
  const s = ler('public/cadastros-169.js');
  assert.match(s, /dsToast\(r\.ja_existia \? 'Já existe fornecedor com este documento: nada foi criado' : 'Fornecedor criado \(em análise\)', r\.ja_existia \? 'warn' : 'ok'\)/);
});

test('195 Decidir (prorrogação e troca): justificativa obrigatória no próprio diálogo — vazio avisa e não fecha', () => {
  const s = ler('public/rent.js');
  const just = s.match(/const justification = \(await cxPrompt\(\{[^\n]*/g) || [];
  assert.equal(just.length, 2, 'prorrogação e troca');
  for (const l of just) { assert.match(l, /obrigatorio: true/); assert.doesNotMatch(l, /titulo: 'Locações'/); }
  assert.match(s, /titulo: dec === '1' \? 'Aprovar prorrogação' : 'Rejeitar prorrogação'/);
  assert.match(s, /titulo: dec === '1' \? 'Aprovar troca de veículo' : 'Rejeitar troca de veículo'/);
  // o campo obrigatório do diálogo padrão (ds.js) recusa o vazio com aviso e mantém a janela aberta
  const ds = ler('public/ds.js');
  assert.match(ds, /if \(\(obrigatorio && !s\) \|\| s\.length < min\)/);
  assert.match(ds, /Preencha este campo para continuar\./);
  // cxPrompt deixa o campo opcional por padrão: por isso o "obrigatorio: true" precisa estar em quem chama
  assert.match(ler('public/comercial-ux.js'), /window\.cxPrompt = \(o = \{\}\) => window\.dsPrompt\(\{ obrigatorio: false, \.\.\.o/);
});

test('195 Patrimônio da frota › OS: procura pelo número da OS ou pela placa; sem dica de "usar a API"', () => {
  const s = semComentario(ler('public/patrimonio-170.js')).join('\n');
  assert.doesNotMatch(s, /use a API|número interno \(id\)/);
  assert.match(s, /Número da OS ou placa/);
  assert.match(s, /os-busca\?q=/);
  assert.match(ler('src/frota/p170-routes.js'), /r\.get\('\/os-busca'/);
});

test('195 Manual: capítulos das telas alteradas dizem o que mudou', () => {
  const pf = ler('public/manual/patrimonio-frota.json');
  assert.match(pf, /número da OS\*\* \(exemplo: OS-00012\) ou a \*\*placa\*\*/);
  assert.doesNotMatch(pf, /número interno/);
  assert.match(ler('public/manual/comercial.json'), /Preencha este campo para continuar/);
  assert.match(ler('public/manual/frota.json'), /Caução retida/);
  assert.match(ler('public/manual/fleet.json'), /substituído\*\* neste contratinho/);
});
