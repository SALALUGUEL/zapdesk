// Financeiro › 🔁 Recorrentes e baixa parcial (SAL FINANCE, migração 114).
// Aba acrescentada dentro do 💰 Financeiro (#finDlg) e o diálogo "Parcial" da lista de lançamentos.
// Usa os utilitários globais de app.js: $, api, esc, toast. Documentação: docs/FINANCEIRO.md
(() => {
  const tabs = document.getElementById('finTabs');
  const dlg = document.getElementById('finDlg');
  if (!tabs || !dlg) return;
  const fr = { all: false, editing: null, accounts: null };
  const brl = (c) => (Number(c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const dec = (c) => (c == null ? '' : (Number(c) / 100).toFixed(2).replace('.', ','));
  const brDate = (iso) => (iso ? String(iso).split('-').reverse().join('/') : '—');
  const fail = (err) => alert(err.message);
  const PANES = { frRec: '🔁 Recorrentes' };
  for (const [id, label] of Object.entries(PANES)) {
    const b = document.createElement('button');
    b.type = 'button'; b.dataset.fpane = id; b.textContent = label;
    tabs.appendChild(b);
    const p = document.createElement('div');
    p.id = id; p.className = 'fin-pane com-pane hidden';
    dlg.appendChild(p);
  }
  const prev = window.cxOnPane;
  window.cxOnPane = (id) => (PANES[id] ? renderRec() : prev?.(id));

  // =================================================================== 🔁 Recorrentes
  async function renderRec() {
    const el = $('#frRec');
    el.innerHTML = '<p class="muted">Carregando…</p>';
    let r;
    try { r = await api(`/api/financeiro/recorrentes${fr.all ? '?all=1' : ''}`); } catch (err) { el.innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
    const ed = r.can_edit;
    el.innerHTML = `
      <p class="muted small-note">Contas fixas a pagar e mensalidades a receber (aluguel do pátio, internet, locação mensal para empresa…). O sistema cria a cobrança <b>em aberto</b> de cada mês, sem duplicar: sozinho, alguns dias antes do vencimento (nos marcados "gerar sozinho"), ou pelo botão <b>Gerar o mês</b>. Nada é pago sozinho e o valor não é reajustado sozinho. Desative para parar; nada é apagado.</p>
      <div class="rep-filters">
        <label><input type="checkbox" id="frAll" ${fr.all ? 'checked' : ''} /> mostrar desativados</label>
        ${ed ? `<button type="button" class="btn primary" id="frNew">➕ Novo recorrente</button>
        <label>Mês <input type="month" id="frMonth" value="${new Date().toISOString().slice(0, 7)}" /></label> <button type="button" class="btn" id="frGen">⚙️ Gerar o mês (todos)</button>` : ''}
      </div>
      <div id="frForm"></div>
      <div class="table-wrap"><table class="table com-table">
        <tr><th>Quem</th><th>Descrição</th><th>Valor</th><th>Vence</th><th>Período</th><th>Próximo</th><th></th></tr>
        ${r.list.map((x) => `<tr class="${x.active ? '' : 'muted'}"><td>${x.audience === 'cliente' ? '👤' : '🏭'} <b>${esc(x.name || x.doc)}</b><br><small class="muted">${esc(x.audience_label)}</small></td>
          <td>${esc(x.description)}${x.plate ? ` <small class="muted">· 🚗 ${esc(x.plate)}</small>` : ''}${x.auto ? `<br><small class="muted">⚙️ gera sozinho ${x.lead_days} dia(s) antes</small>` : ''}</td>
          <td>${brl(x.amount_cents)}</td><td>dia ${x.due_day}</td>
          <td>${esc(x.start_month)} a ${esc(x.end_month || 'sem fim')}${x.active ? '' : '<br><b>desativado</b>'}</td>
          <td>${x.next ? brDate(x.next.due_date) : '—'}${x.recent.length ? `<br><small class="muted">último: ${brDate(x.recent[0].due_date)} (${esc(x.recent[0].status)})</small>` : ''}</td>
          <td class="row">${ed ? `<button class="btn small" data-fr="edit" data-id="${x.id}">✏️</button> ${x.active ? `<button class="btn small" data-fr="gen" data-id="${x.id}" title="Gerar a cobrança do mês escolhido">⚙️</button> <button class="btn small" data-fr="off" data-id="${x.id}">⏸ Desativar</button>` : `<button class="btn small" data-fr="on" data-id="${x.id}">▶ Reativar</button>`}` : ''}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">Nenhum lançamento recorrente.</td></tr>'}
      </table></div>`;
    fr.list = r.list;
    $('#frAll').onchange = (e) => { fr.all = e.target.checked; renderRec(); };
    $('#frNew')?.addEventListener('click', () => recForm(null));
    $('#frGen')?.addEventListener('click', () => gen(''));
    el.querySelectorAll('[data-fr]').forEach((b) => b.addEventListener('click', async () => {
      const id = Number(b.dataset.id); const x = fr.list.find((i) => i.id === id);
      try {
        if (b.dataset.fr === 'edit') return recForm(x);
        if (b.dataset.fr === 'gen') return gen(id);
        if (b.dataset.fr === 'off' && !confirm(`Desativar "${x.description}"? As cobranças já criadas continuam; as próximas não serão criadas.`)) return null;
        await api(`/api/financeiro/recorrentes/${id}`, { method: 'PUT', body: { active: b.dataset.fr === 'on' ? 1 : 0 } });
        toast('Salvo'); return renderRec();
      } catch (err) { return fail(err); }
    }));
  }
  async function gen(id) {
    const month = $('#frMonth')?.value || new Date().toISOString().slice(0, 7);
    try {
      const r = await api('/api/financeiro/recorrentes/gerar', { method: 'POST', body: { month, ...(id ? { id } : {}) } });
      toast(r.created ? `${r.created} cobrança(s) criada(s) para ${month}` : `Nada a criar em ${month} (já criadas ou fora do período)`);
      renderRec();
      if (typeof window.loadFin === 'function') window.loadFin();
    } catch (err) { fail(err); }
  }
  function recForm(x) {
    const host = $('#frForm');
    const v = (k) => esc(x?.[k] ?? '');
    host.innerHTML = `<form class="pt-new" id="frF"><h4 style="margin:4px 0">${x ? '✏️ Lançamento recorrente' : '➕ Novo lançamento recorrente'}</h4>
      <div class="lc-grid">
        <label>Tipo <select name="audience"><option value="fornecedor"${x?.audience === 'fornecedor' ? ' selected' : ''}>Fornecedor (a pagar)</option><option value="cliente"${x?.audience === 'cliente' ? ' selected' : ''}>Cliente (a receber)</option></select></label>
        <label>CPF/CNPJ * <input name="doc" required value="${v('doc')}" inputmode="numeric" /></label>
        <label>Nome <input name="name" value="${v('name')}" maxlength="160" /></label>
        <label class="lc-wide">Descrição * <input name="description" required value="${v('description')}" maxlength="200" placeholder="Aluguel do pátio, Locação mensal — 3 carros…" /></label>
        <label>Valor (R$) * <input name="amount" required value="${x ? dec(x.amount_cents) : ''}" inputmode="decimal" /></label>
        <label>Dia do vencimento * <input name="due_day" type="number" min="1" max="31" required value="${v('due_day')}" /></label>
        <label>Início (mês) * <input name="start_month" type="month" required value="${v('start_month')}" /></label>
        <label>Fim (mês) <input name="end_month" type="month" value="${v('end_month')}" /></label>
        <label>Nº/referência <input name="ref" value="${v('ref')}" maxlength="80" /></label>
        <label>Placa <input name="plate" value="${v('plate')}" maxlength="10" /></label>
        <label><input type="checkbox" name="auto" ${x?.auto ? 'checked' : ''} /> gerar sozinho</label>
        <label>Antecedência (dias) <input name="lead_days" type="number" min="0" max="60" value="${x ? x.lead_days : 10}" /></label>
        <label><input type="checkbox" name="visible" ${!x || x.visible ? 'checked' : ''} /> aparece no site (Minha conta)</label>
        <label class="lc-wide">Observações internas <input name="notes" value="${v('notes')}" maxlength="1000" /></label>
      </div>
      <div class="pt-new-actions"><button class="btn primary">💾 Salvar</button> <button type="button" class="btn" id="frCancel">Cancelar</button></div></form>`;
    $('#frCancel').onclick = () => { host.innerHTML = ''; };
    $('#frF').onsubmit = async (e) => {
      e.preventDefault();
      const f = e.target; const b = Object.fromEntries(new FormData(f).entries());
      b.auto = f.auto.checked ? 1 : 0; b.visible = f.visible.checked ? 1 : 0;
      try {
        if (x) await api(`/api/financeiro/recorrentes/${x.id}`, { method: 'PUT', body: b });
        else await api('/api/financeiro/recorrentes', { method: 'POST', body: b });
        toast('Salvo'); host.innerHTML = ''; renderRec();
      } catch (err) { fail(err); }
    };
  }

  // =================================================================== 💵 Baixa parcial (botão da lista de lançamentos)
  window.finParcialDialog = async (x) => {
    const quem = x.audience === 'cliente' ? 'recebido' : 'pago';
    const v = prompt(`${x.description} · ${brl(x.amount_cents)}\nValor ${quem} agora (R$). O saldo vira uma cobrança nova em aberto:`);
    if (v === null || !String(v).trim()) return false;
    const today = new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Cuiaba' });
    const d = prompt(`Data em que foi ${quem} (DD/MM/AAAA):`, today);
    if (d === null) return false;
    const due = prompt('Vencimento do SALDO (DD/MM/AAAA). Em branco = o mesmo da cobrança:', x.due_date ? brDate(x.due_date) : '');
    if (due === null) return false;
    let account = '';
    try {
      if (!fr.accounts) fr.accounts = (await api('/api/caixa/contas')).list || [];
      if (fr.accounts.length) {
        const n = prompt(`Conta onde entrou/saiu o dinheiro (opcional; gera a movimentação no caixa):\n${fr.accounts.map((a, i) => `${i + 1}) ${a.name}`).join('\n')}\n\nNúmero da conta ou em branco:`, '');
        if (n === null) return false;
        if (String(n).trim()) { const a = fr.accounts[Number(n) - 1]; if (!a) { alert('Conta inválida'); return false; } account = a.id; }
      }
    } catch { /* sem acesso às contas: baixa sem conta */ }
    try {
      const r = await api(`/api/financeiro/lancamentos/${x.id}/parcial`, { method: 'POST', body: { paid: v, paid_at: d, saldo_due: due, ...(account ? { account_id: account } : {}) } });
      toast(`Baixa parcial registrada; saldo de ${brl(r.saldo.amount_cents)} em aberto`);
      return true;
    } catch (err) { fail(err); return false; }
  };
})();
