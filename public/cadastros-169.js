// Frente 169 — telas da paridade com o LOCAVIA (lado da equipe).
// • Frota › cadastro do veículo: seção "Cadastro completo (LOCAVIA)" (principal, compra, implantação, equipamentos, venda).
// • Frota › ficha: hora e combustível na saída/devolução, autorização de saída, entrada inicial, entradas e saídas e
//   taxas do veículo (IPVA, licenciamento, seguro obrigatório…) com o gerenciador de contas a pagar.
// • CRM › ficha do cliente: situação (bloqueio/desbloqueio), análise de crédito, dados complementares (RG, IE, estado
//   civil…), endereços, contatos, categorias, Tarifas Acordo, taxa administrativa do cliente, gerar condutor/fornecedor
//   e contrato de balcão.
// • CRM › Clientes: botão "🗂️ Tabelas e regras" (tabelas auxiliares, condutores sem cadastro, regras da empresa).
// • Pedido de reserva: pessoas e papéis (avalista, fiador, responsável financeiro, condutores).
// Usa os utilitários globais de app.js e ds.js ($, $$, api, esc, money, fr, dsToast, dsConfirm, dsPrompt, dsEmpty, dsError).
// Documentação: docs/FROTA.md, docs/CRM.md e docs/LOCACOES.md (seções 169).
(() => {
  const E = (s) => esc(s ?? '');
  const brl = (c) => (c != null ? money(c) : '—');
  const reais = (c) => (c != null ? (c / 100).toFixed(2).replace('.', ',') : '');
  const brD = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '—');
  const opts = (map, cur, vazio = '—') => `<option value="">${vazio}</option>${Object.entries(map || {}).map(([k, l]) => `<option value="${E(k)}" ${String(cur ?? '') === String(k) ? 'selected' : ''}>${E(l)}</option>`).join('')}`;
  const simNao = (name, cur) => `<select name="${name}"><option value="">—</option><option value="1" ${cur === 1 ? 'selected' : ''}>Sim</option><option value="0" ${cur === 0 ? 'selected' : ''}>Não</option></select>`;
  const campo = (label, ctl, dica = '') => `<label class="ds-field"><span>${label}</span>${ctl}${dica ? `<span class="ds-hint">${dica}</span>` : ''}</label>`;
  const txt = (name, label, cur, extra = '') => campo(label, `<input name="${name}" value="${E(cur)}" ${extra} />`);
  const dt = (name, label, cur) => campo(label, `<input type="date" name="${name}" value="${E(cur ? String(cur).slice(0, 10) : '')}" />`);
  const toastErr = (err) => dsToast(err.message || String(err), 'danger');
  const memo = {};
  const once = (k, fn) => (memo[k] ||= fn().catch((e) => { delete memo[k]; throw e; }));

  /** Diálogo de formulário (corpo HTML). aoSalvar(body, form) → true fecha. */
  function formDlg({ titulo, corpo, salvar = 'Salvar', largo = false, aoSalvar, aoAbrir }) {
    const d = document.createElement('dialog');
    d.className = `dlg ds-dlg c169-dlg${largo ? ' c169-largo' : ''}`;
    d.innerHTML = `<form novalidate><header class="dlg-head"><strong style="flex:1">${titulo}</strong><button type="button" class="icon" data-x aria-label="Fechar">✕</button></header>
      <div class="ds-dlg-body"><div class="ds-form">${corpo}</div><div class="error" data-err role="alert"></div></div>
      <footer class="ds-dlg-foot"><button type="button" class="btn" data-x>Fechar</button>${aoSalvar ? `<button class="btn primary">${E(salvar)}</button>` : ''}</footer></form>`;
    document.body.appendChild(d);
    const fim = () => { d.close(); d.remove(); };
    d.querySelectorAll('[data-x]').forEach((b) => { b.onclick = fim; });
    d.addEventListener('cancel', (e) => { e.preventDefault(); fim(); });
    const f = d.querySelector('form');
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!aoSalvar) return fim();
      const btn = f.querySelector('.ds-dlg-foot .primary'); btn.disabled = true;
      try { if (await aoSalvar(Object.fromEntries(new FormData(f)), f) !== false) fim(); } catch (err) { $('[data-err]', d).textContent = err.message; } finally { btn.disabled = false; }
    });
    d.showModal();
    aoAbrir?.(d, f);
    return d;
  }

  // ===================================================================== FROTA
  const frMeta = () => once('fr', () => api('/api/frota/cadastro/meta'));

  const chainForm = window.frFormAfter;
  window.frFormAfter = async (v, form) => {
    chainForm?.(v, form);
    if (!form || $('[data-c169-veic]', form)) return;
    let m; try { m = await frMeta(); } catch { return; }
    if ($('[data-c169-veic]', form)) return;
    const x = v || {};
    const ent = (name, cur) => `<select name="${name}"><option value="">—</option>${m.entities.map((e) => `<option value="${e.id}" ${cur === e.id ? 'selected' : ''}>${E(e.fantasia || e.razao)} (${E(e.cnpj)})</option>`).join('')}</select>`;
    const html = `<details class="ds-full c169-box" data-c169-veic><summary><b>🗂️ Cadastro completo (LOCAVIA)</b> <small class="muted">principal, compra, implantação, equipamentos e venda</small></summary>
      <div class="ds-form">
        ${dsFormSecao('Principal')}
        ${txt('mva', 'MVA', x.mva)}${txt('classification', 'Classificação', x.classification)}${txt('model_year', 'Ano modelo', x.model_year, 'inputmode="numeric" maxlength="4"')}
        ${campo('Tipo de combustível', `<select name="fuel_type">${opts(m.fuel_types, x.fuel_type)}</select>`)}${txt('crv_number', 'Nº do CRV', x.crv_number)}${dt('manufacture_date', 'Data de fabricação', x.manufacture_date)}
        ${txt('doors', 'Portas', x.doors, 'inputmode="numeric"')}${txt('passengers', 'Passageiros', x.passengers, 'inputmode="numeric"')}
        ${campo('Empresa de posse', ent('owner_entity_id', x.owner_entity_id), 'CNPJ do grupo (Empresas)')}
        ${txt('plate_city', 'Município de emplacamento', x.plate_city)}${campo('UF de emplacamento', `<select name="plate_state"><option value="">—</option>${m.ufs.map((u) => `<option ${x.plate_state === u ? 'selected' : ''}>${u}</option>`).join('')}</select>`)}
        ${txt('yard', 'Pátio', x.yard)}${txt('location', 'Localização', x.location)}
        ${campo('Nível de combustível atual', `<select name="fuel_level">${opts(m.fuel_levels, x.fuel_level)}</select>`)}
        ${campo('Restrição', `<select name="restriction">${opts(m.restrictions, x.restriction, 'Sem restrição')}</select>`, 'Com restrição o carro não sai para locação (uso interno ou autorização de saída, sim).')}
        ${txt('restriction_reason', 'Motivo da restrição', x.restriction_reason)}
        ${campo('Autorizado a sair', simNao('authorized_exit', x.authorized_exit))}${txt('master_contract_ref', 'Nº do contrato master reservado', x.master_contract_ref)}
        ${dsFormSecao('Compra')}
        ${campo('Empresa de compra', ent('purchase_entity_id', x.purchase_entity_id))}${txt('purchase_invoice', 'Nº da NF de compra', x.purchase_invoice)}${txt('asset_number', 'Nº do imobilizado', x.asset_number)}
        ${txt('investment_order', 'Ordem de investimento', x.investment_order)}${campo('Integração SAP', simNao('sap_integration', x.sap_integration), 'Só a marcação (não há integração com SAP).')}
        ${campo('Situação do proprietário', `<select name="owner_situation">${opts(m.owner_situations, x.owner_situation)}</select>`)}${txt('lien_holder', 'Credor da alienação / gravame', x.lien_holder)}
        ${dsFormSecao('Implantação e pedido')}
        ${txt('implantation_number', 'Nº da implantação', x.implantation_number)}${dt('implantation_at', 'Data da implantação', x.implantation_at)}${txt('implantation_status', 'Situação da implantação', x.implantation_status)}
        ${campo('Estoque comercial', simNao('commercial_stock', x.commercial_stock))}${dt('stock_assoc_date', 'Associação ao estoque', x.stock_assoc_date)}
        ${txt('order_number', 'Nº do pedido', x.order_number)}${dt('order_date', 'Data do pedido', x.order_date)}${txt('order_reason', 'Motivo do pedido', x.order_reason)}${txt('order_item', 'Item do pedido', x.order_item)}
        ${txt('business_segment', 'Segmentação de negócio', x.business_segment)}${txt('product_segment', 'Segmentação de produto', x.product_segment)}
        ${dsFormSecao('Equipamentos')}
        ${campo('Itens de série', `<textarea name="serial_items" rows="2">${E(x.serial_items)}</textarea>`)}${campo('Acessórios', `<textarea name="accessories" rows="2">${E(x.accessories)}</textarea>`)}
        ${dsFormSecao('Venda e depreciação')}
        ${dt('sale_forecast_date', 'Data prevista de venda', x.sale_forecast_date)}${txt('sale_forecast', 'Valor previsto de venda (R$)', reais(x.sale_forecast_cents), 'inputmode="decimal"')}
        ${dt('sale_entry_date', 'Entrada para venda', x.sale_entry_date)}${txt('sale_ad_url', 'URL do anúncio (https://)', x.sale_ad_url, 'inputmode="url"')}
        ${campo('Depreciação inclui acessórios', simNao('depreciation_include_accessories', x.depreciation_include_accessories))}${txt('accessories_value', 'Valor atual dos acessórios (R$)', reais(x.accessories_value_cents), 'inputmode="decimal"')}
        ${txt('depreciation_monthly', 'Depreciação mensal (R$)', reais(x.depreciation_monthly_cents), 'inputmode="decimal"')}${txt('depreciation_daily', 'Depreciação diária (R$)', reais(x.depreciation_daily_cents), 'inputmode="decimal"')}
      </div></details>`;
    const actions = $('.ds-form-actions', form);
    if (actions) actions.insertAdjacentHTML('beforebegin', html); else form.insertAdjacentHTML('beforeend', html);
  };

  const fuelSel = (name, m, label) => campo(label, `<select name="${name}">${opts(m.fuel_levels, '')}</select>`);
  const chainFicha = window.frFichaAfter;
  window.frFichaAfter = async (v, root) => {
    chainFicha?.(v, root);
    if (!root) return;
    let m; try { m = await frMeta(); } catch { return; }
    // hora e combustível nas saídas e devoluções
    const use = $('form[data-fr-use] .rep-filters', root);
    if (use && !$('[name=start_time]', root)) {
      use.insertAdjacentHTML('beforeend', `${campo('Hora da saída', '<input type="time" name="start_time" />')}${fuelSel('fuel_out', m, 'Combustível na saída')}
        ${campo('Autorização de saída', '<select name="exit_auth_id" data-c169-auth><option value="">—</option></select>', 'Para carro com restrição')}`);
      api(`/api/frota/autorizacoes-saida?status=aberta&vehicle_id=${v.id}`).then((r) => { const s = $('[data-c169-auth]', root); if (s) s.insertAdjacentHTML('beforeend', r.list.map((a) => `<option value="${a.id}">#${a.id} ${E(a.reason_label || a.reason)} — ${E(a.destination)}</option>`).join('')); }).catch(() => {});
    }
    const ret = $('form[data-fr-ret]', root);
    if (ret && !$('[name=return_time]', ret)) $('button', ret)?.insertAdjacentHTML('beforebegin', `${campo('Hora', '<input type="time" name="return_time" />')}${fuelSel('fuel_in', m, 'Combustível')}`);
    if ($('[data-c169-mov]', root)) return;
    const box = document.createElement('div');
    box.className = 'ds-section c169-box'; box.dataset.c169Mov = '1';
    box.innerHTML = `<h4 class="ds-section-title">🚦 Entradas e saídas, autorizações e taxas <small class="muted">(LOCAVIA)</small></h4>
      <div class="ds-toolbar">${v.status === 'em_preparacao' || v.status === 'inativo' ? '<button type="button" class="btn" data-c169-entrada>📥 Entrada inicial</button>' : ''}
      <button type="button" class="btn" data-c169-novaauth>🪪 Autorização de saída</button><button type="button" class="btn" data-c169-novataxa>🧾 Nova taxa</button></div>
      <div data-c169-movlist class="ds-loading"></div><div data-c169-taxlist></div>`;
    root.appendChild(box);
    carregarMov(v, box);
  };
  async function carregarMov(v, box) {
    try {
      const [mv, tx] = await Promise.all([api(`/api/frota/movimentacoes?vehicle_id=${v.id}`), api(`/api/frota/taxas?vehicle_id=${v.id}`)]);
      const ml = $('[data-c169-movlist]', box); ml.classList.remove('ds-loading');
      ml.innerHTML = mv.list.length ? `<div class="ds-table-wrap"><table class="ds-table"><thead><tr><th>Tipo</th><th>Data</th><th>Hora</th><th>Km</th><th>Comb.</th><th>Situação</th><th>Motivo / destino</th></tr></thead><tbody>
        ${mv.list.slice(0, 30).map((x) => `<tr><td>${E(x.kind_label)}</td><td>${brD(x.at_date)}</td><td>${E(x.at_time || '—')}</td><td class="ds-num">${x.km ?? '—'}</td><td>${E(x.fuel_label || '—')}</td><td>${E(x.status_before_label || '—')} → ${E(x.status_after_label || '—')}</td><td>${E([x.reason_label, x.destination, x.driver_name].filter(Boolean).join(' · '))}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">Sem entradas e saídas registradas com hora.</p>';
      const tl = $('[data-c169-taxlist]', box);
      tl.innerHTML = tx.list.length ? `<h5>Taxas</h5><ul class="com-hist">${tx.list.map((t) => `<li><a href="#" data-c169-taxa="${t.tax_id}">${E(t.type_name)} ${E(t.exercise_year)}</a> · ${brl(t.amount_cents)} · vence ${brD(t.due_date)} · ${dsBadge(t.status_label, t.status === 'pendente' ? 'warn' : 'muted')}</li>`).join('')}</ul>` : '';
    } catch (err) { dsError($('[data-c169-movlist]', box), err); }
  }
  document.addEventListener('click', async (e) => {
    const t = e.target;
    if (!t.closest?.('#frDetail [data-c169-mov]')) return;
    const v = fr.cur; const box = t.closest('[data-c169-mov]');
    let m; try { m = await frMeta(); } catch (err) { return toastErr(err); }
    const recarrega = async () => { try { fr.cur = await api(`/api/frota/veiculos/${v.id}`); window.renderFrotaVehicle ? renderFrotaVehicle() : carregarMov(v, box); } catch { carregarMov(v, box); } };
    if (t.closest('[data-c169-entrada]')) {
      formDlg({ titulo: `📥 Entrada inicial — ${E(v.plate)}`, corpo: `${dt('date', 'Data', new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10))}${campo('Hora', '<input type="time" name="time" />')}${txt('km', 'Hodômetro', v.km, 'inputmode="numeric"')}${fuelSel('fuel_level', m, 'Combustível')}${campo('Observação', '<input name="notes" />')}`,
        salvar: 'Registrar entrada', aoSalvar: async (b) => { await api(`/api/frota/veiculos/${v.id}/entrada-inicial`, { method: 'POST', body: b }); dsToast('Carro disponível'); recarrega(); } });
    } else if (t.closest('[data-c169-novaauth]')) {
      formDlg({ titulo: `🪪 Autorização de saída — ${E(v.plate)}`, corpo: `${campo('Motivo', `<select name="reason" required>${opts(m.exit_reasons, '')}</select>`)}
        ${campo('Fornecedor', `<select name="supplier_id"><option value="">—</option>${m.suppliers.map((s) => `<option value="${s.id}">${E(s.name)}</option>`).join('')}</select>`)}${txt('destination', 'Local onde o carro vai ficar', '')}
        ${txt('driver_name', 'Condutor', '')}${txt('authorized_by_name', 'Quem autorizou', '')}${campo('Observação', '<input name="notes" />')}`,
      salvar: 'Autorizar', aoSalvar: async (b) => { await api('/api/frota/autorizacoes-saida', { method: 'POST', body: { ...b, vehicle_id: v.id } }); dsToast('Autorização criada: use-a na saída do carro'); recarrega(); } });
    } else if (t.closest('[data-c169-novataxa]')) {
      const tipos = (await api('/api/frota/taxas/tipos')).list;
      if (!tipos.length) return dsToast('Cadastre antes os tipos de taxa (Frota › Taxas e movimentações).', 'warn');
      formDlg({ titulo: `🧾 Nova taxa — ${E(v.plate)}`, corpo: `${dt('issue_date', 'Data de emissão', new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10))}${txt('exercise_year', 'Exercício', new Date().getFullYear(), 'inputmode="numeric"')}
        ${campo('Tipo', `<select name="type_id">${tipos.map((x) => `<option value="${x.id}">${E(x.name)}</option>`).join('')}</select>`)}${txt('supplier_name', 'Fornecedor (órgão)', '')}${txt('supplier_doc', 'CNPJ do fornecedor', '', 'inputmode="numeric"')}
        ${txt('amount', 'Valor (R$)', '', 'inputmode="decimal"')}${dt('due_date', 'Vencimento', '')}${txt('barcode', 'Código de barras', '')}${campo('Observação', '<input name="notes" />')}`,
      salvar: 'Salvar taxa', aoSalvar: async (b) => {
        const { issue_date, exercise_year, notes, ...val } = b;
        await api('/api/frota/taxas', { method: 'POST', body: { vehicle_id: v.id, issue_date, exercise_year, notes, values: [val] } }); dsToast('Taxa salva'); carregarMov(v, box);
      } });
    } else if (t.closest('[data-c169-taxa]')) { e.preventDefault(); abrirTaxa(Number(t.closest('[data-c169-taxa]').dataset.c169Taxa), () => carregarMov(v, box)); }
  });
  async function abrirTaxa(id, depois) {
    let x; try { x = await api(`/api/frota/taxas/${id}`); } catch (err) { return toastErr(err); }
    const d = formDlg({ titulo: `🧾 Taxa ${E(x.plate)} · exercício ${E(x.exercise_year)}`, largo: true,
      corpo: `<div class="ds-full ds-table-wrap"><table class="ds-table"><thead><tr><th></th><th>Tipo</th><th>Fornecedor</th><th>Valor</th><th>Vencimento</th><th>Situação</th><th></th></tr></thead><tbody>
        ${x.values.map((y) => `<tr><td>${['pendente', 'estornado'].includes(y.status) ? `<input type="checkbox" data-c169-sel="${y.id}" aria-label="Selecionar" />` : ''}</td><td>${E(y.type_name)}</td><td>${E(y.supplier_name)}</td><td class="ds-num">${brl(y.amount_cents)}</td><td>${brD(y.due_date)}</td><td>${E(y.status_label || y.status)}</td>
        <td>${y.status === 'gerado' ? `<button type="button" class="btn small" data-c169-estorno="${y.id}">Estornar</button>` : ''}</td></tr>`).join('')}</tbody></table></div>
        <p class="ds-full ds-hint">Gerar a conta a pagar e estornar exigem a permissão "Taxas do veículo: gerar contas a pagar" (só pessoa).</p>`,
      salvar: 'Gerar contas a pagar dos marcados', aoSalvar: async (b, f) => {
        const ids = $$('[data-c169-sel]:checked', f).map((c) => Number(c.dataset.c169Sel));
        if (!ids.length) throw new Error('Marque os valores');
        const r = await api('/api/frota/taxas/valores/gerar-pagamento', { method: 'POST', body: { ids } });
        dsToast(`${r.generated.length} conta(s) a pagar gerada(s)`); r.warnings.forEach((w) => dsToast(w, 'warn')); depois?.();
      } });
    d.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-c169-estorno]'); if (!b) return;
      const why = await dsPrompt({ titulo: 'Estornar conta a pagar', rotulo: 'Motivo do estorno', min: 3 }); if (!why) return;
      try { await api(`/api/frota/taxas/valores/${b.dataset.c169Estorno}/estornar`, { method: 'POST', body: { reason: why } }); dsToast('Estornado'); d.close(); d.remove(); depois?.(); } catch (err) { toastErr(err); }
    });
  }

  // lista da frota: botão do gerenciador de taxas e das movimentações
  const chainList = window.frListAfter;
  window.frListAfter = (list) => {
    chainList?.(list);
    const bar = $('#frList > .rep-filters');
    if (!bar || $('[data-c169-gtaxas]', bar)) return;
    bar.insertAdjacentHTML('beforeend', ' <button type="button" class="btn" data-c169-gtaxas>🧾 Taxas e movimentações</button>');
  };
  document.addEventListener('click', (e) => { if (e.target.closest?.('[data-c169-gtaxas]')) gerenciador(); });
  async function gerenciador() {
    let m, tipos, taxas, mov;
    try { [m, tipos, taxas, mov] = await Promise.all([frMeta(), api('/api/frota/taxas/tipos?all=1'), api('/api/frota/taxas'), api('/api/frota/movimentacoes')]); } catch (err) { return toastErr(err); }
    const d = formDlg({ titulo: '🧾 Taxas do veículo e movimentações', largo: true, corpo: `
      <div class="ds-full"><h4 class="ds-section-title">Tipos de taxa</h4><ul class="com-hist">${tipos.list.map((x) => `<li>${E(x.name)} · ${E(m.tax_kinds[x.kind] || x.kind)}${x.doc_pattern ? ` · doc. “${E(x.doc_pattern)}”` : ''}${x.active ? '' : ' · inativo'}</li>`).join('') || '<li class="muted">Nenhum tipo cadastrado.</li>'}</ul>
      <button type="button" class="btn small" data-c169-novotipo>➕ Tipo de taxa</button></div>
      <div class="ds-full"><h4 class="ds-section-title">Taxas</h4><p class="ds-hint">Abra a taxa para marcar os valores e gerar as contas a pagar (o "Gerenciador de Taxas" do LOCAVIA).</p>${window.avisoTetoHtml?.(taxas, 'valores de taxa', 'Vêm pela data de vencimento; abaixo aparecem os 150 primeiros. Para ver as de um carro, abra a ficha dele.') || ''}<ul class="com-hist">${taxas.list.slice(0, 150).map((t) => `<li><a href="#" data-c169-gtaxa="${t.tax_id}">${E(t.plate)} · ${E(t.type_name)} ${E(t.exercise_year)}</a> · ${brl(t.amount_cents)} · vence ${brD(t.due_date)} · ${dsBadge(t.status_label, t.status === 'pendente' ? 'warn' : 'muted')}</li>`).join('') || '<li class="muted">Nenhuma taxa.</li>'}</ul></div>
      <div class="ds-full"><h4 class="ds-section-title">Últimas entradas e saídas</h4><ul class="com-hist">${mov.list.slice(0, 40).map((x) => `<li>${E(x.kind_label)} · ${E(x.plate)} · ${brD(x.at_date)} ${E(x.at_time || '')} · ${E(x.status_before_label || '—')} → ${E(x.status_after_label || '—')}</li>`).join('') || '<li class="muted">Nada ainda.</li>'}</ul></div>` });
    d.addEventListener('click', (e) => {
      if (e.target.closest('[data-c169-novotipo]')) {
        formDlg({ titulo: '➕ Tipo de taxa', corpo: `${txt('name', 'Nome', '')}${campo('Natureza', `<select name="kind">${opts(m.tax_kinds, 'outra', '—')}</select>`)}${txt('doc_pattern', 'Padrão do nº do documento', '', 'placeholder="IPVA {exercicio} {placa}"')}${txt('expense_nature', 'Natureza do gasto', '')}`,
          aoSalvar: async (b) => { await api('/api/frota/taxas/tipos', { method: 'POST', body: b }); dsToast('Tipo salvo'); d.close(); d.remove(); gerenciador(); } });
      }
      const g = e.target.closest('[data-c169-gtaxa]'); if (g) { e.preventDefault(); abrirTaxa(Number(g.dataset.c169Gtaxa)); }
    });
  }

  // ===================================================================== CRM
  const pMeta = () => api('/api/crm/pessoas/meta');
  const chain360 = window.crm360Box;
  window.crm360Box = (d) => { chain360?.(d); pessoasBox(d); };
  async function pessoasBox(c) {
    const root = $('#crmDetail'); if (!root || $('#c169Pessoa', root) || c.anonymized_at) return;
    const box = document.createElement('div'); box.className = 'com-card c169-box'; box.id = 'c169Pessoa';
    const painel = window.cxFichaPainel?.('dados');
    if (painel) painel.prepend(box); else ($('#cdc360', root) || $('.com-d-head', root))?.after(box);
    box.innerHTML = '<b>🗂️ Cadastro completo, situação e crédito</b> <span class="ds-loading"></span>';
    renderPessoa(c, box);
  }
  async function renderPessoa(c, box) {
    let m, p, ac, fee;
    try { [m, p] = await Promise.all([pMeta(), api(`/api/crm/pessoas/clientes/${c.id}`)]); } catch (err) { return dsError(box, err); }
    try { ac = (await api(`/api/rent/rac/acordos?customer_id=${c.id}&all=1`)).list; } catch { ac = null; }
    try { fee = await api(`/api/rent/rac/clientes/${c.id}/taxa-administrativa`); } catch { fee = null; }
    p.fee = fee;
    const cor = { bloqueado: 'danger', em_debito: 'danger', em_curso: 'warn', aprovado: 'ok' }[p.situation] || 'muted';
    box.innerHTML = `<b>🗂️ Cadastro completo, situação e crédito</b>
      <p>Situação: ${dsBadge(p.situation_label, cor)}${p.block_reason ? ` · motivo: ${E(p.block_reason)}` : ''}${p.situation === 'em_debito' && !p.cobrancas_vencidas ? ' · <small>sem cobrança vencida agora: aguardando desbloqueio do administrador</small>' : ''}
        ${p.cobrancas_vencidas ? ` · ${dsBadge(`${p.cobrancas_vencidas} cobrança(s) vencida(s)`, 'warn')}` : ''} <small class="muted">regra: ${p.modo === 'bloqueio' ? 'bloqueia reserva e contrato' : 'só avisa'} · em débito automático ${p.auto_debt_efetivo ? `após ${p.debt_days_efetivo} dia(s)` : 'desligado'}</small>
        <button type="button" class="btn small" data-c169="situacao">Mudar situação</button></p>
      <p>Crédito: ${p.credit_limit_cents != null ? `limite ${brl(p.credit_limit_cents)}${p.credit_valid_until ? ` até ${brD(p.credit_valid_until)}` : ''}` : '<span class="muted">sem análise</span>'}
        <button type="button" class="btn small" data-c169="credito">Registrar análise</button>
        ${p.credit.length ? `<details><summary>${p.credit.length} análise(s)</summary><ul class="com-hist">${p.credit.map((x) => `<li>${brD(x.analyzed_at)} · ${E(x.result_label)} · ${brl(x.limit_cents)}${x.valid_until ? ` · até ${brD(x.valid_until)}` : ''} · ${E(x.analyst_name || '')}${x.source ? ` · ${E(x.source)}` : ''}</li>`).join('')}</ul></details>` : ''}</p>
      <p>Categorias: ${p.categories.map((x) => dsBadge(x.name)).join(' ') || '<span class="muted">nenhuma</span>'} <button type="button" class="btn small" data-c169="categorias">Alterar</button>
        ${p.economic_group ? ` · Grupo econômico: <b>${E(p.economic_group)}</b>` : ''}${p.business_area ? ` · Área: ${E(p.business_area)}` : ''}</p>
      <div class="ds-toolbar"><button type="button" class="btn small" data-c169="dados">✏️ Dados complementares (RG, IE, estado civil…)</button>
        <button type="button" class="btn small" data-c169="endereco">➕ Endereço</button><button type="button" class="btn small" data-c169="contato">➕ Contato</button>
        ${c.type === 'pf' ? '<button type="button" class="btn small" data-c169="gcondutor">🪪 Gerar condutor</button>' : ''}<button type="button" class="btn small" data-c169="gfornecedor">🏭 Gerar fornecedor</button>
        <button type="button" class="btn small primary" data-c169="balcao">🧾 Contrato de balcão</button></div>
      ${p.addresses.length ? `<h5>Endereços</h5><ul class="com-hist">${p.addresses.map((a) => `<li>${E(m.address_kinds[a.kind] || a.kind)}: ${E([a.street, a.number, a.complement, a.district, a.city, a.state].filter(Boolean).join(', '))} <button type="button" class="link" data-c169-addr-off="${a.id}">desativar</button></li>`).join('')}</ul>` : ''}
      ${p.contacts.length ? `<h5>Contatos</h5><ul class="com-hist">${p.contacts.map((a) => `<li>${E(a.name)}${a.role ? ` (${E(a.role)})` : ''} · ${E(fmtTel(a.phone))} ${E(a.email || '')} <button type="button" class="link" data-c169-ct-off="${a.id}">desativar</button></li>`).join('')}</ul>` : ''}
      ${p.drivers.some((d) => d.cnh_faltando.length) ? `<p class="small-note">⚠️ Condutores com dados da CNH faltando: ${p.drivers.filter((d) => d.cnh_faltando.length).map((d) => `${E(d.name)} (${E(d.cnh_faltando.join(', '))})`).join('; ')}</p>` : ''}
      ${ac ? `<h5>Tarifas Acordo <button type="button" class="btn small" data-c169="acordo">➕ Tarifa Acordo</button></h5>${ac.length ? `<ul class="com-hist">${ac.map((a) => `<li>${a.active ? '' : '<s>'}<b>${E(a.identifier)}</b> · ${a.mode === 'diaria' ? `diária ${brl(a.daily_cents)}` : `${String(a.discount_pct).replace('.', ',')}% sobre o balcão`} · ${E(a.model_name || a.category_name || 'todas as categorias')} · ${brD(a.start_date)} a ${a.end_date ? brD(a.end_date) : 'sem fim'}${a.active ? ` <button type="button" class="link" data-c169-acordo-off="${a.id}">desativar</button>` : '</s>'}</li>`).join('')}</ul>` : '<p class="muted">Nenhuma tarifa combinada: vale a de balcão.</p>'}` : ''}
      ${fee ? `<p>Taxa administrativa no fechamento: <b>${String(fee.efetiva).replace('.', ',')}%</b> ${fee.admin_fee_pct == null ? '<small class="muted">(a da empresa)</small>' : '<small class="muted">(própria do cliente)</small>'} <button type="button" class="btn small" data-c169="taxaadm">Alterar</button></p>` : ''}`;
    box.onclick = (e) => acaoPessoa(e, c, p, m, box);
  }
  const recar = (c, box) => renderPessoa(c, box);
  async function acaoPessoa(e, c, p, m, box) {
    const t = e.target;
    const aux = (kind) => m.aux.filter((x) => x.kind === kind);
    const auxSel = (name, kind, cur) => `<select name="${name}"><option value="">—</option>${aux(kind).map((x) => `<option value="${x.id}" ${cur === x.id ? 'selected' : ''}>${E(x.name)}</option>`).join('')}</select>`;
    const off = async (url, body) => { try { await api(url, { method: 'PUT', body }); dsToast('Feito'); recar(c, box); } catch (err) { toastErr(err); } };
    if (t.dataset.c169AddrOff) return off(`/api/crm/pessoas/enderecos/${t.dataset.c169AddrOff}`, { active: 0 });
    if (t.dataset.c169CtOff) return off(`/api/crm/pessoas/contatos/${t.dataset.c169CtOff}`, { active: 0 });
    if (t.dataset.c169AcordoOff) {
      const why = await dsPrompt({ titulo: 'Desativar Tarifa Acordo', rotulo: 'Motivo', min: 5 }); if (!why) return;
      try { await api(`/api/rent/rac/acordos/${t.dataset.c169AcordoOff}/desativar`, { method: 'POST', body: { reason: why } }); recar(c, box); } catch (err) { toastErr(err); }
      return;
    }
    const a = t.closest('[data-c169]')?.dataset.c169; if (!a) return;
    const cur = await api(`/api/crm/customers/${c.id}`).catch(() => c);
    if (a === 'situacao') {
      formDlg({ titulo: 'Situação do cliente', corpo: `${campo('Situação', `<select name="situation">${opts(m.situations, p.situation, 'Não informada')}</select>`)}${campo('Motivo do bloqueio', auxSel('block_reason_id', 'motivo_bloqueio', p.block_reason_id), 'Cadastre em Tabelas e regras › Motivos de bloqueio')}
        ${campo('Justificativa', '<textarea name="reason" rows="2"></textarea>', 'Obrigatória para bloquear e desbloquear. Desbloquear (sair de bloqueado/em débito) é só do administrador.')}`,
      aoSalvar: async (b) => { await api(`/api/crm/pessoas/clientes/${c.id}/situacao`, { method: 'PUT', body: b }); dsToast('Situação alterada'); recar(c, box); } });
    } else if (a === 'credito') {
      formDlg({ titulo: 'Análise de crédito', corpo: `${dt('analyzed_at', 'Data', new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10))}${campo('Resultado', `<select name="result">${opts(m.credit_results, '')}</select>`)}${txt('limit', 'Limite (R$)', '', 'inputmode="decimal"')}${dt('valid_until', 'Validade', '')}
        ${txt('source', 'Onde consultou', '', 'placeholder="o sistema não consulta birô: digite a fonte"')}${campo('Observação', '<textarea name="notes" rows="2"></textarea>')}`,
      aoSalvar: async (b) => { await api(`/api/crm/pessoas/clientes/${c.id}/credito`, { method: 'POST', body: b }); dsToast('Análise registrada'); recar(c, box); } });
    } else if (a === 'categorias') {
      const ids = new Set(p.categories.map((x) => x.id));
      formDlg({ titulo: 'Categorias do cliente', corpo: `<div class="ds-full">${aux('categoria_cliente').map((x) => `<label><input type="checkbox" name="cat_${x.id}" ${ids.has(x.id) ? 'checked' : ''} /> ${E(x.name)}</label>`).join('<br>') || '<p class="muted">Cadastre as categorias em Tabelas e regras.</p>'}</div>`,
        aoSalvar: async (b) => { await api(`/api/crm/pessoas/clientes/${c.id}/categorias`, { method: 'PUT', body: { ids: Object.keys(b).map((k) => Number(k.slice(4))) } }); recar(c, box); } });
    } else if (a === 'dados') {
      formDlg({ titulo: 'Dados complementares', largo: true, corpo: `${campo('Estrangeiro', simNao('foreigner', cur.foreigner))}${txt('passport', 'Passaporte', cur.passport)}${txt('rg', 'RG', cur.rg)}${txt('rg_issuer', 'Órgão emissor do RG', cur.rg_issuer)}
        ${dt('rg_issue_date', 'Emissão do RG', cur.rg_issue_date)}${dt('rg_valid_until', 'Validade do RG', cur.rg_valid_until)}${campo('Sexo', `<select name="gender">${opts(m.genders, cur.gender)}</select>`)}${campo('Estado civil', `<select name="marital_status">${opts(m.marital, cur.marital_status)}</select>`)}
        ${txt('nationality', 'Nacionalidade', cur.nationality)}${txt('state_registration', 'Inscrição estadual', cur.state_registration)}${txt('municipal_registration', 'Inscrição municipal', cur.municipal_registration)}${txt('signature_type', 'Tipo de assinatura (integração)', cur.signature_type)}
        ${campo('Área de atuação', auxSel('business_area_id', 'area_atuacao', cur.business_area_id))}${campo('Grupo econômico', auxSel('economic_group_id', 'grupo_economico', cur.economic_group_id))}${campo('Risco de inadimplência', `<select name="default_risk">${opts(m.risks, cur.default_risk)}</select>`)}
        ${campo('Em débito automático em caso de atraso', simNao('auto_debt', cur.auto_debt), 'Vazio = regra da empresa (ligado)')}${txt('debt_days', 'Dias de atraso tolerados', cur.debt_days, 'inputmode="numeric" placeholder="regra da empresa"')}
        ${campo('Motivo da mudança do débito automático / dias de atraso', '<input name="debt_reason" maxlength="500" />', 'Só o administrador (quem pode desbloquear cliente) muda esses dois campos, sempre com o motivo. Fica no registro de auditoria.')}`,
      aoSalvar: async (b) => { await api(`/api/crm/customers/${c.id}`, { method: 'PUT', body: b }); dsToast('Dados salvos'); recar(c, box); } });
    } else if (a === 'endereco') {
      formDlg({ titulo: 'Novo endereço', corpo: `${campo('Tipo', `<select name="kind">${opts(m.address_kinds, 'cobranca', '—')}</select>`)}${txt('cep', 'CEP', '', 'inputmode="numeric"')}${txt('street', 'Rua', '')}${txt('number', 'Número', '')}${txt('complement', 'Complemento', '')}${txt('district', 'Bairro', '')}${txt('city', 'Cidade', '')}${txt('state', 'UF', '', 'maxlength="2"')}${txt('country', 'País', '')}`,
        aoSalvar: async (b) => { await api('/api/crm/pessoas/enderecos', { method: 'POST', body: { ...b, customer_id: c.id } }); recar(c, box); } });
    } else if (a === 'contato') {
      formDlg({ titulo: 'Novo contato', corpo: `${txt('name', 'Nome', '')}${txt('role', 'Cargo / setor', '')}${txt('phone', 'Telefone', '', 'inputmode="tel"')}${txt('email', 'E-mail', '', 'inputmode="email"')}${campo('Forma de contato', auxSel('contact_form_id', 'forma_contato', null))}`,
        aoSalvar: async (b) => { await api('/api/crm/pessoas/contatos', { method: 'POST', body: { ...b, customer_id: c.id } }); recar(c, box); } });
    } else if (a === 'gcondutor') {
      try { const r = await api(`/api/crm/pessoas/clientes/${c.id}/gerar-condutor`, { method: 'POST', body: {} }); dsToast(r.cnh_faltando.length ? `Condutor criado. Complete a CNH: ${r.cnh_faltando.join(', ')}` : 'Condutor criado', r.cnh_faltando.length ? 'warn' : 'ok'); recar(c, box); } catch (err) { toastErr(err); }
    } else if (a === 'gfornecedor') {
      try { const r = await api(`/api/crm/pessoas/clientes/${c.id}/gerar-fornecedor`, { method: 'POST', body: {} }); dsToast(r.ja_existia ? 'Já existe fornecedor com este documento: nada foi criado' : 'Fornecedor criado (em análise)', r.ja_existia ? 'warn' : 'ok'); /* 195 (P-192d): aviso de atenção, não de sucesso */ } catch (err) { toastErr(err); }
    } else if (a === 'acordo') {
      const cat = await api('/api/lion/catalog').catch(() => ({}));
      const cats = cat.categories || []; const models = cat.models || [];
      formDlg({ titulo: '➕ Tarifa Acordo', corpo: `${txt('identifier', 'Identificador', '', 'placeholder="ACORDO-EMPRESA"')}${txt('description', 'Descrição', '')}
        ${campo('Tipo', `<select name="mode">${opts(m.agreement_modes || { diaria: 'Diária fixa', percentual: '% de desconto sobre a diária de balcão' }, 'percentual', '—')}</select>`)}${txt('discount_pct', '% de desconto', '', 'inputmode="decimal"')}${txt('daily', 'Diária fixa (R$)', '', 'inputmode="decimal"')}
        ${campo('Categoria', `<select name="category_id"><option value="">Todas</option>${cats.map((x) => `<option value="${x.id}">${E(x.name)}</option>`).join('')}</select>`)}${campo('Modelo', `<select name="model_id"><option value="">—</option>${models.map((x) => `<option value="${x.id}">${E(`${x.brand} ${x.model}`)}</option>`).join('')}</select>`, 'Modelo vale sobre a categoria')}
        ${dt('start_date', 'Início da vigência', '')}${dt('end_date', 'Fim (vazio = sem fim)', '')}${campo('Soma o desconto progressivo', simNao('stack_progressive', 0))}`,
      aoSalvar: async (b) => { await api('/api/rent/rac/acordos', { method: 'POST', body: { ...b, customer_id: c.id } }); dsToast('Tarifa Acordo salva'); recar(c, box); } });
    } else if (a === 'taxaadm') {
      const v = await dsPrompt({ titulo: 'Taxa administrativa do cliente', rotulo: '% no fechamento (vazio = a da empresa; 0 = não cobra)', tipo: 'text', obrigatorio: false, valor: p.fee?.admin_fee_pct ?? '' });
      if (v === null) return;
      try { await api(`/api/rent/rac/clientes/${c.id}/taxa-administrativa`, { method: 'PUT', body: { pct: v } }); recar(c, box); } catch (err) { toastErr(err); }
    } else if (a === 'balcao') balcao(c);
  }

  async function balcao(c) {
    let cat; try { cat = await api('/api/lion/catalog'); } catch (err) { return toastErr(err); }
    const models = cat.models || [];
    const km = cat.packages || { 300: { label: '300 km por dia' } };
    formDlg({ titulo: `🧾 Contrato de balcão — ${E(c.name)}`, largo: true, corpo: `<p class="ds-full ds-hint">Sem reserva prévia: cria o pedido, aprova e emite o contrato de uma vez (tudo ou nada). Exige criar, aprovar reservas e emitir contratos.</p>
      ${campo('Veículo (modelo)', `<select name="model_id" required>${models.map((x) => `<option value="${x.id}">${E(`${x.brand} ${x.model}`)}</option>`).join('')}</select>`)}
      ${campo('Retirada', '<input type="datetime-local" name="start" required />')}${campo('Devolução', '<input type="datetime-local" name="end" required />')}
      ${campo('Pacote de km', `<select name="km_package">${Object.entries(km).map(([k, l]) => `<option value="${E(k)}">${E(typeof l === 'string' ? l : l.label || k)}</option>`).join('')}</select>`)}
      ${campo('Proteção', `<select name="protection"><option value="">Sem proteção</option>${(cat.protections || []).map((x) => `<option value="${E(x.code)}">${E(x.name)}</option>`).join('')}</select>`)}${campo('2º condutor (nome)', '<input name="c2_name" />')}${campo('2º condutor (CPF)', '<input name="c2_doc" inputmode="numeric" />')}
      ${campo('Justificativa das pendências', '<textarea name="override_reason" rows="2"></textarea>', 'Se houver documento ainda não aprovado, escreva por que emite assim mesmo.')}`,
    salvar: 'Emitir contrato', aoSalvar: async (b) => {
      const ts = (s) => (typeof cuiabaTs === 'function' ? cuiabaTs(s) : Math.floor(new Date(`${s}:00-04:00`).getTime() / 1000));
      const parties = b.c2_name ? [{ role: 'condutor_2', name: b.c2_name, doc: b.c2_doc }] : [];
      const r = await api('/api/rent/rac/balcao', { method: 'POST', body: { customer_id: c.id, model_id: Number(b.model_id), start_at: ts(b.start), end_at: ts(b.end), km_package: b.km_package, protection: b.protection || null, override_reason: b.override_reason, parties } });
      dsToast(`Contrato ${r.contract.number} emitido (pedido ${r.reservation_code})`);
      // 192: abre o Comercial antes de mostrar o pedido (sem isso a ficha fechava e a pessoa ficava na tela inicial)
      if (window.openComDetail) { $('#crmDlg')?.close(); if (typeof openCom === 'function') await openCom({ pane: 'comList' }); openComDetail(r.reservation_id); }
    } });
  }

  // CRM › Clientes: tabelas auxiliares, condutores sem cadastro e regras da empresa
  function botaoTabelas() {
    const bar = $('#crmList .rep-filters'); if (!bar || $('#c169Tabelas')) return;
    bar.insertAdjacentHTML('beforeend', ' <button type="button" class="btn" id="c169Tabelas">🗂️ Tabelas e regras</button>');
    $('#c169Tabelas').onclick = tabelas;
  }
  async function tabelas() {
    let m, cfg, rc, cond;
    try { [m, cfg] = await Promise.all([pMeta(), api('/api/crm/pessoas/config')]); } catch (err) { return toastErr(err); }
    try { rc = await api('/api/rent/rac/config'); } catch { rc = null; }
    let condR = null; // 222 (P-221a): a resposta inteira, para o aviso de corte
    try { condR = await api('/api/crm/pessoas/condutores'); cond = condR.list; } catch { cond = []; }
    const all = (await api('/api/crm/pessoas/tabelas?all=1').catch(() => ({ list: [] }))).list;
    const d = formDlg({ titulo: '🗂️ Tabelas e regras (cadastro de pessoas e locação)', largo: true, corpo: `
      ${Object.entries(m.aux_kinds).map(([k, l]) => `<div class="c169-aux"><h4 class="ds-section-title">${E(l)}</h4><ul class="com-hist">${all.filter((x) => x.kind === k).map((x) => `<li>${x.active ? E(x.name) : `<s>${E(x.name)}</s>`} <button type="button" class="link" data-c169-auxtg="${x.id}" data-on="${x.active ? 0 : 1}">${x.active ? 'desativar' : 'reativar'}</button></li>`).join('') || '<li class="muted">vazio</li>'}</ul>
        <button type="button" class="btn small" data-c169-auxnew="${k}">➕ Incluir</button></div>`).join('')}
      <div class="ds-full"><h4 class="ds-section-title">Condutores (ligados a clientes e sem cadastro de cliente)</h4>
        ${cond.length > 80 || condR?.cortada ? `<p class="ds-hint aviso-teto"><span class="ds-badge warn">Lista cortada</span> Mostrando os primeiros <b>80</b>${condR?.total != null ? ` de <b>${Number(condR.total).toLocaleString('pt-BR')}</b>` : ''} condutores, em ordem alfabética. Para achar um condutor, use CRM › Clientes › 🪪 Anexos dos condutores, que tem procura.</p>` : ''}
        <ul class="com-hist">${cond.slice(0, 80).map((x) => `<li>${E(x.name)} · ${E(x.cpf || x.passport || '')} · ${x.origem === 'avulso' ? (x.customer_id ? 'virou cliente' : `sem cadastro de cliente <button type="button" class="link" data-c169-gcli="${x.id}">gerar cliente</button>`) : `condutor de ${E(x.customer_name)}`}</li>`).join('') || '<li class="muted">Nenhum.</li>'}</ul>
        <button type="button" class="btn small" data-c169-novocond>➕ Condutor sem cadastro de cliente</button></div>
      <div class="ds-full"><h4 class="ds-section-title">Regras da empresa (decididas pelo dono em 21/12/2026)</h4>
        <p>Cliente bloqueado/inadimplente: <b>${E(m.block_modes[cfg.modo])}</b> · em débito automático: <b>${cfg.debito_auto ? `ligado, após ${cfg.debito_dias} dia(s) de atraso` : 'desligado'}</b> <button type="button" class="btn small admin-only" data-c169-cfg>Alterar (administrador)</button></p>
        ${rc ? `<p>Taxa administrativa no fechamento: <b>${String(rc.taxa_admin_pct).replace('.', ',')}%</b> <button type="button" class="btn small" data-c169-fee>Alterar</button></p>
        <p>Alçada de desconto: base <b>${rc.desconto_base_pct}%</b>; sua alçada: <b>${rc.meu_desconto_max == null ? 'sem limite (administrador)' : `${rc.meu_desconto_max}%`}</b></p>
        <ul class="com-hist">${rc.descontos.map((x) => `<li>${E(x.profile_name === '*' ? 'Quem não tem perfil' : x.profile_name)}: até ${String(x.max_pct).replace('.', ',')}%</li>`).join('') || '<li class="muted">Nenhum grupo com alçada própria: todos com a base.</li>'}</ul>
        <button type="button" class="btn small admin-only" data-c169-alcada>Alçada de um grupo (administrador)</button>` : ''}</div>` });
    const reabrir = () => { d.close(); d.remove(); tabelas(); };
    d.addEventListener('click', async (e) => {
      const t = e.target;
      try {
        if (t.dataset.c169Auxnew) { const n = await dsPrompt({ titulo: m.aux_kinds[t.dataset.c169Auxnew], rotulo: 'Nome', tipo: 'text' }); if (n) { await api('/api/crm/pessoas/tabelas', { method: 'POST', body: { kind: t.dataset.c169Auxnew, name: n } }); reabrir(); } }
        if (t.dataset.c169Auxtg) { await api(`/api/crm/pessoas/tabelas/${t.dataset.c169Auxtg}`, { method: 'PUT', body: { active: t.dataset.on } }); reabrir(); }
        if (t.dataset.c169Gcli) { const r = await api(`/api/crm/pessoas/condutores/${t.dataset.c169Gcli}/gerar-cliente`, { method: 'POST', body: { origem: 'avulso' } }); dsToast(`Cliente #${r.customer_id} criado`); reabrir(); }
        if (t.closest('[data-c169-novocond]')) {
          formDlg({ titulo: '➕ Condutor', largo: true, corpo: `${txt('name', 'Nome completo', '')}${campo('Estrangeiro', simNao('foreigner', 0))}${txt('cpf', 'CPF', '', 'inputmode="numeric"')}${txt('passport', 'Passaporte', '')}${txt('rg', 'RG', '')}${txt('rg_issuer', 'Órgão emissor do RG', '')}
            ${dt('birth_date', 'Nascimento', '')}${txt('phone', 'Telefone', '', 'inputmode="tel"')}${txt('email', 'E-mail', '', 'inputmode="email"')}${campo('Motorista interno', simNao('internal_driver', 0))}
            ${dsFormSecao('Documentação do condutor (dados na CNH)')}${txt('mother_name', 'Nome da mãe', '')}${txt('father_name', 'Nome do pai', '')}${txt('doc_city', 'Município', '')}${txt('doc_state', 'UF', '', 'maxlength="2"')}
            ${txt('cnh_number', 'Nº da CNH', '', 'inputmode="numeric"')}${txt('cnh_register_number', 'Nº do registro', '', 'inputmode="numeric"')}${txt('cnh_security_number', 'Nº de segurança', '', 'inputmode="numeric"')}${txt('cnh_issuer_state', 'Órgão emissor (UF)', '', 'maxlength="2"')}
            ${txt('cnh_category', 'Categoria', '')}${dt('cnh_first_license', 'Primeira habilitação', '')}${dt('cnh_issue_date', 'Emissão', '')}${dt('cnh_expires', 'Validade', '')}${campo('Observação na CNH', '<textarea name="cnh_notes" rows="2"></textarea>')}`,
          aoSalvar: async (b) => { await api('/api/crm/pessoas/condutores', { method: 'POST', body: b }); dsToast('Condutor salvo'); reabrir(); } });
        }
        if (t.closest('[data-c169-cfg]')) {
          formDlg({ titulo: 'Regras do cliente inadimplente', corpo: `${campo('Cliente bloqueado / em débito', `<select name="modo">${opts(m.block_modes, cfg.modo, '—')}</select>`)}${campo('Em débito automático', simNao('debito_auto', cfg.debito_auto ? 1 : 0))}${txt('debito_dias', 'Dias de atraso tolerados', cfg.debito_dias, 'inputmode="numeric"')}`,
            aoSalvar: async (b) => { await api('/api/crm/pessoas/config', { method: 'PUT', body: b }); reabrir(); } });
        }
        if (t.closest('[data-c169-fee]')) { const v = await dsPrompt({ titulo: 'Taxa administrativa da empresa', rotulo: '% no fechamento (vazio = padrão de 20%)', tipo: 'text', obrigatorio: false, valor: rc.taxa_admin_pct }); if (v !== null) { await api('/api/rent/rac/config/taxa-administrativa', { method: 'PUT', body: { pct: v } }); reabrir(); } }
        if (t.closest('[data-c169-alcada]')) {
          formDlg({ titulo: 'Alçada de desconto do grupo', corpo: `${campo('Grupo (perfil de permissões)', `<select name="profile_name"><option value="*">Quem não tem perfil</option>${rc.perfis.map((x) => `<option>${E(x)}</option>`).join('')}</select>`)}${txt('max_pct', 'Desconto máximo (%) — vazio volta à base', '', 'inputmode="decimal"')}`,
            aoSalvar: async (b) => { await api('/api/rent/rac/config/desconto-maximo', { method: 'PUT', body: b }); reabrir(); } });
        }
      } catch (err) { toastErr(err); }
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', botaoTabelas); else botaoTabelas();

  // ===================================================================== pedido de reserva: pessoas e papéis
  const chainResv = window.rentResvBox;
  window.rentResvBox = async (d, reload) => {
    try { await chainResv?.(d, reload); } catch { /* segue */ }
    partesBox(d);
  };
  async function partesBox(d) {
    const anchor = $('#cdRent') || $('#cdLocal') || $('#cdContract'); if (!anchor) return;
    let r; try { r = await api(`/api/rent/rac/reservas/${d.id}/partes`); } catch { return; }
    let box = $('#c169Partes');
    if (!box) { box = document.createElement('div'); box.id = 'c169Partes'; box.className = 'com-card c169-box'; anchor.insertAdjacentElement('afterend', box); }
    box.innerHTML = `<b>👥 Pessoas e papéis</b> <small class="muted">avalista, fiador, responsável financeiro, condutores — entram no texto do contrato</small>
      ${r.list.length ? `<ul class="com-hist">${r.list.map((p) => `<li>${E(p.role_label)}: <b>${E(p.name)}</b>${p.doc ? ` · ${E(p.doc)}` : ''} <button type="button" class="link" data-c169-poff="${p.id}">tirar</button></li>`).join('')}</ul>` : '<p class="muted">Nenhuma pessoa além do cliente.</p>'}
      <button type="button" class="btn small" data-c169-padd>➕ Pessoa</button>`;
    box.onclick = async (e) => {
      const off = e.target.dataset.c169Poff;
      try {
        if (off) { await api(`/api/rent/rac/reservas/${d.id}/partes/${off}`, { method: 'PUT', body: { active: 0 } }); return partesBox(d); }
        if (e.target.closest('[data-c169-padd]')) {
          formDlg({ titulo: '➕ Pessoa no contrato', corpo: `${campo('Papel', `<select name="role">${opts(r.roles, '', '—')}</select>`)}${txt('customer_id', 'Cliente cadastrado (nº no CRM, opcional)', '', 'inputmode="numeric"')}
            ${txt('name', 'Nome', '')}${txt('doc', 'CPF/CNPJ', '', 'inputmode="numeric"')}${txt('phone', 'Telefone', '', 'inputmode="tel"')}${txt('email', 'E-mail', '', 'inputmode="email"')}${txt('nationality', 'Nacionalidade', '')}`,
          aoSalvar: async (b) => { await api(`/api/rent/rac/reservas/${d.id}/partes`, { method: 'POST', body: b }); partesBox(d); } });
        }
      } catch (err) { toastErr(err); }
    };
  }
})();
