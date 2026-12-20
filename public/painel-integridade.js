// Frente 142 — tela da CONFERÊNCIA DE INTEGRIDADE (frente 137: GET /api/integridade, só leitura).
// Aba "🧪 Integridade" no 🛡️ Compliance, ao lado da 📜 Auditoria: só aparece para quem tem seguranca.ver
// (/api/seguranca/meta → pode_ver). Mostra cada checagem com selo ok/alerta, os casos com o registro legível
// (POST /api/painel/integridade-rotulos — só da empresa ativa) e um botão que abre o módulo e a aba onde se resolve
// (pelos botões originais do rail, com window.peAbrir do painel principal). Exporta CSV (dsCsv de ds-chart.js).
// Nada é corrigido daqui: a conferência só aponta; cada item diz onde a pessoa resolve. Estilo em public/css/painel.css.
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const tab = $('#cmpTabs [data-cmppane="cmpInteg"]');
  const el = $('#cmpInteg');
  if (!tab || !el) return;
  const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (n) => (window.dsNum ? window.dsNum(n) : String(n ?? 0));
  const quando = (ts) => (ts ? new Date(ts * 1000).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
  let ultimo = null; // { r: resposta da conferência, alvos: rótulos e destinos }
  const getJson = async (url, opts = {}) => {
    const r = await fetch(url, { credentials: 'same-origin', ...opts, headers: { ...(opts.body ? { 'content-type': 'application/json' } : {}) } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || 'Não foi possível conferir.'), { status: r.status });
    return j;
  };

  // a aba só aparece para quem vê a Segurança (mesma regra das abas da 093)
  async function visibilidade() {
    try { const m = await getJson('/api/seguranca/meta'); tab.classList.toggle('hidden', !m.pode_ver); } catch { tab.classList.add('hidden'); }
  }
  $('#btnCmp')?.addEventListener('click', () => visibilidade());

  function itemHtml(x, alvo) {
    const erro = !!x.erro;
    const ok = !erro && !x.total;
    const badge = erro ? '<span class="ds-badge danger">erro</span>' : ok ? '<span class="ds-badge ok">✓ ok</span>' : `<span class="ds-badge warn">⚠ ${esc(num(x.total))} caso(s)</span>`;
    const casos = (x.exemplos || []).map((id) => {
      const rot = alvo?.rotulos?.[String(id)] || `Registro ${id}`;
      return `<li><button type="button" class="ig-caso" data-ig="${esc(x.key)}" data-id="${esc(id)}" ${alvo?.btn ? '' : 'disabled'} title="Abrir onde se resolve">
        <span>${esc(rot)}</span>${alvo?.btn ? '<span aria-hidden="true">Abrir ›</span>' : ''}</button></li>`;
    }).join('');
    return `<section class="ds-card ig-item"><div class="ig-item-head"><b>${esc(x.label)}</b>${badge}</div>
      ${erro ? `<p class="ig-onde">A conferência deste item falhou: ${esc(x.erro)}</p>` : `<p class="ig-onde">Onde resolver: ${esc(x.onde || '—')}</p>`}
      ${casos ? `<ul class="ig-casos">${casos}</ul>` : ''}
      ${x.total > (x.exemplos || []).length ? `<p class="ig-mais">Mostrando ${esc(num(x.exemplos.length))} de ${esc(num(x.total))}. Resolva estes e confira de novo.</p>` : ''}</section>`;
  }

  function desenhar() {
    const { r, alvos } = ultimo;
    const comCaso = r.itens.filter((x) => x.total || x.erro);
    const semCaso = r.itens.filter((x) => !x.total && !x.erro);
    el.innerHTML = `<div class="ig-head">
        <div class="ig-resumo">${r.ok ? '<span class="ds-badge ok">✓ Tudo coerente</span>' : `<span class="ds-badge warn">⚠ ${esc(num(r.problemas))} caso(s) para conferir</span>`}
          <span class="muted">${esc(num(r.itens.length))} conferências · ${esc(quando(r.conferido_em))}</span></div>
        <div class="ds-actions"><button type="button" class="btn" data-ig-csv>⬇️ Exportar CSV</button><button type="button" class="btn primary" data-ig-run>↻ Conferir de novo</button></div>
      </div>
      <p class="muted small-note">Conferência só de leitura entre os módulos (fatura × cobrança, carro × saída, fechamento × conta a receber, OS, contabilidade, estoque, clientes repetidos). Nada é corrigido sozinho e nada é apagado: cada item diz onde resolver. Cada conferência fica na auditoria.</p>
      <div class="ig-lista">${comCaso.map((x) => itemHtml(x, alvos[x.key])).join('')}${semCaso.map((x) => itemHtml(x, alvos[x.key])).join('')}</div>`;
  }

  async function conferir() {
    el.innerHTML = `<div aria-busy="true" class="ig-lista">${'<div class="ds-skeleton" style="height:64px"></div>'.repeat(4)}</div>`;
    try {
      const r = await getJson('/api/integridade');
      let alvos = {};
      try {
        const itens = r.itens.map((x) => ({ key: x.key, ids: x.exemplos || [] }));
        alvos = (await getJson('/api/painel/integridade-rotulos', { method: 'POST', body: JSON.stringify({ itens }) })).itens || {};
      } catch { alvos = {}; } // sem os rótulos, a lista mostra os ids
      ultimo = { r, alvos };
      desenhar();
    } catch (err) {
      if (window.dsError) window.dsError(el, err, err.status === 403 ? null : conferir); else el.textContent = err.message;
    }
  }

  function csv() {
    if (!ultimo) return;
    const { r, alvos } = ultimo;
    const linhas = [];
    for (const x of r.itens) {
      const situacao = x.erro ? 'erro' : x.total ? 'alerta' : 'ok';
      if (!x.exemplos?.length) linhas.push([x.key, x.label, situacao, x.total ?? '', x.onde || x.erro || '', '', '']);
      for (const id of x.exemplos || []) linhas.push([x.key, x.label, situacao, x.total, x.onde || '', id, alvos[x.key]?.rotulos?.[String(id)] || '']);
    }
    const nome = `conferencia-integridade-${new Date().toISOString().slice(0, 10)}.csv`;
    const colunas = ['Conferência', 'Descrição', 'Situação', 'Total de casos', 'Onde resolver', 'Registro (id)', 'Registro'];
    if (window.dsCsv) window.dsCsv(nome, { cabecalho: { titulo: 'Conferência de integridade', periodo: quando(r.conferido_em), empresa: window.peEmpresaAtiva || 'Empresa ativa', unidade: 'Todas (a conferência é da empresa inteira)' }, colunas, linhas });
    else {
      const cel = (v) => { const s = String(v ?? ''); return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
      const blob = new Blob([`\ufeff${[colunas, ...linhas].map((l) => l.map(cel).join(';')).join('\r\n')}`], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = nome; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    }
  }

  tab.addEventListener('click', () => conferir());
  el.addEventListener('click', (ev) => {
    if (ev.target.closest('[data-ig-run]')) { conferir(); return; }
    if (ev.target.closest('[data-ig-csv]')) { csv(); return; }
    const b = ev.target.closest('[data-ig]');
    if (!b || !ultimo) return;
    const alvo = ultimo.alvos[b.dataset.ig];
    if (!alvo?.btn) return;
    $('#cmpDlg')?.close();
    const rot = alvo.rotulos?.[b.dataset.id] || '';
    // texto a procurar na lista do módulo: placa, número da fatura/contrato/OS ou o nome do cliente
    const busca = (rot.match(/[A-Z]{3}\d[A-Z0-9]\d{2}/) || [])[0] || (rot.match(/nº (\d+)/) || [])[1] || (alvo.tipo === 'cliente' ? rot.split(' · ')[0] : '') || (alvo.tipo === 'contrato' ? rot.replace(/^Contrato /, '') : '');
    if (window.peAbrir) window.peAbrir({ btn: alvo.btn, aba: alvo.aba, busca: busca || undefined });
    else $(alvo.btn)?.click();
  });
})();
