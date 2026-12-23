// Frente 205 — QA DE TELAS. Ferramenta de quem desenvolve: NÃO entra em `npm test` e não vai para a imagem do servidor.
//
// O que faz: sobe o servidor num banco VAZIO e temporário (empresa fictícia, ZAPDESK_DEMO=1), cadastra os dados
// FICTÍCIOS de scripts/manual-capturas-dados.mjs, entra como administrador e percorre, em cada modo de tela,
//   1. a tela inicial e o menu de módulos;
//   2. TODOS os módulos, todas as abas e as sub-abas (no celular, também o seletor "Escolher a aba");
//   3. as FICHAS e janelas de detalhe de scripts/qa-telas/roteiro.mjs (carro, multa, OS, cliente, pedido, fatura…).
// Em cada tela mede (scripts/qa-telas/medir.mjs): transbordo horizontal da página e da janela, alvo de toque menor que
// 40 px no celular, texto cortado, imagem quebrada, data crua, telefone cru, código interno em texto; e anota erro de
// JavaScript e resposta 5xx do servidor. Exceções aceitas: scripts/qa-telas/excecoes.mjs.
//
// Uso (na raiz do repositório):
//   node scripts/qa-telas/rodar.mjs                         todos os modos; relatório em qa-telas-saida/
//   node scripts/qa-telas/rodar.mjs --saida pasta           outra pasta para o relatório e as capturas
//   node scripts/qa-telas/rodar.mjs --porta 4100            porta do servidor local (padrão: uma livre)
//   node scripts/qa-telas/rodar.mjs --modos celular-390-claro,computador-escuro
//   node scripts/qa-telas/rodar.mjs --so fichas             só as fichas (ou: --so modulos; --so "Frota" filtra pelo nome)
//   node scripts/qa-telas/rodar.mjs --paralelo 2            quantos modos ao mesmo tempo (padrão 3)
//   node scripts/qa-telas/rodar.mjs --lista                 mostra os modos e as fichas do roteiro e sai
//   node scripts/qa-telas/rodar.mjs --capturar-tudo         guarda a captura de TODAS as telas (para conferir o roteiro)
//   node scripts/qa-telas/rodar.mjs --autoteste             confere as próprias medições em páginas com defeito plantado
//   node scripts/qa-telas/rodar.mjs --sessao arquivo        usa um servidor já no ar (sessao.json de manual-capturas.mjs --servidor)
// Saída: <pasta>/relatorio.json, <pasta>/resumo.txt e, só das telas COM problema, <pasta>/<modo>/<nº>-<tela>.png.
// Código de saída: 0 sem problema; 1 com problema; 2 se o roteiro não conseguiu rodar.
// Precisa de Playwright e Chrome/Chromium instalados fora do projeto (PLAYWRIGHT_DIR e CHROME apontam, se preciso).
// Como ler o relatório e como acrescentar uma ficha: docs/QA-TELAS.md.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { RAIZ, UA, acharPlaywright, acharChrome, subirServidor, clienteHttp } from '../ambiente-local.mjs';
import { semear } from '../manual-capturas-dados.mjs';
import { novaPagina, apoio } from '../manual-capturas-tela.mjs';
import { medir } from './medir.mjs';
import { FICHAS, MODULOS_EXTRAS } from './roteiro.mjs';
import { EXCECOES, RUIDO_DE_CONSOLE } from './excecoes.mjs';
import { PERMISSIONS } from '../../src/core/permissions.js';

const UA_CELULAR = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const celular = (largura, altura) => ({ viewport: { width: largura, height: altura }, celular: true, extras: { isMobile: true, hasTouch: true, userAgent: UA_CELULAR } });
export const MODOS = {
  'computador-claro': { viewport: { width: 1366, height: 768 }, tema: 'light' },
  'computador-escuro': { viewport: { width: 1366, height: 768 }, tema: 'dark' },
  'celular-390-claro': { ...celular(390, 844), tema: 'light' },
  'celular-390-escuro': { ...celular(390, 844), tema: 'dark' },
  'celular-360-claro': { ...celular(360, 740), tema: 'light' },
  'celular-360-escuro': { ...celular(360, 740), tema: 'dark' },
};

const args = process.argv.slice(2);
const valor = (n, padrao) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : padrao; };
const opcao = (n) => args.includes(`--${n}`);
const SAIDA = path.resolve(valor('saida', 'qa-telas-saida'));
const PORTA = Number(valor('porta', 0)) || 0;
const PARALELO = Math.max(1, Number(valor('paralelo', 3)) || 3);
const SO = valor('so', '');
const SESSAO = valor('sessao', '');
const TUDO = opcao('capturar-tudo');
const modosPedidos = valor('modos', '') ? valor('modos', '').split(',').map((m) => m.trim()).filter(Boolean) : Object.keys(MODOS);

if (opcao('lista')) {
  console.log(`Modos: ${Object.keys(MODOS).join(', ')}\n\nFichas do roteiro (${FICHAS.length}):`);
  for (const f of FICHAS) console.log(`  ${f.nome}${f.so ? ` (só ${f.so})` : ''}`);
  process.exit(0);
}
const desconhecidos = modosPedidos.filter((m) => !MODOS[m]);
if (desconhecidos.length) { console.error(`Modo desconhecido: ${desconhecidos.join(', ')}. Modos: ${Object.keys(MODOS).join(', ')}`); process.exit(2); }

const slug = (t) => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 70);
const ignorar = EXCECOES.map((e) => ({ tipo: e.tipo, texto: e.texto ? e.texto.source : '', flags: e.texto ? e.texto.flags : '', dentro: e.dentro || null }));

/** Percorre um modo de tela inteiro. Devolve { modo, telas: [{ tela, problemas, avisos, captura? }], falhas }. */
async function percorrer(browser, nomeModo, { base, cookies, dados, api }) {
  const modo = MODOS[nomeModo];
  const { ctx, page } = await novaPagina(browser, { base, cookies, UA, viewport: modo.viewport, tema: modo.tema, extras: modo.extras || {} });
  const A = apoio(page, base);
  A.api = api; A.celular = !!modo.celular; A.contexto = ctx;
  const pasta = path.join(SAIDA, nomeModo);
  const telas = []; const falhas = [];
  let erros = []; const abertas = new Set();
  const vigiar = (p) => {
    p.on('pageerror', (e) => erros.push({ tipo: 'erro-js', detalhe: String(e.message).slice(0, 300) }));
    p.on('console', (m) => { if (m.type() !== 'error') return; const t = m.text().slice(0, 300); if (!RUIDO_DE_CONSOLE.some((r) => r.test(t))) erros.push({ tipo: 'erro-js', detalhe: `console: ${t}` }); });
    p.on('response', (r) => { if (r.status() >= 500) erros.push({ tipo: 'erro-5xx', detalhe: `${r.request().method()} ${r.url().replace(base, '')} → ${r.status()}` }); });
    // chamadas em andamento (o canal de eventos fica sempre aberto: não conta)
    const conta = (r) => !['eventsource', 'websocket', 'media'].includes(r.resourceType());
    p.on('request', (r) => { if (conta(r)) abertas.add(r); });
    p.on('requestfinished', (r) => abertas.delete(r));
    p.on('requestfailed', (r) => abertas.delete(r));
  };
  vigiar(page);
  if (modo.tema === 'dark') await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });

  /** Espera a tela assentar: nenhuma chamada ao servidor em andamento por 300 ms (no máximo 5 s). */
  const assentar = async (p = page) => {
    let calmo = 0;
    for (let i = 0; i < 50 && calmo < 3; i++) { await p.waitForTimeout(100); calmo = abertas.size === 0 ? calmo + 1 : 0; }
    abertas.clear();
  };
  /** Mede a tela que está aberta e guarda o resultado com este nome. */
  const tela = async (nome, p = page) => {
    await assentar(p);
    await p.evaluate(() => document.querySelectorAll('.ds-toast, .toast').forEach((t) => t.remove())).catch(() => {});
    let m;
    try { m = await p.evaluate(medir, { celular: !!modo.celular, largura: modo.viewport.width, permissoes: Object.keys(PERMISSIONS), ignorar }); } catch (err) { m = { problemas: [{ tipo: 'navegacao', detalhe: `não deu para medir: ${String(err.message).split('\n')[0]}` }], avisos: [] }; }
    const reg = { tela: nome, janela: m.janela, problemas: [...m.problemas, ...erros], avisos: m.avisos };
    erros = [];
    if (reg.problemas.length || TUDO) {
      fs.mkdirSync(pasta, { recursive: true });
      reg.captura = path.join(nomeModo, `${String(telas.length + 1).padStart(3, '0')}-${slug(nome)}.png`);
      await p.screenshot({ path: path.join(SAIDA, reg.captura), animations: 'disabled' }).catch(() => { delete reg.captura; });
    }
    telas.push(reg);
    return reg;
  };
  A.tela = tela; A.assentar = assentar; A.vigiar = vigiar;

  /** Abas visíveis da janela aberta por último: [{ chave, rotulo }] (a chave acha o mesmo botão depois). */
  const abas = () => page.evaluate(() => {
    const d = [...document.querySelectorAll('dialog[open]')].pop(); if (!d) return [];
    return [...d.querySelectorAll('nav.tabs button, nav.ds-tabs button, [role=tablist] button, [role=tab]')].filter((b) => b.getClientRects().length && !b.disabled)
      .map((b) => ({ chave: `${b.closest('nav, [role=tablist]')?.id || ''}|${JSON.stringify(b.dataset)}|${b.textContent.trim()}`, rotulo: b.textContent.replace(/\s+/g, ' ').trim().slice(0, 40) }));
  });
  const clicarAba = (chave) => page.evaluate((k) => {
    const d = [...document.querySelectorAll('dialog[open]')].pop(); if (!d) return false;
    const b = [...d.querySelectorAll('nav.tabs button, nav.ds-tabs button, [role=tablist] button, [role=tab]')].find((x) => `${x.closest('nav, [role=tablist]')?.id || ''}|${JSON.stringify(x.dataset)}|${x.textContent.trim()}` === k);
    if (!b) return false;
    b.scrollIntoView({ inline: 'center', block: 'nearest' }); b.click(); return true;
  }, chave);
  /** Percorre as abas da janela aberta e, em cada uma, as sub-abas que aparecerem. */
  A.percorrerAbas = async (prefixo) => {
    const nivel1 = await abas();
    const vistas = new Set(nivel1.map((a) => a.chave));
    for (const a of nivel1) {
      if (!(await clicarAba(a.chave))) continue;
      await tela(`${prefixo} › ${a.rotulo}`);
      for (const s of (await abas()).filter((x) => !vistas.has(x.chave))) {
        vistas.add(s.chave);
        if (!(await clicarAba(s.chave))) continue;
        await tela(`${prefixo} › ${a.rotulo} › ${s.rotulo}`);
      }
    }
    // no celular alguns módulos trocam a barra de abas por uma lista ("Escolher a aba")
    const n = await page.evaluate(() => { const d = [...document.querySelectorAll('dialog[open]')].pop(); const s = d && d.querySelector('select[aria-label="Escolher a aba"]'); return s && s.getClientRects().length ? s.options.length : 0; });
    for (let i = 0; i < n; i++) {
      const rot = await page.evaluate((k) => { const d = [...document.querySelectorAll('dialog[open]')].pop(); const s = d && d.querySelector('select[aria-label="Escolher a aba"]'); if (!s || !s.options[k]) return null; s.value = s.options[k].value; s.dispatchEvent(new Event('change', { bubbles: true })); return s.options[k].textContent.replace(/\s+/g, ' ').trim().slice(0, 40); }, i);
      if (rot) await tela(`${prefixo} › (lista de abas) ${rot}`);
    }
  };
  const passo = async (nome, fazer) => {
    try { await fazer(); } catch (err) {
      falhas.push(`${nome}: ${String(err.message).split('\n')[0]}`);
      telas.push({ tela: nome, problemas: [{ tipo: 'navegacao', detalhe: `o roteiro não chegou nesta tela: ${String(err.message).split('\n')[0]}` }, ...erros], avisos: [] });
      erros = [];
    }
  };
  const quer = (grupo, nome) => !SO || SO === grupo || (SO !== 'fichas' && SO !== 'modulos' && nome.toLowerCase().includes(SO.toLowerCase()));

  // ------------------------------------------------------------------ 1. tela inicial e menu de módulos
  if (quer('modulos', 'Início')) {
    await passo('Início', async () => { await A.fechar(); await tela('Início'); });
    if (modo.celular) await passo('Menu de módulos', async () => { await A.clicar('#btnMore', { espera: 400 }); await tela('Menu de módulos'); });
  }
  // ------------------------------------------------------------------ 2. módulos, abas e sub-abas
  const listarModulos = () => page.evaluate((extras) => [...window.MODULOS_SAL.flatMap((m) => m.itens), ...extras].map((s) => { const b = document.querySelector(s); return b && !b.classList.contains('hidden') ? { btn: s, nome: (b.querySelector('.rl')?.textContent || b.getAttribute('title') || b.textContent || s).replace(/\s+/g, ' ').trim().split(':')[0].slice(0, 30) } : null; }).filter(Boolean), MODULOS_EXTRAS);
  // Os botões dos módulos aparecem aos poucos (dependem das permissões e do que a empresa tem ligado): a lista só vale
  // quando para de mudar. Sem esta espera, um modo que começa cedo pula módulos inteiros sem acusar nada.
  let modulos = await listarModulos();
  for (let iguais = 0, i = 0; iguais < 4 && i < 40; i++) {
    await page.waitForTimeout(500);
    const agora = await listarModulos();
    iguais = agora.length === modulos.length && agora.every((m, k) => m.btn === modulos[k].btn) ? iguais + 1 : 0;
    modulos = agora;
  }
  for (const m of modulos) {
    if (!quer('modulos', m.nome)) continue;
    await passo(m.nome, async () => {
      await A.fechar();
      await page.evaluate((s) => document.querySelector(s).click(), m.btn);
      await page.waitForTimeout(500);
      await tela(m.nome);
      if (await page.evaluate(() => document.querySelectorAll('dialog[open]').length)) await A.percorrerAbas(m.nome);
    });
  }
  // ------------------------------------------------------------------ 3. fichas e janelas de detalhe
  for (const f of FICHAS) {
    if (!quer('fichas', f.nome)) continue;
    if (f.so === 'celular' && !modo.celular) continue;
    if (f.so === 'computador' && modo.celular) continue;
    await passo(`Ficha: ${f.nome}`, async () => { await A.fechar(); await f.ir(A, dados, (sub, p) => tela(`Ficha: ${f.nome}${sub ? ` › ${sub}` : ''}`, p)); });
  }
  await ctx.close();
  return { modo: nomeModo, telas, falhas };
}

if (opcao('autoteste')) { // confere as próprias medições em páginas com defeito plantado (sem servidor)
  const { autoteste } = await import('./autoteste.mjs');
  const { chromium } = acharPlaywright();
  const nav = await chromium.launch({ executablePath: acharChrome(), headless: true });
  console.log('Autoteste das medições:');
  const falhas = await autoteste(nav, ignorar);
  await nav.close();
  console.log(falhas.length ? `\n${falhas.length} medição(ões) com defeito.` : '\nTodas as medições acusam o que devem.');
  process.exit(falhas.length ? 2 : 0);
}

const dataDir = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'qa-telas-'));
let servidor = null; let browser = null; let saida = 0;
const inicio = Date.now();
try {
  fs.mkdirSync(SAIDA, { recursive: true });
  for (const n of fs.readdirSync(SAIDA)) if (MODOS[n] || n === 'relatorio.json' || n === 'resumo.txt') fs.rmSync(path.join(SAIDA, n), { recursive: true, force: true }); // rodada anterior
  let api; let dados; let base;
  if (SESSAO) { // servidor que já está no ar (node scripts/manual-capturas.mjs --servidor): útil ao escrever uma ficha nova
    const s = JSON.parse(fs.readFileSync(SESSAO, 'utf8'));
    base = s.base; dados = s.dados; api = { cookies: s.cookies, falhas: [] };
    console.log(`Usando o servidor que já está no ar em ${base}`);
  } else {
    servidor = await subirServidor(dataDir, { porta: PORTA, demo: true });
    base = servidor.base;
    console.log(`Servidor do QA no ar (PID ${servidor.child.pid}) em ${base} — banco temporário em ${dataDir}`);
    api = await clienteHttp(base);
    dados = await semear(api, { dataDir });
    if (api.falhas.length) console.log(`Dados fictícios: ${api.falhas.length} chamada(s) recusada(s) pelo servidor:\n  ${api.falhas.join('\n  ')}`);
  }
  const { chromium } = acharPlaywright();
  browser = await chromium.launch({ executablePath: acharChrome(), headless: true, args: ['--lang=pt-BR'], env: { ...process.env, LANG: 'pt_BR.UTF-8', LANGUAGE: 'pt_BR', LC_ALL: 'pt_BR.UTF-8' } });
  const fila = [...modosPedidos]; const resultados = [];
  const trabalhar = async () => { for (let m = fila.shift(); m; m = fila.shift()) { const t0 = Date.now(); const r = await percorrer(browser, m, { base, cookies: api.cookies, dados, api }); r.segundos = Math.round((Date.now() - t0) / 1000); resultados.push(r); console.log(`  ${m}: ${r.telas.length} telas, ${r.telas.filter((t) => t.problemas.length).length} com problemas (${r.segundos} s)`); } };
  await Promise.all(Array.from({ length: Math.min(PARALELO, fila.length) }, trabalhar));
  resultados.sort((a, b) => modosPedidos.indexOf(a.modo) - modosPedidos.indexOf(b.modo));

  // ------------------------------------------------------------------ relatório
  // Cobertura igual entre os modos do mesmo aparelho: tela que um modo abriu e o outro não é falha do roteiro naquele modo.
  for (const celular of [false, true]) {
    const grupo = resultados.filter((r) => !!MODOS[r.modo].celular === celular);
    const todas = new Set(grupo.flatMap((r) => r.telas.map((t) => t.tela)));
    for (const r of grupo) {
      const tem = new Set(r.telas.map((t) => t.tela));
      const faltam = [...todas].filter((t) => !tem.has(t));
      if (faltam.length) r.telas.push({ tela: 'Cobertura do roteiro', janela: null, problemas: [{ tipo: 'navegacao', detalhe: `${faltam.length} tela(s) abertas em outro modo não foram abertas neste: ${faltam.slice(0, 8).join(' | ')}${faltam.length > 8 ? ' …' : ''}` }], avisos: [] });
    }
  }
  const linhas = []; let total = 0; let comProblema = 0; const porTipo = {};
  for (const r of resultados) {
    const ruins = r.telas.filter((t) => t.problemas.length);
    total += r.telas.length; comProblema += ruins.length;
    linhas.push(`\n== ${r.modo} — telas: ${r.telas.length}; com problemas: ${ruins.length}`);
    for (const t of ruins) {
      linhas.push(`  ${t.tela}${t.captura ? `  [${t.captura}]` : ''}`);
      for (const p of t.problemas) { porTipo[p.tipo] = (porTipo[p.tipo] || 0) + 1; linhas.push(`      ${p.tipo}: ${p.detalhe}`); }
    }
  }
  const tipos = Object.entries(porTipo).sort((a, b) => b[1] - a[1]).map(([t, n]) => `${t} ${n}`).join(', ');
  const cabeca = `telas: ${total}; com problemas: ${comProblema}${tipos ? `\npor tipo (telas × ocorrências): ${tipos}` : ''}\nmodos: ${resultados.map((r) => `${r.modo} ${r.telas.length}/${r.telas.filter((t) => t.problemas.length).length}`).join('; ')}\nduração: ${Math.round((Date.now() - inicio) / 1000)} s`;
  fs.writeFileSync(path.join(SAIDA, 'relatorio.json'), JSON.stringify({ quando: new Date().toISOString(), telas: total, com_problemas: comProblema, por_tipo: porTipo, dados_recusados: api.falhas, modos: resultados }, null, 1));
  fs.writeFileSync(path.join(SAIDA, 'resumo.txt'), `${cabeca}\n${linhas.join('\n')}\n`);
  console.log(`\n${cabeca}\nRelatório: ${path.join(SAIDA, 'relatorio.json')} e ${path.join(SAIDA, 'resumo.txt')}`);
  if (comProblema) saida = 1;
} catch (err) {
  saida = 2;
  console.error(err);
  if (servidor) console.error(servidor.out.logs.slice(-1500));
} finally {
  if (browser) await browser.close().catch(() => {});
  if (servidor && servidor.child.exitCode == null) { servidor.child.kill('SIGTERM'); await new Promise((r) => { servidor.child.once('exit', r); setTimeout(r, 5000); }); }
  fs.rmSync(dataDir, { recursive: true, force: true });
}
process.exit(saida);
