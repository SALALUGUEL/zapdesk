// Frente 214 (P-209e) — exportação COMPLETA dos lançamentos do Financeiro (CSV ou Excel): todos os títulos do filtro da
// tela (busca, tipo, situação), não só os 1.000 mostrados. Só PESSOA com "Financeiro: ver"; quem é restrito a unidades
// exporta só as dele (mesmo recorte da lista); fica na auditoria com formato e quantidade, sem dado pessoal.
// Só leitura: não baixa, não altera nem cria lançamento.
import { audit } from './core/tenancy.js';
import { PermissionError, requirePerm } from './core/permissions.js';
import { writeXlsx } from './core/xlsx.js';
import { allEntries } from './financeiro.js';

const br = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
const seguro = (v) => { const s = String(v ?? ''); return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s; };
const csvCell = (v) => { const s = seguro(v); return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const reais = (c) => (Number(c || 0) / 100).toFixed(2).replace('.', ',');
const fmtDoc = (d) => {
  const x = String(d ?? '').replace(/\D/g, '');
  if (x.length === 11) return `${x.slice(0, 3)}.${x.slice(3, 6)}.${x.slice(6, 9)}-${x.slice(9)}`;
  if (x.length === 14) return `${x.slice(0, 2)}.${x.slice(2, 5)}.${x.slice(5, 8)}/${x.slice(8, 12)}-${x.slice(12)}`;
  return String(d ?? '');
};
// [título, valor para CSV, valor para Excel (número quando é dinheiro)]
const COLS = [
  ['Nº', (e) => e.id, (e) => Number(e.id)],
  ['Tipo', (e) => e.audience_label],
  ['Nome', (e) => e.name],
  ['CPF/CNPJ', (e) => fmtDoc(e.doc)],
  ['Descrição', (e) => e.description],
  ['Referência', (e) => e.ref],
  ['Placa', (e) => e.plate],
  ['Valor (R$)', (e) => reais(e.amount_cents), (e) => Number(e.amount_cents || 0) / 100],
  ['Saldo em aberto (R$)', (e) => reais(e.saldo_cents), (e) => Number(e.saldo_cents || 0) / 100],
  ['Vencimento', (e) => br(e.due_date)],
  ['Situação', (e) => e.status_label],
  ['Pago em', (e) => br(e.paid_at)],
  ['Forma', (e) => e.method_label],
  ['Origem', (e) => e.source],
];

/** Devolve { filename, mime, content, linhas }. formato = 'csv' (separador ;) ou 'xlsx'. */
export function exportarLancamentos(cid, actor, filtros = {}, formato = 'csv', { scope = null } = {}) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só uma pessoa da equipe exporta os lançamentos do Financeiro');
  requirePerm(actor, 'financeiro.ver');
  const fmt = formato === 'xlsx' ? 'xlsx' : 'csv';
  const rows = allEntries(cid, filtros, { scope });
  audit(cid, { type: 'user', id: actor.user.id }, 'financeiro.lancamentos_exportados', 'fin_entry', null, {
    formato: fmt, linhas: rows.length, situacao: filtros.status || 'todas', tipo: filtros.audience || 'todos', com_busca: !!String(filtros.q || '').trim(),
  });
  const hoje = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Cuiaba' });
  if (fmt === 'xlsx') {
    const content = writeXlsx([COLS.map(([t]) => t), ...rows.map((e) => COLS.map(([, csv, xl]) => (xl ? xl(e) : seguro(csv(e)))))], 'Lançamentos');
    return { filename: `financeiro-lancamentos-${hoje}.xlsx`, mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', content, linhas: rows.length };
  }
  const lines = [COLS.map(([t]) => t).join(';'), ...rows.map((e) => COLS.map(([, csv]) => csvCell(csv(e))).join(';'))];
  return { filename: `financeiro-lancamentos-${hoje}.csv`, mime: 'text/csv; charset=utf-8', content: `\uFEFF${lines.join('\r\n')}\r\n`, linhas: rows.length };
}
