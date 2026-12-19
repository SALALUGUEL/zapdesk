// ---------------------------------------------------------------------------
// SAL DOCS — aviso automático de vencimento de documentos (migração 106_ged_avisos).
//
//  - DESLIGADO por padrão. Quem tem "Documentos da empresa: gerenciar" (ged.gerenciar, HUMAN_ONLY) liga, escolhe
//    a antecedência e o responsável padrão. O Lion não configura nem roda.
//  - Uma vez por hora o servidor confere, em cada empresa com o aviso ligado, os documentos que vencem entre hoje e
//    a antecedência e cria UMA tarefa em 📋 Tarefas para o responsável, com prazo na validade.
//  - Uma vez por documento e vencimento: (fonte, documento, validade) fica gravado em ged_expiry_notices. Renovou
//    (validade nova)? O próximo vencimento gera um aviso novo. Nada é apagado.
//  - Documento JÁ vencido quando o aviso é ligado não gera tarefa (evita uma enxurrada): ele aparece na aba
//    ⏰ Vencimentos e a pessoa usa o botão "📋 Tarefa de renovação".
//  - Fontes:
//      * Repositório (ged_documents ativos): antecedência do próprio documento ("aviso com N dias", alert_days);
//        responsável = o do documento, ou o responsável padrão. Se já houver tarefa de renovação aberta, não
//        cria outra; a tarefa criada vira a "tarefa de renovação" do documento (o botão respeita "uma por vez").
//      * Módulos com validade (Empresas, RH, certidões das Licitações, apólices, contratos de licença e
//        certificados da Qualidade): só se "incluir os módulos" estiver ligado; antecedência = a configurada;
//        responsável = o padrão, e só se ele tiver a permissão do módulo (senão o aviso não é criado e conta
//        como "sem permissão", para não mostrar dado de um módulo a quem não pode ver).
//  - A tarefa é criada em nome de quem ligou o aviso (fica na auditoria como tarefa.criada + ged.aviso_vencimento).
//    Se essa pessoa for desativada, os avisos param até alguém salvar a configuração de novo.
// Documentação: docs/SAL-DOCS.md (seção 5).
// ---------------------------------------------------------------------------
import { db } from '../db.js';
import { migration } from '../core/migrate.js';
import { audit, companySetting, setCompanySetting } from '../core/tenancy.js';
import { PermissionError, can } from '../core/permissions.js';
import { createTask } from '../tarefas.js';
import { today, addDays, code, CATEGORIES } from './store.js';
import { expiringSourcesFor } from './indice.js';

migration('106_ged_avisos', (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS ged_expiry_notices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    source TEXT NOT NULL,                       -- ged | empresas | rh | licitacoes | apolices | …
    item_id INTEGER NOT NULL,
    expires_at TEXT NOT NULL,                   -- AAAA-MM-DD do vencimento avisado
    task_id INTEGER,
    assignee_id INTEGER,
    created_at INTEGER NOT NULL,
    UNIQUE (company_id, source, item_id, expires_at)
  )`);
});

const KEY = 'ged.aviso_vencimento';
export const DEFAULTS = { ativo: false, dias: 30, responsavel_id: null, incluir_modulos: false };
const now = () => Math.floor(Date.now() / 1000);
const brDate = (iso) => (iso ? iso.split('-').reverse().join('/') : '');

function manager(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Somente pessoas configuram o aviso de vencimento. O Lion não tem acesso.');
  if (!can(actor, 'ged.gerenciar')) throw new PermissionError('Sem permissão: Documentos da empresa (gerenciar)');
  return actor.user;
}
const fail = (msg, status = 400, codeStr = 'INVALIDO') => Object.assign(new Error(msg), { status, code: codeStr });
const userRow = (cid, id) => (id ? db.prepare('SELECT * FROM users WHERE id = ? AND company_id = ?').get(Number(id), cid) : null);
const asActor = (u) => ({ type: 'user', user: u });

export function getConfig(cid) {
  let c = {};
  try { c = JSON.parse(companySetting(cid, KEY, '{}') || '{}'); } catch { c = {}; }
  return { ...DEFAULTS, ...c };
}

export function configView(cid, actor) {
  manager(actor);
  const c = getConfig(cid);
  const name = (id) => (id ? db.prepare('SELECT name FROM users WHERE id = ?').pluck().get(id) || null : null);
  const last = db.prepare('SELECT COUNT(*) AS n, MAX(created_at) AS ultimo FROM ged_expiry_notices WHERE company_id = ?').get(cid);
  return {
    ...c, responsavel_nome: name(c.responsavel_id), ligado_por_nome: name(c.ligado_por),
    avisos_criados: last.n, ultimo_aviso_em: last.ultimo || null,
    usuarios: db.prepare('SELECT id, name FROM users WHERE company_id = ? AND active = 1 ORDER BY name').all(cid),
  };
}

export function saveConfig(cid, actor, b = {}) {
  const u = manager(actor);
  const cur = getConfig(cid);
  const next = { ...cur };
  if (b.ativo !== undefined) next.ativo = b.ativo === true || b.ativo === 1 || b.ativo === '1' || b.ativo === 'true';
  if (b.dias !== undefined) {
    const n = Number(b.dias);
    if (!Number.isInteger(n) || n < 1 || n > 180) throw fail('Antecedência: de 1 a 180 dias');
    next.dias = n;
  }
  if (b.responsavel_id !== undefined) {
    if (b.responsavel_id === null || b.responsavel_id === '') next.responsavel_id = null;
    else {
      const r = userRow(cid, b.responsavel_id);
      if (!r || !r.active) throw fail('Responsável padrão: escolha uma pessoa ativa desta empresa');
      next.responsavel_id = r.id;
    }
  }
  if (b.incluir_modulos !== undefined) next.incluir_modulos = !!(b.incluir_modulos === true || b.incluir_modulos === 1 || b.incluir_modulos === '1' || b.incluir_modulos === 'true');
  next.ligado_por = u.id; // as tarefas automáticas saem em nome de quem salvou por último
  next.atualizado_em = now();
  setCompanySetting(cid, KEY, JSON.stringify(next));
  audit(cid, { type: 'user', id: u.id }, 'ged.aviso_vencimento_config', 'company', cid, { ativo: next.ativo, dias: next.dias, responsavel_id: next.responsavel_id, incluir_modulos: next.incluir_modulos });
  return configView(cid, actor);
}

/**
 * Cria as tarefas devidas de UMA empresa. Devolve um resumo. `day` (AAAA-MM-DD) só para testes.
 * Nunca lança por causa de um documento: erro num item conta em `erros` e o resto segue.
 */
export function runNotices(cid, { day = today(), force = false } = {}) {
  const c = getConfig(cid);
  const out = { criadas: 0, ja_avisados: 0, sem_responsavel: 0, sem_permissao: 0, com_tarefa_aberta: 0, erros: 0 };
  if (!c.ativo && !force) return { ...out, desligado: true };
  const by = userRow(cid, c.ligado_por);
  if (!by || !by.active) return { ...out, sem_autor: true };
  const creator = asActor(by);
  const seen = db.prepare('SELECT 1 FROM ged_expiry_notices WHERE company_id = ? AND source = ? AND item_id = ? AND expires_at = ?');
  const mark = db.prepare('INSERT INTO ged_expiry_notices (company_id, source, item_id, expires_at, task_id, assignee_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const fallback = userRow(cid, c.responsavel_id);
  const fallbackOk = fallback && fallback.active ? fallback : null;

  const notify = (source, item, assignee, title, description, after = null) => {
    if (seen.get(cid, source, item.id, item.expires_at)) { out.ja_avisados++; return; }
    try {
      db.transaction(() => {
        const task = createTask(cid, creator, { title: title.slice(0, 160), description, assignee_id: assignee.id, due_date: item.expires_at, priority: 'normal' });
        mark.run(cid, source, item.id, item.expires_at, task.id, assignee.id, now());
        if (after) after(task);
        audit(cid, { type: 'system', id: 'ged.avisos' }, 'ged.aviso_vencimento', source === 'ged' ? 'ged_document' : source, item.id, { fonte: source, validade: item.expires_at, tarefa: task.id, responsavel: assignee.id });
      })();
      out.criadas++;
    } catch (err) {
      out.erros++;
      console.error('SAL DOCS (aviso de vencimento):', err.message);
    }
  };

  // 1) Repositório: antecedência do documento
  const docs = db.prepare(`SELECT id, number, title, category, expires_at, alert_days, responsible_id, renewal_task_id FROM ged_documents
    WHERE company_id = ? AND status = 'ativo' AND expires_at IS NOT NULL AND expires_at >= ? AND expires_at <= ?`).all(cid, day, addDays(day, 365));
  for (const x of docs) {
    if (x.expires_at > addDays(day, Number(x.alert_days ?? c.dias))) continue;
    if (seen.get(cid, 'ged', x.id, x.expires_at)) { out.ja_avisados++; continue; }
    if (x.renewal_task_id && db.prepare("SELECT 1 FROM tasks WHERE id = ? AND status NOT IN ('concluida','cancelada')").get(x.renewal_task_id)) { out.com_tarefa_aberta++; continue; }
    const resp = userRow(cid, x.responsible_id);
    const assignee = resp && resp.active ? resp : fallbackOk;
    if (!assignee) { out.sem_responsavel++; continue; }
    notify('ged', x, assignee,
      `Renovar ${CATEGORIES[x.category] || 'documento'}: ${x.title} (${code(x.number)})`,
      `Aviso automático: o documento ${code(x.number)} vence em ${brDate(x.expires_at)}. Ao renovar, anexe a versão nova em 🗂️ Documentos (a anterior fica guardada).`,
      (task) => db.prepare('UPDATE ged_documents SET renewal_task_id = ?, updated_at = ? WHERE id = ?').run(task.id, now(), x.id));
  }

  // 2) Módulos com validade (opcional): antecedência configurada, responsável padrão com a permissão do módulo
  if (c.incluir_modulos) {
    const limit = addDays(day, c.dias);
    for (const src of expiringSourcesFor(cid)) {
      let rows;
      try { rows = db.prepare(`${src.select}${src.extraExp} AND ${src.expCol} IS NOT NULL AND ${src.expCol} >= ? AND ${src.expCol} <= ? ORDER BY ${src.expCol} LIMIT 500`).all(cid, day, limit); } catch (err) { out.erros++; console.error('SAL DOCS (aviso de vencimento):', err.message); continue; }
      for (const r of rows) {
        const x = src.shape(r);
        const item = { id: r.id, expires_at: x.expires_at };
        if (seen.get(cid, src.key, item.id, item.expires_at)) { out.ja_avisados++; continue; }
        if (!fallbackOk) { out.sem_responsavel++; continue; }
        if (!src.allowed(asActor(fallbackOk), cid)) { out.sem_permissao++; continue; }
        notify(src.key, item, fallbackOk,
          `Renovar: ${x.title}${x.owner ? ` — ${x.owner}` : ''}`,
          `Aviso automático: vence em ${brDate(x.expires_at)} (${src.label}). Renove e atualize em ${src.open.path}.`);
      }
    }
  }
  return out;
}

/** Roda agora (botão da tela). */
export function runNow(cid, actor) {
  const u = manager(actor);
  const c = getConfig(cid);
  if (!c.ativo) throw fail('Ligue o aviso automático antes de rodar.', 409, 'DESLIGADO');
  const r = runNotices(cid);
  audit(cid, { type: 'user', id: u.id }, 'ged.aviso_vencimento_rodar', 'company', cid, r);
  return r;
}

/** Todas as empresas com o aviso ligado (chamado pelo servidor a cada hora). */
export function runAll() {
  const rows = db.prepare('SELECT company_id, value FROM company_settings WHERE key = ?').all(KEY);
  let total = 0;
  for (const r of rows) {
    try { if (JSON.parse(r.value || '{}').ativo) total += runNotices(r.company_id).criadas; } catch (err) { console.error('SAL DOCS (aviso de vencimento):', err.message); }
  }
  return total;
}

let timer = null;
export function startGedAvisos() {
  if (timer) return;
  timer = setInterval(() => { try { runAll(); } catch (err) { console.error('SAL DOCS (aviso de vencimento):', err.message); } }, 60 * 60 * 1000);
  timer.unref?.();
}
