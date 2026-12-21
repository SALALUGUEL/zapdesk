// ---------------------------------------------------------------------------
// 154 (auditoria final, varredura multiempresa): os setores (tabela antiga `departments`, sem company_id) são da
// SAL — o mesmo grupo de CNPJs — e alimentam o robô do WhatsApp da empresa principal (docs/EMPRESAS.md). As telas de
// RH, Tarefas, Qualidade e Lion listavam esses setores para QUALQUER empresa ativa, inclusive a de um licenciado
// (terceiro), que via assim a estrutura interna da SAL. Agora a empresa de licenciado recebe a lista vazia; as
// empresas do grupo continuam vendo os setores como antes. Sem migração.
// ---------------------------------------------------------------------------
import { db } from '../db.js';
import { companySetting } from './tenancy.js';

const MATRIZ = 1;
/** Empresa de um licenciado (marcada pelo cadastro em Licenciamento). Mesma regra de isLicenseeCompany (src/licenciamento.js). */
export const empresaDeLicenciado = (companyId) => Number(companyId) !== MATRIZ && companySetting(Number(companyId), 'licenciamento.licenciado_id') != null;

/** Setores ativos que a empresa pode ver nas telas (vazio para a empresa de um licenciado). */
export function setoresDaEmpresa(companyId) {
  if (empresaDeLicenciado(companyId)) return [];
  return db.prepare('SELECT id, name FROM departments WHERE active = 1 ORDER BY position, id').all();
}
