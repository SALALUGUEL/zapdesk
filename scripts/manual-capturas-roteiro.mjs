// Frente 198 — ROTEIRO das imagens do Manual: que tela fotografar e como chegar nela.
// Cada item vira public/manual/img/<arquivo>.webp. A legenda, o texto alternativo e o capítulo onde a imagem aparece
// ficam no conteúdo do Manual (public/manual/<modulo>.json, campo "imagens") — aqui é só o caminho até a tela.
//
// Item: { arquivo, ir: async (A, D) => {…}, alvo?, alturaMax?, inteira?, semLogin?, depois?: async (A, D) => {…},
//         propria?: async ({ browser, base, UA, dados }) => PNG (223: foto de página fora do painel) }
//   A = funções de apoio de scripts/manual-capturas-tela.mjs (modulo, aba, clicar, clicarTexto, preencher, rolarAte…)
//   D = o que scripts/manual-capturas-dados.mjs cadastrou (ids dos carros, clientes, pedidos…)
//   Sem "alvo", a foto é da janela do módulo aberta (a área útil); "inteira" fotografa a tela toda.
// Nome do arquivo: <módulo>-<assunto>, minúsculas, sem acento, com hífen. Mudou a tela? Rode o script de novo.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** Próxima sexta-feira às 9h e a terça seguinte (o período pega um fim de semana: aparece o acréscimo de calendário). */
function periodoComFimDeSemana() {
  const ini = new Date(); ini.setDate(ini.getDate() + (((5 - ini.getDay() + 7) % 7) || 7));
  const fim = new Date(ini); fim.setDate(fim.getDate() + 4);
  return [`${iso(ini)}T09:00`, `${iso(fim)}T09:00`];
}

const carro = (n) => async (A, D) => { await A.modulo('#btnFrota'); await A.clicar(`#frotaDlg tr.fr-row[data-id="${D.carros[n].id}"] td[data-l="Placa"]`, { espera: 900 }); };
const abaCarro = (n, aba) => async (A, D) => { await carro(n)(A, D); await A.clicar(`[data-fr-vtab=${aba}]`, { espera: 800 }); };
const vistoriaDevolucao = (n) => async (A, D) => { await abaCarro(n, 'vist')(A, D); await A.clicarTexto('Devolução', { seletor: 'tr', espera: 1200 }); };
const tela = (btn, aba, sub) => async (A) => { await A.modulo(btn); if (aba) await A.aba(aba); if (sub) await A.aba(sub); await A.rolarTopo(); };

async function cotacaoPreenchida(A) {
  await A.modulo('#btnCom'); await A.aba('comQuote');
  await A.preencher('#comDlg [name=customer_name]', 'Cliente Exemplo Três');
  await A.preencher('#comDlg [name=customer_phone]', '65 99999-0103');
  await A.preencher('#comDlg [name=customer_doc]', '123.456.789-09');
  await A.escolher('#cqModel', { index: 1 });
  const [ini, fim] = periodoComFimDeSemana();
  await A.preencher('#comDlg [name=start]', ini);
  await A.preencher('#comDlg [name=end]', fim);
  await A.page.locator('#comDlg [name=protection]').nth(2).check();
  await A.pausa(1500);
}

// 211: conversas — a lista (Fila, Minhas, Todas) e uma conversa aberta. Volta para a tela inicial com sairDaConversa.
async function listaDeConversas(A, filtro) {
  await A.fechar();
  await A.page.evaluate((f) => document.querySelector(`#tabs [data-filter="${f}"]`).click(), filtro);
  await A.pausa(900);
}
async function abrirConversa(A, filtro, id) {
  await listaDeConversas(A, filtro);
  const ok = await A.page.evaluate((alvo) => { const li = [...document.querySelectorAll('#chatList li[data-id]')].find((x) => !alvo || x.dataset.id === alvo); if (li) li.click(); return !!li; }, id || '');
  if (!ok) throw new Error(`a conversa de exemplo não está na lista "${filtro}"`);
  await A.page.waitForSelector('#messages .msg, #messages [data-mid], #messages > *', { timeout: 10000 });
  await A.pausa(1200);
}
/** Sai da conversa aberta sem finalizar (o mesmo que a tecla Esc faz) e volta para a tela inicial, na lista "Fila". */
async function sairDaConversa(A) {
  await A.page.evaluate(() => { document.querySelector('#btnBack')?.click(); document.querySelector('#convView')?.classList.add('hidden'); document.querySelector('#emptyState')?.classList.remove('hidden'); document.querySelector('#tabs [data-filter="fila"]')?.click(); });
  await A.pausa(600);
}

// 223 (P-217a): as duas páginas do site público (site-aluguenasal/html) — Minha conta do cliente e a área do fornecedor.
// A página é servida daqui mesmo, dentro do navegador das capturas, no endereço do servidor temporário (/site-exemplo/…),
// apontada para o portal desse servidor (atributo data-portal-api, que a própria página aceita). Qualquer pedido para
// fora de 127.0.0.1 (fontes, chat, redes sociais) é BLOQUEADO: nada sai do computador e nada chega à produção.
// A sessão é a de exemplo criada em manual-capturas-dados.mjs (D.site). O recorte é só a área da conta: o cabeçalho
// e o rodapé do site (marca, telefone e e-mail de verdade) ficam fora da imagem.
const PASTA_SITE = fileURLToPath(new URL('../site-aluguenasal/html/', import.meta.url));
const TIPOS_SITE = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml' };
const paginaDoSite = (quem, endereco, preparar, alturaMax = 900) => async ({ browser, base, UA, dados }) => {
  const token = dados.site?.[quem];
  if (!token) throw new Error(`sem sessão de exemplo do site para "${quem}" (o roteiro de dados não conseguiu criar)`);
  if (!fs.existsSync(PASTA_SITE)) throw new Error('a pasta site-aluguenasal/html não existe nesta cópia');
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1, colorScheme: 'light', userAgent: UA, locale: 'pt-BR', timezoneId: 'America/Cuiaba' });
  try {
    await ctx.route('**/*', async (rota) => {
      const u = new URL(rota.request().url());
      if (u.origin !== base) return rota.abort();
      if (!u.pathname.startsWith('/site-exemplo/')) return rota.continue();
      const arquivo = path.normalize(path.join(PASTA_SITE, decodeURIComponent(u.pathname.slice('/site-exemplo/'.length))));
      if (!arquivo.startsWith(PASTA_SITE) || !fs.existsSync(arquivo) || !fs.statSync(arquivo).isFile()) return rota.fulfill({ status: 404, body: 'não encontrado' });
      let corpo = fs.readFileSync(arquivo);
      if (arquivo.endsWith('.html')) corpo = corpo.toString('utf8').replace(/<html\b/, '<html data-portal-api="/portal/api"');
      return rota.fulfill({ status: 200, contentType: TIPOS_SITE[path.extname(arquivo)] || 'application/octet-stream', body: corpo });
    });
    await ctx.addInitScript((t) => { try { localStorage.setItem('sal-portal-sessao', JSON.stringify({ token: t })); } catch { /* sem armazenamento */ } }, token);
    const page = await ctx.newPage();
    await page.goto(`${base}/site-exemplo/${endereco}`);
    await page.waitForSelector('[data-portal] [role="tab"]', { timeout: 15000 });
    // o cabeçalho do site é fixo no alto e cobriria o começo do recorte: fica escondido (ele traz a marca e os contatos de verdade)
    await page.addStyleTag({ content: '.topbar, header.site, footer.site, .whatsapp-flutuante { display: none !important; }' });
    await page.waitForTimeout(1200);
    if (preparar) await preparar(page);
    await page.evaluate(() => document.activeElement?.blur?.());
    const caixa = await page.locator('[data-portal] .container').first().boundingBox();
    const y = caixa.y + await page.evaluate(() => window.scrollY);
    return await page.screenshot({ type: 'png', animations: 'disabled', fullPage: true, clip: { x: caixa.x - 12, y: y - 12, width: caixa.width + 24, height: Math.min(caixa.height + 24, alturaMax) } });
  } finally { await ctx.close(); }
};

export const ROTEIRO = [
  // ------------------------------------------------------------------ Primeiros passos e o próprio Manual
  { arquivo: 'inicio-entrar', semLogin: true },
  { arquivo: 'inicio-tela-inicial', inteira: true, ir: async (A) => { await A.fechar(); await A.clicar('[data-pe-refresh]', { espera: 1800 }); await A.rolarAte('.pe-busca'); await A.page.evaluate(() => { const e = document.querySelector('#emptyState'); if (e) e.scrollTop = 0; }); } },
  { arquivo: 'inicio-modulos', alvo: '#emptyState', ir: async (A) => { await A.fechar(); await A.rolarAte('.mod-card'); } },
  { arquivo: 'inicio-busca', alvo: '#emptyState', ir: async (A) => { await A.fechar(); await A.page.evaluate(() => { const e = document.querySelector('#emptyState'); if (e) e.scrollTop = 0; }); await A.page.keyboard.press('Control+k'); await A.pausa(500); await A.page.keyboard.type('cliente exemplo', { delay: 25 }); await A.pausa(1500); } },
  { arquivo: 'inicio-unidade', alvo: '#emptyState', alturaMax: 300, ir: async (A) => { await A.page.keyboard.press('Escape'); await A.fechar(); await A.page.evaluate(() => { const i = document.querySelector('.pe-busca input'); if (i) { i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); i.blur(); } const e = document.querySelector('#emptyState'); if (e) e.scrollTop = 0; }); await A.pausa(400); } },
  { arquivo: 'inicio-botao-manual', alturaMax: 190, ir: tela('#btnFrota') },
  { arquivo: 'manual-inicio', ir: async (A) => { await A.manual(); } },
  { arquivo: 'manual-pesquisa', ir: async (A) => { await A.manual(); await A.preencher('#mnBusca', 'vistoria'); await A.pausa(2500); } },
  { arquivo: 'manual-capitulo', ir: async (A) => { await A.manual('frota', 'multas'); } },

  // ------------------------------------------------------------------ Comercial
  { arquivo: 'comercial-painel', ir: tela('#btnCom', 'comDash') },
  { arquivo: 'comercial-cotar', ir: async (A) => { await cotacaoPreenchida(A); await A.rolarTopo(); } },
  { arquivo: 'comercial-cotar-composicao', ir: async (A) => { await cotacaoPreenchida(A); await A.rolarAteTexto('Proteção', 'legend, h3, h4, fieldset > *'); } },
  { arquivo: 'comercial-pedidos', ir: tela('#btnCom', 'comList') },
  { arquivo: 'comercial-pedido', ir: async (A, D) => { await A.modulo('#btnCom'); await A.aba('comList'); await A.clicar(`#comDlg tr[data-resv="${D.resvPendente}"]`, { espera: 1200 }); await A.rolarTopo(); } },
  { arquivo: 'comercial-pedido-decisao', ir: async (A, D) => { await A.modulo('#btnCom'); await A.aba('comList'); await A.clicar(`#comDlg tr[data-resv="${D.resvPendente}"]`, { espera: 1200 }); await A.preencher('#cdJust', 'Cadastro e CNH conferidos; cliente sem pendências.'); await A.page.evaluate(() => document.querySelector('#cdJust').scrollIntoView({ block: 'center' })); } },
  { arquivo: 'comercial-contratos', ir: tela('#btnCom', 'comContracts') },
  { arquivo: 'comercial-disponibilidade', ir: tela('#btnCom', 'comRent', 'mapa') },
  { arquivo: 'comercial-mapa-reservas', ir: tela('#btnCom', 'comRent', 'mapa174') },
  { arquivo: 'comercial-kanban', ir: tela('#btnCom', 'comRent', 'kanban174') },
  { arquivo: 'comercial-fechamento', ir: async (A) => { await tela('#btnCom', 'comRent', 'fechar')(A); await A.clicarTexto('Conferir e fechar', { espera: 1300 }); await A.rolarTopo(); } },
  { arquivo: 'comercial-fechamento-conferir', ir: async (A) => { await tela('#btnCom', 'comRent', 'fechar')(A); await A.clicarTexto('Conferir e fechar', { espera: 1300 }); await A.page.evaluate(() => document.querySelector('[data-rf-ok]')?.scrollIntoView({ block: 'end' })); } },
  { arquivo: 'comercial-fechamento-pagamento', ir: async (A) => { await tela('#btnCom', 'comRent', 'fechar')(A); await A.clicar('[data-rp]', { espera: 1300 }); await A.page.evaluate(() => document.querySelector('#rpForm')?.scrollIntoView({ block: 'center' })); } },
  { arquivo: 'comercial-tabela-precos', ir: tela('#btnCom', 'comPrices') },
  { arquivo: 'comercial-tarifa-calendario', ir: async (A) => { await tela('#btnCom', 'comPricing')(A); await A.clicar('[data-t183]', { espera: 1200 }); await A.rolarTopo(); } },
  // 226: reajuste da tarifa base em lote — formulário preenchido com a prévia (nada é gravado: a foto para antes de "Criar propostas")
  // 227 (P-226b): o quadro "Faturas deste contrato" no cartão do contrato do pedido da locação de exemplo
  { arquivo: 'comercial-contrato-faturas', alvo: '#cdContract', ir: async (A, D) => { await A.modulo('#btnCom'); await A.aba('comList'); await A.clicar(`#comDlg tr[data-resv="${D.resv}"]`, { espera: 1500 }); await A.page.waitForSelector('[data-ctx226] [data-ctx226-fat]', { timeout: 8000 }); await A.page.evaluate(() => document.querySelector('#cdContract').scrollIntoView({ block: 'center' })); await A.pausa(300); } },
  { arquivo: 'comercial-reajuste-lote', alturaMax: 900, ir: async (A) => { await tela('#btnCom', 'comPricing')(A); await A.clicar('#pxTabs [data-px="sug"]', { espera: 1200 }); await A.clicar('#pxLoteOpen', { espera: 500 }); await A.preencher('#pxLoteForm [name="valor"]', '5'); await A.preencher('#pxLoteForm [name="motivo"]', 'Reajuste anual da tabela'); await A.clicar('#pxLoteForm button[type="submit"]', { espera: 1200 }); await A.page.evaluate(() => document.querySelector('#pxLoteForm')?.scrollIntoView({ block: 'start' })); },
    // 228: a sub-aba fica lembrada; sem voltar para Categorias, a foto comercial-precificacao (feita depois) saía em Sugestões
    depois: async (A) => { await A.clicar('#pxTabs [data-px="cats"]', { espera: 600 }); } },

  // ------------------------------------------------------------------ Frota
  { arquivo: 'frota-veiculos', ir: tela('#btnFrota', 'frList') },
  { arquivo: 'frota-ficha', ir: async (A, D) => { await carro(1)(A, D); await A.rolarTopo(); } },
  { arquivo: 'frota-saida', ir: async (A, D) => { await abaCarro(2, 'uso')(A, D); await A.clicarTexto('Registrar saída ou reserva', { seletor: 'summary', espera: 700 }); await A.rolarAteTexto('Com quem está'); } },
  { arquivo: 'frota-devolucao', ir: async (A, D) => { await abaCarro(1, 'uso')(A, D); await A.rolarAteTexto('Com quem está'); } },
  { arquivo: 'frota-vistoria-nova', ir: async (A, D) => { await carro(2)(A, D); await A.clicar('[data-fr-insp]', { espera: 1000 }); await A.clicarTexto('marcar tudo OK', { seletor: 'a, button' }); await A.clicar('button[data-s=avaria]', { n: 0, espera: 500 }); await A.rolarTopo(); } },
  { arquivo: 'frota-vistoria-fotos', ir: async (A, D) => { await carro(2)(A, D); await A.clicar('[data-fr-insp]', { espera: 1000 }); await A.clicarTexto('marcar tudo OK', { seletor: 'a, button' }); await A.rolarAteTexto('Fotos'); } },
  { arquivo: 'frota-vistorias-do-carro', ir: async (A, D) => { await abaCarro(3, 'vist')(A, D); await A.rolarAteTexto('Vistorias', 'h4'); } },
  { arquivo: 'frota-vistoria-laudo', ir: async (A, D) => { await vistoriaDevolucao(3)(A, D); await A.rolarTopo(); } },
  { arquivo: 'frota-vistoria-assinatura', ir: async (A, D) => { await vistoriaDevolucao(3)(A, D); await A.rolarAteTexto('Fotos (', 'h4'); } },
  { arquivo: 'frota-avaria-cobranca', ir: async (A, D) => { await vistoriaDevolucao(3)(A, D); await A.rolarAteTexto('Laudo da vistoria', 'h4'); } },
  { arquivo: 'frota-assistencia', ir: async (A) => { await tela('#btnFrota', 'frAss')(A); await A.pausa(600); await A.clicar('#assTable tr:nth-child(2)', { espera: 1300 }); await A.rolarTopo(); } },
  { arquivo: 'frota-multas', ir: tela('#btnFrota', 'frMultas') },
  { arquivo: 'frota-multa-ficha', ir: async (A) => { await tela('#btnFrota', 'frMultas')(A); await A.clicarTexto('AIT-EXEMPLO-001', { seletor: 'tr', espera: 1200 }); await A.rolarTopo(); } },
  { arquivo: 'frota-os', ir: tela('#btnFrota', 'frOS') },
  { arquivo: 'frota-os-ficha', ir: async (A) => { await tela('#btnFrota', 'frOS')(A); await A.clicarTexto('OS-00001', { seletor: 'tr', espera: 1200 }); await A.rolarTopo(); } },
  { arquivo: 'frota-disponibilidade', ir: tela('#btnFrota', 'frDisp') },
  { arquivo: 'frota-calendario', ir: tela('#btnFrota', 'frCal') },
  { arquivo: 'frota-checklist', ir: tela('#btnFrota', 'frChecklist') },

  // ------------------------------------------------------------------ Clientes
  { arquivo: 'clientes-lista', ir: tela('#btnCrm', 'crmList') },
  { arquivo: 'clientes-funil', ir: tela('#btnCrm', 'crmFunnel') },
  { arquivo: 'clientes-ficha', ir: async (A, D) => { await A.modulo('#btnCrm'); await A.clicar(`tr[data-cid="${D.clientes[0].id}"]`, { espera: 1200 }); await A.rolarTopo(); } },
  { arquivo: 'clientes-carteira', ir: async (A) => { await A.modulo('#btnCrm'); await A.clicar('#f174Carteira', { espera: 1200 }); } },
  { arquivo: 'clientes-carteira-restricao', ir: async (A) => { await A.modulo('#btnCrm'); await A.clicar('#f174Carteira', { espera: 1000 }); await A.clicarTexto('Restrição por carteira', { espera: 1200 }); } },

  // ------------------------------------------------------------------ Financeiro
  { arquivo: 'financeiro-lancamentos', ir: tela('#btnFin', 'finList') },
  { arquivo: 'financeiro-a-pagar', ir: async (A) => { await tela('#btnFin', 'finList')(A); await A.escolher('#finAudience', { index: 2 }); await A.pausa(900); } },
  { arquivo: 'financeiro-novo-lancamento', ir: async (A) => { await tela('#btnFin', 'finList')(A); await A.clicar('#finNew', { espera: 1000 }); } },
  { arquivo: 'financeiro-contas-caixa', ir: tela('#btnFin', 'cxContas') },
  { arquivo: 'financeiro-regua', ir: tela('#btnFin', 'cbRegua') },
  { arquivo: 'financeiro-aging', ir: tela('#btnFin', 'cbAging') },

  // ------------------------------------------------------------------ Faturamento
  { arquivo: 'faturamento-faturas', ir: tela('#btnFat', 'ftList') },
  { arquivo: 'faturamento-a-faturar', ir: tela('#btnFat', 'ftAFat') },
  { arquivo: 'faturamento-nova-fatura', ir: async (A) => { await tela('#btnFat', 'ftList')(A); await A.clicar('#ftNew', { espera: 1000 }); await A.preencher('#ftDlg [name=customer_doc]', '111.444.777-35'); await A.preencher('#ftDlg [name=customer_name]', 'Cliente Exemplo Dois'); await A.preencher('#ftDlg [name=plate]', 'EXE2B02'); await A.preencher('#ftDlg [name=it_desc]', 'Locação — 5 diárias, km e proteção'); await A.preencher('#ftDlg [name=it_qty]', '1'); await A.preencher('#ftDlg [name=it_unit]', '2.242,50'); await A.rolarAteTexto('Nova fatura', 'h4'); } },
  { arquivo: 'faturamento-fatura', ir: async (A, D) => { await tela('#btnFat', 'ftList')(A); await A.clicar(`tr[data-ft="${D.fatura.id}"]`, { espera: 1200 }); await A.rolarAteTexto('Fatura nº', 'h3, h4, strong, b'); } },

  // ------------------------------------------------------------------ Fleet
  { arquivo: 'fleet-contratos-master', ir: tela('#btnFleet', 'fmMasters') },
  { arquivo: 'fleet-rascunhos', ir: tela('#btnFleet', 'fmRascunhos') },
  { arquivo: 'fleet-master', ir: async (A, D) => { await tela('#btnFleet', 'fmMasters')(A); await A.clicar(`[data-open="${D.master}"]`, { espera: 1300 }); await A.rolarTopo(); } },
  { arquivo: 'fleet-master-itens', ir: async (A, D) => { await tela('#btnFleet', 'fmMasters')(A); await A.clicar(`[data-open="${D.master}"]`, { espera: 1300 }); await A.clicar('[data-sub=itens]', { espera: 1000 }); await A.rolarTopo(); } },
  { arquivo: 'fleet-faturar', ir: async (A) => { await tela('#btnFleet', 'fmFaturar')(A); await A.clicar('#fmDlg tbody input[type=checkbox]', { n: 0, espera: 300 }); await A.rolarTopo(); } }, // um contrato a faturar: o outro já virou rascunho (frente 205)

  // ------------------------------------------------------------------ Compras
  { arquivo: 'compras-itens', ir: tela('#btnCompras', 'ceItens') },
  { arquivo: 'compras-requisicoes', ir: tela('#btnCompras', 'cePed') },
  { arquivo: 'compras-requisicao', ir: async (A, D) => { await tela('#btnCompras', 'cePed')(A); await A.clicar(`tr[data-ce-p="${D.requisicao}"]`, { espera: 1200 }); await A.rolarTopo(); } },
  { arquivo: 'compras-cotacoes', ir: async (A, D) => { await tela('#btnCompras', 'cePed')(A); await A.clicar(`tr[data-ce-p="${D.requisicao}"]`, { espera: 1200 }); await A.rolarAteTexto('Cotações', 'h4'); } },
  { arquivo: 'compras-pedido-receber', ir: async (A, D) => { await tela('#btnCompras', 'cePed')(A); await A.clicar(`tr[data-ce-p="${D.pedidoCompra}"]`, { espera: 1200 }); await A.rolarTopo(); } },
  { arquivo: 'compras-alertas', ir: tela('#btnCompras', 'ceAlert') },

  // ------------------------------------------------------------------ Cadastros LOCAVIA
  { arquivo: 'locavia-reservas', ir: tela('#btnLv186', 'resv') },
  { arquivo: 'locavia-impressos', ir: tela('#btnLv186', 'imp') },
  { arquivo: 'locavia-enviar-email', alvo: '.f203-dlg', margem: 12, ir: async (A) => { await tela('#btnLv186', 'imp')(A); await A.clicar('[data-email203^="os:"]', { espera: 1300 }); } },
  { arquivo: 'compliance-auditoria', ir: async (A) => { await tela('#btnCmp', 'cmpAud')(A); await A.pausa(1500); } },
  { arquivo: 'locavia-pessoas', ir: tela('#btnLv186', 'pes') },
  { arquivo: 'locavia-multas', ir: tela('#btnLv186', 'mul') },
  { arquivo: 'locavia-tabelas', ir: tela('#btnLv186', 'tab') },
  { arquivo: 'locavia-contratos-encerramento', ir: tela('#btnLv186', 'k187') },

  // ------------------------------------------------------------------ Patrimônio da frota
  { arquivo: 'patfrota-alienacao', ir: tela('#btnPat170', 'alien') },
  { arquivo: 'patfrota-alienacao-contrato', ir: async (A) => { await tela('#btnPat170', 'alien')(A); await A.clicar('[data-al]', { espera: 1300 }); await A.rolarTopo(); } },
  { arquivo: 'patfrota-alienacao-parcelas', ir: async (A) => { await tela('#btnPat170', 'alien')(A); await A.clicar('[data-al]', { espera: 1300 }); await A.rolarAteTexto('Simulação', 'h4'); } },
  { arquivo: 'patfrota-rascunhos', ir: tela('#btnPat170', 'rasc') },
  { arquivo: 'patfrota-os', ir: tela('#btnPat170', 'comp') },

  // ------------------------------------------------------------------ BI e relatórios
  { arquivo: 'bi-relatorios', ir: async (A) => { await tela('#btnOrc', 'orcRel')(A); await A.escolher('#orcRU', { index: 2 }); await A.clicar('[data-orc=ver-rel]', { espera: 1500 }); await A.rolarTopo(); } },
  // 227 (P-226b): um relatório de seminovos da frente 226 (vendas aprovadas por vendedor), com o gráfico e a tabela
  { arquivo: 'bi-relatorio-seminovos', alturaMax: 900, ir: async (A) => { await tela('#btnOrc', 'orcRel')(A); await A.escolher('#orcRK', 'seminovos_por_vendedor'); await A.clicar('[data-orc=ver-rel]', { espera: 1500 }); await A.page.waitForSelector('#orcRTab tbody tr', { timeout: 8000 }); await A.rolarTopo(); } },
  { arquivo: 'bi-indicadores', ir: tela('#btnOrc', 'biInd') },

  // ------------------------------------------------------------------ Ajustes
  { arquivo: 'ajustes-usuarios', ir: tela('#btnAdmin', 'paneUsers') },
  { arquivo: 'ajustes-usuarios-permissoes', ir: async (A) => { await tela('#btnAdmin', 'paneUsers')(A); await A.page.evaluate(() => { const t = document.querySelector('#adminDlg table'); for (let p = t; p && p.id !== 'adminDlg'; p = p.parentElement) if (p.scrollWidth > p.clientWidth + 4) { p.scrollLeft = 520; break; } }); await A.pausa(400); } },
  { arquivo: 'ajustes-empresas', ir: tela('#btnAdmin', 'paneEmpresas') },
  // 211: capítulos que não tinham imagem — conversas (chat do site, com visitantes fictícios), Lion, verificação em duas
  // etapas, filtro por regional e aparência. As conversas ficam na tela principal (não é janela de módulo).
  { arquivo: 'conversas-listas', inteira: true, ir: async (A) => { await listaDeConversas(A, 'todas'); } },
  { arquivo: 'conversas-atender', inteira: true, ir: async (A, D) => { await abrirConversa(A, 'minhas', D.conversas?.minha); }, depois: async (A) => { await A.fechar(); await sairDaConversa(A); } },
  { arquivo: 'conversas-ficha', ir: async (A, D) => { await abrirConversa(A, 'minhas', D.conversas?.minha); await A.page.evaluate(() => document.querySelector('#btnProfile').click()); await A.page.waitForSelector('#profileDlg[open]'); await A.pausa(700); }, depois: async (A) => { await A.fechar(); await sairDaConversa(A); } },
  { arquivo: 'conversas-ia', alvo: '#composer', margem: 10, ir: async (A, D) => { await abrirConversa(A, 'minhas', D.conversas?.minha); await A.preencher('#aiInstruction', 'oferecer a retirada no sábado de manhã'); await A.page.evaluate(() => document.activeElement?.blur?.()); }, depois: async (A) => { await A.preencher('#aiInstruction', ''); await A.fechar(); await sairDaConversa(A); } },
  { arquivo: 'lion-atendimento', alvo: '#conversation', ir: async (A, D) => { await abrirConversa(A, 'fila', D.conversas?.fila?.[0]); }, depois: async (A) => { await A.fechar(); await sairDaConversa(A); } },
  { arquivo: 'lion-assistente', ir: async (A) => { await listaDeConversas(A, 'fila'); await A.page.evaluate(() => window.abrirLion()); await A.page.waitForSelector('#lionDlg[open]'); await A.pausa(1800); } },
  // a janela de segurança é desligada no começo das capturas (ela abre sozinha para o administrador): aqui ela volta só para a foto
  { arquivo: 'inicio-verificacao-whatsapp', ir: async (A) => { await A.fechar(); await A.page.evaluate(() => { delete document.getElementById('segDlg').showModal; document.querySelector('[data-menu="seguranca"]').click(); }); await A.page.waitForSelector('#segDlg[open]'); await A.pausa(1200);
    // o servidor das capturas roda com a exigência suspensa (para o roteiro conseguir entrar): esse aviso só existe aqui, não na tela de quem usa
    await A.page.evaluate(() => { const d = document.getElementById('segDlg'); d.showModal = () => {}; document.activeElement?.blur?.(); for (const el of d.querySelectorAll('b, strong, span, small')) if (/válvula de emergência/.test(el.textContent) && !el.children.length) el.remove(); }); } },
  { arquivo: 'inicio-aparencia', ir: async (A) => { await A.fechar(); await A.page.evaluate(() => document.querySelector('[data-menu="wall"]').click()); await A.page.waitForSelector('#wallDlg[open]'); await A.pausa(700); } },
  { arquivo: 'inicio-filtro-regional', alvo: '#emptyState', alturaMax: 330, ir: async (A) => { await A.fechar(); await sairDaConversa(A); await A.page.evaluate(() => { const e = document.querySelector('#emptyState'); if (e) e.scrollTop = 0; }); await A.page.locator('select[data-pe-regional]').first().selectOption({ index: 1 }); await A.pausa(2200); },
    depois: async (A) => { await A.page.locator('select[data-pe-regional]').first().selectOption({ index: 0 }); await A.pausa(1500); } }, // volta para "Todas as regionais": as próximas fotos não saem filtradas
  // 223 (P-217a): as duas páginas do site, com a sessão de exemplo (ver paginaDoSite, acima)
  { arquivo: 'site-minha-conta', propria: paginaDoSite('cliente', 'minha-conta.html') },
  { arquivo: 'site-area-do-fornecedor', propria: paginaDoSite('fornecedor', 'minha-conta.html?tipo=fornecedor', async (page) => {
    await page.click('[data-portal] [data-aba="requisicoes"]');
    await page.waitForSelector('#req-form', { timeout: 10000 });
    await page.waitForTimeout(600);
  }, 1100) },
  // 206: o chat da equipe abre num painel (não é janela de módulo): a foto é da tela inteira
  { arquivo: 'equipe-conversar', inteira: true, ir: async (A) => { await A.fechar(); await A.page.evaluate(() => document.querySelector('#btnTeam').click()); await A.pausa(1200); } },
];

// ---------------------------------------------------------------------------------------------------------------
// 206 — a tela de cada capítulo: a foto é tirada pelo caminho do próprio Manual (abre o capítulo e clica em
// "Abrir esta tela"), então o módulo, a aba e a sub-aba vêm do capítulo e a imagem prova que o caminho funciona.
// Recorte: o alto da janela do módulo (abas, filtros, botões e as primeiras linhas).
// Lista: módulo do Manual → capítulos. O arquivo sai como <prefixo do módulo>-<capítulo>.webp; quando esse nome já
// é de outra imagem, o item vem como [capítulo, nome do arquivo].
// ---------------------------------------------------------------------------------------------------------------
const PREFIXO = { 'cadastros-locavia': 'locavia', 'patrimonio-frota': 'patfrota', 'orcamento-bi': 'bi', 'primeiros-passos': 'inicio' };
export const TELAS_DOS_CAPITULOS = {
  "primeiros-passos": ["trocar-senha"],
  "conversas": ["nova-conversa"],
  "solicitacoes": ["atender-solicitacao", "fornecedores", "acessos", "ajustes-do-portal"],
  "email": ["caixa", "escrever", "minhas-contas", "contas-da-equipe"],
  "comercial": ["contratos-a-vencer", "contratos-modelo", "contratos-dados-empresa", "precificacao", "loc-prorrogacoes", "loc-trocas", "loc-espera", "loc-bloqueios", "loc-regras", "loc-opcoes", "loc-quem-pode", "loc-lista-exportacao"],
  "clientes": ["lembretes", "segmentos", "relacionamento"],
  "marketing": ["campanhas", "cupons", "origem", "relatorio", "consentimento", "envios", "indicacoes", "nps", "calendario"],
  "disparos": ["novo-disparo"],
  "licitacoes": ["pendencias", "licitacoes", "contratos-publicos", "certidoes", "agenda", "pncp"],
  "fleet": ["medicoes", "tarifas", "configuracao"],
  "frota": ["pendencias", "agenda", "sinistros", "combustivel", "entregas", "preventiva", "documentos-chaves", "revisao-lote", "renovacao-venda", "pneus", "recall", "garantias", "rentabilidade", "importar"],
  "compras": ["movimentacoes", "inventario", "reposicao", "estoque-avancado"],
  "patrimonio": ["bens", "depreciacao", "movimentacoes", "inventario", "relatorios"],
  "patrimonio-frota": ["venda", "nf-entrada", "cadastros"],
  "cadastros-locavia": ["frota", "compras", "multa-anexos-cartas", "taxas-equipamentos", "requisicoes", "vendedores", "ordens-de-servico", "comparativo-medicoes", "tarifas-balcao"],
  "financeiro": ["importar", "conciliacao", "regras-conciliacao", "categorias", "acordos", "recorrentes", "reajustes", "fluxo", "cenarios", "rateio", "cartoes"],
  "faturamento": ["recibos", "numeracao", "rascunhos", "parametros"],
  "despesas": ["minhas", "aprovar", "todas", "cartoes"],
  "contabilidade": ["lancamentos", "gerar", "plano", "balancete", "dre", "fechamento"],
  "fiscal": ["apuracao", "guias", "tabelas", "reforma", "obrigacoes", "retencoes"],
  "orcamento-bi": ["orcamento", "orcado-realizado", "centros-de-custo", "metas", "relatorios-salvos", "lion"],
  "rh": ["colaboradores", "documentos", "ferias", "ponto", "solicitacoes", "admissao-desligamento", "cargos", "contabilidade", "avaliacoes", "escalas", "ferias-coletivas", "aso", "fechamento", "minha-area"],
  "qualidade": ["minhas-trilhas", "materiais", "trilhas", "registros", "pops", "nao-conformidades", "indicadores"],
  "tarefas": ["usar"],
  "diretoria": ["painel"],
  "alcadas": ["fila", "historico", "regras", "niveis"],
  "governanca": ["minhas-decisoes", "plano-de-acao", "reunioes", "obrigacoes", "sla", "canal-de-etica", "avisos", "permissoes"],
  "juridico": ["processos", "prazos", "custos", "modelos", "contratos", "notificacoes", "carteira"],
  "compliance": ["riscos", "retencao", "incidentes", "seguranca-equipe", "sessoes", "perfis", "integridade", "lgpd", "sistema"],
  "integracoes": ["lista", "logs"],
  "licenciados": ["lista", "planos", "territorios", "indicadores", "regras"],
  "documentos": ["repositorio", "busca", "vencimentos", "modelos", "retencao", "quem-acessa"],
  "migracao": ["lotes", "numeracao", "conferencia", "historico", "conferencia-locavia", "dados-de-origem", "anexos"],
  "ajustes": ["whatsapp", "canal-oficial", "chat-do-site", "lion", "respostas-rapidas", "setores-robo", "sla-filas", "avisos", "fiscalizacao", "relatorios", "acessos", "ia-geral", "backup", "lgpd", "webhooks", "sistema", "minha-senha"],
};
for (const [mod, caps] of Object.entries(TELAS_DOS_CAPITULOS)) {
  for (const item of caps) {
    const [cap, arquivo] = Array.isArray(item) ? item : [item, `${PREFIXO[mod] || mod}-${item}`];
    ROTEIRO.push({ arquivo, capitulo: `${mod}/${cap}`, alturaMax: 540, espera: 600, ir: (A) => A.capitulo(mod, cap) });
  }
}

