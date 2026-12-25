// Frente 205 — QA de telas: ROTEIRO DAS FICHAS (janelas de detalhe). Os módulos e as abas são percorridos sozinhos por
// scripts/qa-telas/rodar.mjs; aqui fica só o que precisa de um clique a mais: abrir um registro, uma janela, um
// formulário. Os 13 primeiros blocos são os passos de docs/FRENTE-204.md.
//
// Item: { nome, ir: async (A, D, T) => {…}, so?: 'celular' | 'computador' }
//   A = funções de apoio de scripts/manual-capturas-tela.mjs (modulo, aba, clicar, clicarTexto, preencher, rolarTopo…)
//       mais A.percorrerAbas(prefixo), A.celular e A.contexto (o contexto do navegador, para janelas novas)
//   D = o que scripts/manual-capturas-dados.mjs cadastrou (ids dos carros, clientes, pedidos…)
//   T = mede a tela que está aberta AGORA: `await T()` mede com o nome da ficha; `await T('Editar')` acrescenta o trecho.
// Chame T() depois de cada janela ou aba que abrir. Se um clique não achar o alvo, a ficha aparece no relatório como
// problema de "navegacao" (o roteiro não chegou) — é sinal de que a tela mudou e o roteiro precisa acompanhar.
// Como acrescentar uma ficha: docs/QA-TELAS.md.

/** Módulos que não estão nos cartões da tela inicial mas têm tela própria. */
export const MODULOS_EXTRAS = ['#btnAdmin'];

const tela = (btn, aba, sub) => async (A) => { await A.modulo(btn); if (aba) await A.aba(aba); if (sub) await A.aba(sub); await A.rolarTopo(); };
const carro = (n) => async (A, D) => { await A.modulo('#btnFrota'); await A.clicar(`#frotaDlg tr.fr-row[data-id="${D.carros[n].id}"] td[data-l="Placa"]`, { espera: 900 }); };

/** Clica, um por um, em cada elemento visível do seletor (abas de uma ficha) e mede depois de cada clique. */
async function cadaUm(A, T, seletor, prefixo = '') {
  const n = await A.page.evaluate((s) => { const d = [...document.querySelectorAll('dialog[open]')].pop() || document; return [...d.querySelectorAll(s)].filter((x) => x.getClientRects().length).length; }, seletor);
  if (!n) throw new Error(`nenhuma aba em "${seletor}"`);
  for (let i = 0; i < n; i++) {
    const rot = await A.page.evaluate(([s, k]) => { const d = [...document.querySelectorAll('dialog[open]')].pop() || document; const b = [...d.querySelectorAll(s)].filter((x) => x.getClientRects().length)[k]; if (!b) return null; b.scrollIntoView({ block: 'nearest', inline: 'center' }); b.click(); return b.textContent.replace(/\s+/g, ' ').trim().slice(0, 40); }, [seletor, i]);
    if (rot != null) await T(`${prefixo}${rot}`);
  }
}

export const FICHAS = [
  // ------------------------------------------------------------------ 1. Frota › carro › abas da ficha
  { nome: 'Carro', ir: async (A, D, T) => { await carro(0)(A, D); await T(); await cadaUm(A, T, '[data-fr-vtab]'); await A.clicar('[data-fr-vtab=resumo]', { espera: 500 }); await A.clicar('[data-fr-edit]', { espera: 900 }); await T('Editar dados'); } },
  { nome: 'Carro locado (locação aberta)', ir: async (A, D, T) => { await carro(1)(A, D); await T(); await A.clicar('[data-fr-vtab=uso]', { espera: 600 }); await T('Uso'); } },
  { nome: 'Vistoria (laudo da devolução)', ir: async (A, D, T) => { await carro(3)(A, D); await A.clicar('[data-fr-vtab=vist]', { espera: 800 }); await A.clicarTexto('Devolução', { seletor: 'tr', espera: 1200 }); await T(); } },
  { nome: 'Vistoria nova', ir: async (A, D, T) => { await carro(2)(A, D); await A.clicar('[data-fr-insp]', { espera: 1000 }); await T(); } },
  // ------------------------------------------------------------------ 2. Frota › multa › envios › editar
  { nome: 'Multa', ir: async (A, D, T) => { await tela('#btnFrota', 'frMultas')(A); await A.clicarTexto('AIT-EXEMPLO-001', { seletor: 'tr', espera: 1200 }); await T(); await A.clicar('[data-fm-edit]', { espera: 900 }); await T('Editar'); } },
  // ------------------------------------------------------------------ 3. Frota › OS; janela Enviar por e-mail (Cadastros LOCAVIA › Impressos)
  { nome: 'Ordem de serviço', ir: async (A, D, T) => { await tela('#btnFrota', 'frOS')(A); await A.clicarTexto('OS-00001', { seletor: 'tr', espera: 1200 }); await T(); } },
  { nome: 'Janela Enviar por e-mail', ir: async (A, D, T) => { await tela('#btnLv186', 'imp')(A); await A.clicar('[data-email203^="os:"]', { espera: 1300 }); await T(); } },
  // ------------------------------------------------------------------ 4. Frota › Assistência 24h › chamado
  { nome: 'Chamado da Assistência 24h', ir: async (A, D, T) => { await tela('#btnFrota', 'frAss')(A); await A.pausa(600); await A.clicar('#assTable tr:nth-child(2)', { espera: 1300 }); await T(); await A.clicarTexto('Carro / local / cliente', { espera: 900 }); await T('Carro, local e cliente'); } },
  // ------------------------------------------------------------------ 5. Frota › sinistro
  { nome: 'Sinistro', ir: async (A, D, T) => { await tela('#btnFrota', 'frSin')(A); await A.clicar(`[data-sn-id="${D.sinistro}"]`, { espera: 1200 }); await T(); } },
  // ------------------------------------------------------------------ 6. Clientes › ficha (pessoa física e empresa) › abas
  { nome: 'Cliente pessoa física', ir: async (A, D, T) => { await A.modulo('#btnCrm'); await A.clicar(`tr[data-cid="${D.clientes[0].id}"]`, { espera: 1200 }); await T(); await cadaUm(A, T, '#crmDetail nav.tabs button, #crmDetail .ds-tabs button, [data-cd-tab]'); } },
  { nome: 'Cliente empresa', ir: async (A, D, T) => { await A.modulo('#btnCrm'); await A.clicar(`tr[data-cid="${D.clientes[5].id}"]`, { espera: 1200 }); await T(); } },
  { nome: 'Funil com oportunidade', ir: async (A, D, T) => { await tela('#btnCrm', 'crmFunnel')(A); await T(); await A.clicar('[data-opp-card] [data-cust]', { espera: 1200 }); await T('Cliente da oportunidade'); } },
  { nome: 'Carteira de clientes', ir: async (A, D, T) => { await A.modulo('#btnCrm'); await A.clicar('#f174Carteira', { espera: 1200 }); await T(); await A.clicarTexto('Restrição por carteira', { espera: 1200 }); await T('Restrição por carteira'); } },
  // ------------------------------------------------------------------ 7. Locações › pedido › Ver / imprimir
  { nome: 'Pedido aguardando decisão', ir: async (A, D, T) => { await tela('#btnCom', 'comList')(A); await A.clicar(`#comDlg tr[data-resv="${D.resvPendente}"]`, { espera: 1200 }); await T(); } },
  // 227 (P-226b): o quadro "Faturas deste contrato" no cartão do contrato (o pedido da locação de exemplo tem contrato e fatura)
  { nome: 'Faturas do contrato (cartão do contrato)', ir: async (A, D, T) => { await tela('#btnCom', 'comList')(A); await A.clicar(`#comDlg tr[data-resv="${D.resv}"]`, { espera: 1500 }); await A.page.waitForSelector('[data-ctx226] [data-ctx226-fat]', { timeout: 8000 }); await A.page.evaluate(() => document.querySelector('[data-ctx226]').scrollIntoView({ block: 'center' })); await A.pausa(300); await T(); } },
  // 227 (P-226b): os cinco relatórios da frente 226 no 📊 BI, um por um, e o detalhe da linha (o que se usa no celular)
  { nome: 'Relatório do BI', ir: async (A, D, T) => {
    await tela('#btnOrc', 'orcRel')(A);
    for (const [chave, nome] of [['seminovos_a_venda', 'Seminovos à venda'], ['seminovos_vendas', 'Seminovos: vendas do período'], ['seminovos_por_vendedor', 'Seminovos por vendedor'], ['seminovos_por_midia', 'Seminovos por tipo de mídia'], ['posicao_frota', 'Posição da frota']]) {
      await A.escolher('#orcRK', chave); await A.clicar('[data-orc=ver-rel]', { espera: 1500 });
      await A.page.waitForSelector('#orcRTab tbody tr', { timeout: 8000 }); // sem linha, o relatório não foi exercitado: aparece como "navegacao"
      await T(nome);
      await A.clicar('#orcRTab tbody tr.ds-click', { espera: 400 }); await T(`${nome} › detalhe da linha`);
    }
  } },
  { nome: 'Pedido aprovado com contrato', ir: async (A, D, T) => { await tela('#btnCom', 'comList')(A); await A.clicar(`#comDlg tr[data-resv="${D.resvAprovada}"]`, { espera: 1200 }); await T(); await A.clicarTexto('Ver / imprimir', { espera: 1500 }); await T('Contrato (ver e imprimir)'); } },
  { nome: 'Locação encerrada (pedido com fechamento)', ir: async (A, D, T) => { await tela('#btnCom', 'comList')(A); await A.clicar(`#comDlg tr[data-resv="${D.resv}"]`, { espera: 1200 }); await T(); } },
  { nome: 'Fechamento da locação', ir: async (A, D, T) => { await tela('#btnCom', 'comRent', 'fechar')(A); await A.clicarTexto('Conferir e fechar', { espera: 1300 }); await T(); } },
  // ------------------------------------------------------------------ 8. Faturamento › fatura › nova fatura
  { nome: 'Fatura', ir: async (A, D, T) => { await tela('#btnFat', 'ftList')(A); await A.clicar(`tr[data-ft="${D.fatura.id}"]`, { espera: 1200 }); await T(); } },
  { nome: 'Fatura nova', ir: async (A, D, T) => { await tela('#btnFat', 'ftList')(A); await A.clicar('#ftNew', { espera: 1000 }); await T(); } },
  // ------------------------------------------------------------------ 9. Fleet › contrato master › sub-abas; rascunho de fatura
  { nome: 'Contrato master do Fleet', ir: async (A, D, T) => { await tela('#btnFleet', 'fmMasters')(A); await A.clicar(`[data-open="${D.master}"]`, { espera: 1300 }); await T(); await cadaUm(A, T, '[data-sub]'); } },
  { nome: 'Rascunho de fatura do Fleet', ir: async (A, D, T) => { await tela('#btnFleet', 'fmRascunhos')(A); await T(); await A.clicarTexto('Abrir', { seletor: '#fmDlg td button', espera: 1300 }); await T('Rascunho aberto'); } },
  // ------------------------------------------------------------------ 10. Compras › requisição e pedido de compra
  { nome: 'Requisição de compra', ir: async (A, D, T) => { await tela('#btnCompras', 'cePed')(A); await A.clicar(`tr[data-ce-p="${D.requisicao}"]`, { espera: 1200 }); await T(); } },
  { nome: 'Pedido de compra', ir: async (A, D, T) => { await tela('#btnCompras', 'cePed')(A); await A.clicar(`tr[data-ce-p="${D.pedidoCompra}"]`, { espera: 1200 }); await T(); } },
  // ------------------------------------------------------------------ 11. Financeiro › lançamento › novo
  { nome: 'Lançamento financeiro', ir: async (A, D, T) => { await tela('#btnFin', 'finList')(A); await A.clicar('#finDlg [data-fin-act=editar]', { espera: 1200 }); await T(); } },
  { nome: 'Lançamento novo', ir: async (A, D, T) => { await tela('#btnFin', 'finList')(A); await A.clicar('#finNew', { espera: 1000 }); await T(); } },
  // ------------------------------------------------------------------ 12. Cadastros LOCAVIA: a lista de abas do celular
  //   (rodar.mjs já passa por todas as opções de "Escolher a aba"; aqui confere que o seletor existe no celular)
  { nome: 'Cadastros LOCAVIA (lista de abas)', so: 'celular', ir: async (A, D, T) => { await A.modulo('#btnLv186'); await A.escolher('#lv191TabSel', { index: 3 }); await T(); } },
  // ------------------------------------------------------------------ 13. Contabilidade › Balancete › Imprimir (abre outra janela)
  { nome: 'Balancete para imprimir', ir: async (A, D, T) => {
    await tela('#btnCtb', 'ctbBal')(A);
    const [nova] = await Promise.all([A.contexto.waitForEvent('page', { timeout: 8000 }), A.clicarTexto('Imprimir', { espera: 300 })]);
    A.vigiar(nova);
    await nova.waitForLoadState('domcontentloaded');
    await nova.evaluate(() => { window.print = () => {}; });
    await T('', nova);
    await nova.close();
  } },
  // ------------------------------------------------------------------ demais fichas
  { nome: 'Financiamento da frota (alienação)', ir: async (A, D, T) => { await tela('#btnPat170', 'alien')(A); await A.clicar('[data-al]', { espera: 1300 }); await T(); } },
  { nome: 'Usuário (Ajustes › Equipe)', ir: async (A, D, T) => { await tela('#btnAdmin', 'paneUsers')(A); await T(); } },
  { nome: 'Perfil de acesso', ir: async (A, D, T) => { await tela('#btnCmp', 'cmpAcessos')(A); await T(); await A.clicar('[data-pf-new]', { espera: 900 }); await T('Novo perfil'); } },
  { nome: 'Capítulo do Manual', ir: async (A, D, T) => { await A.manual('frota', 'multas'); await T(); } },
  // ------------------------------------------------------------------ formulários de cadastro novo (um por módulo)
  ...[
    ['Solicitação nova', '#btnPortal', '#ptNew'], ['Cliente novo', '#btnCrm', '#crmNew'], ['Campanha nova', '#btnMkt', '[data-mk=nova-camp]'],
    ['Disparo novo', '#btnBroadcast', '#bcNew'], ['Contrato master novo', '#btnFleet', '#fmNovo'], ['Carro novo', '#btnFrota', '#frNew'],
    ['Item de estoque novo', '#btnCompras', '[data-ce=novo-item]'], ['Bem novo', '#btnPat', '[data-pt=novo]'], ['Reembolso novo', '#btnDesp', '[data-new=reembolso]'],
    ['Conta contábil nova', '#btnCtb', '[data-ctb=nova-conta]', 'ctbPlano'], ['Colaborador novo', '#btnRh', '[data-rh=novo]'], ['Tarefa nova', '#btnTask', '#tkNew'],
    ['Processo novo', '#btnJur', '[data-jur=novo]'], ['Risco novo', '#btnCmp', '[data-cmp=novo-risco]'], ['Licenciado novo', '#btnLicenciados', '[data-lc=novo]'],
    ['Documento novo', '#btnGed', '[data-gd=novo]'],
  ].map(([nome, btn, novo, aba]) => ({ nome, ir: async (A, D, T) => {
    await A.modulo(btn);
    // o módulo reabre na aba em que ficou: o botão de cadastro novo mora na primeira (ou na aba indicada)
    if (aba) await A.aba(aba);
    else await A.page.evaluate(() => { const d = [...document.querySelectorAll('dialog[open]')].pop(); const b = d && d.querySelector('nav.tabs button, nav.ds-tabs button'); if (b && !b.classList.contains('active')) b.click(); });
    await A.pausa(700);
    await A.clicar(novo, { espera: 1000 }); await T();
  } })),
];
