// 229 (P-228a): conferência do AUTOR por dentro das funções que dependiam só da rota.
//
// O teste test/210-d-lion-automacoes.test.js chama toda função que recebe "quem está pedindo" fingindo ser o Lion (a IA) e
// as rotinas. As que paravam num erro de validação ANTES de olhar o autor ("validou") gravariam, com dados válidos, sem
// conferir quem pede — só a rota (que exige pessoa com sessão) barrava. Aqui ficam as quatro conferências usadas para
// fechar isso, no mesmo padrão das frentes 225, 227 e 228:
//   - COM autor: só pessoa (e, quando a função só é chamada pela rota, com a permissão que a rota já exige);
//   - SEM autor (null/undefined): chamada interna do próprio servidor — segue exatamente como antes;
//   - autor vazio ({}), Lion, rotina, gateway, cliente do link, portal, automação e fluxo: recusados (403), sem gravar.
// Quem já podia consegue exatamente o mesmo. Tabela das funções: docs/ACESSO-FUNCOES-229.md.
import { PermissionError, requirePerm, can, nomeDaPermissao } from './permissions.js';

const ehPessoa = (quem) => quem?.type === 'user' && !!quem.user?.id;
const recusa = (oQue) => new PermissionError(`Só uma pessoa da equipe ${oQue || 'faz isto'} (o Lion e as automações não).`);

/** Com autor: só pessoa. A permissão é a da operação que chama (já conferida lá). Devolve a pessoa (ou null, sem autor). */
export function soPessoa229(quem, oQue) {
  if (quem == null) return null;
  if (!ehPessoa(quem)) throw recusa(oQue);
  return quem.user;
}

/** Com autor: só pessoa com a permissão (ou TODAS as permissões da lista) que a rota já exige. */
export function pessoaCom229(quem, perm, oQue) {
  if (quem == null) return null;
  if (!ehPessoa(quem)) throw recusa(oQue);
  for (const p of [].concat(perm)) requirePerm(quem, p);
  return quem.user;
}

/**
 * 231 (P-230a): com autor, só pessoa com PELO MENOS UMA das permissões da lista — para a função chamada por mais de uma
 * operação, cada uma com a sua permissão. A lista é o conjunto fechado das permissões das operações que chamam
 * (docs/ACESSO-CHAMADAS-230.md e docs/ACESSO-OPERACOES-231.md): quem já chegava aqui por uma rota continua chegando; pessoa
 * sem nenhuma delas (que só chegaria chamando a função direto) é recusada. Sem autor: como antes.
 */
export function pessoaComAlguma229(quem, perms, oQue) {
  if (quem == null) return null;
  if (!ehPessoa(quem)) throw recusa(oQue);
  const lista = [].concat(perms);
  if (!lista.some((p) => can(quem, p))) throw new PermissionError(`Sem permissão: para isto é preciso ${lista.length > 1 ? 'uma destas permissões' : 'a permissão'} — ${lista.map((p) => `"${nomeDaPermissao(p)}"`).join(' ou ')}`);
  return quem.user;
}

/** Com autor: só administrador — a mesma regra da rota (`superadmin: true` aceita também o superadministrador). */
export function adminSo229(quem, oQue, { superadmin = false } = {}) {
  if (quem == null) return null;
  if (!ehPessoa(quem)) throw recusa(oQue);
  if (!(quem.user.role === 'admin' || (superadmin && quem.user.is_superadmin))) throw new PermissionError('Apenas administradores');
  return quem.user;
}

/**
 * Com autor: pessoa (a permissão é a do módulo que chama) ou uma das rotinas do servidor que já chamam a função hoje
 * (`tipos`, ex.: ['system', 'gateway']). Lion, cliente do link, portal, automação, fluxo e autor vazio: recusados.
 */
export function pessoaOuRotina229(quem, tipos, oQue) {
  if (quem == null) return;
  if (ehPessoa(quem)) return;
  if (quem.type !== 'user' && tipos.includes(quem.type)) return;
  throw new PermissionError(`Só a equipe e as rotinas do sistema ${oQue || 'fazem isto'} (o Lion, o portal e as automações não).`);
}
