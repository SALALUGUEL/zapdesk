import { db, getSetting } from '../db.js';
import { migration, hasColumn } from '../core/migrate.js';
import { audit } from '../core/tenancy.js';
import { ValidationError, NotFoundError } from '../core/validate.js';
import { validateFlow, NODE_TYPES } from './engine.js';
import { ajusteComEmpresa } from '../core/dados-empresa-214.js'; // 214 (P-211c)
import { adminSo229 } from '../core/autor-229.js'; // 229 (P-228a)

// ---------------------------------------------------------------------------
// LION FLOW — rascunho, versões publicadas, modelos e estatísticas.
// Enquanto nenhum fluxo estiver publicado, o robô usa o menu clássico de setores.
// Publicar é sempre uma ação explícita do administrador.
// ---------------------------------------------------------------------------

export const CHANNELS = { whatsapp: 'WhatsApp' }; // novos canais entram aqui (Missão 004)

migration('007_flows', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS bot_flows (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    channel TEXT NOT NULL DEFAULT 'whatsapp',
    name TEXT NOT NULL,
    draft_json TEXT NOT NULL,
    published_version_id INTEGER,
    updated_by INTEGER, updated_at INTEGER NOT NULL, created_at INTEGER NOT NULL,
    UNIQUE (company_id, channel)
  );
  CREATE TABLE IF NOT EXISTS bot_flow_versions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    flow_id INTEGER NOT NULL REFERENCES bot_flows(id) ON DELETE CASCADE,
    version INTEGER NOT NULL,
    json TEXT NOT NULL,
    note TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS bot_flow_stats (
    version_id INTEGER NOT NULL,
    node_id TEXT NOT NULL,
    day TEXT NOT NULL,
    visits INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (version_id, node_id, day)
  );`);
  if (!hasColumn('chats', 'flow_state')) d.exec('ALTER TABLE chats ADD COLUMN flow_state TEXT');
});

const now = () => Math.floor(Date.now() / 1000);
const departments = () => db.prepare('SELECT * FROM departments ORDER BY position, id').all().filter((d) => d.company_id == null || Number(d.company_id) === 1); // 172 (P-67): só os setores do grupo // todas as colunas (parent_id: setor que fica dentro de outro)

// ---------- modelos ----------

/** O menu clássico de hoje, convertido em fluxo (mesmo comportamento). Um setor com setores dentro abre a segunda tela. */
export function templateCurrentMenu() {
  const deps = departments().filter((d) => d.active);
  const nodes = {}; const root = 'inicio';
  nodes[root] = { type: 'menu', title: 'Menu principal', text: ajusteComEmpresa('menu_text') || 'Olá! Digite o número do setor:', options: [], invalid_text: 'Não entendi. Por favor, responda só com o número do setor.' };
  for (const d of deps.filter((x) => !x.parent_id)) {
    const q = `setor_${d.id}`;
    const dentro = deps.filter((x) => x.parent_id === d.id);
    if (dentro.length) {
      nodes[q] = { type: 'menu', title: `Setor: ${d.name}`, text: `Você escolheu o setor *${d.name}*. O que você precisa?`, invalid_text: 'Não entendi. Responda só com o número da opção.', options: [
        ...dentro.map((c, i) => ({ key: String(i + 1), label: c.name, goto: `setor_${c.id}` })),
        { key: String(dentro.length + 1), label: 'Outro assunto', goto: `${q}_outro` },
        { key: '0', label: 'Voltar ao menu principal', goto: root },
      ] };
      nodes[`${q}_outro`] = { type: 'queue', title: `Fila: ${d.name}`, text: '', department_id: d.id };
      for (const c of dentro) nodes[`setor_${c.id}`] = { type: 'queue', title: `Fila: ${c.name}`, text: `Você escolheu o setor *${c.name}*.`, department_id: c.id };
    } else nodes[q] = { type: 'queue', title: `Fila: ${d.name}`, text: `Você escolheu o setor *${d.name}*.`, department_id: d.id };
    nodes[root].options.push({ key: String(d.position), label: d.name, goto: q });
  }
  return { start: root, nodes };
}

const LION_MENU = [
  ['Licitações', /licita/i, ['Consulta de editais', 'Pregões eletrônicos', 'Participação em licitações', 'Documentação e certidões', 'Propostas comerciais', 'Impugnações e recursos', 'Contratos administrativos', 'Acompanhamento de processos', 'Diligências e esclarecimentos', 'Especialista em licitações']],
  ['Comercial e Vendas', /comercial|venda/i, ['Informações sobre produtos e serviços', 'Catálogo de veículos', 'Solicitar cotação', 'Comparação de preços', 'Negociação comercial', 'Novos clientes', 'Pré-cadastro', 'Envio de documentos', 'Acompanhamento de propostas', 'Acompanhamento de pedidos', 'Pós-venda', 'Falar com comercial']],
  ['Financeiro', /financ/i, ['Contas a pagar', 'Contas a receber', 'Segunda via de boleto', 'Comprovantes', 'Notas fiscais', 'Cobranças', 'Negociação de débitos', 'Reembolsos', 'Falar com financeiro']],
  ['Suporte Técnico', /suporte t[eé]c|t[eé]cnico|\bti\b/i, ['Problemas técnicos', 'Solicitar assistência', 'Acesso e senhas', 'Dúvidas operacionais', 'Abertura de chamados', 'Acompanhamento de chamados', 'Suporte remoto']],
  ['Frota e Manutenções', /frota|manuten/i, ['Cadastro de veículos', 'Solicitação de veículos', 'Disponibilidade da frota', 'Manutenção preventiva', 'Manutenção corretiva', 'Pneus e borracharia', 'Abastecimento', 'Sinistros e acidentes', 'Multas e infrações', 'Documentação e licenciamento', 'Controle de quilometragem', 'Acompanhamento de serviços']],
  ['Jurídico', /jur[ií]d/i, ['Consultoria jurídica', 'Contratos e aditivos', 'Análise documental', 'Processos judiciais', 'Processos administrativos', 'Notificações extrajudiciais', 'Defesas e recursos', 'Questões jurídicas de licitações', 'Prazos processuais', 'Falar com jurídico']],
  ['Atendimento Humano', /atendimento humano|sac/i, ['Falar com atendente', 'Falar com supervisor', 'Reclamações', 'Sugestões', 'Elogios', 'Outras solicitações']],
];

/** Menu padrão LION (7 departamentos com subdivisões). Setores são ligados pelo nome aos que existem; os que faltam vão para a fila geral. */
export function templateLionMenu() {
  const deps = departments().filter((d) => d.active);
  const nodes = {}; const root = 'inicio'; const missing = [];
  nodes[root] = { type: 'menu', title: 'Menu principal', text: 'Olá! Eu sou o *Lion*, assistente virtual. 🦁\nComo posso te ajudar? Digite o número da opção:', options: [], invalid_text: 'Não entendi. Por favor, responda só com o número da opção.' };
  LION_MENU.forEach(([name, re, subs], i) => {
    const dep = deps.find((d) => re.test(d.name));
    if (!dep) missing.push(name);
    const sub = `menu_${i + 1}`; const q = `fila_${i + 1}`;
    nodes[q] = { type: 'queue', title: `Fila: ${name}`, text: `Você escolheu *${name}*.`, department_id: dep?.id || null };
    nodes[sub] = { type: 'menu', title: name, text: `*${name}* — sobre o que você quer falar?`, options: [], invalid_text: 'Não entendi. Responda com o número da opção.' };
    subs.forEach((s, j) => {
      let goto = q;
      if (s === 'Solicitar cotação') { goto = 'lion_cotacao'; nodes.lion_cotacao = { type: 'lion', title: 'Lion: cotação', department_id: dep?.id || null }; }
      nodes[sub].options.push({ key: String(j + 1), label: s, goto });
    });
    nodes[sub].options.push({ key: '0', label: 'Voltar ao menu principal', goto: root });
    nodes[root].options.push({ key: String(i + 1), label: name, goto: sub });
  });
  return { flow: { start: root, nodes }, missing };
}

// ---------- rascunho e versões ----------
function cleanFlow(f) {
  if (!f || typeof f !== 'object' || typeof f.nodes !== 'object') throw new ValidationError('FLUXO_INVALIDO', 'Fluxo inválido');
  const nodes = {};
  for (const [id, n] of Object.entries(f.nodes)) {
    if (!/^[\w-]{1,40}$/.test(id) || !NODE_TYPES[n?.type]) continue;
    const s = (v, max = 3000) => (v == null ? '' : String(v).slice(0, max));
    const ref = (v) => (v && /^[\w-]{1,40}$/.test(String(v)) ? String(v) : null);
    const base = { type: n.type, title: s(n.title, 80) };
    if (n.type === 'menu') Object.assign(base, { text: s(n.text), invalid_text: s(n.invalid_text, 500), options: (Array.isArray(n.options) ? n.options : []).slice(0, 30).map((o) => ({ key: s(o.key, 3).trim(), label: s(o.label, 80).trim(), goto: ref(o.goto) })) });
    if (n.type === 'question') Object.assign(base, { text: s(n.text), save_to: ['', 'name', 'email', 'doc', 'company', 'notes'].includes(n.save_to) ? n.save_to : '', next: ref(n.next) });
    if (n.type === 'message') Object.assign(base, { text: s(n.text), next: ref(n.next) });
    if (n.type === 'queue') Object.assign(base, { text: s(n.text), department_id: Number(n.department_id) || null });
    if (n.type === 'lion') Object.assign(base, { department_id: Number(n.department_id) || null });
    if (n.type === 'condition') Object.assign(base, { check: n.check === 'almoco' ? 'almoco' : 'horario', yes: ref(n.yes), no: ref(n.no) });
    if (n.x != null) { base.x = Math.round(Number(n.x)) || 0; base.y = Math.round(Number(n.y)) || 0; }
    if (n.collapsed) base.collapsed = true; // submenu recolhido no editor (só visual)
    nodes[id] = base;
  }
  return { start: nodes[f.start] ? f.start : Object.keys(nodes)[0] || null, nodes };
}

/** O fluxo do canal (cria o rascunho a partir do menu atual na primeira vez). */
export function getFlow(companyId, channel = 'whatsapp') {
  if (!CHANNELS[channel]) throw new ValidationError('CANAL_INVALIDO', 'Canal inválido');
  let f = db.prepare('SELECT * FROM bot_flows WHERE company_id = ? AND channel = ?').get(companyId, channel);
  if (!f) {
    const t = now();
    db.prepare('INSERT INTO bot_flows (company_id, channel, name, draft_json, updated_at, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(companyId, channel, `Robô ${CHANNELS[channel]}`, JSON.stringify(templateCurrentMenu()), t, t);
    f = db.prepare('SELECT * FROM bot_flows WHERE company_id = ? AND channel = ?').get(companyId, channel);
  }
  const published = f.published_version_id ? db.prepare('SELECT id, version, json, note, created_at FROM bot_flow_versions WHERE id = ?').get(f.published_version_id) : null;
  const draft = JSON.parse(f.draft_json);
  const deps = departments();
  return {
    id: f.id, channel, name: f.name, draft, updated_at: f.updated_at,
    published: published ? { id: published.id, version: published.version, note: published.note, created_at: published.created_at } : null,
    draft_changed: !published || published.json !== JSON.stringify(draft),
    validation: validateFlow(draft, deps.map((d) => d.id)),
    departments: deps,
  };
}

/** Confere um fluxo do editor sem salvar (mesma limpeza e mesmas regras da publicação). */
export function validateDraft(flow) {
  return validateFlow(cleanFlow(flow), departments().map((d) => d.id));
}

export function saveDraft(companyId, actor, channel, flow) {
  adminSo229(actor, 'edita o robô de atendimento'); // 229 (P-228a): antes só a rota conferia
  const f = getFlow(companyId, channel);
  const clean = cleanFlow(flow);
  db.prepare('UPDATE bot_flows SET draft_json = ?, updated_by = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(clean), actor.user.id, now(), f.id);
  return getFlow(companyId, channel);
}

export function publish(companyId, actor, channel, note) {
  adminSo229(actor, 'publica o robô de atendimento'); // 229 (P-228a): antes só a rota conferia
  const f = getFlow(companyId, channel);
  if (f.validation.errors.length) throw new ValidationError('FLUXO_COM_ERROS', `Corrija antes de publicar: ${f.validation.errors[0]}`);
  const json = JSON.stringify(f.draft);
  const version = (db.prepare('SELECT MAX(version) AS v FROM bot_flow_versions WHERE flow_id = ?').get(f.id).v || 0) + 1;
  const vid = Number(db.prepare('INSERT INTO bot_flow_versions (flow_id, version, json, note, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(f.id, version, json, String(note || '').slice(0, 200) || null, actor.user.id, now()).lastInsertRowid);
  db.prepare('UPDATE bot_flows SET published_version_id = ? WHERE id = ?').run(vid, f.id);
  invalidate();
  audit(companyId, actor, 'flow.publicado', 'flow', f.id, { version, channel });
  return getFlow(companyId, channel);
}

/** Volta ao menu clássico de setores (o rascunho e as versões continuam guardados). */
export function unpublish(companyId, actor, channel) {
  adminSo229(actor, 'despublica o robô de atendimento'); // 229 (P-228a): antes só a rota conferia
  const f = getFlow(companyId, channel);
  db.prepare('UPDATE bot_flows SET published_version_id = NULL WHERE id = ?').run(f.id);
  db.prepare("UPDATE chats SET flow_state = NULL WHERE flow_state IS NOT NULL").run();
  invalidate();
  audit(companyId, actor, 'flow.despublicado', 'flow', f.id, { channel });
  return getFlow(companyId, channel);
}

export function listVersions(companyId, channel) {
  const f = getFlow(companyId, channel);
  return db.prepare(`SELECT v.id, v.version, v.note, v.created_at, u.name AS user_name FROM bot_flow_versions v LEFT JOIN users u ON u.id = v.created_by
    WHERE v.flow_id = ? ORDER BY v.version DESC LIMIT 50`).all(f.id).map((v) => ({ ...v, active: v.id === f.published?.id }));
}

export function restoreVersion(companyId, actor, channel, versionId) {
  adminSo229(actor, 'restaura versão do robô de atendimento'); // 229 (P-228a): antes só a rota conferia
  const f = getFlow(companyId, channel);
  const v = db.prepare('SELECT * FROM bot_flow_versions WHERE id = ? AND flow_id = ?').get(Number(versionId), f.id);
  if (!v) throw new NotFoundError('NAO_ENCONTRADO', 'Versão não encontrada');
  db.prepare('UPDATE bot_flows SET draft_json = ?, updated_by = ?, updated_at = ? WHERE id = ?').run(v.json, actor.user.id, now(), f.id);
  return getFlow(companyId, channel);
}

// ---------- fluxo ativo (usado pelo robô) ----------
let cache = null;
function invalidate() { cache = null; }
/** Fluxo publicado do canal, ou null (= menu clássico). */
export function activeFlow(channel = 'whatsapp', companyId = 1) {
  if (cache && cache.key === `${companyId}:${channel}`) return cache.value;
  const r = db.prepare(`SELECT v.id, v.json FROM bot_flows f JOIN bot_flow_versions v ON v.id = f.published_version_id WHERE f.company_id = ? AND f.channel = ?`).get(companyId, channel);
  const value = r ? { versionId: r.id, flow: JSON.parse(r.json) } : null;
  cache = { key: `${companyId}:${channel}`, value };
  return value;
}

export function recordVisits(versionId, nodeIds) {
  if (!versionId || !nodeIds?.length) return;
  const day = new Date(Date.now() - 4 * 3600000).toISOString().slice(0, 10);
  const st = db.prepare('INSERT INTO bot_flow_stats (version_id, node_id, day, visits) VALUES (?, ?, ?, 1) ON CONFLICT(version_id, node_id, day) DO UPDATE SET visits = visits + 1');
  for (const n of nodeIds) st.run(versionId, n, day);
}

/** Visitas por bloco nos últimos N dias (todas as versões do fluxo). */
export function stats(companyId, channel, days = 30) {
  const f = getFlow(companyId, channel);
  const since = new Date(Date.now() - 4 * 3600000 - days * 86400000).toISOString().slice(0, 10);
  const rows = db.prepare(`SELECT s.node_id, SUM(s.visits) AS visits FROM bot_flow_stats s JOIN bot_flow_versions v ON v.id = s.version_id
    WHERE v.flow_id = ? AND s.day >= ? GROUP BY s.node_id`).all(f.id, since);
  return Object.fromEntries(rows.map((r) => [r.node_id, r.visits]));
}
