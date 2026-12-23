// Frente 206 — FLUXOS DE PONTA A PONTA, clicando de verdade (P-185b). Ferramenta de quem desenvolve; fora do `npm test`.
//
// Sobe o servidor num banco VAZIO e temporário com os dados fictícios das capturas e executa, no navegador, os fluxos
// do dia a dia do jeito que o Manual ensina: clicando nos botões PELO NOME que o Manual cita, preenchendo os campos
// PELO RÓTULO e conferindo o resultado descrito. Passo que não fecha aparece no relatório, com a foto da tela.
// Os fluxos ficam em scripts/manual-fluxos-roteiro.mjs.
//
// Uso (na raiz do repositório):
//   node scripts/manual-fluxos.mjs                 todos os fluxos, na ordem (um depende do outro: cotar → reservar → …)
//   node scripts/manual-fluxos.mjs cotar multa     só os fluxos cujo id começa com um destes (os anteriores da cadeia
//                                                  NÃO rodam: use para fluxos independentes)
//   node scripts/manual-fluxos.mjs --lista         só os nomes
//   node scripts/manual-fluxos.mjs --saida=pasta   onde gravar fluxos.json, fluxos.md e as fotos dos passos que falharam
// Precisa de Playwright e de um Chrome, como as capturas (docs/MANUAL.md). Nunca rode contra a produção.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { semear } from './manual-capturas-dados.mjs';
import { acharPlaywright, acharChrome, subirServidor, clienteHttp, UA } from './ambiente-local.mjs';
import { novaPagina } from './manual-capturas-tela.mjs';
import { FLUXOS } from './manual-fluxos-roteiro.mjs';

const args = process.argv.slice(2);
const opcao = (n) => args.includes(`--${n}`);
const valor = (n) => (args.find((a) => a.startsWith(`--${n}=`)) || '').split('=').slice(1).join('=');
const filtros = args.filter((a) => !a.startsWith('--'));
if (opcao('lista')) { for (const f of FLUXOS) console.log(`${f.id} — ${f.nome}`); process.exit(0); }

const junta = (s) => String(s ?? '').replace(/[\u00a0\u200b\u200d\ufe0f]/g, ' ').replace(/\s+/g, ' ').trim();

/** As ações que um fluxo usa. Todas agem na janela aberta por último (ou na tela inicial) e falham com mensagem clara. */
export function acoes(page) {
  // `em` aceita seletor comum e também "seletor:has-text("texto") resto" (a linha da tabela que tem aquele texto)
  const DEFINIR = () => {
    if (window.__raizesDe) return;
    window.__raizesDe = (onde) => String(onde).split(/,\s*(?![^(]*\))/).flatMap((parte) => {
      const m = parte.match(/^(.*?):has-text\("(.*?)"\)(.*)$/);
      if (!m) return [...document.querySelectorAll(parte)];
      return [...document.querySelectorAll(m[1])].filter((x) => x.textContent.includes(m[2])).flatMap((x) => (m[3].trim() ? [...x.querySelectorAll(m[3].trim())] : [x]));
    });
  };
  const naTela = async (fn, arg) => { await page.evaluate(DEFINIR); return page.evaluate(fn, arg); };
  const tentar = async (fn, arg, ms = 6000) => { const fim = Date.now() + ms; for (;;) { const r = await naTela(fn, arg); if (r) return r; if (Date.now() > fim) return null; await page.waitForTimeout(200); } };
  const F = {
    page,
    pausa: (ms) => page.waitForTimeout(ms),
    /** Fecha as janelas e volta para a tela inicial. */
    inicio: async () => { await naTela(() => { document.querySelectorAll('dialog[open]').forEach((d) => d.close()); document.querySelectorAll('.ds-toast, .toast').forEach((t) => t.remove()); }); await page.waitForTimeout(200); },
    /** Abre um módulo pelo cartão da tela inicial, pelo nome que o Manual cita (ex.: "🦁 Comercial"). */
    modulo: async (nome) => {
      await F.inicio();
      const ok = await tentar((n) => {
        const j = (s) => String(s ?? '').replace(/[\u00a0\u200b\u200d\ufe0f]/g, ' ').replace(/\s+/g, ' ').trim();
        const it = [...document.querySelectorAll('#emptyState .mod-item:not(.hidden)')].find((x) => j(`${x.querySelector('.mi-ic')?.textContent || ''} ${x.querySelector('.mi-tx b')?.textContent || ''}`) === n);
        if (!it) return false; it.click(); return true;
      }, junta(nome));
      if (!ok) throw new Error(`não há o módulo "${nome}" na tela inicial`);
      await page.waitForSelector('dialog[open]', { timeout: 8000 }).catch(() => { throw new Error(`o módulo "${nome}" não abriu janela`); });
      await page.waitForTimeout(900);
    },
    /**
     * Clica no que tem este nome (botão, aba, link, título que abre). `exato: false` aceita o nome como começo do texto.
     * `em`: seletor que limita onde procurar. `n`: qual das ocorrências (0 = primeira).
     */
    clicar: async (nome, { exato = true, em = '', n = 0, espera = 700, opcional = false } = {}) => {
      const r = await tentar(([alvo, ex, onde, qual]) => {
        const j = (s) => String(s ?? '').replace(/[\u00a0\u200b\u200d\ufe0f]/g, ' ').replace(/\s+/g, ' ').trim();
        const semCont = (s) => j(s).replace(/\s*\(?\d+\)?$/, '');
        const ab = [...document.querySelectorAll('dialog[open]')];
        const raizes = onde ? window.__raizesDe(onde) : [ab[ab.length - 1] || document.body];
        const cands = [];
        for (const raiz of raizes) for (const x of raiz.querySelectorAll('button, a, summary, [role="tab"], [role="button"], label.btn, input[type=button], input[type=submit], .ds-card[data-f], [data-open]')) {
          if (!x.getClientRects().length) continue;
          const t = j(x.textContent || x.value);
          if (t === alvo || semCont(t) === alvo || (!ex && t.includes(alvo))) cands.push(x);
        }
        const el = cands[qual];
        if (!el) return null;
        if (el.disabled) return 'apagado';
        el.scrollIntoView({ block: 'center' }); el.click();
        return 'ok';
      }, [junta(nome), exato, em, n], opcional ? 1200 : 6000);
      if (!r) { if (opcional) return false; throw new Error(`não achei na tela o botão/aba "${nome}"`); }
      if (r === 'apagado') throw new Error(`o botão "${nome}" está apagado (desabilitado)`);
      await page.waitForTimeout(espera);
      return true;
    },
    /** Preenche o campo pelo rótulo que aparece na tela. Em lista de opções, `valor` é o texto da opção ({ indice: n } pega pela posição). */
    campo: async (rotulo, valor, { em = '', n = 0, exato = false } = {}) => {
      const r = await tentar(([alvo, onde, qual, ex]) => {
        const j = (s) => String(s ?? '').replace(/[\u00a0\u200b\u200d\ufe0f]/g, ' ').replace(/\s+/g, ' ').trim();
        const ab = [...document.querySelectorAll('dialog[open]')];
        const raizes = onde ? window.__raizesDe(onde) : [ab[ab.length - 1] || document.body];
        const cands = [];
        const proprio = (l) => j([...l.childNodes].filter((c) => c.nodeType === 3 || (c.nodeType === 1 && !/^(INPUT|SELECT|TEXTAREA|BUTTON)$/.test(c.tagName))).map((c) => c.textContent).join(' '));
        for (const raiz of raizes) {
          for (const l of raiz.querySelectorAll('label')) {
            if (!l.getClientRects().length) continue;
            const t = proprio(l);
            if (!(ex ? t === alvo || t.replace(/\s*\*$/, '') === alvo : t.includes(alvo))) continue;
            const c = l.querySelector('input, select, textarea') || (l.htmlFor && document.getElementById(l.htmlFor)) || l.nextElementSibling?.matches?.('input, select, textarea') && l.nextElementSibling || l.parentElement?.querySelector('input, select, textarea');
            if (c && c.getClientRects().length) cands.push(c);
          }
          for (const c of raiz.querySelectorAll('input[placeholder], textarea[placeholder], [aria-label]')) {
            if (!c.matches('input, select, textarea') || !c.getClientRects().length) continue;
            const t = j(`${c.getAttribute('placeholder') || ''} | ${c.getAttribute('aria-label') || ''}`);
            if (t.includes(alvo) && !cands.includes(c)) cands.push(c);
          }
        }
        const c = cands[qual];
        if (!c) return null;
        c.setAttribute('data-fluxo-campo', '1');
        return c.tagName === 'SELECT' ? 'select' : (c.type === 'checkbox' || c.type === 'radio' ? 'marca' : (c.type === 'file' ? 'arquivo' : 'texto'));
      }, [junta(rotulo), em, n, exato]);
      if (!r) throw new Error(`não achei na tela o campo "${rotulo}"`);
      const loc = page.locator('[data-fluxo-campo="1"]').first();
      try {
        if (r === 'select') {
          if (valor && typeof valor === 'object') await loc.selectOption({ index: valor.indice });
          else { const opt = await loc.evaluate((s, v) => { const o = [...s.options].find((x) => x.textContent.replace(/\s+/g, ' ').trim() === v) || [...s.options].find((x) => x.textContent.includes(v)); return o ? o.value : null; }, String(valor)); if (opt == null) throw new Error(`o campo "${rotulo}" não tem a opção "${valor}"`); await loc.selectOption(opt); }
        } else if (r === 'marca') { if (valor) await loc.check({ force: true }); else await loc.uncheck({ force: true }); }
        else if (r === 'arquivo') await loc.setInputFiles(valor);
        else await loc.fill(String(valor));
      } finally { await naTela(() => document.querySelectorAll('[data-fluxo-campo]').forEach((x) => x.removeAttribute('data-fluxo-campo'))); }
      await page.waitForTimeout(250);
    },
    /** Marca a opção (rádio ou caixa) cujo rótulo começa com o nome. */
    marcar: async (nome, { em = '' } = {}) => {
      const ok = await tentar(([alvo, onde]) => {
        const j = (s) => String(s ?? '').replace(/[\u00a0\u200b\u200d\ufe0f]/g, ' ').replace(/\s+/g, ' ').trim();
        const ab = [...document.querySelectorAll('dialog[open]')];
        const raizes = onde ? window.__raizesDe(onde) : [ab[ab.length - 1] || document.body];
        for (const raiz of raizes) for (const l of raiz.querySelectorAll('label')) {
          if (!l.getClientRects().length || !j(l.textContent).startsWith(alvo)) continue;
          const c = l.querySelector('input[type=radio], input[type=checkbox]') || (l.htmlFor && document.getElementById(l.htmlFor));
          if (c) { if (!c.checked) c.click(); return true; }
        }
        return false;
      }, [junta(nome), em]);
      if (!ok) throw new Error(`não achei na tela a opção "${nome}"`);
      await page.waitForTimeout(300);
    },
    /** Confere que o texto está à vista (na janela aberta, nos avisos ou na tela inicial). */
    ve: async (texto, { ms = 6000, em = '' } = {}) => {
      const ok = await tentar(([t, onde]) => {
        const j = (s) => String(s ?? '').replace(/[\u00a0\u200b\u200d\ufe0f]/g, ' ').replace(/\s+/g, ' ').trim();
        const raizes = onde ? window.__raizesDe(onde) : [...document.querySelectorAll('dialog[open], .ds-toast, .toast'), document.body];
        // innerText devolve o texto como a tela o desenha (títulos em maiúsculas pelo estilo): confere também o texto escrito
        return raizes.some((r) => j(r.innerText).includes(t)
          || [...r.querySelectorAll('h1, h2, h3, h4, h5, h6, th, legend, summary, label, button, strong, b, small, span, a')].some((x) => x.getClientRects().length && j(x.textContent).includes(t))
          || [...r.querySelectorAll('input, textarea, select, [placeholder], [title]')].some((x) => x.getClientRects().length && j(`${x.tagName === 'SELECT' ? (x.selectedOptions[0]?.textContent || '') : (x.value || '')} ${x.getAttribute('placeholder') || ''} ${x.getAttribute('title') || ''}`).includes(t)));
      }, [junta(texto), em], ms);
      if (!ok) throw new Error(`a tela não mostra "${texto}"`);
    },
    naoVe: async (texto) => { await page.waitForTimeout(400); const tem = await naTela((t) => [...document.querySelectorAll('dialog[open], .ds-toast')].some((r) => r.innerText.replace(/\s+/g, ' ').includes(t)), junta(texto)); if (tem) throw new Error(`a tela mostra "${texto}" e não devia`); },
    /** Responde à janela de confirmação do sistema (botão principal), escrevendo antes no campo, se houver. */
    confirmar: async (texto = '', { botao = '' } = {}) => {
      const ok = await tentar(([t, b]) => {
        const j = (s) => String(s ?? '').replace(/[\u00a0\u200b\u200d\ufe0f]/g, ' ').replace(/\s+/g, ' ').trim();
        const ab = [...document.querySelectorAll('dialog[open]')];
        const d = ab[ab.length - 1];
        if (!d || !d.matches('.ds-dlg')) return false;
        const campo = d.querySelector('.ds-dlg-body textarea, .ds-dlg-body input:not([type=hidden]):not([type=checkbox]), .ds-dlg-body select');
        if (t && campo) { if (campo.tagName === 'SELECT') { const o = [...campo.options].find((x) => x.textContent.includes(t)); if (o) campo.value = o.value; } else campo.value = t; campo.dispatchEvent(new Event('input', { bubbles: true })); campo.dispatchEvent(new Event('change', { bubbles: true })); }
        const bt = b ? [...d.querySelectorAll('button')].find((x) => j(x.textContent) === b) : d.querySelector('[data-s]');
        if (!bt) return false;
        bt.click(); return true;
      }, [texto, junta(botao)], 5000);
      if (!ok) throw new Error('a janela de confirmação não apareceu');
      await page.waitForTimeout(800);
    },
    /** Lê um texto da tela com uma expressão (ex.: o código do pedido recém-criado). */
    ler: async (re, { em = 'dialog[open], .ds-toast, body' } = {}) => {
      const fonte = String(re.source); const flags = re.flags;
      const r = await tentar(([f, fl, onde]) => { for (const el of document.querySelectorAll(onde)) { const m = el.innerText.match(new RegExp(f, fl)); if (m) return m[1] || m[0]; } return null; }, [fonte, flags, em], 5000);
      if (!r) throw new Error(`não achei na tela um texto como ${re}`);
      return r;
    },
    avisos: () => naTela(() => [...document.querySelectorAll('.ds-toast, .toast')].map((t) => t.innerText.replace(/\s+/g, ' ').trim())),
    /** Faz um pedido ao servidor com a sessão da pessoa (só para PREPARAR um dado que o fluxo não cobre). */
    api: (metodo, url, corpo) => naTela(async ([m, u, c]) => { const r = await fetch(u, { method: m, headers: { 'content-type': 'application/json' }, body: c ? JSON.stringify(c) : undefined }); let j = null; try { j = await r.json(); } catch { /* sem corpo */ } return { status: r.status, body: j }; }, [metodo, url, corpo]),
  };
  return F;
}

async function rodar() {
  const saida = valor('saida') || process.env.TMPDIR || os.tmpdir();
  fs.mkdirSync(saida, { recursive: true });
  const dataDir = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'manual-fluxos-'));
  let servidor = null; let browser = null; const resultado = [];
  try {
    servidor = await subirServidor(dataDir, { demo: true });
    console.log(`Servidor dos fluxos no ar (PID ${servidor.child.pid}) em ${servidor.base}`);
    const api = await clienteHttp(servidor.base, 'admin', 'admin123');
    const D = await semear(api, { dataDir });
    const { chromium } = acharPlaywright();
    browser = await chromium.launch({ executablePath: acharChrome(), headless: true, args: ['--lang=pt-BR'], env: { ...process.env, LANG: 'pt_BR.UTF-8', LC_ALL: 'pt_BR.UTF-8' } });
    const { page } = await novaPagina(browser, { base: servidor.base, cookies: api.cookies, UA });
    page.setDefaultTimeout(8000);
    const F = acoes(page);
    const memoria = { D, base: servidor.base, dataDir }; // o que um fluxo deixa para o seguinte (código do pedido, placa…)
    for (const fluxo of FLUXOS) {
      if (filtros.length && !filtros.some((f) => fluxo.id.startsWith(f))) continue;
      const item = { id: fluxo.id, nome: fluxo.nome, manual: fluxo.manual || '', passos: [], ok: true, erro: '', errosJs: [] };
      const antes = page.erros.length;
      let atual = '';
      const passo = async (descricao, fn) => { atual = descricao; await fn(); item.passos.push(descricao); };
      try { await fluxo.passos(F, passo, memoria); }
      catch (err) {
        item.ok = false; item.erro = `no passo "${atual}": ${String(err.message).split('\n')[0]}`;
        item.avisos = await F.avisos().catch(() => []);
        const foto = path.join(saida, `fluxo-${fluxo.id}.png`);
        await page.screenshot({ path: foto }).catch(() => {});
        item.foto = foto;
      }
      item.errosJs = [...new Set(page.erros.slice(antes))];
      resultado.push(item);
      console.log(`${item.ok ? 'OK ' : 'XX '} ${fluxo.id} — ${fluxo.nome}${item.ok ? ` (${item.passos.length} passos)` : `\n     ${item.erro}${item.avisos?.length ? `\n     avisos na tela: ${item.avisos.join(' | ')}` : ''}`}${item.errosJs.length ? `\n     erro de JavaScript: ${item.errosJs.join(' | ')}` : ''}`);
      await F.inicio().catch(() => {});
    }
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (servidor?.child.exitCode == null) { servidor.child.kill('SIGTERM'); await new Promise((r) => { servidor.child.once('exit', r); setTimeout(r, 5000); }); }
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
  const ok = resultado.filter((x) => x.ok).length;
  fs.writeFileSync(path.join(saida, 'fluxos.json'), JSON.stringify(resultado, null, 1));
  fs.writeFileSync(path.join(saida, 'fluxos.md'), `# Fluxos de ponta a ponta — ${new Date().toISOString()}\n\n${ok} de ${resultado.length} fecharam.\n\n${resultado.map((x) => `- ${x.ok ? 'OK' : 'NÃO FECHOU'} — ${x.nome} (${x.id}; ${x.manual})${x.ok ? `: ${x.passos.length} passos` : `: ${x.erro}`}`).join('\n')}\n`);
  console.log(`\n${ok} de ${resultado.length} fluxos fecharam. Relatório: ${path.join(saida, 'fluxos.md')}`);
  return resultado.length - ok;
}

rodar().then((falhas) => process.exit(falhas ? 2 : 0), (err) => { console.error(err); process.exit(1); });
