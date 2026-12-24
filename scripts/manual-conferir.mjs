// Frente 206 — CONFERÊNCIA DO MANUAL NA TELA (P-185b). Ferramenta de quem desenvolve; fora do `npm test` e da imagem.
//
// O que faz: sobe o servidor num banco VAZIO e temporário com os dados fictícios das capturas
// (scripts/manual-capturas-dados.mjs), entra como administrador e, para CADA capítulo do Manual:
//   1. abre o capítulo no Manual e clica em "Abrir esta tela" (o mesmo caminho que a pessoa faz);
//   2. confere que abriu a janela do módulo, que a aba do capítulo ficou ativa e que o rótulo da aba é o do Manual;
//   3. junta o texto da tela (o que está à vista, os campos, as dicas) e sai clicando nos botões, nas linhas e nas
//      sub-abas daquela aba (menos os que apagam), juntando também o texto de cada janela que abre;
//   4. confere cada nome em **negrito** do capítulo contra esse texto.
// Resultado de cada nome:
//   ok        apareceu na tela do capítulo, escrito igual
//   trecho    apareceu na tela, mas dentro de um texto maior (não é o nome inteiro de um botão ou campo)
//   quase     é um botão/aba/campo da tela, mas com outra grafia (emoji, maiúscula, acento ou pontuação diferente) —
//             o relatório mostra como está na tela, para o Manual copiar
//   outra     não apareceu nesta tela, mas existe igual em outra tela do sistema (tela inicial, outro capítulo)
//   codigo    não apareceu em tela nenhuma durante a conferência, mas o texto existe no código das telas (aparece só em
//             certa situação: um estado do pedido, uma mensagem, um botão que depende do dado)
//   site      não está no sistema, mas existe no site público (site-aluguenasal/): Minha conta, Área do fornecedor
//   manual    é o título de um módulo ou de um capítulo do próprio Manual ("veja o capítulo **…**")
//   regra     não é nome de tela: é ênfase de uma regra, de uma ação ou de um aviso (frente 217, P-214b). Só vale para
//             as frases listadas, capítulo por capítulo, em scripts/manual-conferir-enfase.json — lista conferida à mão
//   falta     não foi achado em lugar nenhum — o Manual está errado ou a tela mudou
// A ordem importa (frente 223): primeiro o nome escrito IGUAL (nesta tela, em outra tela, no código); só quando não há
// igual em lugar nenhum é que vale o parecido ("quase"). Se o nome é igual ao de outra tela E parecido com um rótulo
// desta, sai "outra"/"codigo" com o rótulo desta tela anotado ao lado (o Manual pode estar citando a outra tela).
// "…" dentro do negrito vale por qualquer trecho curto (o número do pedido, o nome da pessoa, o valor).
//
// Uso (na raiz do repositório):
//   node scripts/manual-conferir.mjs                 confere todos os capítulos
//   node scripts/manual-conferir.mjs frota comercial só os módulos citados (id do arquivo em public/manual/)
//   node scripts/manual-conferir.mjs --raso          não sai clicando: só a aba aberta (rápido)
//   node scripts/manual-conferir.mjs --parte=1/3     só um terço dos módulos (rode 1/3, 2/3 e 3/3 ao mesmo tempo)
//   node scripts/manual-conferir.mjs --saida=pasta   onde gravar conferencia.json e conferencia.md (padrão: TMPDIR)
// Precisa de Playwright e de um Chrome, como as capturas (docs/MANUAL.md). Nunca rode contra a produção: o script
// clica em tudo que acha, e por isso só usa o banco temporário que ele mesmo cria e apaga.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { semear } from './manual-capturas-dados.mjs';
import { acharPlaywright, acharChrome, subirServidor, clienteHttp, UA } from './ambiente-local.mjs';
import { novaPagina } from './manual-capturas-tela.mjs';

const RAIZ = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const opcao = (n) => args.includes(`--${n}`);
const valor = (n) => (args.find((a) => a.startsWith(`--${n}=`)) || '').split('=').slice(1).join('=');
const filtros = args.filter((a) => !a.startsWith('--'));
const RASO = opcao('raso');
const MAX_CLIQUES = Number(valor('cliques') || 28);
const [PARTE, PARTES] = (valor('parte') || '1/1').split('/').map(Number); // --parte=2/3: divide os módulos para rodar em paralelo

// ------------------------------------------------------------------ texto
const junta = (s) => String(s ?? '').replace(/[\u00a0\u200b\u200d\ufe0f]/g, ' ').replace(/\s+/g, ' ').trim();
/** Comparação frouxa: sem acento, sem emoji/símbolo, sem pontuação, minúsculas. */
const frouxo = (s) => junta(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Nomes em negrito de um capítulo: [{ nome, onde }]. "A › B" vira dois nomes. */
export function negritos(cap) {
  const fontes = [];
  const por = (texto, onde) => { if (texto) fontes.push([String(texto), onde]); };
  por(cap.serve, 'serve'); por(cap.aviso, 'aviso'); por(cap.acesso?.nota, 'acesso');
  (cap.tarefas || []).forEach((t, i) => { (t.passos || []).forEach((p, j) => por(p, `tarefa ${i + 1} "${t.titulo}", passo ${j + 1}`)); por(t.obs, `tarefa ${i + 1} "${t.titulo}", observação`); });
  (cap.regras || []).forEach((r, i) => por(r, `regra ${i + 1}`));
  (cap.duvidas || []).forEach((d, i) => { por(d[0], `dúvida ${i + 1}`); por(d[1], `dúvida ${i + 1}`); });
  const vistos = new Map();
  for (const [texto, onde] of fontes) {
    for (const m of texto.matchAll(/\*\*([^*]+)\*\*/g)) {
      for (const parte of m[1].split('›')) { const nome = junta(parte); if (nome && !vistos.has(nome)) vistos.set(nome, onde); }
    }
  }
  return [...vistos].map(([nome, onde]) => ({ nome, onde }));
}

/** "…" no nome vale por qualquer trecho de até 120 caracteres (um número, um nome, um valor que muda). */
export function achaComCuringa(texto, nome) {
  const partes = String(nome).split('…').map(junta).filter(Boolean);
  if (!String(nome).includes('…') || !partes.length) return false;
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(partes.map(esc).join('.{0,120}?'), 's').test(texto);
}

/** Frases em negrito que são ênfase (regra, ação, aviso), não nome de tela: { "modulo/capitulo": { "frase": "motivo" } }. */
export function lerEnfases(arquivo = path.join(RAIZ, 'scripts/manual-conferir-enfase.json')) {
  const bruto = fs.existsSync(arquivo) ? JSON.parse(fs.readFileSync(arquivo, 'utf8')) : {};
  const mapa = new Map();
  for (const [cap, frases] of Object.entries(bruto)) if (!cap.startsWith('_')) mapa.set(cap, new Map(Object.entries(frases).map(([k, v]) => [junta(k), v])));
  return mapa;
}

/** 223: frases que são ênfase em QUALQUER capítulo (chave "_geral" do mesmo arquivo): Map frase → motivo. */
export function lerEnfasesGerais(arquivo = path.join(RAIZ, 'scripts/manual-conferir-enfase.json')) {
  const bruto = fs.existsSync(arquivo) ? JSON.parse(fs.readFileSync(arquivo, 'utf8')) : {};
  return new Map(Object.entries(bruto._geral || {}).filter(([k]) => !k.startsWith('_')).map(([k, v]) => [junta(k), v]));
}

/** Títulos de módulos e de capítulos do Manual (o texto pode mandar ler "o capítulo **Fulano**"). */
export function titulosDoManual(modulos) {
  const t = new Set();
  for (const m of modulos) { t.add(junta(m.titulo)); for (const c of m.capitulos || []) t.add(junta(c.titulo)); }
  return t;
}

/** O texto do site público (Minha conta, Área do fornecedor), quando a pasta existe. */
function textoDoSite() {
  const dir = path.join(RAIZ, 'site-aluguenasal/html');
  if (!fs.existsSync(dir)) return '';
  const partes = [];
  const andar = (d) => { for (const n of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, n.name); if (n.isDirectory()) andar(p); else if (/\.(js|html)$/.test(n.name)) partes.push(fs.readFileSync(p, 'utf8')); } };
  andar(dir);
  return junta(partes.join('\n'));
}

/** O texto que existe no código das telas (para separar "aparece só em certa situação" de "não existe"). */
function textoDoCodigo() {
  const partes = [];
  const andar = (dir) => { for (const n of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, n.name); if (n.isDirectory()) { if (!/manual|vendor|node_modules/.test(n.name)) andar(p); } else if (/\.(js|html|mjs)$/.test(n.name) && !/^manual/.test(n.name)) partes.push(fs.readFileSync(p, 'utf8')); } };
  andar(path.join(RAIZ, 'public')); andar(path.join(RAIZ, 'src'));
  partes.push(fs.readFileSync(path.join(RAIZ, 'public/manual.js'), 'utf8')); // a tela do próprio Manual (botões e atalhos dela)
  const bruto = partes.join('\n');
  // frouxo: sem as expressões ${…}; frouxoCheio: com elas (o nome do botão às vezes está dentro: ${a ? 'Capturar' : 'Reter'})
  return { exato: junta(bruto), frouxo: frouxo(bruto.replace(/\$\{[^}]*\}/g, ' ')), frouxoCheio: frouxo(bruto) };
}

// ------------------------------------------------------------------ navegador
/** Texto de tudo que está aberto (fora o Manual): o que se vê + campos, dicas e opções. Roda dentro da página. */
const LER_TELA = () => {
  const partes = []; const rotulos = new Set();
  const j = (t) => String(t ?? '').replace(/[\u00a0\u200b\u200d\ufe0f]/g, ' ').replace(/\s+/g, ' ').trim();
  const rot = (t) => { const v = j(t); if (v && v.length <= 90) rotulos.add(v); };
  const raizes = [...document.querySelectorAll('dialog[open]:not(#manualDlg):not(#mnZoom)')];
  const extras = [...document.querySelectorAll('.ds-toast, .toast, .ds-menu, [role="menu"], .ds-pop, .popover')].filter((x) => x.getClientRects().length);
  const ler = (r) => {
    partes.push(r.innerText || '');
    // innerText vem como a tela desenha (títulos em maiúsculas pelo estilo): junta também o texto escrito de cada peça
    for (const el of r.querySelectorAll('[placeholder], [title], [aria-label], option, optgroup, input[type=button], input[type=submit], img[alt], summary, label, th, td, legend, h1, h2, h3, h4, h5, h6, button, strong, b, small, a, span, p, li, dt, dd, .badge, .chip')) {
      const opcao = el.tagName === 'OPTION' || el.tagName === 'OPTGROUP';
      if (opcao) { const sel = el.closest('select'); if (sel && !sel.getClientRects().length) continue; const t = el.label || el.textContent || ''; partes.push(t); rot(t); continue; }
      if (!el.getClientRects().length) continue;
      for (const a of ['placeholder', 'title', 'aria-label', 'alt']) { const v = el.getAttribute(a); if (v) { partes.push(v); rot(v); } }
      if (el.tagName === 'INPUT') { partes.push(el.value || ''); rot(el.value); }
      const t = el.textContent || '';
      if (t.length <= 400) partes.push(t);
      rot(t);
      // rótulo de campo sem o texto do próprio campo (as opções da lista, o valor)
      if (el.tagName === 'LABEL' || el.tagName === 'TD' || el.tagName === 'P' || el.tagName === 'LI') rot([...el.childNodes].filter((c) => c.nodeType === 3 || (c.nodeType === 1 && !/^(INPUT|SELECT|TEXTAREA|BUTTON|SMALL)$/.test(c.tagName))).map((c) => c.textContent).join(' '));
      for (const c of el.childNodes) if (c.nodeType === 3) rot(c.textContent); // texto solto ao lado de um ícone ou de um contador
    }
  };
  for (const r of raizes.length ? raizes : [document.body]) ler(r);
  for (const r of extras) ler(r);
  return { texto: partes.join('\n'), rotulos: [...rotulos] };
};
/** Texto escondido da janela (outras abas, formulários fechados): serve para a classe "outra". */
const LER_ESCONDIDO = () => [...document.querySelectorAll('dialog[open]:not(#manualDlg)')].map((d) => d.textContent).join('\n');

/** O que dá para clicar na tela aberta, sem repetir e sem os botões que apagam. Marca cada alvo com data-conf="n". */
const LISTAR_ALVOS = ([max, feitos]) => {
  const PERIGO = /excluir|apagar|remover|deletar|🗑|desativar|sair da conta|encerrar sess|restaurar|limpar tudo|zerar|importar|enviar agora|disparar|publicar/i;
  const abertas = [...document.querySelectorAll('dialog[open]:not(#manualDlg)')];
  const raiz = abertas[abertas.length - 1];
  if (!raiz) return [];
  const visivel = (x) => x.getClientRects().length && getComputedStyle(x).visibility !== 'hidden' && !x.disabled;
  const chave = (x) => `${x.tagName}|${(x.textContent || x.value || x.title || '').replace(/\s+/g, ' ').trim().slice(0, 50)}|${[...x.attributes].filter((a) => a.name.startsWith('data-') && a.name !== 'data-conf').map((a) => a.name).join(',')}`;
  const alvos = [];
  const usar = (x, tipo) => {
    const k = `${tipo}:${chave(x)}`;
    const k2 = tipo === 'linha' ? `linha:${[...x.attributes].filter((a) => a.name.startsWith('data-')).map((a) => a.name).join(',')}|${x.closest('table, .ds-list, ul')?.id || ''}` : k; // uma linha de cada lista basta
    if (feitos.includes(k2) || alvos.some((a) => a.k === k2)) return;
    if (PERIGO.test(`${x.textContent} ${x.title} ${x.getAttribute('aria-label') || ''}`)) return;
    alvos.push({ k: k2, tipo, texto: (x.textContent || x.value || x.title || '').replace(/\s+/g, ' ').trim().slice(0, 60), el: x });
  };
  for (const x of raiz.querySelectorAll('details:not([open]) > summary')) if (visivel(x)) usar(x, 'abre');
  for (const x of raiz.querySelectorAll('button, a[href="#"], a:not([href]), [role="button"], input[type=button]')) {
    if (!visivel(x)) continue;
    if (x.closest('.dlg-head') && /^[✕×x]$|fechar|manual/i.test((x.textContent || '') + (x.getAttribute('aria-label') || ''))) continue;
    if (x.matches('[data-mn-abrir], .mn-ajuda, [data-manual]')) continue;
    if (x.type === 'submit') continue; // enviar formulário vazio só gera aviso de campo obrigatório
    usar(x, 'botão');
  }
  for (const x of raiz.querySelectorAll('tbody tr, li[data-id], .card[data-id], [data-open]')) {
    if (!visivel(x)) continue;
    if (x.tagName === 'TR' && ![...x.attributes].some((a) => a.name.startsWith('data-')) && !x.onclick && getComputedStyle(x).cursor !== 'pointer') continue;
    usar(x, 'linha');
  }
  return alvos.slice(0, max).map((a, i) => { a.el.setAttribute('data-conf', String(i)); return { k: a.k, tipo: a.tipo, texto: a.texto, n: i }; });
};

// Os módulos grandes ficam espalhados entre as partes (pelo número de capítulos, não pela ordem).
let PARTE_DE = () => true;
async function conferir() {
  const saida = valor('saida') || process.env.TMPDIR || os.tmpdir();
  fs.mkdirSync(saida, { recursive: true });
  const dataDir = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'manual-conferir-'));
  let servidor = null; let browser = null;
  const relatorio = { quando: new Date().toISOString(), capitulos: [] };
  try {
    servidor = await subirServidor(dataDir, { demo: true });
    console.log(`Servidor de conferência no ar (PID ${servidor.child.pid}) em ${servidor.base}`);
    const api = await clienteHttp(servidor.base, 'admin', 'admin123');
    await semear(api, { dataDir });
    const { chromium } = acharPlaywright();
    browser = await chromium.launch({ executablePath: acharChrome(), headless: true, args: ['--lang=pt-BR'] });
    const { page } = await novaPagina(browser, { base: servidor.base, cookies: api.cookies, UA });
    page.setDefaultTimeout(8000);
    const pausa = (ms) => page.waitForTimeout(ms);
    const fecharTudo = async () => { await page.evaluate(() => { document.querySelectorAll('dialog[open]').forEach((d) => d.close()); document.querySelectorAll('.ds-toast, .toast').forEach((t) => t.remove()); }); await pausa(120); };

    const indice = JSON.parse(fs.readFileSync(path.join(RAIZ, 'public/manual/indice.json'), 'utf8'));
    const modulos = indice.modulos.map((id) => JSON.parse(fs.readFileSync(path.join(RAIZ, `public/manual/${id}.json`), 'utf8')));
    const codigo = textoDoCodigo();
    const site = textoDoSite();
    const enfases = lerEnfases();
    const enfasesGerais = lerEnfasesGerais();
    const titulos = titulosDoManual(modulos);
    if (PARTES > 1) { const carga = new Array(PARTES).fill(0); const dono = new Map(); for (const m of [...modulos].sort((a, b) => b.capitulos.length - a.capitulos.length)) { const i = carga.indexOf(Math.min(...carga)); carga[i] += m.capitulos.length; dono.set(m.id, i + 1); } PARTE_DE = (id) => dono.get(id) === PARTE; }

    // o que está sempre à mão: tela inicial, barra lateral, menu de módulos, cabeçalho
    await fecharTudo();
    const geral = { exato: new Set(), bruto: '' };
    geral.rotulos = new Set(); geral.bruto = junta(await page.evaluate(() => `${document.body.innerText}\n${[...document.querySelectorAll('.rail-btn, .mod-item, .mod-card, [title], [placeholder], [aria-label]')].map((x) => `${x.textContent} ${x.getAttribute('title') || ''} ${x.getAttribute('placeholder') || ''} ${x.getAttribute('aria-label') || ''}`).join('\n')}`));
    {
      const lerGeral = async () => { const t = await page.evaluate(LER_TELA); geral.bruto += `\n${junta(t.texto)}`; for (const r of t.rotulos) geral.rotulos.add(r); };
      await lerGeral();
      for (const n of await page.evaluate(() => [...document.querySelectorAll('.mod-item, .rail-btn')].map((x) => `${x.querySelector('.mi-ic, .ri')?.textContent || ''} ${x.querySelector('.mi-tx b, .rl')?.textContent || ''}`))) geral.rotulos.add(junta(n));
      if (!RASO) {
        // a tela inicial e a de conversas: clica no que há fora dos cartões de módulo (menu da conta, chat da equipe, nova conversa…)
        const SAIR = /sair|excluir|apagar|remover|🗑|encerrar|desconectar|limpar/i;
        const n = await page.evaluate(() => { let k = 0; for (const b of document.querySelectorAll('body button, body [role="button"], body summary')) { if (b.closest('dialog, .mod-card, #modDlg') || b.matches('.mod-item, .rail-btn') || !b.getClientRects().length || b.disabled) continue; b.setAttribute('data-conf-g', String(k++)); } return k; });
        for (let k = 0; k < Math.min(n, 60); k++) {
          const pode = await page.evaluate(([i, re]) => { const b = document.querySelector(`[data-conf-g="${i}"]`); if (!b || !b.getClientRects().length || new RegExp(re, 'i').test(`${b.textContent} ${b.title} ${b.getAttribute('aria-label') || ''}`)) return false; b.click(); return true; }, [k, SAIR.source]).catch(() => false);
          if (!pode) continue;
          await pausa(450);
          await lerGeral();
          geral.bruto += `\n${junta(await page.evaluate(() => [...document.querySelectorAll('dialog[open]')].map((d) => d.textContent).join('\n')))}`;
          await page.keyboard.press('Escape').catch(() => {});
          await fecharTudo();
        }
      }
    }

    /** Abre a tela do capítulo pelo botão "Abrir esta tela" do próprio Manual. Devolve os problemas de caminho. */
    const abrirCapitulo = async (m, c) => {
      const problemas = [];
      await fecharTudo();
      await page.evaluate(([mod, cap]) => window.manualAbrir(mod, cap), [m.id, c.id]);
      try { await page.waitForSelector('#manualDlg[open] .mn-selo, #manualDlg[open] .mn-pagina h1', { timeout: 6000 }); } catch { problemas.push('o capítulo não abriu no Manual'); return problemas; }
      await pausa(250);
      const temBotao = await page.evaluate(() => !!document.querySelector('#manualDlg [data-mn-abrir]'));
      if (!temBotao) { if (c.botao || m.btn) problemas.push('o capítulo não mostra o botão "Abrir esta tela" para o administrador'); return problemas; }
      await page.evaluate(() => document.querySelector('#manualDlg [data-mn-abrir]').click());
      await pausa(1100);
      const st = await page.evaluate(([dlgId, aba, sub, dentro]) => {
        const abertas = [...document.querySelectorAll('dialog[open]:not(#manualDlg)')];
        const RE = /pane$|^dp$|tab$|sub$|^ct$/i;
        const botaoDe = (id) => [...document.querySelectorAll('dialog[open]:not(#manualDlg) button')].find((x) => Object.entries(x.dataset).some(([k, v]) => v === id && RE.test(k)));
        const b = aba ? botaoDe(aba) : null; const s = sub ? botaoDe(sub) : null;
        const d = dentro && !sub ? [...document.querySelectorAll('dialog[open]:not(#manualDlg) button')].find((x) => x.getClientRects().length && x.textContent.trim() === dentro) : null;
        return { abertas: abertas.map((x) => x.id), temDlg: !dlgId || abertas.some((x) => x.id === dlgId), aba: b ? { ativa: b.classList.contains('active') || b.getAttribute('aria-selected') === 'true', texto: b.textContent.replace(/\s+/g, ' ').trim(), visivel: !!b.getClientRects().length } : null, sub: s ? { ativa: s.classList.contains('active'), texto: s.textContent.replace(/\s+/g, ' ').trim() } : null, dentro: d ? { ativa: d.classList.contains('active') } : null };
      }, [m.dlg || '', c.aba || '', c.sub || '', c.dentro || '']);
      if (!st.abertas.length && (m.dlg || c.aba)) problemas.push('"Abrir esta tela" não abriu janela nenhuma');
      else if (!st.temDlg) problemas.push(`abriu ${st.abertas.join(', ') || 'nada'} em vez da janela ${m.dlg}`);
      if (c.aba) {
        if (!st.aba) problemas.push(`a aba ${c.aba} não existe na janela aberta`);
        else {
          if (!st.aba.ativa) problemas.push(`a aba ${c.aba} não ficou ativa`);
          const rot = junta(c.rotulo || '');
          const semContador = (t) => junta(t).replace(/\s*\(?\d+\)?$/, ''); // o contador ao lado do nome da aba não faz parte do rótulo
          if (rot && junta(st.aba.texto) !== rot && semContador(st.aba.texto) !== rot) problemas.push(`rótulo da aba: o Manual diz "${rot}" e a tela mostra "${junta(st.aba.texto)}"`);
        }
      }
      if (c.sub) { if (!st.sub) problemas.push(`a subtela ${c.sub} não existe`); else if (!st.sub.ativa) problemas.push(`a subtela ${c.sub} não ficou ativa`); }
      if (c.dentro && !c.sub && c.aba && !st.dentro) problemas.push(`o botão "${c.dentro}" (campo "dentro") não aparece na aba`);
      return problemas;
    };

    /** Junta o texto da tela aberta e do que abre a partir dela. */
    const explorar = async (m, c, corpo) => {
      const base = await page.evaluate(() => [...document.querySelectorAll('dialog[open]:not(#manualDlg)')].map((d) => d.id));
      const ler = async () => { const t = await page.evaluate(LER_TELA); corpo.visto.push(t.texto); for (const r of t.rotulos) corpo.rotulos.add(r); };
      await ler();
      corpo.escondido.push(await page.evaluate(LER_ESCONDIDO));
      if (RASO) return;
      const feitos = [];
      const voltar = async () => {
        // fecha o que abriu por cima; se a tela-base sumiu ou a aba mudou, abre de novo pelo Manual
        await page.evaluate((ids) => { [...document.querySelectorAll('dialog[open]:not(#manualDlg)')].reverse().forEach((d) => { if (!ids.includes(d.id) || d.classList.contains('ds-modal')) d.close(); }); document.querySelectorAll('.ds-toast, .toast, .ds-menu').forEach((t) => t.remove()); }, base);
        await pausa(80);
        const ok = await page.evaluate(([ids, aba]) => {
          const ab = [...document.querySelectorAll('dialog[open]:not(#manualDlg)')].map((d) => d.id);
          if (ids.some((i) => !ab.includes(i))) return false;
          if (!aba) return true;
          const RE = /pane$|^dp$|tab$|sub$|^ct$/i;
          const b = [...document.querySelectorAll('dialog[open]:not(#manualDlg) button')].find((x) => Object.entries(x.dataset).some(([k, v]) => v === aba && RE.test(k)));
          return !b || b.classList.contains('active');
        }, [base, c.sub || c.aba || '']);
        if (!ok) await abrirCapitulo(m, c);
      };
      const rodada = async (nivel, limite) => {
        for (let i = 0; i < limite; i++) {
          const alvos = await page.evaluate(LISTAR_ALVOS, [1, feitos]);
          if (!alvos.length) break;
          const a = alvos[0];
          feitos.push(a.k);
          const antes = await page.evaluate(() => [...document.querySelectorAll('dialog[open]')].map((d) => d.id).join(','));
          try {
            await page.evaluate((n) => { const el = document.querySelector(`[data-conf="${n}"]`); el?.removeAttribute('data-conf'); el?.scrollIntoView({ block: 'center' }); el?.click(); }, a.n);
          } catch { /* a página navegou: segue */ }
          await pausa(a.tipo === 'linha' ? 700 : 420);
          await ler();
          const depois = await page.evaluate(() => [...document.querySelectorAll('dialog[open]')].map((d) => d.id).join(','));
          if (depois !== antes && nivel === 0) {
            // abriu uma janela (ficha, formulário): lê o que ela tem escondido e passa pelas abas e botões dela
            corpo.visto.push(await page.evaluate(() => { const ab = [...document.querySelectorAll('dialog[open]:not(#manualDlg)')]; return ab[ab.length - 1]?.textContent || ''; }));
            const guard = feitos.length;
            await rodadaInterna();
            feitos.length = guard;
            await voltar();
          } else if (depois !== antes) { await voltar(); }
        }
      };
      const rodadaInterna = async () => {
        const feitosDentro = [];
        const idTopo = await page.evaluate(() => { const ab = [...document.querySelectorAll('dialog[open]:not(#manualDlg)')]; return ab[ab.length - 1]?.id || ''; });
        for (let i = 0; i < 14; i++) {
          const topo = await page.evaluate(() => { const ab = [...document.querySelectorAll('dialog[open]:not(#manualDlg)')]; return ab[ab.length - 1]?.id || ''; });
          if (topo !== idTopo) { await page.evaluate((id) => { const ab = [...document.querySelectorAll('dialog[open]:not(#manualDlg)')]; for (let j = ab.length - 1; j >= 0 && ab[j].id !== id; j--) ab[j].close(); }, idTopo); await pausa(80); if (!(await page.evaluate((id) => !!document.querySelector(`dialog[open]#${CSS.escape(id || 'x')}`), idTopo))) break; }
          const alvos = await page.evaluate(LISTAR_ALVOS, [1, feitosDentro]);
          if (!alvos.length) break;
          const a = alvos[0];
          feitosDentro.push(a.k);
          if (a.tipo === 'linha') continue; // dentro da ficha, só abas, botões e blocos que abrem
          try { await page.evaluate((n) => { const el = document.querySelector(`[data-conf="${n}"]`); el?.removeAttribute('data-conf'); el?.click(); }, a.n); } catch { /* segue */ }
          await pausa(380);
          await ler();
        }
      };
      await rodada(0, MAX_CLIQUES);
    };

    const telaDe = new Map(); // chave da tela → corpo já lido (capítulos que descrevem a mesma aba reaproveitam)
    let ordemMod = -1;
    for (const m of modulos) {
      ordemMod++;
      if (filtros.length && !filtros.includes(m.id)) continue;
      if (PARTES > 1 && !PARTE_DE(m.id, ordemMod)) continue;
      for (const c of m.capitulos || []) {
        const nomes = negritos(c);
        const item = { modulo: m.id, capitulo: c.id, titulo: `${m.titulo} › ${c.titulo}`, caminho: [], nomes: [], erros: [] };
        const temTela = !!(c.botao || m.btn);
        const corpo = { visto: [], escondido: [], rotulos: new Set() };
        const errosAntes = page.erros.length;
        try {
          if (temTela) {
            const chave = `${c.botao || m.btn}|${c.aba || ''}|${c.sub || ''}|${c.dentro || ''}`;
            item.caminho = await abrirCapitulo(m, c);
            if (telaDe.has(chave)) Object.assign(corpo, telaDe.get(chave));
            else { await explorar(m, c, corpo); telaDe.set(chave, corpo); }
          }
        } catch (err) { item.caminho.push(`a conferência parou: ${String(err.message).split('\n')[0]}`); }
        item.erros = [...new Set(page.erros.slice(errosAntes))];
        const visto = junta(corpo.visto.join('\n')); const vistoF = frouxo(visto);
        const escondido = junta(corpo.escondido.join('\n'));
        geral.bruto += `\n${visto}\n${escondido}`;
        item._visto = visto; item._vistoF = vistoF; item._nomes = nomes; item.temTela = temTela; item._rotulos = corpo.rotulos; for (const r of corpo.rotulos) geral.rotulos.add(r);
        relatorio.capitulos.push(item);
        process.stdout.write(item.caminho.length ? 'x' : '.');
      }
    }
    // classifica depois de ler tudo (para saber o que existe em outra tela)
    const geralF = frouxo(geral.bruto);
    const semEnfeite = (t) => junta(t).replace(/\s*\(?\d+\)?$/, '').replace(/\s*[*:]$/, '').trim(); // contador, asterisco de obrigatório, dois-pontos
    const indexar = (conj) => { const exato = new Set(); const porFrouxo = new Map(); for (const r of conj) { for (const v of [r, semEnfeite(r)]) { exato.add(v); const f = frouxo(v); if (f && !porFrouxo.has(f)) porFrouxo.set(f, v); } } return { exato, porFrouxo }; };
    const geralIdx = indexar(geral.rotulos);
    for (const item of relatorio.capitulos) {
      const idx = indexar(item._rotulos || []);
      for (const { nome, onde } of item._nomes) {
        const f = frouxo(nome);
        let classe; let naTela = '';
        // 223 (P-217f): o nome escrito IGUAL vale mais que o parecido. Antes, um rótulo parecido da própria tela ("RH")
        // ganhava do nome igual de outra tela ("👥 RH", o botão da tela inicial) e o relatório acusava grafia diferente
        // onde o Manual só citava outra tela. Quando há os dois, a classe é "outra"/"codigo" e o parecido desta tela
        // fica anotado em naTela, para quem lê o relatório decidir.
        const perto = item.temTela && f && idx.porFrouxo.has(f) ? idx.porFrouxo.get(f) : '';
        if (enfases.get(`${item.modulo}/${item.capitulo}`)?.has(nome) || enfasesGerais.has(nome)) classe = 'regra'; // ênfase conferida à mão, não é nome de tela
        else if (item.temTela && idx.exato.has(nome)) classe = 'ok';                                             // é um rótulo da tela, igual
        else if (item.temTela && item._visto.includes(nome)) classe = 'trecho';                                  // aparece dentro de um texto maior
        else if (geralIdx.exato.has(nome) || geral.bruto.includes(nome)) { classe = item.temTela ? 'outra' : 'ok'; naTela = perto; } // igual em outra tela
        else if (codigo.exato.includes(nome)) { classe = 'codigo'; naTela = perto; }                              // igual no código das telas
        else if (nome.includes('…') && item.temTela && achaComCuringa(item._visto, nome)) classe = 'trecho';
        else if (nome.includes('…') && achaComCuringa(geral.bruto, nome)) classe = item.temTela ? 'outra' : 'ok';
        else if (nome.includes('…') && achaComCuringa(codigo.exato, nome)) classe = 'codigo';
        else if (site.includes(nome)) classe = 'site';                                                           // igual no site público
        else if (perto) { classe = 'quase'; naTela = perto; }                                                     // rótulo desta tela com outra grafia
        else if (item.temTela && f && item._vistoF.includes(f)) classe = 'trecho-quase';
        else if (f && geralIdx.porFrouxo.has(f)) { classe = item.temTela ? 'outra-quase' : 'quase'; naTela = geralIdx.porFrouxo.get(f); }
        else if (f && geralF.includes(f)) classe = item.temTela ? 'outra-quase' : 'trecho-quase';
        else if (f && (codigo.frouxo.includes(f) || codigo.frouxoCheio.includes(f))) classe = 'codigo-quase';
        else if (titulos.has(nome)) classe = 'manual';
        else classe = 'falta';
        item.nomes.push({ nome, onde, classe, ...(naTela ? { naTela } : {}) });
      }
      delete item._visto; delete item._vistoF; delete item._nomes; delete item._rotulos;
    }
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (servidor?.child.exitCode == null) { servidor.child.kill('SIGTERM'); await new Promise((r) => { servidor.child.once('exit', r); setTimeout(r, 5000); }); }
    fs.rmSync(dataDir, { recursive: true, force: true });
  }

  // ------------------------------------------------------------------ relatório
  const conta = {};
  for (const c of relatorio.capitulos) for (const n of c.nomes) conta[n.classe] = (conta[n.classe] || 0) + 1;
  relatorio.resumo = { capitulos: relatorio.capitulos.length, comProblemaDeCaminho: relatorio.capitulos.filter((c) => c.caminho.length).length, nomes: conta };
  fs.writeFileSync(path.join(saida, 'conferencia.json'), JSON.stringify(relatorio, null, 1));
  const NOME = { falta: 'NÃO ACHADO', quase: 'grafia diferente da tela', 'trecho-quase': 'só dentro de um texto, com outra grafia', 'outra-quase': 'só em outra tela, com outra grafia', 'codigo-quase': 'só no código, com outra grafia', outra: 'em outra tela', codigo: 'só em certa situação (existe no código)' };
  let md = `# Conferência do Manual na tela — ${relatorio.quando}\n\n${relatorio.resumo.capitulos} capítulos; ${relatorio.resumo.comProblemaDeCaminho} com problema de caminho; nomes em negrito: ${Object.entries(conta).map(([k, v]) => `${k} ${v}`).join(', ')}.\n`;
  for (const c of relatorio.capitulos) {
    const ruins = c.nomes.filter((n) => !['ok', 'trecho', 'outra', 'codigo', 'site', 'manual', 'regra'].includes(n.classe));
    const leves = c.nomes.filter((n) => ['outra', 'codigo', 'site'].includes(n.classe));
    if (!ruins.length && !c.caminho.length && !c.erros.length && !leves.length) continue;
    md += `\n## ${c.titulo} (${c.modulo}/${c.capitulo})\n`;
    for (const p of c.caminho) md += `- CAMINHO: ${p}\n`;
    for (const e of c.erros) md += `- ERRO NA TELA: ${e}\n`;
    for (const n of ruins) md += `- ${NOME[n.classe]}: **${n.nome}**${n.naTela ? ` → na tela: "${n.naTela}"` : ''} (${n.onde})\n`;
    if (leves.length) md += `- conferir à mão (${leves.length}): ${leves.map((n) => `${n.nome} [${n.classe}${n.naTela ? `; nesta tela há "${n.naTela}"` : ''}]`).join(' · ')}\n`;
  }
  fs.writeFileSync(path.join(saida, 'conferencia.md'), md);
  console.log(`\n${JSON.stringify(relatorio.resumo)}\nRelatório: ${path.join(saida, 'conferencia.md')} e conferencia.json`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  conferir().then(() => process.exit(0), (err) => { console.error(err); process.exit(1); });
}
