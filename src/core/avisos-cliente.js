// ---------------------------------------------------------------------------
// Avisos sobre o cliente para quem está decidindo (migração 102, SAL RENT).
//
// Registro neutro, sem dependências: módulos que SABEM algo do cliente (ex.: restrição
// interna do CRM, src/crm/relacionamento.js restrictionAlert()) registram um "fornecedor"
// de avisos; quem DECIDE (aprovação do pedido de reserva, emissão do contrato) só lê.
//  - Só informa: nunca lança erro para quem chama e NUNCA bloqueia a decisão.
//  - Sem fornecedor registrado (ex.: banco de teste sem o CRM), devolve lista vazia.
// Fica em src/core para que reservas e contratos usem sem importar o CRM (a ordem das
// migrações segue a ordem dos imports em src/lion/index.js).
// ---------------------------------------------------------------------------

const providers = new Map();

/** Registra (ou substitui) um fornecedor de avisos: fn(companyId, { customerId, doc }) → [{ ... }]. */
export function registerCustomerAlert(name, fn) {
  if (typeof fn === 'function') providers.set(String(name), fn);
}

/**
 * Avisos ativos do cliente (pelo cadastro do CRM ou pelo CPF/CNPJ). Cada item:
 * { source, id, category, category_label, since, message }. Falha de um fornecedor não derruba nada.
 */
export function customerAlerts(companyId, { customerId = null, doc = null } = {}) {
  if (!customerId && !doc) return [];
  const out = [];
  for (const [source, fn] of providers) {
    try {
      for (const a of fn(companyId, { customerId, doc }) || []) out.push({ source, ...a });
    } catch (err) {
      console.error(`Avisos do cliente (${source}):`, err.message);
    }
  }
  return out;
}

/** Texto curto para histórico/confirmações: "Restrição interna ativa: Inadimplência; Multas". */
export const alertsText = (list) => (list || []).map((a) => a.message).filter(Boolean).join('; ');
