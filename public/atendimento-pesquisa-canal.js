// Atendimento › Pesquisa de satisfação por canal (migração 119). Caixa acrescentada logo depois de
// "Horário e mensagem fora do horário por canal" (#atdCanaisBox, public/atendimento-avancado.js), sem mexer nela.
// Usa os utilitários globais de app.js: api, esc. Documentação: docs/ATENDIMENTO.md
(() => {
  async function render(box) {
    let r;
    try { r = await api('/api/atendimento/pesquisa-canal'); } catch (err) { box.innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
    const opt = (cur) => Object.entries(r.modos).map(([k, v]) => `<option value="${k}"${k === cur ? ' selected' : ''}>${esc(v)}</option>`).join('');
    box.innerHTML = `
      <h3>Pesquisa de satisfação por canal</h3>
      <p class="muted small-note">Ajuste geral (Ajustes › Robô): <b>${r.geral ? 'pedir nota ao finalizar' : 'não pedir nota'}</b>. Cada canal pode seguir o geral, ligar ou desligar a pesquisa só para ele. A mensagem e o agradecimento são os do ajuste geral${r.tem_mensagem ? '' : ' (hoje vazia: escreva-a antes de ligar)'}. O relatório acima já separa as notas por canal.</p>
      <ul class="plain">${r.list.map((c) => `<li><b>${esc(c.nome)}</b> <select data-pesq="${c.canal}">${opt(c.mode)}</select> <small class="muted">${c.efetiva ? '🟢 pede a nota' : '⚪ não pede'}</small></li>`).join('')}</ul>`;
    box.querySelectorAll('[data-pesq]').forEach((s) => s.onchange = async () => {
      try { await api(`/api/atendimento/pesquisa-canal/${s.dataset.pesq}`, { method: 'PUT', body: { mode: s.value } }); render(box); } catch (err) { dsToast(err.message, 'danger'); render(box); }
    });
  }
  const check = () => {
    const canais = document.getElementById('atdCanaisBox');
    if (!canais || document.getElementById('atdPesquisaBox')) return;
    const box = document.createElement('div');
    box.id = 'atdPesquisaBox';
    canais.insertAdjacentElement('afterend', box);
    render(box);
  };
  new MutationObserver(check).observe(document.body, { childList: true, subtree: true });
})();
