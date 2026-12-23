// ---------------------------------------------------------------------------
// Atendimento por canal e etiquetas por equipe — migração 112_atendimento_canais (frente Atendimento rodada 3).
// Só ACRESCENTA ao atendimento em produção; sem configuração, tudo continua exatamente como antes.
//
//  1) HORÁRIO E MENSAGEM FORA DO HORÁRIO POR CANAL: cada canal (WhatsApp — o número conectado — e chat do site)
//     pode ter o seu horário de funcionamento por dia da semana e a sua mensagem automática fora do horário,
//     escrita pelo gestor. Canal sem regra ligada segue o horário geral do robô (Ajustes › Robô), como sempre.
//     A mensagem não se repete para o mesmo cliente antes do intervalo escolhido pelo gestor (repeat_min).
//     O sistema NÃO tem texto padrão: há só um RASCUNHO editável, marcado "[RASCUNHO", que é recusado ao ligar
//     a regra enquanto a marca estiver no texto. Grupos do WhatsApp nunca recebem mensagem automática.
//     As regras ficam por empresa (company_id); o núcleo do atendimento ainda é da empresa 1 (docs/LICENCIAMENTO.md),
//     então as rotas só respondem para usuários da empresa 1 (as demais recebem 404).
//  2) ETIQUETAS POR EQUIPE: a etiqueta pode ter um setor (equipe). Atendente com setores vê e usa só as etiquetas
//     gerais e as dos seus setores; gestor (atendimento.gerir) e administrador veem todas. Ao marcar etiquetas
//     numa conversa, as etiquetas de outras equipes que ela já tinha são mantidas (ninguém apaga a etiqueta de outra
//     equipe sem querer). Filtro por etiqueta na lista de conversas (/api/chats?tag=ID).
//
// Permissão para configurar: atendimento.gerir (HUMAN_ONLY, já existente). O Lion não configura nada aqui.
// Documentação: docs/ATENDIMENTO.md (seções "Horário por canal" e "Etiquetas por equipe").
// ---------------------------------------------------------------------------
import express from 'express';
import { db, getSetting } from './db.js';
import { migration, hasColumn } from './core/migrate.js';
import { audit, companyOf } from './core/tenancy.js';
import { setorPertence } from './core/setores-empresa.js'; // 210
import { can } from './core/permissions.js';

export const ATD_COMPANY = 1;
export const CANAIS_HORARIO = { whatsapp: 'WhatsApp (número conectado)', site: 'Chat do site' };
export const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const DIAS_CURTOS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
export const RASCUNHO_MARCA = '[RASCUNHO';
/** Rascunho editável (não é texto padrão: com a marca, a regra não pode ser ligada). {horario} vira os horários do canal. */
export const RASCUNHO = '[RASCUNHO — revise e apague esta marca antes de ligar] Olá! Nosso atendimento por aqui funciona {horario}. Recebemos sua mensagem e respondemos assim que abrirmos.';
export const REPEAT_PADRAO_MIN = 240; // intervalo inicial sugerido na tela; o gestor muda (30 min a 72 h)

migration('112_atendimento_canais', (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS atd_channel_hours (
    company_id INTEGER NOT NULL,
    canal TEXT NOT NULL,                          -- whatsapp | site
    enabled INTEGER NOT NULL DEFAULT 0,
    days_json TEXT NOT NULL DEFAULT '{}',         -- { "1": ["08:00","18:00"], ... } (0 = domingo); dia ausente = fechado
    message TEXT,                                 -- escrita pelo gestor
    repeat_min INTEGER NOT NULL DEFAULT 240,      -- não repete para o mesmo cliente antes disso
    updated_by INTEGER, updated_at INTEGER,
    PRIMARY KEY (company_id, canal)
  )`);
  d.exec(`CREATE TABLE IF NOT EXISTS atd_offhours_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    chat_id TEXT NOT NULL,
    canal TEXT NOT NULL,
    sent_at INTEGER NOT NULL
  )`);
  d.exec('CREATE INDEX IF NOT EXISTS idx_atd_offhours ON atd_offhours_log(chat_id, sent_at)');
  if (!hasColumn('tags', 'department_id')) d.exec('ALTER TABLE tags ADD COLUMN department_id INTEGER'); // vazio = todas as equipes
});

// ---------------------------------------------------------------- dependências (os testes trocam)
const real = { now: () => Date.now() };
let deps = { ...real };
export function setTestDeps(over) { deps = over ? { ...real, ...over } : { ...real }; }
const nowS = () => Math.floor(deps.now() / 1000);

class AtdError extends Error { constructor(msg, status = 400, code = 'INVALIDO') { super(msg); this.status = status; this.code = code; } }
function pessoaDaEmpresa(actor) {
  if (!actor || actor.type !== 'user' || !actor.user) throw new AtdError('Somente pessoas configuram o atendimento (o Lion não tem acesso).', 403, 'SEM_PERMISSAO');
  if (companyOf(actor.user) !== ATD_COMPANY) throw new AtdError('O atendimento (WhatsApp e chat do site) é da empresa principal.', 404, 'NAO_ENCONTRADO');
}
function gestor(actor) {
  pessoaDaEmpresa(actor);
  if (!can(actor, 'atendimento.gerir')) throw new AtdError('Sem permissão: Atendimento — SLA, distribuição, motivos e relatórios.', 403, 'SEM_PERMISSAO');
}

/** Canal pelo id da conversa (null = grupo, que nunca recebe mensagem automática). */
export function canalDoChat(chatId) {
  const id = String(chatId || '');
  if (id.endsWith('@g.us')) return null;
  return id.endsWith('@web') ? 'site' : 'whatsapp';
}

// ---------------------------------------------------------------- horário por canal
const HM = /^([01]\d|2[0-3]):[0-5]\d$/;
function cleanDays(input) {
  const out = {};
  const src = input && typeof input === 'object' ? input : {};
  for (const [k, v] of Object.entries(src)) {
    const d = Number(k);
    if (!Number.isInteger(d) || d < 0 || d > 6 || v == null || v === false) continue;
    if (!Array.isArray(v) || v.length !== 2 || !HM.test(String(v[0])) || !HM.test(String(v[1]))) throw new AtdError(`${DIAS[d]}: use o horário no formato HH:MM (ex.: 08:00 e 18:00).`);
    if (v[1] <= v[0]) throw new AtdError(`${DIAS[d]}: o fim precisa ser depois do início (expediente que passa da meia-noite: divida em dois dias).`);
    out[d] = [String(v[0]), String(v[1])];
  }
  return out;
}
const parse = (s) => { try { return JSON.parse(s || '{}') || {}; } catch { return {}; } };
/** Texto dos horários ("seg a sex 08:00–18:00, sáb 08:00–12:00"), usado em {horario}. */
export function horarioTexto(days) {
  const groups = [];
  for (let d = 1; d <= 7; d++) { // segunda primeiro, domingo por último
    const k = d % 7; const v = days[k];
    if (!v) continue;
    const last = groups[groups.length - 1];
    if (last && last.v[0] === v[0] && last.v[1] === v[1] && last.to === (k + 6) % 7) last.to = k;
    else groups.push({ from: k, to: k, v });
  }
  if (!groups.length) return 'em horário a combinar';
  return groups.map((g) => `${g.from === g.to ? DIAS_CURTOS[g.from] : `${DIAS_CURTOS[g.from]} a ${DIAS_CURTOS[g.to]}`} ${g.v[0]}–${g.v[1]}`).join(', ');
}
function shape(canal, r) {
  const days = parse(r?.days_json);
  return {
    canal, nome: CANAIS_HORARIO[canal], enabled: !!r?.enabled, days, horario: horarioTexto(days),
    message: r?.message || '', repeat_min: r?.repeat_min || REPEAT_PADRAO_MIN, updated_at: r?.updated_at || null,
  };
}
const ruleRow = (canal, cid = ATD_COMPANY) => db.prepare('SELECT * FROM atd_channel_hours WHERE company_id = ? AND canal = ?').get(cid, canal);

export function listHorarios(actor) {
  gestor(actor);
  let geral = {};
  try { geral = JSON.parse(getSetting('hours') || '{}') || {}; } catch { /* sem horário geral */ }
  return {
    list: Object.keys(CANAIS_HORARIO).map((c) => shape(c, ruleRow(c))),
    rascunho: RASCUNHO, dias: DIAS,
    geral: { enabled: getSetting('hours_enabled') === '1', days: geral.days || [], start: geral.start || null, end: geral.end || null },
  };
}

export function saveHorario(actor, canal, b = {}) {
  gestor(actor);
  if (!CANAIS_HORARIO[canal]) throw new AtdError('Canal inválido (whatsapp ou site).', 404, 'NAO_ENCONTRADO');
  const cur = shape(canal, ruleRow(canal));
  const days = b.days !== undefined ? cleanDays(b.days) : cur.days;
  const message = b.message !== undefined ? String(b.message || '').trim().slice(0, 1000) : cur.message;
  let repeat = cur.repeat_min;
  if (b.repeat_min !== undefined) {
    repeat = Math.round(Number(b.repeat_min));
    if (!Number.isFinite(repeat) || repeat < 30 || repeat > 4320) throw new AtdError('Intervalo para repetir a mensagem: de 30 a 4320 minutos (72 h).');
  }
  const enabled = b.enabled !== undefined ? !!b.enabled : cur.enabled;
  if (enabled) {
    if (!message) throw new AtdError('Escreva a mensagem fora do horário antes de ligar (o sistema não usa texto padrão).');
    if (message.includes(RASCUNHO_MARCA)) throw new AtdError('A mensagem ainda é o rascunho: revise o texto e apague a marca "[RASCUNHO…]" antes de ligar.', 400, 'RASCUNHO');
    if (!Object.keys(days).length) throw new AtdError('Marque pelo menos um dia de funcionamento.');
  }
  db.prepare(`INSERT INTO atd_channel_hours (company_id, canal, enabled, days_json, message, repeat_min, updated_by, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(company_id, canal) DO UPDATE SET enabled = excluded.enabled, days_json = excluded.days_json,
    message = excluded.message, repeat_min = excluded.repeat_min, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
    .run(ATD_COMPANY, canal, enabled ? 1 : 0, JSON.stringify(days), message || null, repeat, actor.user.id, nowS());
  audit(ATD_COMPANY, { type: 'user', id: actor.user.id }, 'atendimento.horario_canal', 'atd_channel_hours', canal, { enabled, days, repeat_min: repeat });
  return shape(canal, ruleRow(canal));
}

/** Dia da semana e HH:MM no fuso configurado (padrão Cuiabá). */
export function localDayHm(ms) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: getSetting('timezone') || 'America/Cuiaba', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { day: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday), hm: `${p.hour}:${p.minute}` };
}

/** Regra LIGADA do canal da conversa, ou null (sem regra: vale o horário geral do robô). */
export function regraDoChat(chatId) {
  const canal = canalDoChat(chatId);
  if (!canal) return null;
  const r = ruleRow(canal);
  return r?.enabled ? { ...shape(canal, r) } : null;
}

/** O canal está aberto agora? Devolve null quando o canal não tem regra ligada (quem chama usa o horário geral). */
export function abertoNoCanal(chatId, ms = deps.now()) {
  const r = regraDoChat(chatId);
  if (!r) return null;
  const { day, hm } = localDayHm(ms);
  const v = r.days[day];
  return !!(v && hm >= v[0] && hm < v[1]);
}

/**
 * Fora do horário do canal: manda a mensagem do gestor, no máximo uma vez por intervalo para a mesma conversa.
 * Devolve 'enviada' | 'repetida' (dentro do intervalo) | 'aberto' | null (canal sem regra ligada). Nunca lança.
 */
export async function avisarForaDoHorario(chatId, send) {
  try {
    const r = regraDoChat(chatId);
    if (!r) return null;
    if (abertoNoCanal(chatId)) return 'aberto';
    const t = nowS();
    const ok = db.transaction(() => {
      const last = db.prepare('SELECT MAX(sent_at) FROM atd_offhours_log WHERE chat_id = ?').pluck().get(chatId);
      if (last && t - last < r.repeat_min * 60) return false;
      db.prepare('INSERT INTO atd_offhours_log (company_id, chat_id, canal, sent_at) VALUES (?, ?, ?, ?)').run(ATD_COMPANY, chatId, r.canal, t);
      return true;
    })();
    if (!ok) return 'repetida';
    await send(chatId, r.message.replaceAll('{horario}', r.horario));
    return 'enviada';
  } catch (err) {
    console.error('Atendimento (fora do horário por canal):', err.message);
    return null;
  }
}

/** Quantas mensagens fora do horário foram enviadas (por canal) desde `from` (segundos). */
export function enviosForaDoHorario(actor, { from } = {}) {
  gestor(actor);
  const f = Number(from) || nowS() - 30 * 86400;
  return db.prepare('SELECT canal, COUNT(*) AS enviadas FROM atd_offhours_log WHERE company_id = ? AND sent_at >= ? GROUP BY canal').all(ATD_COMPANY, f);
}

// ---------------------------------------------------------------- etiquetas por equipe
const userDepts = (userId) => db.prepare('SELECT department_id FROM user_departments WHERE user_id = ?').all(userId).map((r) => r.department_id);
const vêTodas = (user) => !user || user.role === 'admin' || user.is_superadmin || can({ type: 'user', user }, 'atendimento.gerir');

/** Etiquetas que a pessoa vê e usa: gerais + as dos setores dela (sem setor, gestor ou administrador: todas). */
export function tagsVisiveis(user) {
  const all = db.prepare(`SELECT t.*, d.name AS department_name FROM tags t LEFT JOIN departments d ON d.id = t.department_id ORDER BY t.name`).all();
  if (vêTodas(user)) return all;
  const mine = userDepts(user.id);
  if (!mine.length) return all;
  return all.filter((t) => t.department_id == null || mine.includes(t.department_id));
}

/** Id da etiqueta para o filtro da lista de conversas (só se a pessoa puder ver a etiqueta), ou null. */
export function tagParaFiltro(user, raw) {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) return null;
  return tagsVisiveis(user).some((t) => t.id === id) ? id : null;
}

/**
 * 115: ids das etiquetas que a pessoa NÃO vê (de outra equipe), ou null quando ela vê todas (gestor, administrador,
 * atendente sem setor). Mesma regra de tagsVisiveis.
 */
function tagsOcultas(user) {
  if (vêTodas(user)) return null;
  const mine = userDepts(user.id);
  if (!mine.length) return null;
  const ids = db.prepare(`SELECT id FROM tags WHERE department_id IS NOT NULL AND department_id NOT IN (${mine.map(() => '?').join(',')})`).pluck().all(...mine);
  return ids.length ? new Set(ids) : null;
}

/**
 * 115: a conversa como a pessoa deve ver no CARTÃO (lista, cabeçalho, tempo real): sem as etiquetas de outras equipes.
 * Não muda nada no banco (setChatTags continua mantendo essas etiquetas) e não altera o objeto recebido (devolve cópia).
 */
export function cartaoPara(user, chat) {
  if (!user || !chat || !Array.isArray(chat.tags) || !chat.tags.length) return chat;
  const hide = tagsOcultas(user);
  if (!hide) return chat;
  const tags = chat.tags.filter((t) => !hide.has(t.id));
  return tags.length === chat.tags.length ? chat : { ...chat, tags };
}

/**
 * 115: middleware das rotas /api/chats: toda resposta que traz conversa(s) (lista, { chat }, a própria conversa)
 * sai sem as etiquetas de outras equipes, para a pessoa logada (req.user, definido pelo auth da rota).
 */
export function etiquetasDoCartao(req, res, next) {
  const json = res.json.bind(res);
  const one = (c) => (c && typeof c === 'object' && typeof c.id === 'string' && Array.isArray(c.tags) ? cartaoPara(req.user, c) : c);
  res.json = (body) => {
    try {
      if (req.user && body && typeof body === 'object') {
        if (Array.isArray(body)) body = body.map(one);
        else if (body.chat) body = { ...body, chat: one(body.chat) };
        else body = one(body);
      }
    } catch { /* nunca derruba a resposta por causa do filtro */ }
    return json(body);
  };
  next();
}

/** Marca as etiquetas visíveis da conversa; as de outras equipes que ela já tinha ficam. */
export function setChatTags(user, chatId, ids) {
  const visiveis = new Set(tagsVisiveis(user).map((t) => t.id));
  const want = (Array.isArray(ids) ? ids : []).map(Number).filter((n) => Number.isInteger(n) && visiveis.has(n));
  db.transaction(() => {
    const atuais = db.prepare('SELECT tag_id FROM chat_tags WHERE chat_id = ?').all(chatId).map((r) => r.tag_id);
    for (const t of atuais) if (visiveis.has(t) && !want.includes(t)) db.prepare('DELETE FROM chat_tags WHERE chat_id = ? AND tag_id = ?').run(chatId, t);
    for (const t of want) db.prepare('INSERT OR IGNORE INTO chat_tags (chat_id, tag_id) VALUES (?, ?)').run(chatId, t);
  })();
}

/** Cria etiqueta (qualquer atendente, como antes). Com setor: só gestor ou quem é do setor. Devolve a lista visível. */
export function createTag(user, b = {}) {
  const name = String(b.name || '').trim().slice(0, 40);
  const color = /^#[0-9a-f]{6}$/i.test(b.color || '') ? b.color : '#128c7e';
  if (!name) throw new AtdError('Informe o nome da etiqueta');
  let dep = null;
  if (b.department_id != null && b.department_id !== '') {
    dep = Number(b.department_id);
    if (!setorPertence(ATD_COMPANY, dep)) throw new AtdError('Setor não encontrado.'); // 210: setor próprio de outra empresa não entra
    if (!vêTodas(user) && !userDepts(user.id).includes(dep)) throw new AtdError('Você só cria etiquetas dos seus setores.', 403, 'SEM_PERMISSAO');
  }
  const r = db.prepare('INSERT OR IGNORE INTO tags (name, color, department_id) VALUES (?, ?, ?)').run(name, color, dep);
  if (r.changes) audit(ATD_COMPANY, { type: 'user', id: user.id }, 'atendimento.etiqueta_criar', 'tag', r.lastInsertRowid, { name, department_id: dep });
  return tagsVisiveis(user);
}

/** Gestor: define a equipe da etiqueta (vazio = todas). */
export function setTagDept(actor, id, departmentId) {
  gestor(actor);
  const t = db.prepare('SELECT * FROM tags WHERE id = ?').get(Number(id));
  if (!t) throw new AtdError('Etiqueta não encontrada.', 404, 'NAO_ENCONTRADO');
  const dep = departmentId == null || departmentId === '' ? null : Number(departmentId);
  if (dep != null && !db.prepare('SELECT 1 FROM departments WHERE id = ?').get(dep)) throw new AtdError('Setor não encontrado.');
  db.prepare('UPDATE tags SET department_id = ? WHERE id = ?').run(dep, t.id);
  audit(ATD_COMPANY, { type: 'user', id: actor.user.id }, 'atendimento.etiqueta_setor', 'tag', t.id, { name: t.name, de: t.department_id ?? null, para: dep });
  return { id: t.id, name: t.name, department_id: dep };
}

export function listTagsGestor(actor) {
  gestor(actor);
  return db.prepare(`SELECT t.*, d.name AS department_name, (SELECT COUNT(*) FROM chat_tags ct WHERE ct.tag_id = t.id) AS conversas
    FROM tags t LEFT JOIN departments d ON d.id = t.department_id ORDER BY t.name`).all();
}

// ---------------------------------------------------------------- rotas (/api/atendimento, junto com src/atendimento-avancado.js)
export function atendimentoCanaisRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Atendimento (canais):', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  r.get('/horarios', auth, wrap((req) => listHorarios(actor(req))));
  r.put('/horarios/:canal', auth, wrap((req) => saveHorario(actor(req), req.params.canal, req.body || {})));
  r.get('/horarios/envios', auth, wrap((req) => ({ list: enviosForaDoHorario(actor(req), { from: req.query.from }) })));
  r.get('/etiquetas', auth, wrap((req) => ({ list: listTagsGestor(actor(req)) })));
  r.put('/etiquetas/:id/setor', auth, wrap((req) => setTagDept(actor(req), req.params.id, req.body?.department_id)));
  return r;
}
