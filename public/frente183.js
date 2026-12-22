// Frente 183 — decisões do dono de 22/12/2026 (seção 10 de docs/DECISOES-2026-12-21.md).
// • 🗺️ Filtro "Regional" (padrão: todas) em Faturamento, Financeiro, Frota (lista e rentabilidade), pedidos de reserva e
//   Painel do gestor. O seletor entra ao lado dos filtros de cada tela e acrescenta ?regional=<id> só nas consultas
//   dessas telas (API: src/regional-183.js). Reservas (mapa/kanban/lista) e Diretoria usam o seletor nas próprias telas
//   (public/frente174.js e public/diretoria.js), com as opções daqui (window.regional183).
// • 📅 Tarifa por calendário: aba em 🦁 Comercial › 💡 Precificação, só para quem tem a permissão (administrador).
//   API /api/tarifa-calendario (src/tarifa-calendario-183.js).
// Usa os utilitários globais de app.js e ds.js ($, $$, api, esc, dsToast, dsConfirm, dsBusy, dsBadge, dsLoading, dsError, dsEmpty).
(() => {
  const E = (s) => esc(s ?? '');
  const fail = (err) => dsToast(err.message || String(err), 'danger');
  const brl = (c) => (Number(c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const brDate = (iso) => (iso ? String(iso).split('-').reverse().join('/') : '—');
  const pctTxt = (v) => `${String(v).replace('.', ',')}%`;

  // =================================================================== 🗺️ FILTRO POR REGIONAL
  let regionais = [];
  const escolha = {}; // área → id da regional ('' = todas)
  // Telas cujo carregamento passa pela função global api(): onde pôr o seletor, quais consultas filtrar e como recarregar.
  const AREAS = [
    { chave: 'frota', depois: '#frStatus', rotas: ['/api/frota/veiculos', '/api/frota/resumo'], recarregar: () => window.loadFrotaList?.() },
    { chave: 'rentabilidade', depois: '#frRentPer', rotas: ['/api/frota/rentabilidade'], recarregar: () => window.loadRent?.() },
    { chave: 'financeiro', depois: '#finStatus', rotas: ['/api/financeiro/lancamentos', '/api/financeiro/resumo'], recarregar: () => window.loadFin?.() },
    { chave: 'faturamento', depois: '#ftStatus', rotas: ['/api/faturamento/faturas', '/api/faturamento/resumo'], recarregar: () => $('#ftStatus')?.dispatchEvent(new Event('change', { bubbles: true })) },
    { chave: 'pedidos', depois: '#clStatus', rotas: ['/api/lion/reservations'], recarregar: () => window.loadComList?.() },
    { chave: 'painel', depois: '#dashPeriod', rotas: ['/api/lion/dashboard'], recarregar: () => window.loadDash?.() },
  ];
  const opcoes = (atual) => `<option value="">Todas as regionais</option>${regionais.map((r) => `<option value="${r.id}"${String(atual) === String(r.id) ? ' selected' : ''}>${E(r.nome)}</option>`).join('')}`;
  const visivel = (el) => !!el && el.getClientRects().length > 0;

  // Para as telas que montam o próprio filtro (Reservas 174 e Diretoria).
  window.regional183 = {
    lista: () => regionais,
    opcoes,
    nome: (id) => regionais.find((r) => String(r.id) === String(id))?.nome || null,
    /** Regional escolhida numa área destas telas ('' = todas). */
    atual: (chave) => escolha[chave] || '',
  };

  function porSeletores() {
    for (const a of AREAS) {
      const ref = $(a.depois);
      if (!ref || $(`#reg183-${a.chave}`)) continue;
      const ancora = ref.closest('label') || ref;
      ancora.insertAdjacentHTML('afterend', `<label class="ds-filter f183-reg" title="Mostra só o que é das unidades da regional. Registro sem unidade fica de fora enquanto o filtro está ligado.">Regional <select id="reg183-${a.chave}" aria-label="Filtrar por regional">${opcoes(escolha[a.chave])}</select></label>`);
      $(`#reg183-${a.chave}`).addEventListener('change', (e) => { escolha[a.chave] = e.target.value; a.recarregar(); });
    }
  }

  // api() de app.js é uma função global: as consultas das telas acima ganham ?regional= quando a tela está aberta com uma regional escolhida.
  const apiOriginal = window.api;
  window.api = function api183(url, opts = {}) {
    try {
      const metodo = String(opts?.method || 'GET').toUpperCase();
      if (metodo === 'GET' && typeof url === 'string') {
        const caminho = url.split('?')[0];
        const a = AREAS.find((x) => x.rotas.includes(caminho));
        if (a && escolha[a.chave] && visivel($(`#reg183-${a.chave}`)) && !/[?&]regional=/.test(url)) url += `${url.includes('?') ? '&' : '?'}regional=${encodeURIComponent(escolha[a.chave])}`;
      }
    } catch { /* segue sem o filtro */ }
    return apiOriginal(url, opts);
  };

  async function carregarRegionais() {
    try { regionais = (await apiOriginal('/api/regional-183/opcoes')).list || []; } catch { regionais = []; }
    if (regionais.length) porSeletores(); // sem regional cadastrada (ou nenhuma das suas unidades numa regional), nenhum seletor aparece
    if (regionais.length) document.dispatchEvent(new Event('regional183:pronto')); // 193: painel principal, BI e relatórios montam o próprio seletor
  }

  // =================================================================== 📅 TARIFA POR CALENDÁRIO (aba da Precificação)
  let podeTarifa = false;
  let regra = null;
  const DIAS_CURTOS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
  /** "Fim de semana +15% em 2 diária(s); Natal +50% em 1 diária(s)" — usado pela cotação do painel (public/app.js). */
  window.calendarioRotulo183 = (c) => {
    const m = new Map();
    for (const d of c?.dias || []) { if (!d.pctBp) continue; const k = `${d.nome || 'Data'}|${d.pctBp}`; m.set(k, (m.get(k) || 0) + 1); }
    return [...m].map(([k, n]) => { const [nome, bp] = k.split('|'); return `${nome} +${pctTxt(Number(bp) / 100)} em ${n} diária${n > 1 ? 's' : ''}`; }).join('; ') || 'ajuste';
  };

  /**
   * 193 (P-183h): linhas da cotação do painel, uma por faixa do acréscimo ("Fim de semana +15% · 2 diárias (26/12, 27/12)"),
   * com os centavos que a cotação já calculou. A soma das linhas é o acréscimo de calendário da cotação.
   */
  window.calendarioLinhas193 = (c) => {
    const m = new Map();
    for (const d of c?.dias || []) {
      if (!d.pctBp) continue;
      const k = `${d.nome || 'Data'}|${d.pctBp}`;
      const f = m.get(k) || { nome: d.nome || 'Data', bp: d.pctBp, n: 0, cents: 0, datas: [] };
      f.n += 1; f.cents += d.cents || 0; if (d.data) f.datas.push(`${d.data.slice(8, 10)}/${d.data.slice(5, 7)}`);
      m.set(k, f);
    }
    const faixas = [...m.values()];
    if (!faixas.length || faixas.reduce((s, f) => s + f.cents, 0) !== c.cents) return `<tr><td>Acréscimo de calendário <small class="muted">(${esc(window.calendarioRotulo183(c))})</small></td><td class="num">${brl(c.cents)}</td></tr>`;
    return faixas.map((f) => `<tr class="f183-acr"><td>Acréscimo de calendário <small class="muted">${esc(f.nome)} +${pctTxt(f.bp / 100)} · ${f.n} diária${f.n > 1 ? 's' : ''}${f.datas.length ? ` (${esc(f.datas.length > 6 ? `${f.datas[0]} a ${f.datas[f.datas.length - 1]}` : f.datas.join(', '))})` : ''}</small></td><td class="num">${brl(f.cents)}</td></tr>`).join('');
  };

  function porAba() {
    const tabs = $('#pxTabs');
    if (!podeTarifa || !tabs || tabs.querySelector('[data-t183]')) return;
    tabs.insertAdjacentHTML('beforeend', '<button type="button" data-t183>📅 Tarifa por calendário</button>');
    tabs.querySelector('[data-t183]').addEventListener('click', (e) => {
      e.stopPropagation(); // a Precificação não conhece esta aba
      tabs.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === e.currentTarget));
      abrirTarifa();
    });
  }
  const quando = (x) => {
    if (x.modo === 'movel') return `Móvel (pela Páscoa)${x.proximas?.length ? `<br><small class="muted">${x.proximas.map((p) => `${brDate(p.de)} a ${brDate(p.ate)}`).join(' · ')}</small>` : ''}`;
    const um = x.data_inicio === x.data_fim;
    if (x.repetir) return `${brDate(x.data_inicio).slice(0, 5)}${um ? '' : ` a ${brDate(x.data_fim).slice(0, 5)}`} <small class="muted">(todo ano)</small>`;
    return `${brDate(x.data_inicio)}${um ? '' : ` a ${brDate(x.data_fim)}`}`;
  };

  async function abrirTarifa() {
    const box = $('#pxBody');
    if (!box) return;
    dsLoading(box, 4);
    try { regra = await api('/api/tarifa-calendario'); } catch (err) { return dsError(box, err, abrirTarifa); }
    desenharTarifa();
  }

  function desenharTarifa() {
    const box = $('#pxBody'); const r = regra;
    if (!box || !r) return;
    const hoje = new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
    const mais = (n) => new Date(Date.parse(`${hoje}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
    box.innerHTML = `<div class="f183">
      <div class="ds-alert ${r.ativo ? 'ok' : 'warn'}" role="status"><div><strong>${r.ativo ? 'Ligada — as cotações novas já recebem o acréscimo' : 'Desligada — os preços não mudam até ligar'}</strong>
        ${r.ativo ? 'Cada diária que cai em fim de semana, feriado ou data comemorativa recebe o MAIOR percentual do dia (um não soma sobre o outro). Aparece na cotação como "Acréscimo de calendário".'
    : 'Os percentuais e as datas abaixo ficam guardados, mas nenhuma cotação é alterada. Use a prévia para conferir e ligue quando estiver certo.'}
        Não vale para Tarifa Acordo, contrato master, tarifa semanal/mensal, nem para reservas aprovadas e propostas já emitidas.</div></div>
      ${r.padrao_dono ? '<p class="ds-hint">Valores do padrão informado pelo dono em 22/12/2026 (ninguém alterou ainda). Tudo pode ser editado aqui.</p>' : ''}
      ${r.aviso_temporadas ? `<div class="ds-alert warn"><div>${E(r.aviso_temporadas)}</div></div>` : ''}
      <section class="ds-card f183-sec"><div class="ds-card-head"><strong>Regra da empresa</strong>
          <button type="button" class="btn ${r.ativo ? '' : 'primary'}" data-t183-liga>${r.ativo ? 'Desligar' : 'Ligar a regra'}</button></div>
        <form id="t183Cfg" class="ds-form" novalidate>
          <label class="ds-field"><span>Acréscimo do fim de semana (%)</span><input name="fds_pct" inputmode="decimal" value="${E(String(r.fds_pct).replace('.', ','))}" maxlength="7"></label>
          <fieldset class="ds-field ds-full f183-dias"><legend>Dias que contam como fim de semana</legend>
            ${r.dias_nomes.map((n, i) => `<label class="f183-check"><input type="checkbox" name="dia" value="${i}"${r.dias_semana.includes(i) ? ' checked' : ''}> ${E(n)}</label>`).join('')}</fieldset>
          <div class="ds-full"><button class="btn primary">Salvar percentual e dias</button></div>
        </form></section>
      <section class="ds-card f183-sec"><div class="ds-card-head"><strong>Feriados e datas comemorativas (${r.datas.length})</strong>
          <button type="button" class="btn primary" data-t183-nova>➕ Nova data</button></div>
        <div id="t183Datas"></div></section>
      <section class="ds-card f183-sec"><div class="ds-card-head"><strong>Prévia</strong></div>
        <p class="ds-hint">Informe a retirada e a devolução para ver quanto cada diária recebe. Com o valor da diária, mostra também em reais (mesma conta da cotação).</p>
        <form id="t183Prev" class="ds-form" novalidate>
          <label class="ds-field"><span>Retirada</span><input type="date" name="retirada" value="${mais(1)}" required></label>
          <label class="ds-field"><span>Devolução</span><input type="date" name="devolucao" value="${mais(6)}" required></label>
          <label class="ds-field"><span>Diária (R$) — opcional</span><input name="diaria" inputmode="decimal" placeholder="Ex.: 150,00" maxlength="10"></label>
          <div class="ds-full"><button class="btn">Ver a prévia</button></div>
        </form><div id="t183PrevOut"></div></section></div>`;
    const lista = $('#t183Datas');
    if (!r.datas.length) dsEmpty(lista, { icone: '📅', titulo: 'Nenhuma data cadastrada', texto: 'Só o fim de semana (se tiver percentual) gera acréscimo.' });
    else {
      lista.innerHTML = `<div class="ds-table-wrap"><table class="ds-table"><thead><tr><th>Nome</th><th>Tipo</th><th>Quando</th><th class="ds-num">Acréscimo</th><th>Situação</th><th><span class="ds-sr">Ações</span></th></tr></thead><tbody>
        ${r.datas.map((x) => `<tr${x.ativo ? '' : ' class="f183-inativa"'}><td><b>${E(x.nome)}</b></td><td>${E(x.tipo_label)}</td><td>${quando(x)}</td><td class="ds-num">${pctTxt(x.pct)}</td>
          <td>${x.ativo ? dsBadge('ativa', 'ok') : dsBadge('inativa', 'muted')}</td>
          <td class="ds-actions"><button type="button" class="btn small" data-t183-ed="${x.id}">✏️ Editar</button> <button type="button" class="btn small" data-t183-at="${x.id}">${x.ativo ? 'Desativar' : 'Reativar'}</button> <button type="button" class="btn small" data-t183-del="${x.id}" aria-label="Excluir ${E(x.nome)}">🗑️</button></td></tr>`).join('')}
        </tbody></table></div>`;
    }
    $('#t183Cfg').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try { regra = await dsBusy(e.target.querySelector('button'), api('/api/tarifa-calendario/config', { method: 'PUT', body: { fds_pct: fd.get('fds_pct'), dias_semana: fd.getAll('dia').map(Number) } })); dsToast('Regra salva'); desenharTarifa(); } catch (err) { fail(err); }
    };
    $('#t183Prev').onsubmit = (e) => { e.preventDefault(); verPrevia(new FormData(e.target)); };
    box.querySelector('[data-t183-liga]').onclick = async () => {
      const ligar = !r.ativo;
      if (!(await dsConfirm({ titulo: ligar ? 'Ligar a tarifa por calendário?' : 'Desligar a tarifa por calendário?',
        texto: ligar ? 'As cotações novas (site, Lion e painel) passam a ter o acréscimo nas diárias de fim de semana, feriado e data comemorativa. Reservas aprovadas e propostas já emitidas não mudam.'
          : 'As cotações novas voltam ao preço de tabela. Reservas aprovadas e propostas já emitidas não mudam.', confirmar: ligar ? 'Ligar' : 'Desligar' }))) return;
      try { regra = await api('/api/tarifa-calendario/config', { method: 'PUT', body: { ativo: ligar } }); dsToast(ligar ? 'Regra ligada' : 'Regra desligada'); desenharTarifa(); } catch (err) { fail(err); }
    };
    box.querySelector('[data-t183-nova]').onclick = () => formData(null);
    lista.onclick = async (e) => {
      const ed = e.target.closest('[data-t183-ed]'); const at = e.target.closest('[data-t183-at]'); const del = e.target.closest('[data-t183-del]');
      const acha = (id) => r.datas.find((x) => x.id === Number(id));
      if (ed) return formData(acha(ed.dataset.t183Ed));
      try {
        if (at) { const x = acha(at.dataset.t183At); regra = await api(`/api/tarifa-calendario/datas/${x.id}`, { method: 'PUT', body: { ativo: !x.ativo } }); dsToast(x.ativo ? 'Data desativada' : 'Data reativada'); desenharTarifa(); }
        if (del) {
          const x = acha(del.dataset.t183Del);
          if (!(await dsConfirm({ titulo: 'Excluir a data?', texto: `"${x.nome}" sai da lista e deixa de gerar acréscimo nas cotações novas. A exclusão fica na auditoria.`, confirmar: 'Excluir', perigo: true }))) return;
          regra = await api(`/api/tarifa-calendario/datas/${x.id}`, { method: 'DELETE' }); dsToast('Data excluída'); desenharTarifa();
        }
      } catch (err) { fail(err); }
    };
  }

  async function verPrevia(fd) {
    const out = $('#t183PrevOut');
    dsLoading(out, 3);
    let p;
    try { p = await api(`/api/tarifa-calendario/previa?${new URLSearchParams({ retirada: fd.get('retirada') || '', devolucao: fd.get('devolucao') || '', diaria: String(fd.get('diaria') || '').replace(/[R$\s.]/g, '') })}`); } catch (err) { return dsError(out, err); }
    const temValor = p.diaria_cents != null;
    out.innerHTML = `${p.aviso ? `<div class="ds-alert warn"><div>${E(p.aviso)}</div></div>` : ''}
      <div class="ds-table-wrap"><table class="ds-table"><thead><tr><th>Diária</th><th>Data</th><th>Dia</th><th class="ds-num">Acréscimo</th><th>Motivo</th>${temValor ? '<th class="ds-num">Em reais</th>' : ''}</tr></thead><tbody>
      ${p.diarias.map((d) => `<tr><td>${d.dia}ª</td><td>${brDate(d.data)}</td><td>${E(d.dia_semana)}</td><td class="ds-num">${d.pct ? `+${pctTxt(d.pct)}` : '—'}</td><td>${E(d.motivo || 'sem acréscimo')}</td>${temValor ? `<td class="ds-num">${d.acrescimo_cents ? brl(d.acrescimo_cents) : '—'}</td>` : ''}</tr>`).join('')}
      </tbody></table></div>
      ${temValor ? `<p><b>Locação de tabela:</b> ${brl(p.locacao_cents)} (${p.dias} diária${p.dias > 1 ? 's' : ''} × ${brl(p.diaria_cents)}) · <b>Acréscimo de calendário:</b> ${brl(p.acrescimo_cents)} · <b>Locação com acréscimo:</b> ${brl(p.locacao_cents + p.acrescimo_cents)}</p>
        <p class="ds-hint">Quilometragem, desconto progressivo, proteção e adicionais entram depois, na cotação.</p>` : ''}`;
  }

  function formData(x) {
    const d = document.createElement('dialog');
    d.className = 'dlg ds-dlg f183-dlg';
    const movel = x?.modo === 'movel';
    d.innerHTML = `<form novalidate><header class="dlg-head"><strong style="flex:1">${x ? `✏️ ${E(x.nome)}` : '➕ Nova data'}</strong><button type="button" class="icon" data-x aria-label="Fechar">✕</button></header>
      <div class="ds-dlg-body"><div class="ds-form">
        <label class="ds-field ds-full"><span>Nome <span class="ds-req">*</span></span><input name="nome" maxlength="80" value="${E(x?.nome || '')}" required></label>
        <label class="ds-field"><span>Tipo</span><select name="tipo">${Object.entries(regra.tipos).map(([k, v]) => `<option value="${k}"${x?.tipo === k ? ' selected' : ''}>${E(v)}</option>`).join('')}</select></label>
        <label class="ds-field"><span>Acréscimo (%) <span class="ds-req">*</span></span><input name="pct" inputmode="decimal" maxlength="7" value="${x ? E(String(x.pct).replace('.', ',')) : ''}" required></label>
        <label class="ds-field ds-full"><span>Quando</span><select name="modo">${Object.entries(regra.modos).map(([k, v]) => `<option value="${k}"${(x?.modo || 'fixa') === k ? ' selected' : ''}>${E(v)}</option>`).join('')}</select></label>
        <label class="ds-field" data-fixa><span>Data (ou início)</span><input type="date" name="data_inicio" value="${E(x?.data_inicio || '')}"></label>
        <label class="ds-field" data-fixa><span>Fim do intervalo (opcional)</span><input type="date" name="data_fim" value="${E(x?.data_fim && x.data_fim !== x.data_inicio ? x.data_fim : '')}"></label>
        <label class="f183-check ds-full" data-fixa><input type="checkbox" name="repetir"${x?.repetir ? ' checked' : ''}> Repetir todo ano (vale o dia e o mês)</label>
        <label class="ds-field ds-full" data-movel><span>Atalho</span><select name="atalho"><option value="">Escolher os dias à mão</option><option value="-50,-46">Carnaval (sábado à quarta-feira de cinzas)</option><option value="-3,0">Semana Santa (quinta-feira ao domingo de Páscoa)</option><option value="-2,-2">Sexta-feira Santa</option><option value="60,60">Corpus Christi</option></select></label>
        <label class="ds-field" data-movel><span>Começa (dias em relação à Páscoa)</span><input type="number" name="movel_de" min="-120" max="120" value="${movel ? x.movel_de : ''}"></label>
        <label class="ds-field" data-movel><span>Termina (dias em relação à Páscoa)</span><input type="number" name="movel_ate" min="-120" max="120" value="${movel ? x.movel_ate : ''}"></label>
        <p class="ds-hint ds-full" data-movel>Número negativo = antes da Páscoa; 0 = domingo de Páscoa (este ano: ${brDate(regra.pascoa_ano)}). A data de cada ano é calculada sozinha.</p>
      </div><div class="error" data-err role="alert"></div></div>
      <footer class="ds-dlg-foot"><button type="button" class="btn" data-x>Fechar</button><button class="btn primary">Salvar</button></footer></form>`;
    document.body.appendChild(d);
    const f = d.querySelector('form');
    const fim = () => { d.close(); d.remove(); };
    const troca = () => { const m = f.modo.value === 'movel'; d.querySelectorAll('[data-fixa]').forEach((el) => el.classList.toggle('hidden', m)); d.querySelectorAll('[data-movel]').forEach((el) => el.classList.toggle('hidden', !m)); };
    f.modo.onchange = troca; troca();
    f.atalho.onchange = () => { if (!f.atalho.value) return; const [a, b] = f.atalho.value.split(','); f.movel_de.value = a; f.movel_ate.value = b; };
    d.querySelectorAll('[data-x]').forEach((b) => { b.onclick = fim; });
    d.addEventListener('cancel', (e) => { e.preventDefault(); fim(); });
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(f);
      const m = fd.get('modo') === 'movel';
      const body = { nome: fd.get('nome'), tipo: fd.get('tipo'), pct: fd.get('pct'), modo: fd.get('modo'),
        ...(m ? { movel_de: Number(fd.get('movel_de')), movel_ate: Number(fd.get('movel_ate')) } : { data_inicio: fd.get('data_inicio'), data_fim: fd.get('data_fim') || fd.get('data_inicio'), repetir: fd.get('repetir') === 'on' }) };
      try {
        regra = await dsBusy(f.querySelector('footer .btn.primary'), api(x ? `/api/tarifa-calendario/datas/${x.id}` : '/api/tarifa-calendario/datas', { method: x ? 'PUT' : 'POST', body }));
        dsToast(x ? 'Data alterada' : 'Data cadastrada'); fim(); desenharTarifa();
      } catch (err) { f.querySelector('[data-err]').textContent = err.message; }
    });
    d.showModal();
  }

  // =================================================================== início
  async function iniciar() {
    if (!temMe()) return;
    carregarRegionais();
    try { podeTarifa = !!(await apiOriginal('/api/tarifa-calendario/posso')).pode; } catch { podeTarifa = false; }
    const alvo = $('#comPricing');
    if (alvo && podeTarifa) { new MutationObserver(porAba).observe(alvo, { childList: true }); porAba(); }
  }
  const temMe = () => { try { return !!state.me; } catch { return false; } }; // state é const de app.js (não fica em window)
  let tentativas = 0;
  const espera = setInterval(() => { tentativas += 1; if (temMe()) { clearInterval(espera); iniciar(); } else if (tentativas > 240) clearInterval(espera); }, 500);
})();
