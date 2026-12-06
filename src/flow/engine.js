// ---------------------------------------------------------------------------
// LION FLOW — motor do robô de atendimento (sem banco, sem WhatsApp: só regras).
// O mesmo motor roda no WhatsApp e no simulador "Testar" do editor.
//
// Fluxo = { start: 'id', nodes: { id: bloco } }
// Blocos:
//   menu      { text, options: [{ key, label, goto }], invalid_text }   espera a resposta
//   question  { text, save_to: ''|name|email|doc|company|notes, next } espera a resposta
//   message   { text, next }            responde e segue (sem next = fila geral)
//   queue     { text, department_id }   encaminha para a fila do setor (null = fila geral)
//   lion      { department_id }         chama o Lion (cotação); se desligado, vai para a fila do setor
//   condition { check: 'horario'|'almoco', yes, no }   ramificação
// ---------------------------------------------------------------------------
import { isCpf, isCnpj, isEmail } from '../core/validate.js';

export const NODE_TYPES = {
  menu: 'Menu', question: 'Pergunta', message: 'Resposta automática', queue: 'Encaminhar para setor', lion: 'Lion (cotação)', condition: 'Condição',
};
export const SAVE_FIELDS = { '': 'Não guardar', name: 'Nome', email: 'E-mail', doc: 'CPF/CNPJ', company: 'Empresa/Órgão', notes: 'Observações da ficha' };
export const CHECKS = { horario: 'Dentro do horário de atendimento?', almoco: 'No horário de almoço?' };
const MAX_AUTO_STEPS = 30;
const MAX_MENU_ATTEMPTS = 3;
const MAX_QUESTION_ATTEMPTS = 2;

const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[*_~]/g, '').replace(/\s+/g, ' ').trim();

export function menuText(n) {
  const opts = (n.options || []).map((o) => `*${o.key}* - ${o.label}`).join('\n');
  return `${n.text || ''}\n\n${opts}`.trim();
}

/** Entra nos blocos a partir de nodeId até parar num bloco que espera resposta ou terminar. */
function advance(flow, nodeId, ctx, out) {
  for (let i = 0; i < MAX_AUTO_STEPS; i++) {
    const n = nodeId ? flow.nodes?.[nodeId] : null;
    if (!n) { out.action = { type: 'queue', department_id: null }; return null; }
    out.visits.push(nodeId);
    switch (n.type) {
      case 'menu': out.replies.push(menuText(n)); return { node: nodeId, attempts: 0 };
      case 'question': out.replies.push(n.text || ''); return { node: nodeId, attempts: 0 };
      case 'message':
        if (n.text) out.replies.push(n.text);
        if (!n.next) { out.action = { type: 'queue', department_id: null }; return null; }
        nodeId = n.next; break;
      case 'queue':
        if (n.text) out.replies.push(n.text);
        out.action = { type: 'queue', department_id: Number(n.department_id) || null, has_text: !!n.text };
        return null;
      case 'lion': out.action = { type: 'lion', department_id: Number(n.department_id) || null }; return null;
      case 'condition': {
        const ok = n.check === 'almoco' ? !!ctx.isLunch : !!ctx.isOpen;
        nodeId = ok ? n.yes : n.no; break;
      }
      default: out.action = { type: 'queue', department_id: null }; return null;
    }
  }
  out.action = { type: 'queue', department_id: null }; // proteção contra laço sem fim
  return null;
}

const newOut = () => ({ replies: [], action: null, visits: [], save: null, choices: [] });

/** Começa o fluxo. Devolve { replies, state (null = terminou), action, visits, save, choices }. */
export function startFlow(flow, ctx = {}) {
  const out = newOut();
  out.state = advance(flow, flow.start, ctx, out);
  return out;
}

/** Processa a resposta do cliente no bloco atual. */
export function stepFlow(flow, state, input, ctx = {}) {
  const out = newOut();
  const n = state && flow.nodes?.[state.node];
  if (!n) { out.state = advance(flow, flow.start, ctx, out); return out; }
  const text = String(input ?? '').trim();

  if (n.type === 'menu') {
    const key = /^\s*\*?([0-9a-z]{1,3})\*?\s*[.)-]?\s*$/i.exec(text)?.[1] || /^\s*\*?(\d{1,2})\b/.exec(text)?.[1];
    const opt = (n.options || []).find((o) => (key && norm(o.key) === norm(key)) || (text && norm(o.label) === norm(text)));
    if (opt) {
      out.choices.push(opt.label);
      out.state = advance(flow, opt.goto, ctx, out);
      return out;
    }
    const attempts = (state.attempts || 0) + 1;
    if (attempts >= MAX_MENU_ATTEMPTS) {
      out.replies.push('Tudo bem! Vou te encaminhar para um de nossos atendentes. Aguarde um momento, por favor.');
      out.action = { type: 'queue', department_id: null, has_text: true, reason: 'nao_escolheu' };
      out.state = null;
      return out;
    }
    out.replies.push(`${n.invalid_text || 'Não entendi. Por favor, responda só com o número da opção.'}\n\n${menuText(n)}`);
    out.state = { node: state.node, attempts };
    return out;
  }

  if (n.type === 'question') {
    let ok = !!text;
    if (ok && n.save_to === 'email') ok = isEmail(text);
    if (ok && n.save_to === 'doc') ok = isCpf(text) || isCnpj(text);
    if (!ok && (state.attempts || 0) + 1 < MAX_QUESTION_ATTEMPTS) {
      out.replies.push(`${n.save_to === 'doc' ? 'Esse CPF/CNPJ não parece válido.' : n.save_to === 'email' ? 'Esse e-mail não parece válido.' : 'Não entendi.'} ${n.text || ''}`.trim());
      out.state = { node: state.node, attempts: (state.attempts || 0) + 1 };
      return out;
    }
    if (ok && n.save_to) out.save = { field: n.save_to, value: text.slice(0, 300) };
    out.choices.push(ok ? `${n.text?.slice(0, 40) || 'Pergunta'}: ${text.slice(0, 80)}` : `${n.text?.slice(0, 40) || 'Pergunta'}: (sem resposta válida)`);
    out.state = advance(flow, n.next, ctx, out);
    return out;
  }
  // bloco que não espera resposta (não deveria acontecer): recomeça
  out.state = advance(flow, flow.start, ctx, out);
  return out;
}

/**
 * Confere o fluxo. errors impedem publicar; warnings só avisam.
 * issues = os mesmos problemas ligados ao bloco ({ node, level: 'erro'|'aviso', msg }) para o editor marcar.
 */
export function validateFlow(flow, departmentIds = []) {
  const issues = []; const general = [];
  const nodes = flow?.nodes || {};
  const ids = Object.keys(nodes);
  const label = (id) => `"${nodes[id]?.title || id}"`;
  const err = (id, msg) => issues.push({ node: id, level: 'erro', msg });
  const warn = (id, msg) => issues.push({ node: id, level: 'aviso', msg });
  if (!ids.length) return { errors: ['O fluxo não tem blocos'], warnings: [], issues: [] };
  if (!nodes[flow.start]) general.push('Escolha o bloco inicial');
  if (ids.length > 300) general.push('Fluxo grande demais (máximo 300 blocos)');
  const ref = (from, to, what) => { if (to && !nodes[to]) err(from, `${what} aponta para um bloco que não existe`); };
  const deps = new Set(departmentIds.map(Number));
  for (const id of ids) {
    const n = nodes[id];
    if (!NODE_TYPES[n.type]) { err(id, 'tipo de bloco inválido'); continue; }
    if (['menu', 'question'].includes(n.type) && !String(n.text || '').trim()) err(id, 'escreva a mensagem');
    if (n.type === 'message' && !String(n.text || '').trim()) warn(id, 'resposta automática sem texto (nada é enviado)');
    if (String(n.text || '').length > 3000) err(id, 'mensagem longa demais');
    if (n.type === 'menu') {
      const opts = n.options || [];
      if (!opts.length) err(id, 'o menu precisa de pelo menos uma opção');
      const keys = new Set(); const labels = new Set();
      for (const o of opts) {
        const k = String(o.key || '').trim();
        if (!k || !String(o.label || '').trim()) err(id, 'opção sem número ou sem nome');
        else if (!/^[0-9a-z]{1,3}$/i.test(k)) err(id, `o número da opção "${o.label}" só pode ter letras e números (ex.: 1, 2, 0)`);
        if (k && keys.has(norm(k))) err(id, `número de opção repetido (${k})`);
        keys.add(norm(k));
        if (o.label && labels.has(norm(o.label))) warn(id, `duas opções com o mesmo nome (${o.label})`);
        labels.add(norm(o.label));
        if (!o.goto) err(id, `a opção "${o.label || k}" não leva a lugar nenhum`);
        ref(id, o.goto, `a opção "${o.label || k}"`);
      }
    }
    if (['message', 'question'].includes(n.type)) ref(id, n.next, 'o próximo passo');
    if (n.type === 'question' && !n.next) warn(id, 'depois da resposta, a conversa vai para a fila geral');
    if (n.type === 'message' && !n.next) warn(id, 'depois da mensagem, a conversa vai para a fila geral');
    if (n.type === 'condition') {
      if (!n.yes || !n.no) err(id, 'escolha os caminhos do "sim" e do "não"');
      else if (n.yes === n.no) warn(id, '"sim" e "não" vão para o mesmo bloco');
      ref(id, n.yes, 'o caminho "sim"'); ref(id, n.no, 'o caminho "não"');
    }
    if (['queue', 'lion'].includes(n.type)) {
      if (!n.department_id) warn(id, 'sem setor — vai para a fila geral');
      else if (deps.size && !deps.has(Number(n.department_id))) err(id, 'o setor escolhido não existe mais');
    }
  }
  // laço sem parada (mensagem → condição → mensagem... sem nenhum menu/pergunta no meio)
  const auto = (id) => { const n = nodes[id]; if (!n) return []; return n.type === 'message' ? [n.next] : n.type === 'condition' ? [n.yes, n.no] : []; };
  const color = {};
  const dfs = (id) => {
    if (!id || !nodes[id] || !['message', 'condition'].includes(nodes[id].type)) return false;
    if (color[id] === 1) return true;
    if (color[id] === 2) return false;
    color[id] = 1;
    for (const nx of auto(id)) if (dfs(nx)) { err(id, 'laço sem pergunta ou menu no meio (o robô ficaria repetindo)'); color[id] = 2; return true; }
    color[id] = 2; return false;
  };
  for (const id of ids) dfs(id);
  // blocos que nunca são alcançados
  const reach = new Set(); const stack = [flow.start];
  while (stack.length) {
    const id = stack.pop(); if (!id || reach.has(id) || !nodes[id]) continue; reach.add(id);
    const n = nodes[id];
    for (const o of n.options || []) stack.push(o.goto);
    stack.push(n.next, n.yes, n.no);
  }
  for (const id of ids) if (!reach.has(id)) warn(id, 'nenhum caminho chega neste bloco');
  const uniq = []; const seen = new Set();
  for (const i of issues) { const k = `${i.node}|${i.level}|${i.msg}`; if (!seen.has(k)) { seen.add(k); uniq.push(i); } }
  const text = (i) => `${label(i.node)}: ${i.msg}`;
  return {
    errors: [...general, ...uniq.filter((i) => i.level === 'erro').map(text)],
    warnings: uniq.filter((i) => i.level === 'aviso').map(text),
    issues: uniq,
  };
}
