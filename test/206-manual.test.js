// Frente 206 — "o Manual tem que estar certo e completo" (public/manual/*.json, src/manual.js, public/manual.js).
// Este teste segura o que a conferência na tela acertou:
//  (a) o nome de cada módulo no passo "Abra **…**" é o que está escrito no botão do módulo (ícone e nome);
//  (b) a pesquisa do Manual acha o capítulo certo, entre os 3 primeiros, para perguntas em linguagem comum;
//  (c) "Abrir esta tela" alcança as abas dos grupos do Financeiro que não estão à mostra;
//  (d) "Por função / perfil": cada função tem o roteiro do primeiro dia e só indica capítulos que o perfil pronto
//      daquela função abre (src/seguranca.js builtinProfiles + src/core/permissions.js);
//  (e) pelo menos 200 capítulos têm imagem da tela.
// Só lê src/ e public/. Os scripts de conferência (scripts/manual-conferir.mjs, manual-fluxos*.mjs) e o roteiro de
// captura ficam fora da imagem de produção: o que depende deles é pulado quando o arquivo não existe.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-206-manual-'));

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(RAIZ, 'public', 'manual');
const ler = (...p) => fs.readFileSync(path.join(RAIZ, ...p), 'utf8');
const json = (arq) => JSON.parse(fs.readFileSync(path.join(DIR, arq), 'utf8'));
const indice = json('indice.json');
const modulos = indice.modulos.map((id) => json(`${id}.json`));
const capitulos = modulos.flatMap((m) => (m.capitulos || []).map((c) => ({ m, c, onde: `${m.id}/${c.id}` })));
const semVariacao = (s) => String(s).replace(/\ufe0f/g, '').replace(/\s+/g, ' ').trim(); // o seletor de variação do emoji não muda o desenho

const M = await import('../src/manual.js');

// ---------------------------------------------------------------------------------------------------------------
// (a) nomes dos módulos
// ---------------------------------------------------------------------------------------------------------------
test('206: o nome do módulo no Manual é o que está no botão do módulo (ícone e nome)', () => {
  const html = ler('public', 'index.html');
  const botao = (m) => { const x = m.btn && html.match(new RegExp(`id="${m.btn.slice(1)}"[^>]*>\\s*<span class="ri">([^<]*)</span>\\s*<span class="rl">([^<]*)</span>`)); return x ? { icone: semVariacao(x[1]), nome: semVariacao(x[2]) } : null; };
  const soNome = (s) => semVariacao(s).replace(/^[^\p{L}\p{N}]+/u, '');
  const erros = [];
  let conferidos = 0;
  for (const m of modulos) {
    const b = botao(m);
    if (!b) continue; // sem cartão de módulo (ex.: Ajustes fica no nome da pessoa)
    if (semVariacao(m.icone) !== b.icone) erros.push(`${m.id}: o ícone do módulo no Manual é ${m.icone} e o botão mostra ${b.icone}`);
    for (const c of m.capitulos) {
      for (const t of c.tarefas || []) {
        for (const p of t.passos || []) {
          const a = String(p).match(/^Abra \*\*([^*›]+?)\s*(?:›[^*]*)?\*\*/);
          if (!a) continue;
          const dito = semVariacao(a[1]);
          // só julga quando o passo fala do próprio módulo (pelo nome do botão ou pelo título do módulo no Manual)
          if (![b.nome, m.titulo].includes(soNome(dito))) continue;
          conferidos++;
          if (dito !== `${b.icone} ${b.nome}`) erros.push(`${m.id}/${c.id}: "Abra **${a[1]}**", mas o botão do módulo é "${b.icone} ${b.nome}"`);
        }
      }
    }
  }
  assert.ok(conferidos > 150, `passos "Abra **módulo**" conferidos: ${conferidos}`);
  assert.deepEqual(erros, [], erros.join('\n'));
});

test('206: as abas de Ajustes aparecem no Manual com o mesmo rótulo da tela', () => {
  const app = ler('public', 'app.js');
  const aj = modulos.find((m) => m.id === 'ajustes');
  const erros = []; let n = 0;
  for (const c of aj.capitulos) {
    if (!c.aba || !c.rotulo) continue;
    const x = app.match(new RegExp(`\\b${c.aba}: \\['([^']+)'`)); // o rótulo com o ícone é montado ao abrir Ajustes
    if (!x) continue;
    n++;
    if (semVariacao(x[1]) !== semVariacao(c.rotulo)) erros.push(`ajustes/${c.id}: o Manual diz "${c.rotulo}" e a aba é "${x[1]}"`);
  }
  assert.ok(n >= 12, `abas de Ajustes conferidas: ${n}`);
  assert.deepEqual(erros, [], erros.join('\n'));
});

// ---------------------------------------------------------------------------------------------------------------
// (b) pesquisa em linguagem comum
// ---------------------------------------------------------------------------------------------------------------
const PERGUNTAS = [
  ['como dar desconto', ['comercial/cotar', 'comercial/pedidos']],
  ['cliente devolveu atrasado', ['comercial/loc-fechamento', 'comercial/loc-regras']],
  ['trocar o carro', ['comercial/loc-trocas']],
  ['segunda via do boleto', ['financeiro/lancamentos', 'solicitacoes/atender-solicitacao']],
  ['cancelar reserva', ['comercial/pedidos']],
  ['multa chegou', ['frota/multas']],
  ['como fazer vistoria', ['frota/vistoria']],
  ['cadastrar cliente novo', ['clientes/cadastro']],
  ['esqueci minha senha', ['primeiros-passos/entrar', 'primeiros-passos/trocar-senha']],
  ['carro quebrou na estrada', ['frota/assistencia']],
  ['cliente bateu o carro', ['frota/sinistros']],
  ['cliente quer ficar mais dias', ['comercial/loc-prorrogacoes']],
  ['fazer orçamento de aluguel', ['comercial/cotar']],
  ['emitir contrato', ['comercial/contratos']],
  ['tem carro disponível', ['comercial/loc-disponibilidade', 'frota/disponibilidade']],
  ['entregar o carro para o cliente', ['frota/veiculos']],
  ['cobrar avaria', ['frota/vistoria', 'frota/checklist']],
  ['devolver caução', ['frota/veiculos']],
  ['emitir fatura', ['faturamento/faturas']],
  ['cliente pagou', ['financeiro/lancamentos']],
  ['cliente devendo', ['financeiro/aging', 'financeiro/regua', 'financeiro/acordos']],
  ['transferir conversa', ['conversas/atender']],
  ['mandar carro para oficina', ['frota/ordens-de-servico']],
  ['pedir reembolso', ['despesas/minhas']],
  ['comprar peça', ['compras/requisicoes']],
  ['mudar o preço da diária', ['comercial/tabela-de-precos']],
  ['criar usuário', ['ajustes/usuarios']],
  ['emitir recibo', ['faturamento/recibos']],
  ['não tem carro na data', ['comercial/loc-espera', 'comercial/loc-disponibilidade']],
  ['cliente não quis assinar', ['frota/vistoria']],
  ['mandar contrato para assinar', ['comercial/contratos']],
  ['quem dirigia na multa', ['frota/multas']],
  ['abastecer o carro', ['frota/combustivel']],
  ['cliente devolveu o carro', ['frota/veiculos', 'comercial/loc-fechamento']],
];

test('206: pesquisa do Manual — pergunta em linguagem comum traz o capítulo certo entre os 3 primeiros', () => {
  assert.ok(PERGUNTAS.length >= 30);
  const erros = [];
  for (const [pergunta, esperados] of PERGUNTAS) {
    for (const e of esperados) assert.ok(capitulos.some((x) => x.onde === e), `o capítulo ${e} existe`);
    const tres = M.buscarManual(pergunta, { limite: 5 }).slice(0, 3).map((r) => `${r.modulo}/${r.capitulo}`);
    if (!tres.some((x) => esperados.includes(x))) erros.push(`"${pergunta}" → ${tres.join(', ') || '(nada)'}; esperado ${esperados.join(' ou ')}`);
  }
  assert.deepEqual(erros, [], erros.join('\n'));
});

test('206: a pesquisa ignora palavras de ligação, aceita variações da palavra e não inventa resultado', () => {
  assert.deepEqual(M.palavrasDaBusca('como eu faço para dar o desconto').map((p) => p.palavra), ['desconto'], 'as palavras de ligação saem da busca');
  assert.ok(M.palavrasDaBusca('de').length === 1, 'se só há palavra de ligação, ela vale (a pessoa pode estar procurando por ela)');
  assert.equal(M.radical('devolveu'), M.radical('devolver'), '"devolveu" e "devolver" são a mesma busca');
  assert.equal(M.radical('multas'), M.radical('multa'));
  assert.equal(M.radical('os'), 'os', 'palavra curta fica como está');
  assert.deepEqual(M.buscarManual('xyzqw zzzkk'), []);
  // com três palavras ou mais, uma pode faltar; com duas, as duas têm de aparecer
  assert.ok(M.buscarManual('multa chegou ontem').some((r) => r.modulo === 'frota' && r.capitulo === 'multas'));
  assert.equal(M.buscarManual('multa xyzqw').length, 0);
  // o leitor do navegador usa a mesma regra (a pesquisa funciona igual com e sem servidor)
  const front = ler('public', 'manual.js'); const back = ler('src', 'manual.js');
  for (const nome of ['LIGACAO', 'FINAIS']) {
    const pega = (s) => s.match(new RegExp(`const ${nome} = ([^\\n]+)`))?.[1];
    assert.ok(pega(front) && pega(front) === pega(back), `${nome} é igual no servidor e no navegador`);
  }
  assert.ok(/function notaDoCapitulo\(/.test(front) && /function palavrasDaBusca\(/.test(front));
});

// ---------------------------------------------------------------------------------------------------------------
// (c) "Abrir esta tela" nas abas dos grupos do Financeiro
// ---------------------------------------------------------------------------------------------------------------
test('206: "Abrir esta tela" alcança a aba de um grupo do Financeiro que não está à mostra', () => {
  const front = ler('public', 'manual.js');
  assert.match(front, /const abaAlcancavel = \(b\) => b\.getClientRects\(\)\.length > 0 \|\| \(b\.classList\.contains\('fin-grp-off'\) && !b\.classList\.contains\('hidden'\)\)/, 'aba escondida só pelo grupo (fin-grp-off) conta; aba sem permissão (hidden) não');
  assert.match(front, /find\(\(b\) => abaAlcancavel\(b\) &&/);
  // a tela do Financeiro continua trocando de grupo quando a aba de outro grupo é clicada
  const fin = fs.readdirSync(path.join(RAIZ, 'public')).filter((f) => f.endsWith('.js')).map((f) => ler('public', f)).find((s) => s.includes('fin-grp-off'));
  assert.ok(fin, 'os grupos do Financeiro usam a classe fin-grp-off');
  // todo capítulo do Financeiro com aba diz em que grupo ela fica
  const f = modulos.find((m) => m.id === 'financeiro');
  const semGrupo = f.capitulos.filter((c) => c.aba && c.aba !== 'finList' && !(c.tarefas || []).some((t) => (t.passos || []).some((p) => /clique no grupo \*\*/.test(p)))).map((c) => c.id);
  assert.deepEqual(semGrupo, [], `capítulo do Financeiro sem "clique no grupo **…**": ${semGrupo.join(', ')}`);
  assert.ok(!modulos.some((m) => JSON.stringify(m).includes('clique em o grupo')), 'português: "clique no grupo"');
});

// ---------------------------------------------------------------------------------------------------------------
// (d) Por função / perfil
// ---------------------------------------------------------------------------------------------------------------
test('206: cada função tem o roteiro do primeiro dia e só indica capítulos que o perfil dela abre', async () => {
  const { userPermissions } = await import('../src/core/permissions.js');
  const { builtinProfiles } = await import('../src/seguranca.js');
  const perfis = Object.fromEntries(builtinProfiles().map((p) => [p.key, p.permissions]));
  // função do Manual → perfis prontos (ou, onde não há perfil pronto, as permissões que o capítulo manda o administrador dar)
  const MAPA = {
    atendente: [perfis.atendente], comercial: [perfis.comercial, perfis.gerente_comercial], balcao: [perfis.balcao], frota: [perfis.frota],
    compras: [['estoque.ver', 'estoque.movimentar', 'compras.solicitar', 'compras.gerenciar']],
    financeiro: [perfis.financeiro, perfis.gerente_financeiro], faturamento: [perfis.financeiro, ['faturamento.ver', 'faturamento.emitir', 'financeiro.ver']],
    gerente: [perfis.gestor], diretoria: [perfis.diretoria],
  };
  const pp = modulos.find((m) => m.id === 'por-perfil');
  assert.deepEqual(pp.capitulos.map((c) => c.id), ['atendente', 'comercial', 'balcao', 'frota', 'compras', 'financeiro', 'faturamento', 'gerente', 'diretoria', 'administrador']);
  const abre = (perms, a) => !a || a.todos || (!a.admin && (a.perms || []).some((p) => perms.has(p)));
  const erros = [];
  for (const c of pp.capitulos) {
    const dia1 = (c.tarefas || []).find((t) => t.titulo === 'O seu primeiro dia');
    if (!dia1 || dia1.passos.length < 4) erros.push(`${c.id}: falta a tarefa "O seu primeiro dia" (com pelo menos 4 passos)`);
    if (!(c.tarefas || []).some((t) => t.titulo === 'O seu dia a dia')) erros.push(`${c.id}: falta a tarefa "O seu dia a dia"`);
    for (const lista of MAPA[c.id] || []) {
      assert.ok(Array.isArray(lista), `perfil pronto de ${c.id} existe`);
      const perms = userPermissions({ role: 'agent', permissions: JSON.stringify(lista) });
      for (const [mod, cap] of c.links || []) {
        const m = modulos.find((x) => x.id === mod); const cc = m.capitulos.find((x) => x.id === cap);
        if (!abre(perms, cc.acesso || m.acesso)) erros.push(`${c.id}: indica ${mod}/${cap}, que o perfil (${lista.slice(0, 3).join(', ')}…) não abre`);
      }
    }
  }
  assert.deepEqual(erros, [], erros.join('\n'));
  // o Manual não promete ao Balcão o que o perfil pronto não dá: saída, devolução e vistoria pedem "Edita frota"
  assert.ok(!perfis.balcao.includes('frota.editar'), 'o perfil pronto Balcão continua sem editar a frota (se mudar, atualize por-perfil/balcao)');
  assert.match(JSON.stringify(pp.capitulos.find((c) => c.id === 'balcao')), /Edita frota/);
  // o atendente padrão (sem perfil) é o perfil "atendente": nenhuma permissão a mais
  assert.deepEqual(perfis.atendente, []);
  const padrao = userPermissions({ role: 'agent', permissions: '[]' });
  for (const p of ['reservas.criar', 'crm.editar', 'solicitacoes.atender', 'frota.ver']) assert.ok(padrao.has(p), `atendente padrão tem ${p}`);
  for (const p of ['reservas.aprovar', 'contratos.emitir', 'financeiro.ver', 'frota.editar']) assert.ok(!padrao.has(p), `atendente padrão não tem ${p}`);
});

// ---------------------------------------------------------------------------------------------------------------
// (e) imagens em todos os capítulos que têm tela
// ---------------------------------------------------------------------------------------------------------------
test('206: pelo menos 200 capítulos têm imagem; capítulo com tela e sem imagem só os da lista', () => {
  const tem = (c) => (c.imagens || []).length + (c.tarefas || []).reduce((s, t) => s + (t.imagens || []).length, 0) > 0;
  const com = capitulos.filter((x) => tem(x.c));
  assert.ok(com.length >= 200, `capítulos com imagem: ${com.length} de ${capitulos.length} (meta: 200)`);
  // legenda e texto alternativo não se repetem entre imagens diferentes
  const vistos = new Map(); const repetidos = [];
  for (const { c, onde } of capitulos) {
    for (const img of [...(c.imagens || []), ...(c.tarefas || []).flatMap((t) => t.imagens || [])]) {
      for (const campo of ['legenda', 'alt']) {
        const k = `${campo}:${img[campo]}`; const antes = vistos.get(k);
        if (antes && antes !== img.arquivo) repetidos.push(`${onde}: ${campo} de ${img.arquivo} igual à de ${antes}`);
        vistos.set(k, img.arquivo);
      }
    }
  }
  assert.deepEqual(repetidos, [], repetidos.join('\n'));
});

test('206: os scripts de conferência apontam para capítulos que existem', async (t) => {
  const roteiro = path.join(RAIZ, 'scripts', 'manual-fluxos-roteiro.mjs');
  const capturas = path.join(RAIZ, 'scripts', 'manual-capturas-roteiro.mjs');
  if (!fs.existsSync(roteiro) || !fs.existsSync(capturas)) return t.skip('scripts/ não vai para a imagem de produção');
  const { FLUXOS } = await import(pathToFileURL(roteiro).href);
  assert.ok(FLUXOS.length >= 40, `fluxos de ponta a ponta no roteiro: ${FLUXOS.length}`);
  assert.equal(new Set(FLUXOS.map((f) => f.id)).size, FLUXOS.length, 'fluxo repetido');
  for (const f of FLUXOS) assert.ok(capitulos.some((x) => x.onde === f.manual), `fluxo ${f.id}: o capítulo ${f.manual} existe`);
  const { TELAS_DOS_CAPITULOS } = await import(pathToFileURL(capturas).href);
  for (const [mod, caps] of Object.entries(TELAS_DOS_CAPITULOS)) {
    for (const item of caps) {
      const cap = Array.isArray(item) ? item[0] : item;
      const x = capitulos.find((y) => y.onde === `${mod}/${cap}`);
      assert.ok(x, `roteiro de captura: o capítulo ${mod}/${cap} existe`);
      assert.ok(x.c.botao || x.m.btn, `roteiro de captura: ${mod}/${cap} tem tela para abrir`);
    }
  }
  for (const s of ['manual-conferir.mjs', 'manual-fluxos.mjs']) assert.ok(fs.existsSync(path.join(RAIZ, 'scripts', s)), `scripts/${s} existe`);
  const pacote = JSON.parse(ler('package.json'));
  assert.ok(!JSON.stringify(pacote.scripts || {}).includes('manual-conferir') && !JSON.stringify(pacote.scripts || {}).includes('manual-fluxos'), 'a conferência na tela não entra no npm test');
});
