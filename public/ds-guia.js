// Guia vivo do padrão visual (/ds-guia.html). 145: era um <script> inline + onsubmit= na página; virou arquivo para o
// guia receber a mesma CSP rígida do painel (CSP_PAINEL em src/server.js: script-src 'self', sem handler inline).
// Carregado no <head>: o tema é aplicado na hora (sem piscar claro no escuro); o resto espera a página montar.
try {
  var t = new URLSearchParams(location.search).get('tema') || localStorage.getItem('theme') || 'auto';
  if (t === 'escuro' || t === 'dark' || (t === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches)) document.documentElement.dataset.theme = 'dark';
} catch (e) { /* sem localStorage: tema do sistema */ }

document.addEventListener('DOMContentLoaded', () => {
  const $ = (s) => document.querySelector(s);
  const tema = $('#guiaTema');
  const sync = () => { const d = document.documentElement.dataset.theme === 'dark'; tema.textContent = d ? '☀️ Claro' : '🌙 Escuro'; tema.setAttribute('aria-pressed', String(d)); };
  tema.onclick = () => { const r = document.documentElement; if (r.dataset.theme === 'dark') delete r.dataset.theme; else r.dataset.theme = 'dark'; sync(); pinta(); };
  sync();
  const TOK = ['--sal-red', '--sal-red-dark', '--sal-yellow', '--bg', '--panel', '--surface-2', '--line', '--line-strong', '--text', '--muted', '--ok-ink', '--warn-ink', '--danger-ink', '--info-ink', '--ok-bg', '--warn-bg', '--danger-bg', '--info-bg', '--purple-ink', '--purple-bg', '--orange-ink', '--orange-bg', '--tint', '--focus',
    '--ds-reserva', '--ds-reserva-ink', '--ds-reserva-bg', '--ds-ok-txt', '--ds-warn-txt', '--ds-danger-txt', '--ds-info-txt'];
  // 145: barra cheia com o texto "sobre a cor" (--ds-on-*): no escuro as cores cheias ficam claras e o texto escurece
  const BARRAS = [['--info', '--ds-on-info', 'Locação / uso'], ['--ds-reserva', '--ds-on-reserva', 'Reserva'], ['--warn', '--ds-on-warn', 'Manutenção'], ['--ok', '--ds-on-ok', 'Disponível'], ['--danger', '--ds-on-danger', 'Atrasado'], ['--muted', '--ds-on-muted', 'Parado'], ['--sal-red', '--ds-on-brand', 'Marca']];
  function pinta() {
    const cs = getComputedStyle(document.documentElement);
    $('#guiaSw').innerHTML = TOK.map((k) => `<div class="guia-sw"><i style="background:var(${k})"></i><span><b>${k}</b><br><code>${dsEsc(cs.getPropertyValue(k).trim())}</code></span></div>`).join('')
      + `<div class="guia-sw" style="grid-column:1/-1"><span><b>Texto sobre cor (--ds-on-*)</b></span><span style="display:flex;flex-wrap:wrap;gap:6px">${BARRAS.map(([bg, fg, n]) => `<b style="background:var(${bg});color:var(${fg});padding:4px 10px;border-radius:6px">${n} <code style="color:inherit;opacity:.85">${fg}</code></b>`).join('')}</span></div>`;
  }
  pinta();
  const linhas = [['CTR-0412', 'Maria da Silva', 'Onix · QWE1A23', ['Ativo', 'ok'], 235000], ['CTR-0413', 'Transportes Pantanal Ltda', 'Hilux · RTY2B34', ['A vencer', 'warn'], 1289000], ['CTR-0414', 'João Souza', 'HB20 · UIO3C45', ['Vencido', 'danger'], 98000], ['CTR-0415', 'Prefeitura (licitação)', 'Spin · PAS4D56', ['Em análise', 'info'], 4410000], ['CTR-0416', 'Ana Lima', 'Kwid · DFG5E67', ['Encerrado', 'muted'], 61000]];
  $('#guiaTb').innerHTML = linhas.map(([c, n, v, [s, k], val]) => `<tr><td><b>${c}</b></td><td>${n}</td><td>${v}</td><td>${dsBadge(s, k)}</td><td class="ds-num">${dsMoney(val)}</td><td class="ds-actions"><button class="btn small">Abrir</button> <button class="btn small ghost" aria-label="Mais ações">⋯</button></td></tr>`).join('');
  dsEmpty($('#guiaVazio'), { icone: '🚗', titulo: 'Nenhum veículo encontrado', texto: 'Ajuste os filtros ou cadastre o primeiro veículo.', acao: { rotulo: 'Cadastrar veículo', onClick: () => dsToast('Exemplo: abriria o cadastro.', 'info') } });
  dsError($('#guiaErro'), new Error('Sem conexão com o servidor. Verifique a internet.'), () => dsToast('Tentando de novo…', 'info'));
  dsLoading($('#guiaCarr'), 5);
  dsEmpty($('#guiaPgVazio'), { icone: '🔎', titulo: 'Nada com esses filtros', texto: 'Tente outra unidade ou situação.' });
  $('#guiaBusy').onclick = (e) => dsBusy(e.currentTarget, new Promise((r) => setTimeout(r, 1500))).then(() => dsToast('Salvo.'));
  $('#guiaConf').onclick = async () => dsToast(`Resposta: ${await dsConfirm({ titulo: 'Aprovar a reserva?', texto: 'O cliente recebe a confirmação pelo WhatsApp.', confirmar: 'Aprovar' })}`, 'info');
  $('#guiaConfP').onclick = async () => dsToast(`Resposta: ${await dsConfirm({ titulo: 'Excluir o lançamento?', texto: 'Esta ação não pode ser desfeita.', confirmar: 'Excluir', perigo: true })}`, 'info');
  $('#guiaPrompt').onclick = async () => { const m = await dsPrompt({ titulo: 'Estornar pagamento', texto: 'O estorno fica registrado na auditoria.', rotulo: 'Motivo do estorno', min: 10, dica: 'Pelo menos 10 caracteres. Ctrl+Enter confirma.' }); dsToast(m === null ? 'Cancelado.' : `Motivo: ${m}`, m === null ? 'warn' : 'ok'); };
  $('#guiaAlert').onclick = async () => { await dsAlert({ titulo: 'CNH vencendo', texto: 'A CNH do condutor vence amanhã. Confira antes de entregar o carro.', tipo: 'warn' }); dsToast('Aviso lido.', 'info'); };
  $('#guiaData').onclick = async () => { const d = await dsPrompt({ titulo: 'Prorrogar locação', rotulo: 'Nova data de devolução', tipo: 'date', valor: new Date().toISOString().slice(0, 10) }); dsToast(d === null ? 'Cancelado.' : `Nova data: ${dsDate(d)}`, d === null ? 'warn' : 'ok'); };
  // 202 (P-201d): tipo data+hora (201) no guia — o valor volta como "AAAA-MM-DDTHH:MM" e a tela mostra dd/mm/aaaa hh:mm
  $('#guiaDataHora').onclick = async () => { const d = await dsPrompt({ titulo: 'Prorrogar locação', rotulo: 'Nova data e hora de devolução', tipo: 'datahora', valor: `${new Date().toISOString().slice(0, 10)}T10:00` }); dsToast(d === null ? 'Cancelado.' : `Nova devolução: ${dsDate(d.slice(0, 10))} às ${d.slice(11, 16)}`, d === null ? 'warn' : 'ok'); };
  $('#guiaKpiBtn').addEventListener('click', (e) => { const k = e.target.closest('.ds-kpi'); if (!k) return; $('#guiaKpiBtn').querySelectorAll('.ds-kpi').forEach((x) => x.setAttribute('aria-pressed', String(x === k))); });
  $('#guiaEsc').onclick = async () => { const v = await dsEscolher({ titulo: 'Unidade de retirada', texto: 'Onde o cliente vai pegar o carro?\nDá para mudar depois.', opcoes: [{ valor: 'cba', rotulo: 'Cuiabá — Matriz', dica: 'Av. exemplo, 100' }, { valor: 'vg', rotulo: 'Várzea Grande', dica: 'Aeroporto' }, { valor: 'roo', rotulo: 'Rondonópolis' }] }); dsToast(v === null ? 'Cancelado.' : `Escolhido: ${v}`, v === null ? 'warn' : 'ok'); };
  $('#guiaDlg').onclick = () => $('#guiaDlgEx').showModal();
  document.querySelectorAll('#guiaDlgEx [data-close]').forEach((b) => { b.onclick = () => $('#guiaDlgEx').close(); });
  const MSG = { ok: 'Contrato salvo com sucesso.', info: 'A sincronização roda a cada 5 minutos.', warn: 'Há 2 campos sem preencher.', danger: 'Não foi possível salvar: sem conexão.' };
  document.querySelectorAll('[data-toast]').forEach((b) => { b.onclick = () => dsToast(MSG[b.dataset.toast], b.dataset.toast); });
  $('#guiaTabs').addEventListener('click', (e) => { const k = e.target.closest('.ds-tab'); if (!k) return; $('#guiaTabs').querySelectorAll('.ds-tab').forEach((x) => { x.classList.toggle('active', x === k); x.setAttribute('aria-selected', String(x === k)); }); });
  // formulário de exemplo: dsFormValidar mostra o erro embaixo do campo (era onsubmit= inline)
  const form = $('#guiaForm');
  dsFormLigar(form);
  form.addEventListener('submit', (e) => { e.preventDefault(); if (dsFormValidar(form)) dsToast('Formulário de exemplo enviado.'); });
});
