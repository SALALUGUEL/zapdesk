// ---------------------------------------------------------------------------
// SAL GOVERNANCE — CANAL DE ÉTICA / DENÚNCIA (migração 099_governanca_etica).
//  - Qualquer pessoa da equipe (logada) faz um relato, IDENTIFICADO ou ANÔNIMO.
//    Anônimo: o sistema NÃO grava quem enviou (reporter_id fica vazio), não grava o horário exato (só o dia) e não
//    registra o envio no audit_log (que guarda o horário e o ator). O acompanhamento é feito pelo PROTOCOLO + CHAVE
//    mostrados uma única vez (a chave fica só como hash SHA-256 com sal).
//  - O conteúdo (relato, envolvidos, mensagens e conclusão) fica CIFRADO no banco (AES-256-GCM, mesma chave dos
//    documentos, encrypt/decrypt de src/crm/documents.js).
//  - Só quem tem "Governança: canal de ética" (governanca.etica, HUMAN_ONLY) vê os relatos. Quem trata pode marcar
//    pessoas IMPEDIDAS num caso (ex.: a pessoa citada): o impedido deixa de ver o caso, mesmo sendo administrador.
//    Cada abertura de um caso por quem trata fica na auditoria (etica.caso_aberto).
//  - O Lion (IA) nunca acessa. Isolamento por company_id.
// Documentação: docs/GOVERNANCA.md (seção Canal de ética)
// ---------------------------------------------------------------------------
import crypto from 'node:crypto';
import { db } from './db.js';
import { comTeto, levarTeto, comLista, tetoDe } from './core/lista-teto.js'; // 221 (P-219a): listas com teto informam o total
import { migration } from './core/migrate.js';
import { audit } from './core/tenancy.js';
import { ValidationError } from './core/validate.js';
import { PermissionError, can } from './core/permissions.js';
import { encrypt, decrypt } from './crm/documents.js';

migration('099_governanca_etica', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS gov_ethics_cases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    protocol TEXT NOT NULL,                      -- ET-XXXX-XXXX
    access_salt TEXT NOT NULL, access_hash TEXT NOT NULL,  -- chave de acompanhamento (só o hash)
    category TEXT NOT NULL,
    subject TEXT,                                -- assunto curto (cifrado)
    description TEXT NOT NULL,                   -- relato (cifrado, base64)
    envolvidos TEXT,                             -- pessoas/áreas citadas (cifrado)
    anonymous INTEGER NOT NULL DEFAULT 0,
    reporter_id INTEGER,                         -- vazio quando anônimo
    status TEXT NOT NULL DEFAULT 'recebida',     -- recebida | em_apuracao | procedente | improcedente | arquivada
    assignee_id INTEGER,
    impedidos TEXT NOT NULL DEFAULT '[]',        -- usuários que não podem ver o caso (JSON)
    conclusion TEXT,                             -- conclusão (cifrada)
    created_at INTEGER NOT NULL,                 -- anônimo: só o dia (00:00 de Cuiabá)
    updated_at INTEGER NOT NULL, closed_at INTEGER,
    UNIQUE (company_id, protocol)
  );
  CREATE INDEX IF NOT EXISTS idx_gov_ethics ON gov_ethics_cases(company_id, status);
  CREATE TABLE IF NOT EXISTS gov_ethics_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    case_id INTEGER NOT NULL,
    author TEXT NOT NULL,                        -- denunciante | comite
    user_id INTEGER,                             -- quem trata (comitê) ou denunciante identificado; vazio se anônimo
    internal INTEGER NOT NULL DEFAULT 0,         -- nota interna do comitê (o denunciante não vê)
    body TEXT NOT NULL,                          -- cifrado
    at INTEGER NOT NULL                          -- mensagem do denunciante anônimo: só o dia
  );
  CREATE INDEX IF NOT EXISTS idx_gov_ethics_msg ON gov_ethics_messages(case_id, id);`);
});

export const CATEGORIAS = {
  assedio_moral: 'Assédio moral', assedio_sexual: 'Assédio sexual', discriminacao: 'Discriminação', fraude: 'Fraude, furto ou desvio',
  corrupcao: 'Corrupção ou suborno', conflito: 'Conflito de interesses', seguranca: 'Segurança e saúde no trabalho', dados: 'Mau uso ou vazamento de dados', outro: 'Outro',
};
export const STATUS = { recebida: 'Recebida', em_apuracao: 'Em apuração', procedente: 'Concluída: procedente', improcedente: 'Concluída: improcedente', arquivada: 'Arquivada (sem elementos para apurar)' };
const FECHADOS = ['procedente', 'improcedente', 'arquivada'];

const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new ValidationError(code, msg), { status });
const text = (v, max) => { const s = String(v ?? '').replace(/\r\n/g, '\n').trim(); return s ? s.slice(0, max) : null; };
const truthy = (v) => v === true || v === 1 || v === '1' || v === 'true' || v === 'on' || v === 'sim';
const userName = (id) => (id ? db.prepare('SELECT name FROM users WHERE id = ?').pluck().get(id) || `usuário ${id}` : null);
const idsOf = (json) => { try { return [...new Set((JSON.parse(json || '[]') || []).map(Number).filter(Boolean))]; } catch { return []; } };
/** Início do dia em Cuiabá (UTC−4): o horário exato do relato anônimo não é guardado. */
const dayOnly = (t = now()) => { const d = new Date((t - 4 * 3600) * 1000).toISOString().slice(0, 10); return Math.floor(Date.parse(`${d}T00:00:00-04:00`) / 1000); };
const B32 = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sem 0/O e 1/I
const randCode = (n) => Array.from(crypto.randomBytes(n), (x) => B32[x % 32]).join('');
const hashKey = (salt, key) => crypto.createHash('sha256').update(`${salt}:${String(key || '').toUpperCase().replace(/[^A-Z0-9]/g, '')}`).digest('hex');
const aad = (cid, protocol, field) => `etica:${cid}:${protocol}:${field}`;
const enc = (cid, protocol, field, value) => (value == null ? null : encrypt(Buffer.from(String(value), 'utf8'), aad(cid, protocol, field)).toString('base64'));
const dec = (cid, protocol, field, value) => { if (value == null) return null; try { return decrypt(Buffer.from(value, 'base64'), aad(cid, protocol, field)).toString('utf8'); } catch { return '[não foi possível decifrar]'; } };

function human(actor) {
  if (actor?.type === 'lion') throw new PermissionError('O Lion (IA) não acessa o canal de ética.');
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Somente funcionários usam o canal de ética.');
  return actor.user;
}
const isHandler = (actor) => can(actor, 'governanca.etica');
function handler(actor) {
  const u = human(actor);
  if (!isHandler(actor)) throw new PermissionError('Sem permissão: canal de ética (tratar relatos)');
  return u;
}
const notFound = () => fail('NAO_ENCONTRADO', 'Relato não encontrado', 404);
/** Caso visível para quem trata: mesma empresa e a pessoa não está impedida. */
function caseForHandler(cid, actor, id) {
  const u = handler(actor);
  const c = db.prepare('SELECT * FROM gov_ethics_cases WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!c || idsOf(c.impedidos).includes(Number(u.id))) throw notFound();
  return { u, c };
}
function messagesOf(c, { internas }) {
  return db.prepare(`SELECT * FROM gov_ethics_messages WHERE case_id = ? AND company_id = ?${internas ? '' : ' AND internal = 0'} ORDER BY id`).all(c.id, c.company_id)
    .map((m) => ({ id: m.id, author: m.author, internal: !!m.internal, at: m.at, body: dec(c.company_id, c.protocol, `msg:${m.id}`, m.body),
      user_name: m.author === 'comite' ? (internas ? userName(m.user_id) : 'Comitê de ética') : (c.anonymous ? 'Denunciante (anônimo)' : internas ? userName(m.user_id) : 'Você') }));
}
/** Visão do denunciante: sem notas internas, sem nomes de quem trata, sem impedidos. */
function reporterView(c) {
  return { protocol: c.protocol, category: c.category, category_label: CATEGORIAS[c.category], subject: dec(c.company_id, c.protocol, 'subject', c.subject),
    status: c.status, status_label: STATUS[c.status], anonymous: !!c.anonymous, created_at: c.created_at, updated_at: c.updated_at, closed_at: c.closed_at,
    conclusion: FECHADOS.includes(c.status) ? dec(c.company_id, c.protocol, 'conclusion', c.conclusion) : null, mensagens: messagesOf(c, { internas: false }) };
}
function handlerView(c, actor, full = false) {
  const out = { id: c.id, protocol: c.protocol, category: c.category, category_label: CATEGORIAS[c.category], status: c.status, status_label: STATUS[c.status],
    anonymous: !!c.anonymous, reporter_name: c.anonymous ? null : userName(c.reporter_id), assignee_id: c.assignee_id, assignee_name: userName(c.assignee_id),
    created_at: c.created_at, updated_at: c.updated_at, closed_at: c.closed_at, subject: dec(c.company_id, c.protocol, 'subject', c.subject),
    mensagens_novas: db.prepare("SELECT COUNT(*) FROM gov_ethics_messages WHERE case_id = ? AND author = 'denunciante' AND id > IFNULL((SELECT MAX(id) FROM gov_ethics_messages WHERE case_id = ? AND author = 'comite'), 0)").pluck().get(c.id, c.id) };
  if (!full) return out;
  return { ...out, description: dec(c.company_id, c.protocol, 'description', c.description), envolvidos: dec(c.company_id, c.protocol, 'envolvidos', c.envolvidos),
    conclusion: dec(c.company_id, c.protocol, 'conclusion', c.conclusion), impedidos: idsOf(c.impedidos).map((id) => ({ id, name: userName(id) })),
    mensagens: messagesOf(c, { internas: true }),
    tratadores: db.prepare('SELECT id, name, role, is_superadmin, permissions FROM users WHERE company_id = ? AND active = 1 ORDER BY name').all(c.company_id)
      .filter((x) => can({ type: 'user', user: x }, 'governanca.etica') && !idsOf(c.impedidos).includes(x.id)).map((x) => ({ id: x.id, name: x.name })) };
}

/** Novo relato. Devolve o protocolo e a CHAVE (só desta vez). */
export function submitReport(cid, actor, b = {}) {
  const u = human(actor);
  const category = CATEGORIAS[b.category] ? b.category : null;
  if (!category) throw fail('CATEGORIA', 'Escolha o assunto do relato');
  const description = text(b.description, 10000);
  if (!description || description.length < 20) throw fail('RELATO_CURTO', 'Descreva o que aconteceu (pelo menos 20 caracteres): o quê, quando, onde e quem estava envolvido, se souber');
  const anonymous = truthy(b.anonymous);
  const subject = text(b.subject, 160); const envolvidos = text(b.envolvidos, 1000);
  let protocol;
  do { protocol = `ET-${randCode(4)}-${randCode(4)}`; } while (db.prepare('SELECT 1 FROM gov_ethics_cases WHERE company_id = ? AND protocol = ?').get(cid, protocol));
  const key = `${randCode(5)}-${randCode(5)}-${randCode(5)}-${randCode(5)}`;
  const salt = crypto.randomBytes(16).toString('hex');
  const t = anonymous ? dayOnly() : now();
  const id = Number(db.prepare(`INSERT INTO gov_ethics_cases (company_id, protocol, access_salt, access_hash, category, subject, description, envolvidos, anonymous, reporter_id, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'recebida', ?, ?)`).run(cid, protocol, salt, hashKey(salt, key), category, enc(cid, protocol, 'subject', subject), enc(cid, protocol, 'description', description),
    enc(cid, protocol, 'envolvidos', envolvidos), anonymous ? 1 : 0, anonymous ? null : u.id, t, t).lastInsertRowid);
  // Anônimo: nada no audit_log (ele guardaria o ator e o horário exato). Identificado: registro sem o conteúdo.
  if (!anonymous) audit(cid, { type: 'user', id: u.id }, 'etica.relato_enviado', 'gov_ethics_case', id, { protocolo: protocol });
  return { protocol, chave: key, anonymous, aviso: 'Guarde o protocolo e a chave: eles não aparecem de novo. Com eles você acompanha o relato e responde ao comitê.' };
}

// ---------- denunciante
const failures = new Map(); // tentativas erradas de protocolo/chave por usuário (memória; zera em 15 min)
function checkRate(u) {
  const k = String(u.id); const t = Date.now(); const f = (failures.get(k) || []).filter((x) => t - x < 15 * 60 * 1000);
  failures.set(k, f);
  if (f.length >= 10) throw fail('MUITAS_TENTATIVAS', 'Muitas tentativas com protocolo ou chave errados. Espere 15 minutos.', 429);
  return () => { f.push(t); failures.set(k, f); };
}
function caseByKey(cid, actor, protocolo, chave) {
  const u = human(actor);
  const miss = checkRate(u);
  const p = String(protocolo || '').toUpperCase().trim();
  const c = db.prepare('SELECT * FROM gov_ethics_cases WHERE company_id = ? AND protocol = ?').get(cid, p);
  if (!c || !crypto.timingSafeEqual(Buffer.from(hashKey(c.access_salt, chave), 'hex'), Buffer.from(c.access_hash, 'hex'))) { miss(); throw fail('PROTOCOLO_OU_CHAVE', 'Protocolo ou chave não conferem', 404); }
  return c;
}
export function followByKey(cid, actor, b = {}) { return reporterView(caseByKey(cid, actor, b.protocolo, b.chave)); }
export function myReports(cid, actor) {
  const u = human(actor);
  return db.prepare('SELECT * FROM gov_ethics_cases WHERE company_id = ? AND reporter_id = ? AND anonymous = 0 ORDER BY id DESC').all(cid, u.id).map(reporterView);
}
function reporterMessage(cid, c, u, body) {
  const msg = text(body, 4000);
  if (!msg) throw fail('SEM_TEXTO', 'Escreva a mensagem');
  if (FECHADOS.includes(c.status)) throw fail('ENCERRADO', 'Este relato já foi concluído', 409);
  const t = c.anonymous ? dayOnly() : now();
  const id = Number(db.prepare("INSERT INTO gov_ethics_messages (company_id, case_id, author, user_id, internal, body, at) VALUES (?, ?, 'denunciante', ?, 0, '', ?)").run(cid, c.id, c.anonymous ? null : u.id, t).lastInsertRowid);
  db.prepare('UPDATE gov_ethics_messages SET body = ? WHERE id = ?').run(enc(cid, c.protocol, `msg:${id}`, msg), id);
  db.prepare('UPDATE gov_ethics_cases SET updated_at = ? WHERE id = ?').run(c.anonymous ? c.updated_at : now(), c.id);
  if (!c.anonymous) audit(cid, { type: 'user', id: u.id }, 'etica.mensagem_denunciante', 'gov_ethics_case', c.id, null);
  return reporterView(db.prepare('SELECT * FROM gov_ethics_cases WHERE id = ?').get(c.id));
}
export function messageByKey(cid, actor, b = {}) { const c = caseByKey(cid, actor, b.protocolo, b.chave); return reporterMessage(cid, c, actor.user, b.texto); }
export function messageMine(cid, actor, protocol, b = {}) {
  const u = human(actor);
  const c = db.prepare('SELECT * FROM gov_ethics_cases WHERE company_id = ? AND protocol = ? AND reporter_id = ? AND anonymous = 0').get(cid, String(protocol || '').toUpperCase(), u.id);
  if (!c) throw notFound();
  return reporterMessage(cid, c, u, b.texto);
}

// ---------- quem trata (governanca.etica)
export function listCases(cid, actor, { status = 'abertos' } = {}) {
  const u = handler(actor);
  const where = ['company_id = ?']; const args = [cid];
  if (status === 'abertos') where.push(`status NOT IN (${FECHADOS.map(() => '?').join(',')})`), args.push(...FECHADOS);
  else if (STATUS[status]) { where.push('status = ?'); args.push(status); }
  return ((brutas) => levarTeto(brutas, brutas
    .filter((c) => !idsOf(c.impedidos).includes(Number(u.id))).map((c) => handlerView(c, actor))))(comTeto(`SELECT * FROM gov_ethics_cases WHERE ${where.join(' AND ')} ORDER BY id DESC`, args, 500));
}
export function caseDetail(cid, actor, id) {
  const { u, c } = caseForHandler(cid, actor, id);
  audit(cid, { type: 'user', id: u.id }, 'etica.caso_aberto', 'gov_ethics_case', c.id, null);
  return handlerView(c, actor, true);
}
export function updateCase(cid, actor, id, b = {}) {
  const { u, c } = caseForHandler(cid, actor, id);
  const sets = {}; const changes = {};
  if (b.status !== undefined && b.status !== c.status) {
    if (!STATUS[b.status]) throw fail('SITUACAO_INVALIDA', 'Situação inválida');
    if (FECHADOS.includes(c.status)) throw fail('ENCERRADO', 'Caso encerrado não muda de situação', 409);
    if (FECHADOS.includes(b.status)) {
      const conclusion = text(b.conclusion, 8000);
      if (!conclusion || conclusion.length < 10) throw fail('SEM_CONCLUSAO', 'Para concluir ou arquivar, escreva a conclusão (o denunciante vê este texto)');
      sets.conclusion = enc(cid, c.protocol, 'conclusion', conclusion); sets.closed_at = now();
    }
    sets.status = b.status; changes.status = [c.status, b.status];
  }
  if (b.assignee_id !== undefined) {
    const a = b.assignee_id ? Number(b.assignee_id) : null;
    if (a) {
      const x = db.prepare('SELECT * FROM users WHERE id = ? AND company_id = ? AND active = 1').get(a, cid);
      if (!x || !can({ type: 'user', user: x }, 'governanca.etica') || idsOf(c.impedidos).includes(a)) throw fail('RESPONSAVEL', 'O responsável precisa ter "canal de ética" e não estar impedido');
    }
    if (a !== c.assignee_id) { sets.assignee_id = a; changes.responsavel = [c.assignee_id, a]; }
  }
  if (b.impedidos !== undefined) {
    const ids = [...new Set((Array.isArray(b.impedidos) ? b.impedidos : []).map(Number).filter(Boolean))];
    if (ids.includes(Number(u.id))) throw fail('IMPEDIDO_PROPRIO', 'Você não pode se marcar como impedido (peça a outra pessoa do comitê)');
    for (const i of ids) if (!db.prepare('SELECT 1 FROM users WHERE id = ? AND company_id = ?').get(i, cid)) throw fail('USUARIO_INVALIDO', 'Usuário não encontrado nesta empresa');
    const restantes = db.prepare('SELECT * FROM users WHERE company_id = ? AND active = 1').all(cid).filter((x) => can({ type: 'user', user: x }, 'governanca.etica') && !ids.includes(x.id));
    if (!restantes.length) throw fail('SEM_TRATADOR', 'Sobraria ninguém para tratar o caso');
    if (ids.includes(Number(sets.assignee_id ?? c.assignee_id))) { sets.assignee_id = null; }
    sets.impedidos = JSON.stringify(ids); changes.impedidos = ids.length;
  }
  if (!Object.keys(sets).length) return handlerView(c, actor, true);
  sets.updated_at = now();
  db.prepare(`UPDATE gov_ethics_cases SET ${Object.keys(sets).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(sets), c.id);
  audit(cid, { type: 'user', id: u.id }, 'etica.caso_alterado', 'gov_ethics_case', c.id, changes);
  const novo = db.prepare('SELECT * FROM gov_ethics_cases WHERE id = ?').get(c.id);
  if (idsOf(novo.impedidos).includes(Number(u.id))) throw notFound();
  return handlerView(novo, actor, true);
}
export function caseMessage(cid, actor, id, b = {}) {
  const { u, c } = caseForHandler(cid, actor, id);
  const msg = text(b.texto, 4000);
  if (!msg) throw fail('SEM_TEXTO', 'Escreva a mensagem');
  const internal = truthy(b.interna) ? 1 : 0;
  if (!internal && FECHADOS.includes(c.status)) throw fail('ENCERRADO', 'Caso encerrado: use uma nota interna', 409);
  const mid = Number(db.prepare("INSERT INTO gov_ethics_messages (company_id, case_id, author, user_id, internal, body, at) VALUES (?, ?, 'comite', ?, ?, '', ?)").run(cid, c.id, u.id, internal, now()).lastInsertRowid);
  db.prepare('UPDATE gov_ethics_messages SET body = ? WHERE id = ?').run(enc(cid, c.protocol, `msg:${mid}`, msg), mid);
  const st = !internal && c.status === 'recebida' ? 'em_apuracao' : c.status;
  db.prepare('UPDATE gov_ethics_cases SET status = ?, updated_at = ? WHERE id = ?').run(st, now(), c.id);
  audit(cid, { type: 'user', id: u.id }, internal ? 'etica.nota_interna' : 'etica.mensagem_comite', 'gov_ethics_case', c.id, null);
  return handlerView(db.prepare('SELECT * FROM gov_ethics_cases WHERE id = ?').get(c.id), actor, true);
}

/** Contadores (sem conteúdo): só para quem trata e sem os casos em que a pessoa está impedida. */
export function eticaResumo(cid, actor) {
  if (!isHandler(actor) || actor?.type !== 'user') return {};
  const uid = Number(actor.user.id);
  const abertos = db.prepare(`SELECT id, status, impedidos FROM gov_ethics_cases WHERE company_id = ? AND status NOT IN ('procedente','improcedente','arquivada')`).all(cid).filter((c) => !idsOf(c.impedidos).includes(uid));
  return { etica_abertos: abertos.length, etica_novos: abertos.filter((c) => c.status === 'recebida').length };
}
export function companySummary(cid) {
  return { abertos: db.prepare("SELECT COUNT(*) FROM gov_ethics_cases WHERE company_id = ? AND status NOT IN ('procedente','improcedente','arquivada')").pluck().get(cid) };
}
export function meta() { return { categorias: CATEGORIAS, status: STATUS }; }

/** Rotas penduradas no router da governança (/api/governanca/etica/...). */
export function eticaRoutes(r, { auth, wrap, actor, cid, b }) {
  r.get('/etica/meta', auth, wrap((req) => { human(actor(req)); return { ...meta(), pode_tratar: isHandler(actor(req)) }; }));
  r.post('/etica/relatos', auth, wrap((req) => submitReport(cid(req), actor(req), b(req))));
  r.get('/etica/meus', auth, wrap((req) => ({ list: myReports(cid(req), actor(req)) })));
  r.post('/etica/meus/:protocol/mensagens', auth, wrap((req) => messageMine(cid(req), actor(req), req.params.protocol, b(req))));
  r.post('/etica/acompanhar', auth, wrap((req) => followByKey(cid(req), actor(req), b(req))));
  r.post('/etica/acompanhar/mensagem', auth, wrap((req) => messageByKey(cid(req), actor(req), b(req))));
  r.get('/etica/casos', auth, wrap((req) => comLista(listCases(cid(req), actor(req), { status: String(req.query.status || 'abertos') }))));
  r.get('/etica/casos/:id', auth, wrap((req) => caseDetail(cid(req), actor(req), req.params.id)));
  r.put('/etica/casos/:id', auth, wrap((req) => updateCase(cid(req), actor(req), req.params.id, b(req))));
  r.post('/etica/casos/:id/mensagens', auth, wrap((req) => caseMessage(cid(req), actor(req), req.params.id, b(req))));
}
