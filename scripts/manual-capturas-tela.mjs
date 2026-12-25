// Frente 198 — o navegador das capturas do Manual (usado por scripts/manual-capturas.mjs).
// Abre o painel como administrador, em 1366×768, tema claro e escala 1, e fotografa cada item do roteiro.
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));

/** Funções que o roteiro usa para chegar a uma tela (os mesmos cliques que uma pessoa faria). */
export function apoio(page, base) {
  const A = {
    page,
    pausa: (ms) => page.waitForTimeout(ms),
    /** Fecha todas as janelas abertas (volta para a tela inicial). */
    fechar: async () => { await page.evaluate(() => { document.querySelectorAll('dialog[open]').forEach((d) => d.close()); document.querySelectorAll('.ds-toast, .toast').forEach((t) => t.remove()); }); await page.waitForTimeout(150); },
    /** Abre um módulo pelo botão dele (o mesmo botão dos cartões da tela inicial). */
    modulo: async (btn) => {
      await A.fechar();
      for (let i = 0; i < 60; i++) { if (await page.evaluate((s) => !!document.querySelector(s), btn)) break; await page.waitForTimeout(250); }
      await page.evaluate((s) => document.querySelector(s).click(), btn);
      await page.waitForSelector('dialog[open]', { timeout: 15000 });
      await page.waitForTimeout(900);
    },
    /** Clica numa aba pelo id dela (o valor do atributo data-… do botão da aba, igual ao campo "aba" do Manual). */
    aba: async (id) => {
      const ok = await page.evaluate((alvo) => {
        const b = [...document.querySelectorAll('dialog[open] button')].find((x) => Object.entries(x.dataset).some(([k, v]) => v === alvo && /pane$|^dp$|tab$|sub$|^ct$/i.test(k)));
        if (!b) return false;
        b.scrollIntoView({ block: 'nearest', inline: 'center' });
        if (!b.classList.contains('active')) b.click();
        return true;
      }, id);
      if (!ok) throw new Error(`aba "${id}" não encontrada`);
      await page.waitForTimeout(900);
    },
    /** Clica no primeiro elemento visível com este seletor (dentro da janela aberta por último). */
    clicar: async (seletor, { espera = 700, n = 0 } = {}) => {
      const ok = await page.evaluate(([s, i]) => {
        const abertas = [...document.querySelectorAll('dialog[open]')];
        const raiz = abertas[abertas.length - 1] || document;
        const el = [...raiz.querySelectorAll(s)].filter((x) => x.getClientRects().length)[i] || [...document.querySelectorAll(s)].filter((x) => x.getClientRects().length)[i];
        if (!el) return false;
        el.scrollIntoView({ block: 'center' });
        el.click();
        return true;
      }, [seletor, n]);
      if (!ok) throw new Error(`nada para clicar em "${seletor}"`);
      await page.waitForTimeout(espera);
    },
    /** Clica no botão/aba/linha visível cujo texto contém o trecho informado. */
    clicarTexto: async (texto, { seletor = 'button, a, summary, [role="tab"]', espera = 700, exato = false } = {}) => {
      const ok = await page.evaluate(([t, s, ex]) => {
        const abertas = [...document.querySelectorAll('dialog[open]')];
        const raiz = abertas[abertas.length - 1] || document;
        const el = [...raiz.querySelectorAll(s)].filter((x) => x.getClientRects().length).find((x) => (ex ? x.textContent.trim() === t : x.textContent.includes(t)));
        if (!el) return false;
        el.scrollIntoView({ block: 'center' });
        el.click();
        return true;
      }, [texto, seletor, exato]);
      if (!ok) throw new Error(`nada com o texto "${texto}"`);
      await page.waitForTimeout(espera);
    },
    preencher: async (seletor, valor) => { await page.locator(seletor).filter({ visible: true }).first().fill(String(valor)); await page.waitForTimeout(150); },
    escolher: async (seletor, valor) => { await page.locator(seletor).filter({ visible: true }).first().selectOption(valor); await page.waitForTimeout(300); },
    /** Leva um elemento para o alto da área visível (para a foto pegar o trecho certo de uma tela comprida). */
    rolarAte: async (seletor) => { await page.evaluate((s) => { const el = [...document.querySelectorAll(s)].find((x) => x.getClientRects().length); el?.scrollIntoView({ block: 'start' }); }, seletor); await page.waitForTimeout(300); },
    /** Leva para o alto da área visível o título/elemento que contém o texto. */
    rolarAteTexto: async (texto, seletor = 'h2, h3, h4, summary, legend') => { await page.evaluate(([t, s]) => { const el = [...document.querySelectorAll(s)].find((x) => x.getClientRects().length && x.textContent.includes(t)); el?.scrollIntoView({ block: 'start' }); }, [texto, seletor]); await page.waitForTimeout(300); },
    /** Volta a rolagem da janela aberta para o alto. */
    rolarTopo: async () => { await page.evaluate(() => { const ab = [...document.querySelectorAll('dialog[open]')]; const raiz = ab[ab.length - 1] || document.body; for (const el of [raiz, ...raiz.querySelectorAll('*')]) if (el.scrollTop > 0) el.scrollTop = 0; }); await page.waitForTimeout(250); },
    /** Abre o Manual num módulo/capítulo. */
    manual: async (mod = '', cap = '') => { await A.fechar(); await page.evaluate(([m, c]) => window.manualAbrir(m, c), [mod, cap]); await page.waitForSelector('#manualDlg[open]'); await page.waitForTimeout(900); },
    /**
     * 206: abre a tela de um capítulo do jeito que o leitor faz — abre o capítulo no Manual e clica em
     * "Abrir esta tela" (módulo, aba e sub-aba vêm do próprio capítulo). Falha se o Manual não levar à tela.
     */
    capitulo: async (mod, cap) => {
      // na primeira vez que um módulo abre, as abas podem chegar depois da espera do Manual: uma segunda tentativa resolve
      for (let vez = 1; ; vez++) {
        await A.manual(mod, cap);
        const tem = await page.evaluate(() => { const b = document.querySelector('#manualDlg [data-mn-abrir]'); if (b) b.click(); return !!b; });
        if (!tem) throw new Error(`o capítulo ${mod}/${cap} não tem o botão "Abrir esta tela"`);
        await page.waitForFunction(() => document.querySelector('dialog[open]:not(#manualDlg)') && !document.querySelector('#manualDlg[open]'), null, { timeout: 12000 });
        await page.waitForTimeout(1500);
        const aviso = await page.evaluate(() => [...document.querySelectorAll('.ds-toast, .toast')].map((t) => t.textContent).find((t) => /não aparece para você|não está disponível/.test(t)) || '');
        if (!aviso) break;
        if (vez >= 2) throw new Error(`"Abrir esta tela" de ${mod}/${cap}: ${aviso}`);
        await page.evaluate(() => document.querySelectorAll('.ds-toast, .toast').forEach((t) => t.remove()));
      }
      await A.rolarTopo();
      // a aba aberta aparece na barra de abas (as barras compridas rolam para o lado) e nenhum botão fica com o contorno de foco
      await page.evaluate(() => { document.activeElement?.blur?.(); const ab = [...document.querySelectorAll('dialog[open]')]; (ab[ab.length - 1] || document).querySelectorAll('button.active, [role="tab"][aria-selected="true"]').forEach((b) => b.scrollIntoView({ block: 'nearest', inline: 'center' })); }); // 224: abas marcadas só com aria-selected (Cadastros LOCAVIA)
      await page.waitForTimeout(200);
    },
    ir: (url) => page.goto(base + url),
  };
  return A;
}

export async function novaPagina(browser, { base, cookies, UA, viewport = { width: 1366, height: 768 }, tema = 'light', extras = {} }) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1, colorScheme: tema, userAgent: UA, locale: 'pt-BR', timezoneId: 'America/Cuiaba', ...extras });
  await ctx.addCookies(cookies.map((c) => { const i = c.indexOf('='); return { name: c.slice(0, i), value: c.slice(i + 1), url: base }; }));
  await ctx.addInitScript((t) => { try { localStorage.setItem('theme', t); } catch { /* sem armazenamento */ } }, tema);
  const page = await ctx.newPage();
  page.erros = [];
  page.on('pageerror', (e) => page.erros.push(e.message));
  page.on('dialog', (d) => d.dismiss().catch(() => {}));
  await page.goto(`${base}/`);
  await page.waitForSelector('#app:not(.hidden)', { timeout: 30000 });
  // os cartões de módulo aparecem conforme as permissões chegam (alguns segundos depois de abrir)
  for (let i = 0, antes = -1; i < 24; i++) { const n = await page.evaluate(() => document.querySelectorAll('.mod-item:not(.hidden)').length); if (i > 8 && n === antes) break; antes = n; await page.waitForTimeout(500); }
  // a janela de aviso de segurança (verificação em duas etapas) não faz parte das telas do Manual
  await page.evaluate(() => { document.querySelectorAll('dialog[open]').forEach((d) => d.close()); const sg = document.getElementById('segDlg'); if (sg) sg.showModal = () => {}; });
  return { ctx, page };
}

/**
 * Fotografa cada item do roteiro. Item: { arquivo, ir: async (A, dados) => {…}, alvo?: seletor do recorte,
 * margem?: px em volta, inteira?: true para a tela toda, propria?: async ({ browser, base, UA, dados }) => PNG }. Sem "alvo", o recorte é a janela aberta por último
 * (a área útil do módulo); sem janela aberta, a tela inteira.
 */
export async function capturar({ browser, base, cookies, dados, api, roteiro, gravar, UA }) {
  const { ctx, page } = await novaPagina(browser, { base, cookies, UA });
  const A = apoio(page, base);
  A.api = api;
  const ok = []; const falhas = [];
  for (const item of roteiro) {
    try {
      if (item.semLogin) { // tela de entrada: outro navegador, sem sessão
        const c2 = await browser.newContext({ viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1, colorScheme: 'light', userAgent: UA, locale: 'pt-BR', timezoneId: 'America/Cuiaba' });
        const p2 = await c2.newPage();
        await p2.goto(`${base}/`); await p2.waitForTimeout(1800);
        if (item.ir) await item.ir(apoio(p2, base), dados);
        await gravar(item.arquivo, await p2.screenshot({ type: 'png', animations: 'disabled' }));
        await c2.close(); ok.push(item.arquivo); process.stdout.write('.');
        continue;
      }
      if (item.propria) { // 223: a foto não é do painel (página do site): o item abre o que precisa e devolve a imagem
        await gravar(item.arquivo, await item.propria({ browser, base, UA, dados }));
        ok.push(item.arquivo); process.stdout.write('.');
        continue;
      }
      await item.ir(A, dados);
      await page.waitForTimeout(item.espera ?? 400);
      await page.evaluate(() => document.querySelectorAll('.ds-toast, .toast').forEach((t) => t.remove()));
      let clip = null;
      if (!item.inteira) {
        clip = await page.evaluate((sel) => {
          const abertas = [...document.querySelectorAll('dialog[open]')];
          const el = sel ? [...document.querySelectorAll(sel)].find((x) => x.getClientRects().length) : abertas[abertas.length - 1];
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return { x: r.left, y: r.top, width: r.width, height: r.height };
        }, item.alvo || null);
        if (item.alvo && !clip) throw new Error(`recorte "${item.alvo}" não está na tela`);
      }
      if (clip) {
        const m = item.margem ?? 0; const vw = page.viewportSize();
        const x = Math.max(0, Math.floor(clip.x - m)); const y = Math.max(0, Math.floor(clip.y - m));
        clip = { x, y, width: Math.min(vw.width - x, Math.ceil(clip.width + 2 * m)), height: Math.min(vw.height - y, Math.ceil(clip.height + 2 * m)) };
        if (item.alturaMax) clip.height = Math.min(clip.height, item.alturaMax);
      }
      const png = await page.screenshot({ type: 'png', ...(clip ? { clip } : {}), animations: 'disabled' });
      // 206: o que aparece no recorte (janela, aba ativa, botões, colunas) — ajuda a escrever o texto alternativo
      const info = await page.evaluate((c) => {
        const j = (x) => String(x ?? '').replace(/\s+/g, ' ').trim();
        const ab = [...document.querySelectorAll('dialog[open]')]; const raiz = ab[ab.length - 1] || document.body;
        const dentro = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && (!c || (r.top >= c.y - 2 && r.bottom <= c.y + c.height + 2)); };
        const txt = (sel, max = 60) => [...new Set([...raiz.querySelectorAll(sel)].filter(dentro).map((x) => j(x.textContent)).filter((t) => t && t.length <= max))];
        return { janela: j(raiz.querySelector('.dlg-head h2, .dlg-head h3, header h2, header h3, h2, h3, .dlg-title')?.textContent), abas: txt('button.active, [role="tab"][aria-selected="true"]', 40), botoes: (() => { const barras = new Set([...raiz.querySelectorAll('button.active')].map((x) => x.parentElement)); return [...new Set([...raiz.querySelectorAll('button')].filter((x) => dentro(x) && !barras.has(x.parentElement) && x.getAttribute('role') !== 'tab').map((x) => j(x.textContent)).filter((t) => t && t.length <= 40 && !/^(✕|×|❓ Manual|🦁 Lion)$/.test(t)))]; })(), colunas: txt('th', 30), titulos: txt('h3, h4, legend, .ds-section-title', 60), rotulos: txt('label > span:first-child, label', 40).slice(0, 12), vazio: txt('.ds-empty, .empty, .ds-empty-title', 200)[0] || '', linhas: [...raiz.querySelectorAll('tbody tr')].filter(dentro).length };
      }, clip).catch(() => null);
      await gravar(item.arquivo, png, info);
      if (item.depois) await item.depois(A, dados); // 211: desfaz o que a foto precisou mudar (filtro, conversa aberta) para não afetar as próximas
      ok.push(item.arquivo);
      process.stdout.write('.');
    } catch (err) {
      falhas.push(`${item.arquivo}: ${String(err.message).split('\n')[0]}`);
      process.stdout.write('x');
    }
  }
  if (page.erros.length) console.log(`\nErros de JavaScript durante as capturas: ${[...new Set(page.erros)].slice(0, 5).join(' | ')}`);
  await ctx.close();
  return { ok, falhas };
}
