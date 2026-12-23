// Frente 214 (P-211c) — telefone, marca e site que estavam FIXOS no código passam a vir do cadastro da EMPRESA.
//
// De onde vem cada dado (o que já existe; nenhuma tabela nova):
//   telefone  Comercial › Contratos › Dados da empresa (company_settings.contract_telefone) e, se vazio, o telefone do
//             CNPJ padrão (Empresas › CNPJs, legal_entities.telefone)
//   site      Comercial › Contratos › Dados da empresa (company_settings.contract_site)
//   nome      nome fantasia do CNPJ padrão; sem fantasia, a razão social (do CNPJ padrão ou dos Dados da empresa).
//             Quando a razão social dos Dados da empresa é a da SAL, vale sempre o nome de partida.
//
// O texto de antes continua como VALOR DE PARTIDA: vale quando a empresa não tem o dado e quando a empresa é a própria
// SAL (a razão social dela devolve o nome de sempre). Para a empresa atual nada muda.
//
// Os ajustes do robô, do chat do site e do portal são da instalação (tabela settings) e valem para a empresa 1, que é
// a empresa do robô (src/bot.js, src/flow/store.js): por isso o padrão das funções é a empresa 1.
import { db, getSetting } from '../db.js';

export const PARTIDA = Object.freeze({
  nome: 'SAL Aluguel de Carros',
  razao: 'SAL ALUGUEL DE CARROS LTDA',
  telefone: '+55 (65) 3626-1030',
  site: 'www.aluguenasal.com.br',
  // textos com que o banco nasce (src/db.js): só eles são reescritos com o nome da empresa; texto editado na tela fica como está
  menu_text: 'Olá! Bem-vindo(a) à SAL Aluguel de Carros. Para agilizar seu atendimento, digite o número do setor:',
  msg_closing: 'Atendimento finalizado. Obrigado por falar com a SAL Aluguel de Carros! Se precisar, é só mandar uma nova mensagem.',
});

const limpo = (v, max = 120) => String(v ?? '').replace(/[\r\n\t<>"]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const idDe = (companyId) => (Number(companyId) > 0 ? Number(companyId) : 1);
const ajusteDaEmpresa = (cid, key) => { try { return limpo(db.prepare('SELECT value FROM company_settings WHERE company_id = ? AND key = ?').pluck().get(cid, key)); } catch { return ''; } };
const cnpjPadrao = (cid) => { try { return db.prepare('SELECT fantasia, razao, telefone FROM legal_entities WHERE company_id = ? AND active = 1 ORDER BY is_default DESC, id LIMIT 1').get(cid) || null; } catch { return null; } };
const mesmaRazao = (a, b) => limpo(a).toUpperCase().replace(/[^A-Z0-9]/g, '') === limpo(b).toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Nome com que a empresa se apresenta ao cliente (robô, modelos de mensagem). */
export function nomeMarca(companyId = 1) {
  const cid = idDe(companyId);
  const e = cnpjPadrao(cid);
  const razaoDosDados = limpo(ajusteDaEmpresa(cid, 'contract_razao'), 80);
  // a própria SAL (razão social dela nos Dados da empresa ou no CNPJ padrão): o nome de sempre, mesmo com fantasia cadastrada
  if (mesmaRazao(razaoDosDados, PARTIDA.razao) || (!razaoDosDados && mesmaRazao(e?.razao, PARTIDA.razao))) return PARTIDA.nome;
  const fantasia = limpo(e?.fantasia, 80);
  if (fantasia) return fantasia;
  return limpo(e?.razao, 80) || razaoDosDados || PARTIDA.nome;
}

/** Telefone da empresa como o cliente disca: "+55 (65) 3626-1030". Sem telefone cadastrado, o valor de partida. */
export function telefoneDaEmpresa(companyId = 1) {
  const cid = idDe(companyId);
  const bruto = ajusteDaEmpresa(cid, 'contract_telefone') || limpo(cnpjPadrao(cid)?.telefone, 40);
  const d = bruto.replace(/\D/g, '');
  if (d.length < 8) return PARTIDA.telefone;
  if (bruto.startsWith('+')) return bruto;
  if (d.startsWith('0800')) return bruto;
  return d.length >= 12 && d.startsWith('55') ? `+${bruto.replace(/^\s*/, '')}` : `+55 ${bruto}`;
}

/** Site da empresa sem protocolo nem barra final: "www.aluguenasal.com.br". Sem site cadastrado, o valor de partida. */
export function siteDaEmpresa(companyId = 1) {
  const s = ajusteDaEmpresa(idDe(companyId), 'contract_site').replace(/^https?:\/\//i, '').replace(/\/.*$/, '').toLowerCase();
  return /^[a-z0-9.-]+\.[a-z]{2,}(:\d+)?$/.test(s) ? s : PARTIDA.site;
}

/** Endereço completo do site ("https://www…") com um caminho opcional. */
export const enderecoDoSite = (companyId = 1, caminho = '') => `https://${siteDaEmpresa(companyId)}${caminho}`;

/** Sites autorizados de partida do chat do site: o domínio da empresa com e sem "www" (um por linha). */
export function origensDePartida(companyId = 1) {
  const s = siteDaEmpresa(companyId);
  const nu = s.replace(/^www\./, '');
  return [...new Set([`https://${nu}`, `https://www.${nu}`, `https://${s}`])].slice(0, 2).join('\n');
}

/** Domínio de e-mail da empresa para os exemplos de tela ("aluguenasal.com.br"). */
export const dominioDeEmail = (companyId = 1) => siteDaEmpresa(companyId).replace(/^www\./, '').replace(/:\d+$/, '');

/** Troca o nome de partida pelo da empresa num texto (nada muda quando o nome é o de partida). */
export function comNomeDaEmpresa(texto, companyId = 1) {
  const nome = nomeMarca(companyId);
  const t = String(texto ?? '');
  if (nome === PARTIDA.nome) return t;
  // também a forma curta "a SAL" (palavra inteira), como src/core/email-empresa-203.js faz nos e-mails
  return t.replaceAll(PARTIDA.nome, nome).replace(/(^|[^\p{L}\p{N}])SAL(?![\p{L}\p{N}])/gu, `$1${nome}`);
}

/**
 * Ajuste de texto da instalação (menu do robô, mensagem de encerramento): se o texto guardado ainda é o de nascença,
 * sai com o nome da empresa; se alguém editou na tela, sai exatamente como foi escrito.
 */
export function ajusteComEmpresa(key, companyId = 1) {
  const v = getSetting(key);
  return v != null && v === PARTIDA[key] ? comNomeDaEmpresa(v, companyId) : v;
}

/** Frase do robô quando o menu não tem a opção: "…ligue para *telefone*." (src/flow/engine.js recebe pelo contexto). */
export const fraseLigue = (companyId = 1) => `Se não encontrar o que precisa no menu, ligue para *${telefoneDaEmpresa(companyId)}*.`;

/** O que a tela usa nos exemplos (placeholders e dicas): nada sensível, só o que já aparece nos documentos da empresa. */
export function dadosDeTela(companyId = 1) {
  return { nome: nomeMarca(companyId), telefone: telefoneDaEmpresa(companyId), site: siteDaEmpresa(companyId), dominio_email: dominioDeEmail(companyId) };
}
