// ===================== LION FLOW: editor simples do robô =====================
// Lista de blocos em níveis, formulário do bloco e conversa de teste. Usa a mesma API e as mesmas regras do
// motor (src/flow/*). Salvar grava só o rascunho: o robô passa a usar o fluxo quando você publica.
// Depende de $, $$, api, esc, toast e state do app.js, que carrega antes deste arquivo.

const FX = { meta: null, data: null, flow: null, savedJson: '', sel: null, issues: [], general: [], saving: false, sim: null, simLog: [], checkT: null, backupT: null };
const FX_ICON = { menu: '☰', question: '❓', message: '💬', queue: '📥', lion: '🦁', condition: '🔀' };
const FX_LEAF = ['queue', 'lion']; // setor e Lion: aparecem como destino dentro da linha que leva até eles

const fxClone = (o) => JSON.parse(JSON.stringify(o));
const fxDirty = () => !!FX.flow && JSON.stringify(FX.flow) !== FX.savedJson;
const fxMobile = () => matchMedia('(max-width: 899px)').matches;
const fxBackupKey = () => `zd-flow-backup-${state.me?.id || 0}`;
const fxCut = (s, n) => { const x = String(s ?? '').replace(/[*_~]/g, '').replace(/\s+/g, ' ').trim(); return x.length > n ? `${x.slice(0, n - 1)}…` : x; };
const fxFmt = (s) => esc(s).replace(/\*([^*\n]+)\*/g, '<b>$1</b>').replace(/\n/g, '<br>');
const fxStamp = (ms) => new Date(ms).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const fxDept = (id) => (FX.data?.departments || []).find((d) => d.id === Number(id)) || null;
const fxTypeName = (t) => FX.meta?.types?.[t] || t;
const fxIssues = (id) => FX.issues.filter((i) => i.node === id);

/** Nome que aparece na lista: o nome que você deu ou o próprio texto do bloco. */
function fxName(id) {
  const n = FX.flow.nodes[id];
  if (!n) return '(bloco apagado)';
  if (n.title?.trim()) return n.title.trim();
  if (n.type === 'queue' || n.type === 'lion') {
    if (!n.department_id) return n.type === 'lion' ? 'Lion (cotação)' : 'Fila geral';
    const d = fxDept(n.department_id);
    return d ? `${n.type === 'lion' ? 'Lion' : 'Setor'}: ${d.name}` : '(setor apagado)';
  }
  if (n.type === 'condition') return n.check === 'almoco' ? 'Horário de almoço?' : 'Horário de atendimento?';
  return fxCut(n.text, 46) || fxTypeName(n.type);
}

/** Ordem de leitura por níveis: cada bloco, e logo abaixo as linhas das suas opções. */
function fxTree() {
  const nodes = FX.flow.nodes; const rows = []; const seen = new Set(); const order = [];
  const edges = (n) => {
    if (n.type === 'menu') return (n.options || []).map((o) => ({ via: String(o.key || '•'), to: o.goto }));
    if (n.type === 'condition') return [{ via: 'SIM', to: n.yes }, { via: 'NÃO', to: n.no }];
    if (n.type === 'question' || n.type === 'message') return [{ via: '→', to: n.next }];
    return [];
  };
  const walk = (id, depth, via) => {
    seen.add(id); order.push(id); rows.push({ kind: 'block', id, depth, via });
    for (const e of edges(nodes[id])) {
      const t = e.to && nodes[e.to];
      if (!t) rows.push({ kind: 'line', owner: id, depth: depth + 1, via: e.via, to: null });
      else if (FX_LEAF.includes(t.type)) { if (!seen.has(e.to)) order.push(e.to); seen.add(e.to); rows.push({ kind: 'line', owner: id, depth: depth + 1, via: e.via, to: e.to }); }
      else if (seen.has(e.to)) rows.push({ kind: 'line', owner: id, depth: depth + 1, via: e.via, to: e.to, ref: true });
      else walk(e.to, depth + 1, e.via);
    }
  };
  if (nodes[FX.flow.start]) walk(FX.flow.start, 0, 'início');
  const orphans = Object.keys(nodes).filter((id) => !seen.has(id));
  return { rows, orphans, order: [...order, ...orphans] };
}

/** Blocos que levam até este (para mostrar "chegam aqui" e avisar ao apagar). */
function fxIncoming(id) {
  const out = [];
  for (const [from, m] of Object.entries(FX.flow.nodes)) {
    if (from === id) continue;
    if (m.type === 'menu') (m.options || []).forEach((o) => { if (o.goto === id) out.push({ from, via: `opção ${o.key}` }); });
    else if (m.type === 'question' || m.type === 'message') { if (m.next === id) out.push({ from, via: 'depois' }); }
    else if (m.type === 'condition') { if (m.yes === id) out.push({ from, via: 'SIM' }); if (m.no === id) out.push({ from, via: 'NÃO' }); }
  }
  return out;
}

/** Lista de destinos (blocos) para os campos "leva para". */
function fxDestOpts(value, allowEmpty) {
  let html = allowEmpty
    ? `<option value=""${value ? '' : ' selected'}>— fila geral (sem próximo bloco)</option>`
    : (value ? '' : '<option value="" selected>— escolha o bloco —</option>');
  for (const id of fxTree().order) html += `<option value="${esc(id)}"${id === value ? ' selected' : ''}>${esc(fxName(id))}</option>`;
  if (value && !FX.flow.nodes[value]) html += `<option value="${esc(value)}" selected>(bloco apagado)</option>`;
  return html;
}

const fxSel = (f, label, html) => `<div class="fx-field"><label for="fxF_${f}">${esc(label)}</label><select id="fxF_${f}" data-f="${f}">${html}</select></div>`;
const fxArea = (f, label, ph, n) => `<div class="fx-field"><label for="fxF_${f}">${esc(label)}</label><textarea id="fxF_${f}" data-f="${f}" maxlength="3000" placeholder="${esc(ph)}">${esc(n[f] || '')}</textarea></div>`;

/** Setor que atende (queue) ou setor do Lion. */
function fxDeptSel(value, label, emptyLabel) {
  const cur = value ? Number(value) : null;
  const opts = (FX.data?.departments || []).filter((d) => d.active || d.id === cur)
    .map((d) => `<option value="${d.id}"${d.id === cur ? ' selected' : ''}>${esc(d.name)}${d.active ? '' : ' (desativado)'}</option>`).join('');
  const gone = cur && !fxDept(cur) ? `<option value="${cur}" selected>(setor apagado)</option>` : '';
  return fxSel('dept', label, `<option value=""${cur ? '' : ' selected'}>${esc(emptyLabel)}</option>${opts}${gone}`);
}

/** Opções do menu: número, texto e para onde leva. */
function fxOptsHtml(n) {
  const rows = (n.options || []).map((o, i) => `<div class="fx-opt">
      <input data-opt="${i}" data-k="key" maxlength="3" value="${esc(o.key)}" aria-label="Número da opção ${i + 1}">
      <input data-opt="${i}" data-k="label" maxlength="80" value="${esc(o.label)}" placeholder="Texto da opção" aria-label="Texto da opção ${i + 1}">
      <select class="fx-dest" data-opt="${i}" data-k="goto" aria-label="Opção ${i + 1} leva para">${fxDestOpts(o.goto, false)}</select>
      <button type="button" class="btn small fx-del" data-act="delopt" data-i="${i}" title="Remover esta opção" aria-label="Remover opção ${i + 1}">✕</button>
    </div>`).join('');
  return `<div class="fx-field"><span class="fx-lbl">Opções do menu</span>
    <div class="fx-opts">${rows || '<p class="muted small-note">Este menu ainda não tem opções.</p>'}</div>
    <div><button type="button" class="btn small" data-act="addopt">➕ Adicionar opção</button></div></div>`;
}

/** Campos do bloco conforme o tipo. */
function fxBodyHtml(n) {
  if (n.type === 'menu') return fxArea('text', 'Mensagem do menu (o robô envia isto e depois as opções)', 'Olá! Como posso ajudar?', n)
    + fxOptsHtml(n)
    + fxArea('invalid_text', 'Se o cliente responder outra coisa (opcional)', 'Não entendi. Por favor, responda só com o número da opção.', n);
  if (n.type === 'question') return fxArea('text', 'Pergunta para o cliente', 'Qual é o seu nome?', n)
    + fxSel('save_to', 'Guardar a resposta em', Object.entries(FX.meta.save_fields).map(([k, v]) => `<option value="${esc(k)}"${k === (n.save_to || '') ? ' selected' : ''}>${esc(v)}</option>`).join(''))
    + fxSel('next', 'Depois da resposta, ir para', fxDestOpts(n.next, true));
  if (n.type === 'message') return fxArea('text', 'Mensagem automática', 'Recebemos sua mensagem…', n)
    + fxSel('next', 'Depois da mensagem, ir para', fxDestOpts(n.next, true));
  if (n.type === 'queue') return fxArea('text', 'Mensagem antes de encaminhar (opcional)', 'Certo! Vou te encaminhar…', n)
    + fxDeptSel(n.department_id, 'Setor que atende', 'Fila geral (sem setor)');
  if (n.type === 'lion') return fxDeptSel(n.department_id, 'Setor, se o Lion estiver desligado', 'Fila geral (sem setor)');
  if (n.type === 'condition') return fxSel('check', 'Verificar', Object.entries(FX.meta.checks).map(([k, v]) => `<option value="${esc(k)}"${k === n.check ? ' selected' : ''}>${esc(v)}</option>`).join(''))
    + fxSel('yes', 'Se SIM, ir para', fxDestOpts(n.yes, false))
    + fxSel('no', 'Se NÃO, ir para', fxDestOpts(n.no, false));
  return '';
}

function fxIssuesHtml(id) {
  const list = fxIssues(id);
  if (!list.length) return '<p class="fx-ok">✓ Nenhum problema neste bloco.</p>';
  return `<ul class="fx-issues">${list.map((i) => `<li class="${i.level === 'erro' ? 'err' : 'warn'}">${i.level === 'erro' ? '✖' : '⚠'} ${esc(i.msg)}</li>`).join('')}</ul>`;
}

/** Lista de blocos em níveis (painel da esquerda). */
function fxRenderOutline() {
  const t = fxTree();
  const dot = (id) => { const iss = fxIssues(id); return iss.some((i) => i.level === 'erro') ? '<span class="fx-dot err" title="Tem erro">!</span>' : iss.length ? '<span class="fx-dot warn" title="Tem aviso">!</span>' : ''; };
  const html = t.rows.map((r) => {
    const d = `--d:${Math.min(r.depth, 5)}`;
    if (r.kind === 'line') {
      const tg = r.to == null ? '<span class="fx-warn">sem destino: escolha para onde continua</span>'
        : r.ref ? `↩ ${esc(fxName(r.to))} <i>(já aparece acima)</i>`
          : `${FX_ICON[FX.flow.nodes[r.to].type]} ${esc(fxName(r.to))}`;
      return `<li><button type="button" class="fx-line${r.ref ? ' ref' : ''}${r.to == null ? ' broken' : ''}" data-owner="${esc(r.owner)}" data-to="${esc(r.to || '')}" style="${d}"><span class="fx-via">${esc(r.via)}</span><span class="fx-tg">${tg}</span></button></li>`;
    }
    const n = FX.flow.nodes[r.id];
    const visits = FX.stats?.[r.id] || 0;
    const sub = [n.type === 'menu' ? `${(n.options || []).length} opção(ões)` : fxTypeName(n.type).toLowerCase(), visits ? `👣 ${visits}` : ''].filter(Boolean).join(' · ');
    const via = r.via ? `<span class="fx-via${r.via === 'início' ? ' start' : ''}">${esc(r.via)}</span>` : '';
    return `<li><button type="button" class="fx-row${FX.sel === r.id ? ' on' : ''}" data-id="${esc(r.id)}" style="${d}">${via}<span class="fx-ic" aria-hidden="true">${FX_ICON[n.type] || '•'}</span><span class="fx-txt"><span class="fx-nm">${esc(fxName(r.id))}</span><span class="fx-sub">${esc(sub)}</span></span>${dot(r.id)}</button></li>`;
  }).join('');
  const orphans = t.orphans.length
    ? '<li class="fx-group">Blocos que o robô não alcança (nunca são usados)</li>' + t.orphans.map((id) => {
      const n = FX.flow.nodes[id];
      return `<li><button type="button" class="fx-row orphan${FX.sel === id ? ' on' : ''}" data-id="${esc(id)}" style="--d:0"><span class="fx-via off" title="Nenhum caminho leva até este bloco">–</span><span class="fx-ic" aria-hidden="true">${FX_ICON[n.type] || '•'}</span><span class="fx-txt"><span class="fx-nm">${esc(fxName(id))}</span><span class="fx-sub">${esc(fxTypeName(n.type).toLowerCase())}</span></span>${dot(id)}</button></li>`;
    }).join('')
    : '';
  $('#fxTree').innerHTML = (html + orphans) || '<li class="fx-group">Este robô ainda não tem blocos. Toque em “Novo bloco”.</li>';
}

/** Formulário do bloco escolhido (painel da direita). */
function fxRenderEdit() {
  const box = $('#fxEdit'); const id = FX.sel; const n = id && FX.flow.nodes[id];
  if (!n) { box.innerHTML = '<div class="fx-empty"><h3>Escolha um bloco</h3><p>Toque num bloco da lista para editar o texto, as opções e para onde o cliente vai. Ou crie um bloco novo.</p><button type="button" class="btn primary" data-act="new">➕ Novo bloco</button></div>'; return; }
  const types = Object.entries(FX.meta?.types || {}).map(([k, v]) => `<option value="${esc(k)}"${k === n.type ? ' selected' : ''}>${esc(v)}</option>`).join('');
  const inc = fxIncoming(id);
  box.innerHTML = `
    <h3>${FX_ICON[n.type] || ''} ${esc(fxName(id))}</h3>
    <div id="fxIssuesBox">${fxIssuesHtml(id)}</div>
    <div class="fx-field"><label for="fxF_title">Nome do bloco <span class="muted">(só para você ver na lista)</span></label><input id="fxF_title" data-f="title" maxlength="80" value="${esc(n.title || '')}" placeholder="${esc(fxName(id))}"></div>
    <div class="fx-field"><label for="fxF_type">Tipo de bloco</label><select id="fxF_type" data-f="type">${types}</select></div>
    ${fxBodyHtml(n)}
    <div class="fx-field"><span class="fx-lbl">Chegam aqui</span><div class="fx-links">${inc.length ? inc.map((x) => `<button type="button" class="fx-link" data-act="go" data-id="${esc(x.from)}">${esc(x.via)} · ${esc(fxName(x.from))}</button>`).join('') : '<span class="muted small-note">Nenhum bloco leva até aqui.</span>'}</div></div>
    <div class="fx-foot">${FX.flow.start === id ? '<span class="fx-pill">⭐ Primeiro bloco do robô</span>' : '<button type="button" class="btn small" data-act="start">⭐ Usar como primeiro bloco</button>'}<button type="button" class="btn small danger" data-act="del">🗑 Apagar bloco</button></div>`;
}

function fxRenderProblems() {
  const e = FX.issues.filter((i) => i.level === 'erro').length + FX.general.length; const w = FX.issues.length - FX.issues.filter((i) => i.level === 'erro').length;
  const parts = [e ? `✖ ${e} erro(s)` : '', w ? `⚠ ${w} aviso(s)` : ''].filter(Boolean);
  $('#fxProbSum').textContent = parts.length ? `${parts.join(' e ')} — toque para ver` : '✓ Nenhum problema no robô';
  $('#fxProbs').className = `fx-probs${e ? ' has-err' : w ? ' has-warn' : ''}`;
  $('#fxProbList').innerHTML = FX.general.map((s) => `<li class="err">✖ ${esc(s)}</li>`).join('')
    + FX.issues.map((i) => `<li><button type="button" class="${i.level === 'erro' ? 'err' : 'warn'}" data-go="${esc(i.node)}">${i.level === 'erro' ? '✖' : '⚠'} ${esc(fxName(i.node))}: ${esc(i.msg)}</button></li>`).join('');
}

function fxRenderStatus() {
  if (!FX.data) return;
  const dirty = fxDirty(); const p = FX.data.published;
  const saved = FX.data.updated_at && !dirty && !FX.saving ? ` · salvo às ${fxStamp(FX.data.updated_at * 1000)}` : '';
  const line1 = FX.saving ? 'Salvando…' : dirty ? '● Alterações não salvas' : '✓ Rascunho salvo';
  const line2 = p ? `No ar: versão ${p.version} (${fxStamp(p.created_at * 1000)})${FX.data.draft_changed && !dirty ? ' · o rascunho é diferente do que está no ar' : ''}` : 'Ainda não publicado: o robô usa o menu clássico de setores.';
  $('#fxStatus').innerHTML = `<span class="${dirty ? 'fx-dirty' : ''}">${esc(line1)}</span>${esc(saved)}<br>${esc(line2)}`;
  $('#fxUnpublish').classList.toggle('hidden', !p);
  $('#fxSave').disabled = FX.saving;
}

function fxRenderAll() { fxRenderStatus(); fxRenderProblems(); fxRenderOutline(); fxRenderEdit(); }

/** Troca de tela: no celular mostra uma tela por vez; no computador a lista fica sempre à esquerda. */
function fxSetTab(tab) {
  $('#flowDlg').className = `dlg fx-dlg fx-tab-${tab}`;
  $$('.fx-tab').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
  if (tab === 'testar') fxSimSync();
}

function fxSelect(id) {
  if (!id || !FX.flow.nodes[id]) return;
  FX.sel = id; fxSetTab('editar'); fxRenderOutline(); fxRenderEdit();
}

function fxChanged(form) {
  if (form) { fxRenderEdit(); fxSimSync(); }
  fxRenderOutline(); fxRenderStatus();
  clearTimeout(FX.checkT); FX.checkT = setTimeout(fxCheck, 350);
  clearTimeout(FX.backupT); FX.backupT = setTimeout(fxBackupNow, 300);
}

/** Cópia de segurança neste aparelho enquanto há alterações não salvas. */
function fxBackupNow() {
  try {
    if (fxDirty()) localStorage.setItem(fxBackupKey(), JSON.stringify({ flow: FX.flow, at: Date.now() }));
    else localStorage.removeItem(fxBackupKey());
  } catch { /* sem armazenamento local */ }
}

/** Conferência ao vivo: mesmas regras da publicação (não salva nada). */
async function fxCheck() {
  if (!FX.flow) return;
  try {
    const v = await api('/api/flow/whatsapp/validate', { method: 'POST', body: { flow: FX.flow } });
    FX.issues = v.issues || [];
    FX.general = (v.errors || []).filter((s) => !s.startsWith('"'));
  } catch { /* sem conexão: mantém a última conferência */ }
  fxRenderProblems(); fxRenderOutline();
  const box = $('#fxIssuesBox'); if (box && FX.sel) box.innerHTML = fxIssuesHtml(FX.sel);
  fxRenderStatus();
}

function fxNew() {
  const id = `b${Math.random().toString(36).slice(2, 8)}`;
  FX.flow.nodes[id] = { type: 'message', title: '', text: '', next: null };
  if (!FX.flow.start || !FX.flow.nodes[FX.flow.start]) FX.flow.start = id;
  FX.sel = id; fxSetTab('editar'); fxChanged(true);
  setTimeout(() => $('#fxF_title')?.focus(), 40);
}

/** Troca o tipo do bloco e guarda o que ainda faz sentido (texto, nome, ligações). */
function fxSetType(id, type) {
  const n = FX.flow.nodes[id];
  Object.assign(n, { type });
  if (type === 'menu') n.options ||= [];
  if (type === 'question') n.save_to ||= '';
  if (type === 'condition') n.check ||= 'horario';
  fxChanged(true);
}

async function fxDelete(id) {
  const inc = fxIncoming(id);
  const msg = inc.length ? `Apagar “${fxName(id)}”? ${inc.length} ligação(ões) apontam para ele e ficarão sem destino até você escolher outro.` : `Apagar “${fxName(id)}”?`;
  if (!(await dsConfirm({ titulo: 'Apagar etapa', texto: msg, confirmar: 'Apagar', perigo: true }))) return;
  for (const [k, m] of Object.entries(FX.flow.nodes)) {
    if (k === id) continue;
    if (m.type === 'menu') (m.options || []).forEach((o) => { if (o.goto === id) o.goto = ''; });
    if (m.next === id) m.next = null;
    if (m.yes === id) m.yes = null;
    if (m.no === id) m.no = null;
  }
  delete FX.flow.nodes[id];
  if (FX.flow.start === id) FX.flow.start = Object.keys(FX.flow.nodes)[0] || null;
  FX.sel = FX.flow.start || null;
  fxChanged(true);
}

async function fxLoad() {
  FX.data = await api('/api/flow/whatsapp');
  FX.stats = FX.data.stats || {};
  FX.flow = fxClone(FX.data.draft); FX.savedJson = JSON.stringify(FX.flow);
  FX.issues = FX.data.validation?.issues || []; FX.general = (FX.data.validation?.errors || []).filter((s) => !s.startsWith('"'));
  FX.sel = FX.flow.start || Object.keys(FX.flow.nodes)[0] || null;
}

/** Salva o rascunho. Quando você digita durante o envio, o que você escreveu continua como alteração pendente. */
async function fxSave(quiet) {
  if (FX.saving || !FX.flow) return false;
  FX.saving = true; fxRenderStatus();
  const sent = JSON.stringify(FX.flow);
  try {
    FX.data = await api('/api/flow/whatsapp/draft', { method: 'PUT', body: { flow: FX.flow } });
    const same = JSON.stringify(FX.flow) === sent;
    if (same && JSON.stringify(FX.data.draft) !== sent) FX.flow = fxClone(FX.data.draft);
    FX.savedJson = same ? JSON.stringify(FX.flow) : sent;
    FX.issues = FX.data.validation?.issues || []; FX.general = (FX.data.validation?.errors || []).filter((s) => !s.startsWith('"'));
    if (!fxDirty()) { try { localStorage.removeItem(fxBackupKey()); } catch { /* sem armazenamento local */ } }
    if (!quiet) toast('Rascunho salvo');
    return true;
  } catch (err) {
    dsToast(`Não foi possível salvar: ${err.message}`, 'danger');
    return false;
  } finally {
    FX.saving = false; fxRenderStatus(); fxRenderProblems(); fxRenderOutline();
  }
}

async function fxPublish() {
  if (fxDirty() && !(await fxSave(true))) return;
  const note = (await dsPrompt({ titulo: 'Publicar o robô', rotulo: 'O que mudou nesta versão?', dica: 'Opcional: aparece no histórico de versões.', obrigatorio: false, confirmar: 'Publicar' }));
  if (note === null) return;
  try {
    FX.data = await api('/api/flow/whatsapp/publish', { method: 'POST', body: { note } });
    fxRenderAll(); fxSettingsLine();
    toast(`Publicado (versão ${FX.data.published.version}). O robô já usa este fluxo.`);
  } catch (err) {
    dsToast(err.message, 'danger');
    await fxCheck(); $('#fxProbs').open = true;
  }
}

async function fxUnpublish() {
  if (!(await dsConfirm({ titulo: 'Voltar ao menu clássico', texto: 'Voltar ao menu clássico de setores? O robô deixa de usar o fluxo publicado. Nada é apagado.', confirmar: 'Voltar ao clássico' }))) return;
  try {
    FX.data = await api('/api/flow/whatsapp/unpublish', { method: 'POST' });
    fxRenderAll(); fxSettingsLine(); toast('Menu clássico reativado');
  } catch (err) { dsToast(err.message, 'danger'); }
}

/** Modelos: substituem o RASCUNHO (o que está no ar não muda até publicar). */
async function fxTemplate(name) {
  if (!name) return;
  if (!(await dsConfirm({ titulo: 'Usar modelo', texto: 'Substituir o RASCUNHO pelo modelo? O que está no ar não muda até você publicar.', confirmar: 'Substituir', perigo: true }))) return;
  try {
    const t = await api(`/api/flow/whatsapp/template/${name}`);
    FX.flow = fxClone(t.flow); FX.sel = FX.flow.start || null;
    fxSetTab('estrutura'); fxChanged(true);
    if (t.missing?.length) dsAlert({ titulo: 'Setores que faltam', tipo: 'warn', texto: `Estes setores ainda não existem e ficaram ligados à fila geral: ${t.missing.join(', ')}.` });
  } catch (err) { dsToast(err.message, 'danger'); }
}

async function fxVersions() {
  try {
    const { list } = await api('/api/flow/whatsapp/versions');
    $('#fxVersList').innerHTML = list.length ? list.map((v) => `<div class="fx-ver"><div><b>Versão ${v.version}</b>${v.active ? ' <span class="fx-pill">no ar</span>' : ''}<div class="muted small-note">${esc(fxStamp(v.created_at * 1000))} · ${esc(v.user_name || 'sistema')}${v.note ? ` · ${esc(v.note)}` : ''}</div></div><button type="button" class="btn small" data-restore="${v.id}">Copiar para o rascunho</button></div>`).join('')
      : '<p class="muted">Ainda não há versões publicadas.</p>';
    if (!$('#fxVers').open) $('#fxVers').showModal();
  } catch (err) { dsToast(err.message, 'danger'); }
}

async function fxRestore(id) {
  if (!(await dsConfirm({ titulo: 'Restaurar versão', texto: 'Copiar esta versão para o rascunho? O que está no ar não muda até você publicar.', confirmar: 'Copiar para o rascunho' }))) return;
  try {
    FX.data = await api(`/api/flow/whatsapp/versions/${id}/restore`, { method: 'POST' });
    FX.flow = fxClone(FX.data.draft); FX.savedJson = JSON.stringify(FX.flow); FX.sel = FX.flow.start || null;
    $('#fxVers').close(); fxSetTab('estrutura'); fxRenderAll(); fxCheck();
    toast('Versão copiada para o rascunho. Publique para colocar no ar.');
  } catch (err) { dsToast(err.message, 'danger'); }
}

// ---------- testar: a mesma conversa do WhatsApp, sem enviar nada ----------
function fxSimStart() { FX.sim = null; FX.simLog = []; FX.simSnap = JSON.stringify(FX.flow); fxSimSend(null); }
/** Recomeça a conversa de teste só se o fluxo mudou desde o último começo (assim ela não some ao trocar de aba). */
function fxSimSync() { if (FX.simSnap !== JSON.stringify(FX.flow)) fxSimStart(); else fxSimRender(); }

async function fxSimSend(text) {
  if (text != null) FX.simLog.push({ who: 'me', text });
  try {
    const out = await api('/api/flow/whatsapp/simulate', { method: 'POST', body: {
      flow: FX.flow, state: FX.sim && FX.sim !== 'end' ? FX.sim : null, input: text ?? '',
      ctx: { isOpen: !$('#fxSimClosed').checked, isLunch: $('#fxSimLunch').checked },
    } });
    for (const r of out.replies || []) FX.simLog.push({ who: 'bot', text: r });
    if (out.choices?.length) FX.simLog.push({ who: 'sys', text: `Escolheu: ${out.choices.join(' › ')}` });
    if (out.save) FX.simLog.push({ who: 'sys', text: `💾 Guardaria em "${FX.meta.save_fields[out.save.field]}": ${out.save.value}` });
    if (out.state) FX.sim = out.state;
    else { FX.sim = 'end'; FX.simLog.push({ who: 'sys', text: fxActionText(out.action) }); }
  } catch (err) { FX.simLog.push({ who: 'sys', text: `Erro: ${err.message}` }); }
  fxSimRender();
}

function fxActionText(a) {
  if (!a) return 'Fim do fluxo: o robô não encaminha a conversa.';
  const d = fxDept(a.department_id);
  if (a.type === 'lion') return `🦁 O Lion assumiria a cotação${d ? ` (setor ${d.name})` : ''}. Se estiver desligado, a conversa vai para o setor.`;
  if (a.reason === 'nao_escolheu') return `O cliente não escolheu uma opção: a conversa vai para ${d ? `o setor ${d.name}` : 'a fila geral'}. Fim da simulação.`;
  return `A conversa é encaminhada para ${d ? `o setor ${d.name}` : 'a fila geral'}. Fim da simulação.`;
}

function fxSimRender() {
  const log = $('#fxSimLog'); if (!log) return;
  log.innerHTML = FX.simLog.length
    ? FX.simLog.map((m) => `<div class="fx-b ${m.who}">${m.who === 'sys' ? esc(m.text) : fxFmt(m.text)}</div>`).join('')
    : '<p class="muted small-note">Toque em “Começar de novo” para ver o que o cliente recebe.</p>';
  log.scrollTop = log.scrollHeight;
  $('#fxSimIn').disabled = FX.sim === 'end';
  $('#fxSimIn').placeholder = FX.sim === 'end' ? 'Simulação terminada: toque em “Começar de novo”' : 'Digite como o cliente…';
}

/** Linha de situação em Ajustes › Robô. */
async function fxSettingsLine() {
  try {
    if (state.me?.role !== 'admin') return;
    const d = await api('/api/flow/whatsapp');
    $('#flowStatusLine').textContent = d.published
      ? `🤖 Robô usando o fluxo publicado (versão ${d.published.version}). O texto do menu de setores não é usado enquanto o fluxo estiver publicado.`
      : 'Menu clássico de setores em uso.';
  } catch { /* sem conexão: mantém o texto atual */ }
}
setTimeout(fxSettingsLine, 2500);

async function openFlow() {
  try {
    FX.meta ||= await api('/api/flow/meta');
    await fxLoad();
  } catch (err) { return dsToast(err.message, 'danger'); }
  if ($('#moreDlg').open) $('#moreDlg').close();
  if ($('#adminDlg')?.open) $('#adminDlg').close();
  // alterações que não foram salvas neste aparelho (página fechada, internet caiu…): oferece recuperar
  try {
    const b = JSON.parse(localStorage.getItem(fxBackupKey()) || 'null');
    if (b?.flow && JSON.stringify(b.flow) !== FX.savedJson && (await dsConfirm({ titulo: 'Recuperar alterações', texto: `Há alterações do robô que não foram salvas neste aparelho (${fxStamp(b.at)}). Recuperar essas alterações?`, confirmar: 'Recuperar', cancelar: 'Descartar' }))) {
      FX.flow = b.flow; FX.sel = FX.flow.start || null;
    }
  } catch { /* sem armazenamento local */ }
  if (!$('#flowDlg').open) $('#flowDlg').showModal();
  fxSetTab('estrutura'); fxRenderAll(); fxCheck(); fxSimStart();
}

async function fxClose() {
  if (fxDirty() && !(await dsConfirm({ titulo: 'Sair sem salvar', texto: 'As alterações ficam guardadas neste aparelho e você pode recuperá-las ao abrir o editor de novo.', confirmar: 'Sair sem salvar', cancelar: 'Continuar editando', perigo: true }))) return;
  $('#flowDlg').close();
}

// ---------- ligações dos botões ----------
$('#btnFlowOpen').onclick = openFlow;
document.addEventListener('click', (e) => { if (e.target.closest('[data-more="flow"]')) openFlow(); });
$$('.fx-tab').forEach((b) => { b.onclick = () => fxSetTab(b.dataset.tab); });
$('#fxSave').onclick = () => fxSave(false);
$('#fxPublish').onclick = () => fxPublish();
$('#fxClose').onclick = fxClose;
$('#fxNew').onclick = fxNew;
$('#fxTpl').onchange = (e) => { const v = e.target.value; e.target.value = ''; fxTemplate(v); };
$('#fxVersions').onclick = fxVersions;
$('#fxUnpublish').onclick = fxUnpublish;
$('#fxTree').onclick = (e) => {
  const r = e.target.closest('.fx-row'); if (r) return fxSelect(r.dataset.id);
  const l = e.target.closest('.fx-line'); if (l) fxSelect(l.dataset.to || l.dataset.owner);
};
$('#fxProbList').onclick = (e) => { const b = e.target.closest('[data-go]'); if (b) fxSelect(b.dataset.go); };
$('#fxVersList').onclick = (e) => { const b = e.target.closest('[data-restore]'); if (b) fxRestore(b.dataset.restore); };
$('#fxEdit').addEventListener('input', (e) => {
  const n = FX.flow.nodes[FX.sel]; const el = e.target; if (!n) return;
  if (el.dataset.opt != null) { const o = n.options?.[Number(el.dataset.opt)]; if (o) { o[el.dataset.k] = el.value; fxChanged(false); } return; }
  if (['title', 'text', 'invalid_text'].includes(el.dataset.f)) { n[el.dataset.f] = el.value; fxChanged(false); }
});
$('#fxEdit').addEventListener('change', (e) => {
  const n = FX.flow.nodes[FX.sel]; const el = e.target; if (!n) return;
  if (el.dataset.opt != null) { const o = n.options?.[Number(el.dataset.opt)]; if (o) { o[el.dataset.k] = el.value; fxChanged(true); } return; }
  const f = el.dataset.f; const v = el.value;
  if (f === 'type') return fxSetType(FX.sel, v);
  if (f === 'next' || f === 'yes' || f === 'no') n[f] = v || null;
  else if (f === 'dept') n.department_id = v ? Number(v) : null;
  else if (f === 'save_to' || f === 'check') n[f] = v;
  else return;
  fxChanged(true);
});
$('#fxEdit').addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const a = b.dataset.act; const n = FX.flow.nodes[FX.sel];
  if (a === 'new') return fxNew();
  if (a === 'go') return fxSelect(b.dataset.id);
  if (!n) return;
  if (a === 'addopt') {
    n.options ||= [];
    const nums = n.options.map((o) => Number(o.key)).filter((x) => Number.isInteger(x));
    n.options.push({ key: String(Math.max(0, ...nums) + 1), label: '', goto: '' });
    fxChanged(true);
    return setTimeout(() => $$('#fxEdit input[data-k="label"]').pop()?.focus(), 40);
  }
  if (a === 'delopt') { n.options.splice(Number(b.dataset.i), 1); return fxChanged(true); }
  if (a === 'start') { FX.flow.start = FX.sel; return fxChanged(true); }
  if (a === 'del') return fxDelete(FX.sel);
});
$('#fxSimForm').onsubmit = (e) => {
  e.preventDefault();
  const i = $('#fxSimIn'); const v = i.value.trim();
  if (!v || FX.sim === 'end') return;
  i.value = ''; fxSimSend(v);
};
$('#fxSimRestart').onclick = fxSimStart;
$('#fxSimClosed').onchange = fxSimStart;
$('#fxSimLunch').onchange = fxSimStart;
// 145: Esc com alterações — segura o fechamento e pergunta no diálogo do padrão (o confirm nativo era síncrono)
$('#flowDlg').addEventListener('cancel', (e) => { if (fxDirty()) { e.preventDefault(); fxClose(); } });
$('#flowDlg').addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); fxSave(false); } });
window.addEventListener('beforeunload', (e) => { if ($('#flowDlg')?.open && fxDirty()) { fxBackupNow(); e.preventDefault(); e.returnValue = ''; } });
