// ---------------------------------------------------------------------------
// Cofre das credenciais da INSTALAÇÃO (migração 116_cofre_integracoes_antigas).
//  As integrações antigas — chave da API do Claude, senha do SMTP e segredos do canal oficial do WhatsApp — passam a
//  ficar no MESMO cofre da Central de integrações (tabela integration_credentials, empresa 1, AES-256-GCM com a chave
//  dos documentos e AAD "integracao:1:<integração>:<campo>", igual a src/integracoes.js).
//
//  Leitura com FALLBACK, para nada parar em produção:
//    - linha no cofre com valor → usa o cofre;
//    - linha no cofre revogada → credencial apagada de propósito (não volta para o lugar antigo);
//    - sem linha, ou valor do cofre ilegível (chave dos documentos trocada) → lê o lugar antigo (ajuste de sempre).
//  Quem decide a prioridade em relação às variáveis de ambiente é cada módulo (ai.js, mailer.js, segredos.js).
//
//  Gravar/apagar continua nas telas de sempre (Ajustes › IA, Solicitações › E-mail, Ajustes › Canal oficial), que
//  agora gravam aqui e limpam o ajuste antigo. O valor NUNCA vai para log, auditoria ou resposta de API: a auditoria
//  e o log da integração recebem só o campo e a versão.
// Documentação: docs/INTEGRACOES.md (seção "Cofre das integrações antigas").
// ---------------------------------------------------------------------------
import { db } from '../db.js';
import { encrypt, decrypt } from './docs-crypto.js';
import { logIntegration } from './integracoes-log.js';
// Sem importar o CRM nem src/core/tenancy.js: este módulo é carregado cedo (ai.js, segredos.js, mailer.js) e não pode
// mudar a ordem de registro das migrações. A auditoria grava na mesma tabela e no mesmo formato de tenancy.audit().
function audit(companyId, actor, action, entity, entityId, detail) {
  db.prepare('INSERT INTO audit_log (company_id, actor_type, actor_id, action, entity, entity_id, detail, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(companyId, actor?.type || 'system', actor?.id != null ? String(actor.id) : null, action, entity || null, entityId != null ? String(entityId) : null,
      detail ? JSON.stringify(detail) : null, now());
}

export const CID = 1; // integrações da instalação pertencem à empresa 1
const now = () => Math.floor(Date.now() / 1000);
const aad = (key, field) => `integracao:${CID}:${key}:${field}`;

let tableOk = false;
function hasTable() {
  if (tableOk) return true;
  try { tableOk = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'integration_credentials'").get(); } catch { tableOk = false; }
  return tableOk;
}
const row = (key, field) => (hasTable()
  ? db.prepare('SELECT id, value_enc, version, set_by, set_at, revoked_by, revoked_at FROM integration_credentials WHERE company_id = ? AND integration_key = ? AND field = ?').get(CID, key, field)
  : null);

/**
 * Valor do cofre. estado: 'ok' (valor em `valor`) | 'revogada' | 'ausente' (sem linha) | 'ilegivel' (não decifrou).
 * Só para módulos do servidor; nenhuma rota devolve isto.
 */
export function vaultGet(key, field) {
  let r;
  try { r = row(key, field); } catch { return { estado: 'ausente', valor: null }; }
  if (!r) return { estado: 'ausente', valor: null };
  if (!r.value_enc) return { estado: 'revogada', valor: null };
  try {
    const v = decrypt(Buffer.from(r.value_enc, 'base64'), aad(key, field)).toString('utf8');
    return v ? { estado: 'ok', valor: v } : { estado: 'ilegivel', valor: null };
  } catch { return { estado: 'ilegivel', valor: null }; }
}

/** Estado sem o valor: configurada?, versão, quando/quem trocou (set_by NULL = cópia automática da configuração antiga). */
export function vaultInfo(key, field) {
  let r = null;
  try { r = row(key, field); } catch { r = null; }
  if (!r) return { row: false, configured: false };
  return { row: true, configured: !!r.value_enc, version: r.version || 0, set_at: r.set_at || null, set_by: r.set_by || null, revoked_at: r.value_enc ? null : r.revoked_at || null };
}

function upsert(key, field, value, userId) {
  const enc = encrypt(Buffer.from(value, 'utf8'), aad(key, field)).toString('base64');
  const t = now();
  const cur = row(key, field);
  const version = (cur?.version || 0) + 1;
  if (cur) db.prepare('UPDATE integration_credentials SET value_enc = ?, last4 = NULL, version = ?, set_by = ?, set_at = ?, revoked_by = NULL, revoked_at = NULL WHERE id = ?').run(enc, version, userId || null, t, cur.id);
  else db.prepare('INSERT INTO integration_credentials (company_id, integration_key, field, value_enc, last4, version, set_by, set_at, created_at) VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?)').run(CID, key, field, enc, version, userId || null, t, t);
  return { version, rotating: !!cur?.value_enc };
}

/**
 * Grava/troca a credencial (tela de sempre). Audita só campo e versão. Devolve a versão, ou 0 se o cofre ainda não
 * existe nesta execução (scripts sem migrações): aí quem chamou grava no lugar antigo, como antes.
 */
export function vaultSet(key, field, value, userId, label = field) {
  const v = String(value ?? ''); // sem trim: a senha do SMTP é guardada exatamente como digitada (como antes)
  if (!v.trim()) throw new Error('Valor vazio');
  if (!hasTable()) return 0;
  const { version, rotating } = upsert(key, field, v, userId);
  try { audit(CID, { type: 'user', id: userId || null }, rotating ? 'integracoes.credencial_rotacionada' : 'integracoes.credencial_gravada', 'integration', key, { campo: field, versao: version }); } catch { /* auditoria não derruba */ }
  logIntegration(CID, key, true, `Credencial "${label}" ${rotating ? 'trocada' : 'gravada'} no cofre`, { dedupe: 0, actor: 'pessoa' });
  return version;
}

/** Apaga (revoga) a credencial do cofre. A linha fica, com quem/quando. Sem linha: nada a fazer. */
export function vaultRevoke(key, field, userId, label = field) {
  const cur = hasTable() ? row(key, field) : null;
  if (!cur?.value_enc) return false;
  db.prepare('UPDATE integration_credentials SET value_enc = NULL, last4 = NULL, revoked_by = ?, revoked_at = ? WHERE id = ?').run(userId || null, now(), cur.id);
  try { audit(CID, { type: 'user', id: userId || null }, 'integracoes.credencial_revogada', 'integration', key, { campo: field, versao: cur.version }); } catch { /* idem */ }
  logIntegration(CID, key, true, `Credencial "${label}" apagada do cofre`, { dedupe: 0, actor: 'pessoa' });
  return true;
}

/**
 * Migração 116: copia para o cofre o valor ATUAL de cada credencial antiga. Nunca lança (uma falha deixa a credencial
 * no lugar antigo, que continua sendo lido pelo fallback) e nunca apaga o lugar antigo. `itens`: [key, field, ler()].
 * Só grava quando ainda não há linha no cofre. Audita só o campo (nunca o valor).
 */
export function copyLegacyToVault(itens) {
  const copiadas = [];
  if (!hasTable()) return copiadas;
  for (const [key, field, ler] of itens) {
    try {
      if (row(key, field)) continue;
      const v = String(ler() ?? '');
      if (!v.trim()) continue;
      upsert(key, field, v, null);
      copiadas.push(`${key}.${field}`);
      audit(CID, { type: 'system' }, 'integracoes.credencial_migrada', 'integration', key, { campo: field });
    } catch { /* fica no lugar antigo */ }
  }
  return copiadas;
}

/**
 * Situação para a tela, sem o valor. opts: envSet (há variável de ambiente), envFirst (a variável vence o cofre),
 * legacySet (há valor no lugar antigo). origem: 'servidor' | 'cofre' | 'antigo' | null.
 */
export function vaultStatus(key, field, { envSet = false, envFirst = false, legacySet = false } = {}) {
  const i = vaultInfo(key, field);
  const base = { configured: false, origem: null, set_at: i.set_at || null, set_by: i.set_by || null, version: i.version || 0, revoked_at: i.revoked_at || null };
  if (envFirst && envSet) return { ...base, configured: true, origem: 'servidor' };
  if (i.row && i.configured && vaultGet(key, field).estado === 'ok') return { ...base, configured: true, origem: 'cofre' };
  if (i.row && !i.configured) return envSet ? { ...base, configured: true, origem: 'servidor' } : base;
  if (legacySet) return { ...base, configured: true, origem: 'antigo' };
  if (envSet) return { ...base, configured: true, origem: 'servidor' };
  return base;
}
