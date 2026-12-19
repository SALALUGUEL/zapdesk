// ---------------------------------------------------------------------------
// SAL FINANCE — baixa do GATEWAY como movimentação na conta "Gateway" do Caixa (migração 121_fin_gateway_conta).
// Documentação: docs/CAIXA.md (seção "Conta do gateway") e docs/PAGAMENTOS.md.
//
// Antes: quando o gateway (Asaas) confirmava o pagamento de uma FATURA (baixa automática, src/pagamentos/index.js)
// ou de um PEDIDO DE RESERVA (lançamento recebido da 119, src/fin-reserva-online.js), o Financeiro ficava "pago",
// mas nenhuma conta do Caixa recebia o dinheiro: o saldo que fica no Asaas não aparecia no Caixa.
// Agora a empresa pode cadastrar no Caixa uma conta do tipo "Gateway de pagamento (Asaas)". Havendo uma conta
// assim ATIVA (a de menor id, se houver mais de uma):
//   - pagamento confirmado pelo gateway → UMA movimentação de entrada (kind 'baixa', ligada ao lançamento do
//     Financeiro) com o valor BRUTO recebido, na data informada pelo gateway. Idempotente: a coluna gateway_ref
//     tem índice único (fatura:cobranca:<id> / reserva:pagamento:<id>), então evento repetido não duplica;
//   - estorno no gateway → movimentação inversa (kind 'estorno', gateway_ref '<ref>:estorno') e a original fica
//     marcada como estornada. A situação do lançamento do Financeiro/fatura segue a regra de sempre (fatura: a
//     pessoa estorna a baixa no Faturamento — que não estorna de novo a movimentação já estornada; reserva: a 119
//     cancela o lançamento).
// Tarifa do gateway: quando o gateway informa o valor líquido, ele fica anotado na descrição; a tarifa NÃO é
// lançada sozinha (a equipe lança/concilia com o extrato do Asaas). Sem conta do gateway cadastrada, nada muda.
// Registro de fato bancário vindo do gateway (como a baixa automática): nenhuma pessoa nem o Lion lança por aqui.
// Falha aqui NUNCA desfaz a baixa/confirmação: roda num ponto de salvamento próprio e o erro vai para a auditoria.
// ---------------------------------------------------------------------------
import { db } from './db.js';
import { migration, hasColumn } from './core/migrate.js';
import { audit } from './core/tenancy.js';
import { ACCOUNT_TYPES } from './caixa.js';

migration('121_fin_gateway_conta', (d) => {
  if (!hasColumn('fin_movements', 'gateway_ref')) d.exec('ALTER TABLE fin_movements ADD COLUMN gateway_ref TEXT');
  d.exec('CREATE UNIQUE INDEX IF NOT EXISTS ux_fin_mov_gateway_ref ON fin_movements(company_id, gateway_ref) WHERE gateway_ref IS NOT NULL');
});

export const GATEWAY_TYPE = 'gateway';
if (!ACCOUNT_TYPES[GATEWAY_TYPE]) ACCOUNT_TYPES[GATEWAY_TYPE] = 'Gateway de pagamento (Asaas)';

const now = () => Math.floor(Date.now() / 1000);
const todayCuiaba = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
const brl = (c) => (Number(c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const PROVEDOR = { asaas: 'Asaas', demo: 'demonstração' };

/** Conta do gateway ativa da empresa (ou null = comportamento de sempre). */
export function gatewayAccount(cid) {
  return db.prepare("SELECT * FROM fin_accounts WHERE company_id = ? AND type = ? AND active = 1 ORDER BY id LIMIT 1").get(cid, GATEWAY_TYPE) || null;
}

function safe(cid, provider, label, fn) {
  try { return db.transaction(fn)(); } catch (err) {
    console.error(`Caixa (conta do gateway): ${label} não feita:`, err.message);
    try { audit(cid, { type: 'gateway', id: String(provider || 'gateway') }, 'caixa.gateway_falhou', 'fin_account', null, { etapa: label, erro: String(err.message).slice(0, 200) }); } catch { /* segue */ }
    return null;
  }
}

/**
 * Entrada do pagamento confirmado pelo gateway na conta do gateway (uma vez só por ref).
 * { cid, provider, ref, finEntryId, amountCents, paidAt, netCents, description } → id da movimentação ou null.
 */
export function registrarEntradaGateway({ cid, provider, ref, finEntryId = null, amountCents, paidAt, netCents, description }) {
  const account = gatewayAccount(cid);
  if (!account || !ref || !Number.isInteger(amountCents) || amountCents <= 0) return null;
  return safe(cid, provider, 'entrada', () => {
    const ja = db.prepare('SELECT id FROM fin_movements WHERE company_id = ? AND gateway_ref = ?').get(cid, ref);
    if (ja) return ja.id;
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(paidAt || '')) ? paidAt : todayCuiaba();
    const liquido = Number.isInteger(netCents) && netCents > 0 && netCents < amountCents ? ` · líquido informado pelo gateway ${brl(netCents)} (tarifa ${brl(amountCents - netCents)} a lançar)` : '';
    const desc = `Recebimento pelo gateway (${PROVEDOR[provider] || provider}): ${description}${liquido}`.slice(0, 200);
    const plate = finEntryId ? db.prepare('SELECT plate FROM fin_entries WHERE id = ? AND company_id = ?').pluck().get(finEntryId, cid) : null;
    const id = Number(db.prepare(`INSERT INTO fin_movements (company_id, account_id, date, amount_cents, description, cost_center, kind, fin_entry_id, gateway_ref, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 'baixa', ?, ?, NULL, ?)`).run(cid, account.id, date, amountCents, desc, plate || null, finEntryId, ref, now()).lastInsertRowid);
    audit(cid, { type: 'gateway', id: String(provider) }, 'caixa.gateway_entrada', 'fin_movement', id, { account_id: account.id, ref, fin_entry_id: finEntryId, valor_cents: amountCents, data: date });
    return id;
  });
}

/** Estorno no gateway: movimentação inversa da entrada (uma vez só). Sem entrada registrada → null. */
export function registrarEstornoGateway({ cid, provider, ref, reason = 'Estornado no gateway' }) {
  if (!ref) return null;
  const m = db.prepare('SELECT * FROM fin_movements WHERE company_id = ? AND gateway_ref = ?').get(cid, ref);
  if (!m) return null;
  return safe(cid, provider, 'estorno', () => {
    const ja = db.prepare('SELECT id FROM fin_movements WHERE company_id = ? AND gateway_ref = ?').get(cid, `${ref}:estorno`);
    if (ja) return ja.id;
    if (m.reversed_at) return null; // a equipe já estornou à mão no Caixa: não estorna de novo
    const id = Number(db.prepare(`INSERT INTO fin_movements (company_id, account_id, date, amount_cents, description, category_id, cost_center, kind, reversal_of, gateway_ref, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'estorno', ?, ?, NULL, ?)`).run(cid, m.account_id, todayCuiaba(), -m.amount_cents, `Estorno: ${m.description}`.slice(0, 200), m.category_id, m.cost_center, m.id, `${ref}:estorno`, now()).lastInsertRowid);
    db.prepare('UPDATE fin_movements SET reversed_at = ?, reversed_by = NULL, reversal_reason = ? WHERE id = ?').run(now(), reason.slice(0, 300), m.id);
    audit(cid, { type: 'gateway', id: String(provider) }, 'caixa.gateway_estorno', 'fin_movement', m.id, { estorno_id: id, ref, valor_cents: m.amount_cents });
    return id;
  });
}

export const refFatura = (chargeId) => `fatura:cobranca:${chargeId}`;
export const refReserva = (paymentId) => `reserva:pagamento:${paymentId}`;
