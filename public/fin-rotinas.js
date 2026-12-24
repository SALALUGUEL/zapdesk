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
  const fail = (err) => dsToast(err.message, 'danger');
  const PANES = { frRec: '🔁 Recorrentes', frRj: '📈 Reajustes' }; // 125: reajuste por índice
  for (const [id, label] of Object.entries(PANES)) {
    const b = document.createElement('button');
    b.type = 'button'; b.dataset.fpane = id; b.textContent = label;
    tabs.appendChild(b);
    const p = document.createElement('div');
    p.id = id; p.className = 'fin-pane com-pane hidden';
    dlg.appendChild(p);
  }
  const formDlg = (o) => window.finFormDlg(o); // public/caixa.js
  const prev = window.cxOnPane;
  window.cxOnPane = (id) => (id === 'frRj' ? renderRj() : PANES[id] ? renderRec() : prev?.(id));

  // =================================================================== 🔁 Recorrentes
  async function renderRec() {
    const el = $('#frRec');
    el.innerHTML = '<p class="muted">Carregando…</p>';
    let r;
    try { r = await api(`/api/financeiro/recorrentes${fr.all ? '?all=1' : ''}`); } catch (err) { dsError(el, err); return; }
    const ed = r.can_edit;
    el.innerHTML = `
      <p class="muted small-note">Contas fixas a pagar e mensalidades a receber (aluguel do pátio, internet, locação mensal para empresa…). O sistema cria a cobrança <b>em aberto</b> de cada mês, sem duplicar: sozinho, alguns dias antes do vencimento (nos marcados "gerar sozinho"), ou pelo botão <b>Gerar o mês</b>. Nada é pago sozinho e o valor não é reajustado sozinho. Desative para parar; nada é apagado.</p>
      <div class="ds-toolbar">
        <label><input type="checkbox" id="frAll" ${fr.all ? 'checked' : ''} /> mostrar desativados</label>
        ${ed ? `<button type="button" class="btn primary" id="frNew">➕ Novo recorrente</button>
        <label>Mês <input type="month" id="frMonth" value="${new Date().toISOString().slice(0, 7)}" /></label> <button type="button" class="btn" id="frGen">⚙️ Gerar o mês (todos)</button>` : ''}
      </div>
      <div id="frRecForm"></div><!-- 144: era #frForm, o mesmo id do cadastro de veículo da Frota -->
      <div class="ds-table-wrap"><table class="ds-table">
        <tr><th>Quem</th><th>Descrição</th><th class="ds-num">Valor</th><th>Vence</th><th>Período</th><th>Próximo</th><th></th></tr>
        ${r.list.map((x) => `<tr class="${x.active ? '' : 'muted'}"><td>${x.audience === 'cliente' ? '👤' : '🏭'} <b>${esc(x.name || x.doc)}</b><br><small class="muted">${esc(x.audience_label)}</small></td>
          <td>${esc(x.description)}${x.plate ? ` <small class="muted">· 🚗 ${esc(x.plate)}</small>` : ''}${x.auto ? `<br><small class="muted">⚙️ gera sozinho ${x.lead_days} dia(s) antes</small>` : ''}</td>
          <td class="ds-num">${brl(x.amount_cents)}</td><td>dia ${x.due_day}</td>
          <td>${brDate(x.start_month)} a ${x.end_month ? brDate(x.end_month) : 'sem fim'}${x.active ? '' : '<br><b>desativado</b>'}</td>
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
        if (b.dataset.fr === 'off' && !(await dsConfirm({ titulo: `Desativar "${x.description}"`, texto: 'As cobranças já criadas continuam; as próximas não serão criadas.', confirmar: 'Desativar', perigo: true }))) return null;
        await api(`/api/financeiro/recorrentes/${id}`, { method: 'PUT', body: { active: b.dataset.fr === 'on' ? 1 : 0 } });
        dsToast('Salvo'); return renderRec();
      } catch (err) { return fail(err); }
    }));
  }
  async function gen(id) {
    const month = $('#frMonth')?.value || new Date().toISOString().slice(0, 7);
    try {
      const r = await api('/api/financeiro/recorrentes/gerar', { method: 'POST', body: { month, ...(id ? { id } : {}) } });
      const mesBr = month.split('-').reverse().join('/'); // 200 (P-199c): 12/2026, não 2026-12
      dsToast(r.created ? `${r.created} cobrança(s) criada(s) para ${mesBr}` : `Nada a criar em ${mesBr} (já criadas ou fora do período)`);
      renderRec();
      if (typeof window.loadFin === 'function') window.loadFin();
    } catch (err) { fail(err); }
  }
  function recForm(x) {
    const host = $('#frRecForm');
    const v = (k) => esc(x?.[k] ?? '');
    host.innerHTML = `<form class="ds-card fin-card" id="frF"><h4 style="margin:4px 0">${x ? '✏️ Lançamento recorrente' : '➕ Novo lançamento recorrente'}</h4>
      <div class="ds-form">
        <label>Tipo <select name="audience"><option value="fornecedor"${x?.audience === 'fornecedor' ? ' selected' : ''}>Fornecedor (a pagar)</option><option value="cliente"${x?.audience === 'cliente' ? ' selected' : ''}>Cliente (a receber)</option></select></label>
        <label>CPF/CNPJ * <input name="doc" required value="${v('doc')}" inputmode="numeric" /></label>
        <label>Nome <input name="name" value="${v('name')}" maxlength="160" /></label>
        <label class="ds-full">Descrição * <input name="description" required value="${v('description')}" maxlength="200" placeholder="Aluguel do pátio, Locação mensal — 3 carros…" /></label>
        <label>Valor (R$) * <input name="amount" required value="${x ? dec(x.amount_cents) : ''}" inputmode="decimal" /></label>
        <label>Dia do vencimento * <input name="due_day" type="number" min="1" max="31" required value="${v('due_day')}" /></label>
        <label>Início (mês) * <input name="start_month" type="month" required value="${v('start_month')}" /></label>
        <label>Fim (mês) <input name="end_month" type="month" value="${v('end_month')}" /></label>
        <label>Nº/referência <input name="ref" value="${v('ref')}" maxlength="80" /></label>
        <label>Placa <input name="plate" value="${v('plate')}" maxlength="10" /></label>
        <label><input type="checkbox" name="auto" ${x?.auto ? 'checked' : ''} /> gerar sozinho</label>
        <label>Antecedência (dias) <input name="lead_days" type="number" min="0" max="60" value="${x ? x.lead_days : 10}" /></label>
        <label><input type="checkbox" name="visible" ${!x || x.visible ? 'checked' : ''} /> aparece no site (Minha conta)</label>
        <label class="ds-full">Observações internas <input name="notes" value="${v('notes')}" maxlength="1000" /></label>
      </div>
      <div class="ds-form-actions"><button class="btn primary">💾 Salvar</button> <button type="button" class="btn" id="frCancel">Cancelar</button></div></form>`;
    $('#frCancel').onclick = () => { host.innerHTML = ''; };
    $('#frF').onsubmit = async (e) => {
      e.preventDefault();
      const f = e.target; const b = Object.fromEntries(new FormData(f).entries());
      b.auto = f.auto.checked ? 1 : 0; b.visible = f.visible.checked ? 1 : 0;
      try {
        if (x) await api(`/api/financeiro/recorrentes/${x.id}`, { method: 'PUT', body: b });
        else await api('/api/financeiro/recorrentes', { method: 'POST', body: b });
        dsToast('Salvo'); host.innerHTML = ''; renderRec();
      } catch (err) { fail(err); }
    };
  }

  // =================================================================== 📈 Reajustes por índice (125)
  const MESES = ['', 'jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  async function renderRj() {
    const el = $('#frRj');
    el.innerHTML = '<p class="muted">Carregando…</p>';
    let r;
    try { r = await api('/api/financeiro/reajustes'); } catch (err) { dsError(el, err); return; }
    const head = `<p class="muted small-note">Reajuste anual de recorrentes/contratos por índice (IPCA, IGP-M, INPC ou outro). O <b>percentual do índice é informado por uma pessoa</b>, com a fonte — o sistema não busca nem inventa índice. O novo valor só vale depois da <b>aprovação</b> de quem pode aprovar reajustes (o Lion nunca aprova); o valor anterior fica no histórico. Mínimo de 12 meses entre reajustes (Lei 10.192/2001, art. 2º, § 1º).</p>
      ${r.can_option ? `<label class="check"><input type="checkbox" id="frRjOpt" ${r.enabled ? 'checked' : ''} /> Usar reajuste por índice nesta empresa</label>` : ''}`;
    if (!r.enabled) {
      el.innerHTML = `${head}<p class="muted">Desligado nesta empresa (padrão). ${r.can_option ? 'Marque acima para ligar.' : 'Quem pode aprovar reajustes liga esta opção.'}</p>`;
      $('#frRjOpt')?.addEventListener('change', (e) => setOpt(e.target.checked));
      return;
    }
    const idxOpts = (cur) => `<option value="">— sem índice —</option>${Object.entries(r.indices).map(([k, v]) => `<option value="${k}"${cur === k ? ' selected' : ''}>${esc(v)}</option>`).join('')}`;
    const mOpts = (cur) => `<option value="">—</option>${MESES.slice(1).map((m, i) => `<option value="${i + 1}"${Number(cur) === i + 1 ? ' selected' : ''}>${m}</option>`).join('')}`;
    el.innerHTML = `${head}
      <h4 style="margin:10px 0 4px">⏰ Chegando à data-base</h4>
      <div class="ds-table-wrap"><table class="ds-table"><tr><th>Recorrente</th><th>Índice</th><th>Data-base</th><th class="ds-num">Valor atual</th><th></th></tr>
        ${r.pendentes.map((p) => `<tr><td><b>${esc(p.description)}</b><br><small class="muted">${esc(p.name || p.doc)}</small></td><td>${esc(p.index_name)}</td><td>${brDate(p.apply_from)}${p.ok_12m ? '' : `<br><small class="muted">menos de 12 meses: a partir de ${brDate(p.minimo)}</small>`}</td><td class="ds-num">${brl(p.amount_cents)}</td>
          <td>${r.can_propose && p.ok_12m ? `<button class="btn small" data-rj="propor" data-id="${p.recurring_id}">✍️ Informar índice</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Nenhum recorrente chegando à data-base.</td></tr>'}</table></div>
      <h4 style="margin:10px 0 4px">📝 Propostas aguardando aprovação</h4>
      ${window.avisoTetoHtml?.({ ...(r.propostas_corte || {}), list: r.propostas }, 'propostas', 'Aparecem as mais recentes. Decida as que aparecem para as demais entrarem na lista.') || ''}
      <div class="ds-table-wrap"><table class="ds-table"><tr><th>Recorrente</th><th>Índice</th><th>De → para</th><th>Fonte</th><th></th></tr>
        ${r.propostas.map((a) => `<tr><td><b>${esc(a.description)}</b><br><small class="muted">data-base ${brDate(a.apply_from)} · por ${esc(a.proposed_by_name || '?')}</small></td><td>${esc(a.index_name)} ${esc(a.pct_label)}${a.period ? `<br><small class="muted">${esc(a.period)}</small>` : ''}</td>
          <td class="ds-num">${brl(a.old_cents)} → <b>${brl(a.new_cents)}</b></td><td><small>${esc(a.source)}</small></td>
          <td class="row">${r.can_approve ? `<button class="btn small primary" data-rj="aprovar" data-id="${a.id}">✅ Aprovar</button> <button class="btn small" data-rj="recusar" data-id="${a.id}">✖ Recusar</button>` : ''} ${r.can_propose ? `<button class="btn small" data-rj="cancelar" data-id="${a.id}">Cancelar</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Nenhuma proposta.</td></tr>'}</table></div>
      <h4 style="margin:10px 0 4px">⚙️ Índice e data-base por recorrente</h4>
      <div class="ds-table-wrap"><table class="ds-table"><tr><th>Recorrente</th><th class="ds-num">Valor</th><th>Índice</th><th>Nome (se outro)</th><th>Mês da data-base</th><th></th></tr>
        ${r.recorrentes.map((x) => `<tr data-rjrow="${x.id}"><td>${esc(x.description)}<br><small class="muted">desde ${brDate(x.start_month)}</small></td><td class="ds-num">${brl(x.amount_cents)}</td>
          <td><select name="index_kind" ${r.can_propose ? '' : 'disabled'}>${idxOpts(x.index_kind)}</select></td><td><input name="index_label" value="${esc(x.index_label || '')}" maxlength="60" ${r.can_propose ? '' : 'disabled'} /></td>
          <td><select name="base_month" ${r.can_propose ? '' : 'disabled'}>${mOpts(x.base_month)}</select></td><td>${r.can_propose ? `<button class="btn small" data-rj="indice" data-id="${x.id}">💾</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Nenhum recorrente ativo.</td></tr>'}</table></div>
      <h4 style="margin:10px 0 4px">📜 Histórico</h4>
      ${window.avisoTetoHtml?.({ ...(r.historico_corte || {}), list: r.historico }, 'reajustes decididos', 'Aparecem os mais recentes.') || ''}
      <div class="ds-table-wrap"><table class="ds-table"><tr><th>Recorrente</th><th>Data-base</th><th>Índice</th><th>Valor anterior → novo</th><th>Situação</th></tr>
        ${r.historico.map((a) => `<tr><td>${esc(a.description)}</td><td>${brDate(a.apply_from)}</td><td>${esc(a.index_name)} ${esc(a.pct_label)}</td><td class="ds-num">${brl(a.old_cents)} → ${brl(a.new_cents)}</td><td>${esc(a.status_label)}${a.decided_by_name ? `<br><small class="muted">${esc(a.decided_by_name)}${a.decision_note ? ` — ${esc(a.decision_note)}` : ''}</small>` : ''}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Nada ainda.</td></tr>'}</table></div>`;
    $('#frRjOpt')?.addEventListener('change', (e) => setOpt(e.target.checked));
    el.querySelectorAll('[data-rj]').forEach((b) => b.addEventListener('click', () => rjAction(b.dataset.rj, Number(b.dataset.id))));
  }
  async function setOpt(on) {
    if (!on && !(await dsConfirm({ titulo: 'Desligar o reajuste por índice', texto: 'As propostas ficam guardadas, mas nada é proposto nem aprovado enquanto estiver desligado.', confirmar: 'Desligar', perigo: true }))) return renderRj();
    try { await api('/api/financeiro/reajustes/opcao', { method: 'PUT', body: { on } }); dsToast('Opção salva'); } catch (err) { fail(err); }
    return renderRj();
  }
  async function rjAction(act, id) {
    try {
      if (act === 'indice') {
        const row = document.querySelector(`[data-rjrow="${id}"]`);
        await api(`/api/financeiro/recorrentes/${id}/indice`, { method: 'PUT', body: { index_kind: row.querySelector('[name=index_kind]').value, index_label: row.querySelector('[name=index_label]').value, base_month: row.querySelector('[name=base_month]').value } });
        dsToast('Salvo');
      }
      if (act === 'propor') {
        const f = await formDlg({ titulo: '📈 Propor reajuste', confirmar: 'Propor reajuste', corpo: `
          <label class="ds-field"><span>Percentual acumulado do índice (%)</span><input name="pct" inputmode="decimal" required placeholder="ex.: 4,62" /><small class="ds-hint">Use o número oficial publicado.</small></label>
          <label class="ds-field"><span>Fonte do percentual</span><input name="source" required maxlength="200" placeholder="ex.: IBGE — IPCA acumulado em 12 meses até nov/2026" /></label>
          <label class="ds-field"><span>Período do índice (opcional)</span><input name="period" maxlength="60" /></label>` });
        if (!f) return;
        const a = await api('/api/financeiro/reajustes', { method: 'POST', body: { recurring_id: id, pct: f.pct, source: f.source, period: f.period || '' } });
        dsToast(`Proposto: ${brl(a.old_cents)} → ${brl(a.new_cents)}. Aguarda aprovação.`);
      }
      if (act === 'aprovar') {
        if (!(await dsConfirm({ titulo: 'Aprovar e aplicar o reajuste', texto: 'O valor do recorrente muda para as próximas cobranças geradas; o valor anterior fica no histórico.', confirmar: 'Aprovar reajuste' }))) return;
        const a = await api(`/api/financeiro/reajustes/${id}/aprovar`, { method: 'POST', body: {} });
        dsToast('Reajuste aplicado');
        if (a.ja_geradas_em_aberto?.length) await dsConfirm({ titulo: 'Atenção: cobranças com o valor antigo', texto: `Já existem cobranças geradas deste recorrente a partir da data-base, ainda com o valor antigo (não mudam sozinhas): ${a.ja_geradas_em_aberto.map((e) => `${e.description} — ${brDate(e.due_date)} — ${brl(e.amount_cents)}`).join('; ')}.`, confirmar: 'Entendi' });
      }
      if (act === 'recusar' || act === 'cancelar') {
        const reason = await dsPrompt(act === 'recusar' ? { titulo: 'Recusar o reajuste', rotulo: 'Motivo da recusa', confirmar: 'Recusar', perigo: true } : { titulo: 'Cancelar o reajuste', rotulo: 'Motivo do cancelamento (ex.: percentual digitado errado)', confirmar: 'Cancelar reajuste', perigo: true }); if (!reason) return;
        await api(`/api/financeiro/reajustes/${id}/${act}`, { method: 'POST', body: { reason } });
        dsToast(act === 'recusar' ? 'Recusado' : 'Cancelado');
      }
      renderRj();
    } catch (err) { fail(err); }
  }

  // =================================================================== 💵 Baixa parcial (botão da lista de lançamentos)
  window.finParcialDialog = async (x) => {
    const quem = x.audience === 'cliente' ? 'recebido' : 'pago';
    const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Cuiaba' }); // AAAA-MM-DD
    try { if (!fr.accounts) fr.accounts = (await api('/api/caixa/contas')).list || []; } catch { fr.accounts = []; } // sem acesso às contas: baixa sem conta
    const f = await formDlg({ titulo: `💵 Baixa parcial: ${x.description}`, texto: `Valor da cobrança: ${brl(x.amount_cents)}. O saldo vira uma cobrança nova em aberto.`, confirmar: 'Registrar baixa parcial', corpo: `
      <label class="ds-field"><span>Valor ${quem} agora (R$)</span><input name="paid" inputmode="decimal" required placeholder="0,00" /></label>
      <label class="ds-field"><span>Data em que foi ${quem}</span><input type="date" name="paid_at" value="${today}" required /></label>
      <label class="ds-field"><span>Vencimento do saldo</span><input type="date" name="saldo_due" value="${esc(x.due_date || '')}" /><small class="ds-hint">Em branco: o mesmo da cobrança.</small></label>
      ${fr.accounts.length ? `<label class="ds-field"><span>Conta onde entrou/saiu o dinheiro (opcional)</span><select name="account_id"><option value="">— só registrar, sem conta —</option>${fr.accounts.map((a) => `<option value="${a.id}">${esc(a.name)}</option>`).join('')}</select><small class="ds-hint">Com conta, gera a movimentação no caixa.</small></label>` : ''}` });
    if (!f) return false;
    const v = f.paid; const d = f.paid_at; const due = f.saldo_due; const account = f.account_id || '';
    try {
      const r = await api(`/api/financeiro/lancamentos/${x.id}/parcial`, { method: 'POST', body: { paid: v, paid_at: d, saldo_due: due, ...(account ? { account_id: account } : {}) } });
      dsToast(`Baixa parcial registrada; saldo de ${brl(r.saldo.amount_cents)} em aberto`);
      return true;
    } catch (err) { fail(err); return false; }
  };
})();
