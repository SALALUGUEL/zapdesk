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

// 172 (decisão delegada de 21/12/2026, P-67): os setores passam a ser por empresa. Coluna departments.company_id
// (migração 172_decisoes_padrao em src/decisoes-172.js): NULL = setor do grupo SAL (os de sempre, que alimentam o
// robô do WhatsApp da matriz); preenchida = setor próprio daquela empresa (ex.: licenciado).
let colOk = false;
const temColuna = () => colOk || (colOk = db.prepare('PRAGMA table_info(departments)').all().some((c) => c.name === 'company_id'));

/** Setores ativos que a empresa pode ver nas telas: o licenciado vê só os próprios; o grupo vê os do grupo e os seus. */
export function setoresDaEmpresa(companyId) {
  const cid = Number(companyId);
  if (!temColuna()) return empresaDeLicenciado(cid) ? [] : db.prepare('SELECT id, name FROM departments WHERE active = 1 ORDER BY position, id').all();
  if (empresaDeLicenciado(cid)) return db.prepare('SELECT id, name FROM departments WHERE active = 1 AND company_id = ? ORDER BY position, id').all(cid);
  return db.prepare('SELECT id, name FROM departments WHERE active = 1 AND (company_id IS NULL OR company_id = ?) ORDER BY position, id').all(cid);
}
/**
 * 210 (auditoria de acesso): o setor PERTENCE a esta empresa? Usado ao GRAVAR um vínculo com setor (cargo, POP,
 * trilha, etiqueta, fila…). Antes, várias telas conferiam só "o setor existe" (SELECT … WHERE id = ?): quem informasse
 * o número do setor próprio de OUTRA empresa (P-67) gravava o vínculo e via o nome daquele setor na resposta.
 * Regra igual à da lista, mas aceita setor inativo (registro antigo que continua apontando para ele).
 */
export function setorPertence(companyId, departmentId) {
  const id = Number(departmentId); const cid = Number(companyId);
  if (!Number.isInteger(id) || id <= 0) return false;
  if (!temColuna()) return !empresaDeLicenciado(cid) && !!db.prepare('SELECT 1 FROM departments WHERE id = ?').get(id);
  const d = db.prepare('SELECT company_id FROM departments WHERE id = ?').get(id);
  if (!d) return false;
  if (d.company_id == null) return !empresaDeLicenciado(cid); // setor do grupo: o licenciado não usa
  return Number(d.company_id) === cid;
}
/** O setor pode ser usado por esta empresa? (mesma regra da lista) */
export const setorDaEmpresa = (companyId, departmentId) => setoresDaEmpresa(companyId).some((d) => d.id === Number(departmentId));
