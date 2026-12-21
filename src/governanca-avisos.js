// ---------------------------------------------------------------------------
// SAL GOVERNANCE — avisos ativos de vencimento (migração 109_gov_avisos).
//  Lembra o responsável, por notificação no celular/computador (push) e — se a empresa ligar — pelo WhatsApp DA
//  PRÓPRIA PESSOA (telefone do cadastro de usuário), de:
//    - OBRIGAÇÕES SOCIETÁRIAS pendentes dentro da antecedência de alerta de cada uma (alert_days) ou já vencidas
//      (responsável = owner_id da obrigação);
//    - AÇÕES 5W2H abertas/em andamento que vencem em até N dias (configurável, padrão 3) ou já atrasadas
//      (responsável = "quem" da ação).
//  Regras:
//    - DESLIGADO por padrão. Quem tem "Governança: gerenciar" (HUMAN_ONLY) liga, escolhe o que avisar, os dias das
//      ações e se manda também pelo WhatsApp. O Lion não configura, não roda e não recebe nada.
//    - UMA VEZ POR ITEM, POR PESSOA, POR DIA E POR CANAL (gov_alert_log com índice único). Nada é apagado.
//    - Só no horário comercial de Cuiabá (7h às 19h); o servidor confere a cada 30 minutos.
//    - Item sem responsável, responsável inativo ou de outra empresa: não avisa (conta como "sem responsável").
//    - WhatsApp: só com o WhatsApp da empresa conectado e telefone cadastrado no usuário; falha fica no registro.
//    - O texto leva só o necessário (código, título, prazo): nenhum dado de cliente.
//    - Não muda nada nas obrigações nem nas ações.
// Documentação: docs/GOVERNANCA.md (seção "Avisos ativos").
// ---------------------------------------------------------------------------
import { db } from './db.js';
import { migration } from './core/migrate.js';
import { audit, companySetting, setCompanySetting } from './core/tenancy.js';
import { PermissionError, can } from './core/permissions.js';
import { getSender } from './avisos.js';
import { whatsappDaEmpresa } from './core/canal-empresa.js'; // 172 (P-49)

migration('109_gov_avisos', (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS gov_alert_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    kind TEXT NOT NULL,                          -- obrigacao | acao
    item_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    day TEXT NOT NULL,                           -- AAAA-MM-DD (Cuiabá)
    channel TEXT NOT NULL,                       -- push | whatsapp
    status TEXT NOT NULL DEFAULT 'enviando',     -- enviando | enviado | sem_aparelho | falhou
    error TEXT,
    created_at INTEGER NOT NULL,
    UNIQUE (company_id, kind, item_id, user_id, day, channel)
  );
  CREATE INDEX IF NOT EXISTS idx_gov_alert_log ON gov_alert_log(company_id, day);`);
});

const KEY = 'governanca.avisos';
export const DEFAULTS = { ativo: false, obrigacoes: true, acoes: true, dias_acoes: 3, whatsapp: false };
export const HOURS = { start: 7, end: 19 };
const now = () => Math.floor(Date.now() / 1000);
const truthy = (v) => v === true || v === 1 || v === '1' || v === 'true' || v === 'on' || v === 'sim';
const fail = (msg, status = 400, code = 'INVALIDO') => Object.assign(new Error(msg), { status, code });
const brDate = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
const addDays = (iso, n) => { const x = new Date(`${iso}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const digits = (v) => String(v || '').replace(/\D/g, '');
const code = (p, n) => `${p}-${String(n).padStart(4, '0')}`;
const hasTable = (n) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(n);
/** Dia (AAAA-MM-DD) e hora em Cuiabá (UTC−4, sem horário de verão). */
export function cuiaba(ms = Date.now()) {
  const x = new Date(ms - 4 * 3600 * 1000);
  return { day: x.toISOString().slice(0, 10), hour: x.getUTCHours() };
}

function manager(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('O Lion (IA) não acessa a governança: os avisos são configurados por pessoas.');
  if (!can(actor, 'governanca.gerenciar')) throw new PermissionError('Sem permissão: Governança (gerenciar)');
  return actor.user;
}

export function getConfig(cid) {
  let c = {};
  try { c = JSON.parse(companySetting(cid, KEY, '{}') || '{}'); } catch { c = {}; }
  return { ...DEFAULTS, ...c };
}
export function configView(cid, actor) {
  manager(actor);
  const c = getConfig(cid);
  const day = cuiaba().day;
  const pend = dueItems(cid, day, { ...c, obrigacoes: true, acoes: true });
  const semTelefone = c.whatsapp ? [...new Set(pend.map((i) => i.user_id).filter(Boolean))].filter((id) => !digits(db.prepare('SELECT phone FROM users WHERE id = ?').pluck().get(id))).length : 0;
  return {
    ...c, horario: `${HOURS.start}h às ${HOURS.end}h (Cuiabá)`,
    hoje: { obrigacoes: pend.filter((i) => i.kind === 'obrigacao').length, acoes: pend.filter((i) => i.kind === 'acao').length, sem_responsavel: pend.filter((i) => !i.user_id).length, responsaveis_sem_telefone: semTelefone },
    registro: db.prepare(`SELECT l.kind, l.item_id, l.day, l.channel, l.status, l.error, l.created_at, u.name AS user_name FROM gov_alert_log l LEFT JOIN users u ON u.id = l.user_id
      WHERE l.company_id = ? ORDER BY l.id DESC LIMIT 100`).all(cid),
  };
}
export function saveConfig(cid, actor, b = {}) {
  const u = manager(actor);
  const next = { ...getConfig(cid) };
  for (const k of ['ativo', 'obrigacoes', 'acoes', 'whatsapp']) if (b[k] !== undefined) next[k] = truthy(b[k]);
  if (b.dias_acoes !== undefined) {
    const n = Number(b.dias_acoes);
    if (!Number.isInteger(n) || n < 0 || n > 30) throw fail('Ações: avisar de 0 a 30 dias antes do prazo');
    next.dias_acoes = n;
  }
  if (next.ativo && !next.obrigacoes && !next.acoes) throw fail('Escolha o que avisar: obrigações, ações ou as duas');
  next.atualizado_por = u.id; next.atualizado_em = now();
  setCompanySetting(cid, KEY, JSON.stringify(next));
  audit(cid, { type: 'user', id: u.id }, 'governanca.avisos_config', 'company', cid, { ativo: next.ativo, obrigacoes: next.obrigacoes, acoes: next.acoes, dias_acoes: next.dias_acoes, whatsapp: next.whatsapp });
  return configView(cid, actor);
}

/** Itens que pedem aviso hoje (sem mandar nada). user_id null = sem responsável válido. */
export function dueItems(cid, day, c = getConfig(cid)) {
  const out = [];
  const validUser = (id) => (id ? db.prepare('SELECT id FROM users WHERE id = ? AND company_id = ? AND active = 1').pluck().get(Number(id), cid) || null : null);
  if (c.obrigacoes && hasTable('gov_obligations')) {
    for (const o of db.prepare("SELECT id, title, due_date, alert_days, owner_id FROM gov_obligations WHERE company_id = ? AND status = 'pendente' AND due_date <= ? ORDER BY due_date LIMIT 500").all(cid, addDays(day, 366))) {
      if (addDays(o.due_date, -Number(o.alert_days || 0)) > day) continue; // fora da antecedência de alerta
      const late = o.due_date < day;
      out.push({ kind: 'obrigacao', id: o.id, user_id: validUser(o.owner_id), due: o.due_date, late,
        title: `${late ? '⚠️ Obrigação vencida' : '🏛️ Obrigação vencendo'}: ${o.title}`.slice(0, 120),
        body: `${o.title} — ${late ? `venceu em ${brDate(o.due_date)}` : o.due_date === day ? 'vence HOJE' : `vence em ${brDate(o.due_date)}`}. Registre o cumprimento em 🏛️ Governança › Obrigações.`.slice(0, 240) });
    }
  }
  if (c.acoes && hasTable('gov_actions')) {
    for (const a of db.prepare("SELECT id, number, what, due_date, who_id FROM gov_actions WHERE company_id = ? AND status IN ('aberta','andamento') AND due_date <= ? ORDER BY due_date LIMIT 500").all(cid, addDays(day, Number(c.dias_acoes) || 0))) {
      const late = a.due_date < day;
      out.push({ kind: 'acao', id: a.id, user_id: validUser(a.who_id), due: a.due_date, late,
        title: `${late ? '⚠️ Ação atrasada' : '📌 Ação vencendo'}: ${code('AC', a.number)}`,
        body: `${code('AC', a.number)} · ${a.what} — ${late ? `prazo era ${brDate(a.due_date)}` : a.due_date === day ? 'prazo HOJE' : `prazo ${brDate(a.due_date)}`}. Veja em 🏛️ Governança › Plano de ação.`.slice(0, 240) });
    }
  }
  return out;
}

const realDeps = {
  push: async (ids, payload) => { const m = await import('./push.js'); return m.notifyUsers(ids, payload); },
  wa: () => getSender(),
};

/**
 * Manda os avisos devidos de UMA empresa. deps (push, wa) e ms injetáveis para teste. force = ignora o horário.
 * Nunca lança por um item: falha fica no registro e o resto segue.
 */
export async function runCompany(cid, { ms = Date.now(), force = false, deps = {} } = {}) {
  const c = getConfig(cid);
  const res = { enviados: 0, ja_avisados: 0, sem_responsavel: 0, sem_aparelho: 0, falhas: 0 };
  if (!c.ativo) return { ...res, desligado: true };
  const { day, hour } = cuiaba(ms);
  if (!force && (hour < HOURS.start || hour >= HOURS.end)) return { ...res, fora_do_horario: true };
  const push = deps.push || realDeps.push;
  const wa = deps.wa !== undefined ? deps.wa : realDeps.wa();
  const ins = db.prepare("INSERT OR IGNORE INTO gov_alert_log (company_id, kind, item_id, user_id, day, channel, status, created_at) VALUES (?, ?, ?, ?, ?, ?, 'enviando', ?)");
  const mark = (id, status, error = null) => db.prepare('UPDATE gov_alert_log SET status = ?, error = ? WHERE id = ?').run(status, error, id);
  const subs = hasTable('push_subscriptions') ? db.prepare('SELECT COUNT(*) FROM push_subscriptions WHERE user_id = ?').pluck() : null;
  for (const it of dueItems(cid, day, c)) {
    if (!it.user_id) { res.sem_responsavel++; continue; }
    const channels = ['push', ...(c.whatsapp && whatsappDaEmpresa(cid) ? ['whatsapp'] : [])]; // 172 (P-49): outra empresa só push
    for (const ch of channels) {
      const r = ins.run(cid, it.kind, it.id, it.user_id, day, ch, now());
      if (!r.changes) { res.ja_avisados++; continue; }
      const logId = Number(r.lastInsertRowid);
      try {
        if (ch === 'push') {
          if (subs && !subs.get(it.user_id)) { mark(logId, 'sem_aparelho', 'sem notificações ativadas no aparelho'); res.sem_aparelho++; continue; }
          await push([it.user_id], { title: it.title, body: it.body });
        } else {
          const phone = db.prepare('SELECT phone FROM users WHERE id = ?').pluck().get(it.user_id);
          if (!digits(phone)) throw new Error('usuário sem telefone cadastrado');
          if (!wa || !wa.connected?.()) throw new Error('WhatsApp da empresa não conectado');
          const jid = await wa.check(phone);
          if (!jid) throw new Error('o telefone do usuário não tem WhatsApp');
          await wa.send(jid, `${it.title}\n${it.body}\n\n_Aviso automático da Governança (pode ser desligado em 🏛️ Governança › Avisos)._`);
        }
        mark(logId, 'enviado'); res.enviados++;
      } catch (err) {
        mark(logId, 'falhou', String(err?.message || err).slice(0, 200)); res.falhas++;
      }
    }
  }
  return res;
}

/** Todas as empresas com o aviso ligado (servidor, a cada 30 minutos). */
export async function runAll(opts = {}) {
  let total = 0;
  for (const r of db.prepare('SELECT company_id, value FROM company_settings WHERE key = ?').all(KEY)) {
    try { if (JSON.parse(r.value || '{}').ativo) total += (await runCompany(r.company_id, opts)).enviados; } catch (err) { console.error('Governança (avisos):', err.message); }
  }
  return total;
}

/** Botão "Rodar agora" (ignora o horário; continua uma vez por item/dia/canal). */
export async function runNow(cid, actor, deps = {}) {
  const u = manager(actor);
  if (!getConfig(cid).ativo) throw fail('Ligue os avisos antes de rodar.', 409, 'DESLIGADO');
  const r = await runCompany(cid, { force: true, deps });
  audit(cid, { type: 'user', id: u.id }, 'governanca.avisos_rodar', 'company', cid, r);
  return r;
}

let timer = null;
export function startGovAvisos() {
  if (timer) return;
  timer = setInterval(() => { runAll().catch((err) => console.error('Governança (avisos):', err.message)); }, 30 * 60 * 1000);
  timer.unref?.();
}

/** Rotas em /api/governanca/avisos (montadas por governancaRouter). */
export function govAvisosRoutes(r, { auth, actor, cid, b }) {
  const send = (fn) => async (req, res) => {
    try { res.json(await fn(req)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500) console.error('Governança (avisos):', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  r.get('/avisos', auth, send((req) => configView(cid(req), actor(req))));
  r.put('/avisos', auth, send((req) => saveConfig(cid(req), actor(req), b(req))));
  r.post('/avisos/rodar', auth, send((req) => runNow(cid(req), actor(req))));
}
