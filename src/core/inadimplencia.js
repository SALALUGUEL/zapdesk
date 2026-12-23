// ---------------------------------------------------------------------------
// FRENTE 171 — UM ÚNICO CONCEITO DE INADIMPLENTE (amarração das frentes 167, 168 e 169).
// Decisão do dono (21/12/2026): cliente inadimplente fica BLOQUEADO; só o ADMINISTRADOR desbloqueia, com motivo.
// Antes havia três regras parecidas e três tolerâncias (Fleet master: 0 dia; Faturamento: 3 dias em
// billing_company_params; CRM: 3 dias em crm_debito_dias). Agora há UM lugar só:
//   - TOLERÂNCIA: company_settings 'inadimplencia_tolerancia_dias' (padrão 3, de 0 a 365), mudada pela tela do
//     Faturamento (Parâmetros) ou do CRM (Situação/bloqueio) — as duas gravam aqui. A migração 171_inadimplencia
//     copiou o valor que a empresa já tinha configurado (Faturamento primeiro, depois CRM).
//   - INADIMPLENTE = cobrança de cliente (fin_entries, audience 'cliente', em aberto) vencida há MAIS que a tolerância
//     (por CPF/CNPJ ou pelo cadastro), OU situação do CRM "em débito"/"bloqueado" (quando a regra do CRM é "bloqueio").
//   - DESBLOQUEIO: um desbloqueio do administrador em vigor — feito no Faturamento (billing_customer_releases) ou no
//     Fleet master (fm_unblocks) — libera a pendência FINANCEIRA e o "em débito" automático. "Bloqueado" manual do CRM
//     (com motivo da tabela) só sai pelo CRM (crm.desbloquear), como antes.
// Quem usa: assertCustomerCanRent (168), blockStatus/assertNotBlocked (167: novo contratinho, novo ciclo, renovação),
// sweepDebts/debtDaysDefault (169). Este arquivo só LÊ (nada é gravado aqui além da tolerância).
// ---------------------------------------------------------------------------
import { db } from '../db.js';
import { companySetting, setCompanySetting } from './tenancy.js';

export const TOLERANCIA_PADRAO = 3;
export const TOLERANCIA_KEY = 'inadimplencia_tolerancia_dias';

// 216 (P-212e): a lista de inadimplentes confere 500 clientes um a um; cada conferência preparava de novo as mesmas
// consultas e perguntava ao banco 6 vezes "esta tabela existe?" e 2 vezes "esta coluna existe?" (15 mil idas ao banco
// por tela). As consultas preparadas ficam guardadas (o texto é o mesmo; o RESULTADO é lido do banco a cada chamada), e
// só a resposta "existe" de tabela/coluna é lembrada: as migrações só acrescentam, então o que existe não deixa de
// existir; o que ainda não existe é perguntado de novo a cada vez.
const preparadas = new Map();
const stmt = (sql) => { let s = preparadas.get(sql); if (!s) { s = db.prepare(sql); preparadas.set(sql, s); } return s; };
const existe = new Set();
const tableExists = (t) => {
  if (existe.has(t)) return true;
  const ok = !!stmt("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
  if (ok) existe.add(t);
  return ok;
};
const hasCol = (t, c) => {
  const k = `${t}.${c}`;
  if (existe.has(k)) return true;
  const ok = tableExists(t) && db.prepare(`PRAGMA table_info(${t})`).all().some((x) => x.name === c);
  if (ok) existe.add(k);
  return ok;
};
const onlyDigits = (v) => String(v ?? '').replace(/\D/g, '');
/** Hoje em Cuiabá (UTC−4), AAAA-MM-DD. */
export const hojeCuiaba = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
const minusDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) - n * 86400000).toISOString().slice(0, 10);

/** Tolerância (dias de atraso antes de virar inadimplente) da empresa: um lugar só. */
export function toleranciaDias(cid) {
  const n = Number(companySetting(Number(cid), TOLERANCIA_KEY, String(TOLERANCIA_PADRAO)));
  return Number.isInteger(n) && n >= 0 && n <= 365 ? n : TOLERANCIA_PADRAO;
}
/** Grava a tolerância (validação de 0 a 365). Quem chama confere a permissão (administrador/parametrizador). */
export function setToleranciaDias(cid, value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > 365) throw Object.assign(new Error('Dias de tolerância da inadimplência: de 0 a 365'), { code: 'VALOR_INVALIDO', status: 400 });
  setCompanySetting(Number(cid), TOLERANCIA_KEY, String(n));
  return n;
}

/** Cobranças vencidas além da tolerância (por documento e, se houver, pelo id do cadastro). */
export function vencidosAlemTolerancia(cid, doc, { customerId = null, tolerance = null } = {}) {
  const d = onlyDigits(doc);
  const days = tolerance ?? toleranciaDias(cid);
  const empty = { count: 0, cents: 0, oldest_due: null, tolerance_days: days };
  if ((!d && !customerId) || !tableExists('fin_entries')) return empty;
  const rec = hasCol('fin_entries', 'received_cents') ? ' - COALESCE(received_cents, 0)' : '';
  const limit = minusDays(hojeCuiaba(), days);
  // 216 (P-212e): a regra é a de sempre — cobrança de cliente, em aberto, vencida antes do limite, com saldo, DO DOCUMENTO
  // ou DO CADASTRO. Antes era uma consulta só, com "(documento = ? OU cadastro = ?)": para ela o banco entrava pelo índice
  // (empresa, situação, vencimento) e percorria TODAS as cobranças vencidas da empresa para achar as de um cliente — e a
  // lista de inadimplentes faz isso 500 vezes. Agora a consulta parte das cobranças do próprio cliente:
  //   - só documento → pelo índice do documento (idx_fin_doc); só cadastro → pelo do cadastro (idx216_fin_customer);
  //   - os dois → as cobranças do documento UNIDAS às do cadastro (UNION não repete a mesma cobrança).
  // O "+" na frente de uma coluna não muda o valor comparado; só impede o banco de escolher o índice ruim. Mesmas
  // linhas, mesma contagem, mesma soma (test/216-a compara com a consulta antiga).
  const base = `SELECT COUNT(*) AS n, COALESCE(SUM(MAX(0, amount_cents${rec})), 0) AS s, MIN(due_date) AS oldest FROM fin_entries WHERE`;
  const resto = `AND +status = 'aberto' AND +due_date IS NOT NULL AND +due_date < ? AND (amount_cents${rec}) > 0`;
  const temCadastro = customerId !== null && customerId !== undefined;
  let r;
  if (d && temCadastro) {
    r = stmt(`${base} id IN (SELECT id FROM fin_entries WHERE company_id = ? AND audience = 'cliente' AND doc = ?
        UNION SELECT id FROM fin_entries WHERE company_id = ? AND customer_id = ?)
      AND +company_id = ? AND +audience = 'cliente' ${resto}`).get(Number(cid), d, Number(cid), customerId, Number(cid), limit);
  } else if (d) {
    r = stmt(`${base} company_id = ? AND audience = 'cliente' AND doc = ? ${resto}`).get(Number(cid), d, limit);
  } else {
    r = stmt(`${base} company_id = ? AND +audience = 'cliente' AND customer_id = ? ${resto}`).get(Number(cid), customerId, limit);
  }
  return { count: r.n, cents: r.s, oldest_due: r.oldest || null, tolerance_days: days };
}

/** Desbloqueio do administrador em vigor (Faturamento ou Fleet master), o mais recente. */
export function desbloqueioAtivo(cid, doc) {
  const d = onlyDigits(doc);
  if (!d) return null;
  const today = hojeCuiaba();
  const out = [];
  if (tableExists('billing_customer_releases')) {
    const r = stmt('SELECT r.*, u.name AS released_by_name FROM billing_customer_releases r LEFT JOIN users u ON u.id = r.released_by WHERE r.company_id = ? AND r.doc = ? AND r.revoked_at IS NULL AND r.valid_until >= ? ORDER BY r.id DESC LIMIT 1').get(Number(cid), d, today);
    if (r) out.push({ origem: 'faturamento', id: r.id, ate: r.valid_until, motivo: r.reason, por: r.released_by_name || null, at: r.released_at, row: r });
  }
  if (tableExists('fm_unblocks')) {
    const r = stmt('SELECT u.*, us.name AS created_by_name FROM fm_unblocks u LEFT JOIN users us ON us.id = u.created_by WHERE u.company_id = ? AND u.customer_doc = ? AND u.revoked_at IS NULL AND (u.until IS NULL OR u.until >= ?) ORDER BY u.id DESC LIMIT 1').get(Number(cid), d, today);
    if (r) out.push({ origem: 'fleet', id: r.id, ate: r.until, motivo: r.reason, por: r.created_by_name || null, at: r.created_at, row: r });
  }
  return out.sort((a, b) => (b.at || 0) - (a.at || 0))[0] || null;
}

/** Situação do CRM (169) do cliente com este documento, e a regra da empresa (bloqueio | aviso). */
function crmDe(cid, doc, customerId) {
  if (!hasCol('customers', 'situation')) return null;
  const d = onlyDigits(doc);
  const cols = `id, name, situation, block_reason_id${hasCol('customers', 'debt_days') ? ', debt_days' : ', NULL AS debt_days'}`;
  const c = customerId
    ? stmt(`SELECT ${cols} FROM customers WHERE id = ? AND company_id = ?`).get(Number(customerId), Number(cid))
    : d ? stmt(`SELECT ${cols} FROM customers WHERE company_id = ? AND doc = ? AND anonymized_at IS NULL`).get(Number(cid), d) : null;
  if (!c) return null;
  const modo = companySetting(Number(cid), 'crm_bloqueio_modo', 'bloqueio') === 'aviso' ? 'aviso' : 'bloqueio';
  return { customer_id: c.id, situation: c.situation || null, modo, debt_days: c.debt_days ?? null };
}

/**
 * O conceito único. Devolve { blocked, inadimplente, motivos[], vencidos{...}, desbloqueio, crm }.
 *  - blocked: não pode novo contrato/ciclo/locação nem faturamento antecipado.
 *  - motivos: 'financeiro' (vencido além da tolerância), 'crm_em_debito', 'crm_bloqueado'.
 */
export function situacaoInadimplencia(cid, doc, { customerId = null } = {}) {
  const crm = crmDe(cid, doc, customerId);
  // tolerância: a do cadastro do cliente (campo do CRM, quando preenchido) ou a única da empresa
  const venc = vencidosAlemTolerancia(cid, doc, { customerId: customerId || crm?.customer_id || null, tolerance: crm?.debt_days ?? null });
  const rel = desbloqueioAtivo(cid, doc);
  const motivos = [];
  if (venc.count > 0) motivos.push('financeiro');
  if (crm?.modo === 'bloqueio' && crm.situation === 'em_debito') motivos.push('crm_em_debito');
  if (crm?.modo === 'bloqueio' && crm.situation === 'bloqueado') motivos.push('crm_bloqueado');
  // desbloqueio do administrador libera a pendência financeira e o "em débito"; "bloqueado" manual só pelo CRM
  const restantes = rel ? motivos.filter((m) => m === 'crm_bloqueado') : motivos;
  return { blocked: restantes.length > 0, inadimplente: motivos.length > 0, motivos, motivos_ativos: restantes, vencidos: venc, desbloqueio: rel, crm };
}

/** Texto curto do motivo, para as mensagens de erro dos módulos. */
export function motivoTexto(s) {
  const p = [];
  if (s.motivos_ativos.includes('financeiro')) p.push(`${s.vencidos.count} cobrança(s) vencida(s) há mais de ${s.vencidos.tolerance_days} dia(s)`);
  if (s.motivos_ativos.includes('crm_em_debito')) p.push('situação "Em débito" no CRM');
  if (s.motivos_ativos.includes('crm_bloqueado')) p.push('situação "Bloqueado" no CRM (só o CRM desbloqueia)');
  return p.join('; ');
}
