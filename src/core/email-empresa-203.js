// Frente 203 (P-179b) — e-mails que saíam "sem empresa informada" (código e avisos do portal, pedido de acesso,
// teste de e-mail): quando a empresa é conhecida pelo contexto (a conta do portal, o pedido de acesso, quem clicou em
// "Testar e-mail"), o e-mail leva essa empresa — a marca (src/core/mailer-marca.js decide pelo companyId: SAL só na
// empresa 1; outra empresa sai com o logo dela, ou só texto) e o NOME no assunto e no texto. Sem contexto (empresa
// desconhecida ou inexistente) nada muda: sai como sempre saiu. O remetente SMTP continua um só (decisão P-196d).
import { db } from '../db.js';

const NOME_SAL = 'SAL Aluguel de Carros';

/** Empresa do e-mail: { companyId, nome, padrao }. `padrao` = true quando vale o texto de sempre (SAL ou sem contexto). */
export function empresaDoEmail(companyId) {
  const id = Number(companyId);
  if (!Number.isInteger(id) || id <= 1) return { companyId: 1, nome: NOME_SAL, padrao: true };
  let nome = null;
  try { nome = db.prepare('SELECT name FROM companies WHERE id = ? AND active = 1').pluck().get(id) || null; } catch { nome = null; }
  nome = String(nome || '').replace(/[\r\n<>"]/g, ' ').trim().slice(0, 80);
  return nome ? { companyId: id, nome, padrao: false } : { companyId: 1, nome: NOME_SAL, padrao: true };
}

/**
 * Frente 204: nome da empresa como o cliente e o fornecedor a conhecem, para assunto, assinatura e cartas.
 * O nome técnico do cadastro de empresas do sistema ("Empresa principal", que nasce com o banco) nunca vai para fora:
 * vale o nome fantasia (ou a razão social) do CNPJ padrão da empresa; sem CNPJ cadastrado, o nome de `empresaDoEmail`.
 */
export function nomeDaEmpresa(companyId) {
  const id = Number(companyId) > 0 ? Number(companyId) : 1;
  let e = null;
  try { e = db.prepare('SELECT fantasia, razao FROM legal_entities WHERE company_id = ? AND active = 1 ORDER BY is_default DESC, id LIMIT 1').get(id); } catch { e = null; }
  const nome = String(e?.fantasia || e?.razao || '').replace(/[\r\n<>"]/g, ' ').trim().slice(0, 80);
  return nome || empresaDoEmail(id).nome;
}

/** Nome técnico com que o cadastro de empresas do sistema nasce (src/core/tenancy.js). Nunca é texto de tela nem de documento. */
export const NOME_TECNICO = 'Empresa principal';

/**
 * Frente 205 (P-204b): nome da empresa para a TELA (painel principal, Lion, seletor de empresa ativa). Se a empresa
 * ganhou um nome próprio no cadastro de empresas do sistema, vale esse nome (é como a equipe a chama); se continua
 * com o nome técnico de nascença, ou sem nome, vale o de `nomeDaEmpresa` (nome fantasia do CNPJ padrão).
 */
export function nomeDeTela(companyId, nomeCadastrado) {
  const id = Number(companyId) > 0 ? Number(companyId) : 1;
  let nome = nomeCadastrado;
  if (nome === undefined) { try { nome = db.prepare('SELECT name FROM companies WHERE id = ?').pluck().get(id); } catch { nome = null; } }
  nome = String(nome || '').trim();
  return nome && nome !== NOME_TECNICO ? nome : nomeDaEmpresa(id);
}

/** Troca o nome da SAL pelo da empresa conhecida (só fora da empresa 1). Texto da SAL e texto sem contexto ficam iguais. */
export function textoDaEmpresa(companyId, texto) {
  const e = empresaDoEmail(companyId);
  if (e.padrao) return String(texto ?? '');
  return String(texto ?? '').replace(/SAL Aluguel de Carros/g, e.nome).replace(/(^|[^\p{L}\p{N}])SAL(?![\p{L}\p{N}])/gu, `$1${e.nome}`);
}

/** Mensagem do sendMail com a empresa do contexto: acrescenta companyId e ajusta assunto e texto. */
export function comEmpresa(companyId, msg = {}) {
  const e = empresaDoEmail(companyId);
  if (e.padrao) return msg; // SAL ou sem contexto: exatamente a mensagem de antes
  return { ...msg, companyId: e.companyId, emissor: [e.nome, ...[].concat(msg.emissor || [])], fromName: msg.fromName || e.nome, subject: textoDaEmpresa(e.companyId, msg.subject), text: textoDaEmpresa(e.companyId, msg.text) };
}
