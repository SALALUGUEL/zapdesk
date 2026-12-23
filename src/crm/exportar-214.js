// Frente 214 (P-209e) — exportação COMPLETA da lista de clientes (CSV ou Excel): todos os clientes do filtro da tela
// (busca, situação, tipo), não só os 200 mostrados. Regras iguais às da exportação de segmento (src/crm/segmentos.js):
//   - só PESSOA com "CRM: ver" e "Relatórios: ver" (o Lion e as rotinas não exportam cadastro de cliente);
//   - quem é restrito à própria carteira exporta só a carteira dele (o filtro `carteira` vem da rota);
//   - a exportação fica na auditoria com o formato e a quantidade de linhas, sem dado pessoal (nem o texto da busca);
//   - célula que começa com = + - @ sai como texto (planilha não executa fórmula vinda de cadastro).
import { audit } from '../core/tenancy.js';
import { PermissionError, requirePerm, can } from '../core/permissions.js';
import { writeXlsx } from '../core/xlsx.js';
import { fmtTel } from '../core/formato-tela.js';
import { allCustomers, STAGES } from './customers.js';

const COLS = [
  ['id', 'Nº'], ['tipo', 'Tipo'], ['nome', 'Nome'], ['fantasia', 'Nome fantasia'], ['doc', 'CPF/CNPJ'], ['whatsapp', 'WhatsApp'], ['email', 'E-mail'],
  ['cidade', 'Cidade'], ['uf', 'UF'], ['situacao', 'Situação'], ['cadastrado', 'Cadastrado em'], ['atualizado', 'Atualizado em'], ['anonimizado', 'Anonimizado'],
];
const dia = (seg) => (seg ? new Date(Number(seg) * 1000).toLocaleDateString('pt-BR', { timeZone: 'America/Cuiaba' }) : '');
const seguro = (v) => { const s = String(v ?? ''); return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s; };
const csvCell = (v) => { const s = seguro(v); return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const fmtDoc = (d) => {
  const x = String(d ?? '').replace(/\D/g, '');
  if (x.length === 11) return `${x.slice(0, 3)}.${x.slice(3, 6)}.${x.slice(6, 9)}-${x.slice(9)}`;
  if (x.length === 14) return `${x.slice(0, 2)}.${x.slice(2, 5)}.${x.slice(5, 8)}/${x.slice(8, 12)}-${x.slice(12)}`;
  return String(d ?? '');
};
const linha = (c) => ({
  id: c.id, tipo: c.type === 'pj' ? 'PJ' : 'PF', nome: c.name, fantasia: c.trade_name, doc: fmtDoc(c.doc), whatsapp: c.phone ? fmtTel(c.phone) : '', email: c.email,
  cidade: c.city, uf: c.state, situacao: STAGES[c.stage] || c.stage, cadastrado: dia(c.created_at), atualizado: dia(c.updated_at), anonimizado: c.anonymized_at ? 'sim' : 'não',
});

/** Devolve { filename, mime, content, linhas }. formato = 'csv' (separador ; e acentos para o Excel) ou 'xlsx'. */
export function exportarClientes(cid, actor, filtros = {}, formato = 'csv') {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só uma pessoa da equipe exporta a lista de clientes');
  requirePerm(actor, 'crm.ver');
  if (!can(actor, 'relatorios.ver')) throw new PermissionError('Sem permissão: exportar a lista (precisa de "Relatórios: ver" além de "CRM: ver")');
  const fmt = formato === 'xlsx' ? 'xlsx' : 'csv';
  const rows = allCustomers(cid, filtros).map(linha);
  audit(cid, { type: 'user', id: actor.user.id }, 'crm.clientes_exportados', 'customer', null, {
    formato: fmt, linhas: rows.length, situacao: filtros.stage || 'todas', tipo: filtros.type || 'todos', com_busca: !!String(filtros.q || '').trim(), so_carteira: !!filtros.carteira,
  });
  const hoje = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Cuiaba' });
  if (fmt === 'xlsx') {
    const content = writeXlsx([COLS.map(([, l]) => l), ...rows.map((r) => COLS.map(([k]) => (k === 'id' ? Number(r.id) : seguro(r[k]))))], 'Clientes');
    return { filename: `clientes-${hoje}.xlsx`, mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', content, linhas: rows.length };
  }
  const lines = [COLS.map(([, l]) => l).join(';'), ...rows.map((r) => COLS.map(([k]) => csvCell(r[k])).join(';'))];
  return { filename: `clientes-${hoje}.csv`, mime: 'text/csv; charset=utf-8', content: `\uFEFF${lines.join('\r\n')}\r\n`, linhas: rows.length };
}
