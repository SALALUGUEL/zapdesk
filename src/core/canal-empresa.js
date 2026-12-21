// ---------------------------------------------------------------------------
// 172 — decisão delegada de 21/12/2026 (P-49, docs/DECISOES-2026-12-21.md): avisos de OUTRAS empresas (licenciados,
// demais CNPJs que não são o da conta do WhatsApp) NÃO saem pelo WhatsApp da SAL e não ficam gravados nas conversas
// da matriz (LGPD: o atendimento da matriz não deve ver dados de outra empresa). Cada empresa usa o canal próprio.
// O WhatsApp do sistema é o da empresa principal (ATD_COMPANY = 1 de src/core/empresa-ativa.js; o número é repetido
// aqui para este arquivo não registrar migração nem mudar a ordem delas).
// Usado por: Financeiro (avisar cobrança), Frota (vistoria ao cliente), Faturamento (envio da fatura) e avisos da
// Governança. Sem migração.
// ---------------------------------------------------------------------------
export const EMPRESA_DO_WHATSAPP = 1;
export const whatsappDaEmpresa = (companyId) => Number(companyId) === EMPRESA_DO_WHATSAPP;
export const MSG_CANAL_PROPRIO = 'Avisos desta empresa não saem pelo WhatsApp da SAL (decisão P-49, privacidade/LGPD): use o canal próprio da empresa.';
/** Lança 409 CANAL_DE_OUTRA_EMPRESA quando a empresa não é a dona do WhatsApp do sistema. */
export function exigirWhatsappDaEmpresa(companyId) {
  if (whatsappDaEmpresa(companyId)) return;
  throw Object.assign(new Error(MSG_CANAL_PROPRIO), { code: 'CANAL_DE_OUTRA_EMPRESA', status: 409 });
}
