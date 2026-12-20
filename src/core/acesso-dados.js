// ---------------------------------------------------------------------------
// 138 (SAL Security, rodada 4): registro de ACESSO a dados pessoais (LGPD art. 37 — registro das operações de
// tratamento). Quem abriu a ficha completa de um cliente (CRM) ou os dados sensíveis de um colaborador (RH: CPF,
// salário, dados bancários) fica na auditoria da empresa (audit_log, ação "lgpd.dados_acessados"), visível em
// Segurança › Auditoria e no relatório do titular (CRM › 🔒 LGPD), que lista as ações "lgpd.*".
// Para não encher a auditoria, a mesma pessoa abrindo o mesmo registro conta uma vez a cada 30 minutos.
// Nunca derruba a tela: erro ao gravar o registro é só logado. Não grava o conteúdo acessado, só quem/quando/o quê.
// Sem migração (usa a tabela audit_log já existente).
// ---------------------------------------------------------------------------
import { audit } from './tenancy.js';

const JANELA_S = 30 * 60;
const ultimo = new Map(); // `${company}:${user}:${entity}:${id}` → segundos

/**
 * Registra que `user` acessou dados pessoais. entity: 'customer' | 'hr_employee'. detalhe: o que foi aberto (curto).
 * Devolve true quando gravou (false = já registrado na janela, ou sem usuário).
 */
export function registrarAcesso(companyId, user, entity, entityId, detalhe = 'ficha') {
  if (!user?.id || !entityId) return false;
  const agora = Math.floor(Date.now() / 1000);
  const k = `${companyId}:${user.id}:${entity}:${entityId}`;
  if (agora - (ultimo.get(k) || 0) < JANELA_S) return false;
  ultimo.set(k, agora);
  if (ultimo.size > 5000) for (const [kk, t] of ultimo) if (agora - t >= JANELA_S) ultimo.delete(kk);
  try { audit(Number(companyId), { type: 'user', id: user.id }, 'lgpd.dados_acessados', entity, entityId, { o_que: String(detalhe).slice(0, 60) }); return true; } catch (err) { console.error('LGPD (registro de acesso):', err.message); return false; }
}

/** Só para os testes: esquece a janela de 30 minutos. */
export const _limparJanela = () => ultimo.clear();
