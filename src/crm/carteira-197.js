// ---------------------------------------------------------------------------
// Frente 197 — CRM: RESTRIÇÃO POR CARTEIRA, parte de LEITURA (P-196a, P-180f; decisão do dono de 22/12/2026,
// docs/DECISOES-2026-12-21.md § 9 item 6: "quem só enxerga a própria carteira NÃO VÊ nem altera esses dados de cliente
// de outra carteira; vale também para os dados de origem da migração").
//
// A 196 (src/crm/carteira-196.js) fez o "não altera". Este arquivo guarda o núcleo da regra (quem é restrito) e as
// funções que os módulos usam para ESCONDER o cliente de outra carteira:
//   carteiraDe(companyId, actor)        → id da pessoa restrita, ou null (ninguém restrito: nada muda)
//   sqlCarteira(uid, 'c.owner_id')      → trecho " AND (c.owner_id IS NULL OR c.owner_id = N)" (vazio se uid for null)
//   veCliente(companyId, actor, id)     → true/false
//   exigirVer(companyId, actor, id)     → 404 "Cliente não encontrado" (igual ao de cliente que não existe)
//   recusarOutraCarteira(..., frase)    → 403 CARTEIRA_DE_OUTRO dizendo de quem é a carteira (só onde a pessoa JÁ vê o
//                                         nome do cliente: pedido novo no balcão, conversa do WhatsApp)
// Sem migração e sem depender de src/crm/customers.js de propósito: é importado por módulos carregados antes das
// migrações do CRM. Cliente SEM responsável continua visível a todos. Só vale para pessoa logada (actor.type 'user'):
// o Lion, o portal do cliente, o site e as rotinas não passam por aqui.
// Documentação: docs/CARTEIRA-RESTRICAO.md.
// ---------------------------------------------------------------------------
import { db } from '../db.js';
import { audit, companySetting } from '../core/tenancy.js';
import { can } from '../core/permissions.js';

export const CHAVE = 'crm_carteira_restricao';
/** '1' (padrão) = quem é restrito NÃO VÊ nem altera cliente de outra carteira; '0' = vê, mas não altera (regra da 196). */
export const CHAVE_LEITURA = 'crm_carteira_esconde';
const isAdmin = (actor) => actor?.user?.role === 'admin' || !!actor?.user?.is_superadmin;
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });

/** A opção da empresa está ligada? (padrão: desligada) */
export const restricaoLigada = (companyId) => companySetting(Number(companyId), CHAVE, '0') === '1';
/** A pessoa está marcada como "restrita à própria carteira" nesta empresa? (a marca só tem efeito com a opção ligada) */
export function marcado(companyId, userId) {
  try { return !!db.prepare('SELECT 1 FROM crm_carteira_restritos WHERE company_id = ? AND user_id = ?').get(Number(companyId), Number(userId)); } catch { return false; } // tabela da 196 ainda não criada
}
/** A regra alcança esta pessoa agora? Opção ligada + marcada + não é administrador + não tem crm.carteira. */
export function restrito(companyId, actor) {
  if (actor?.type !== 'user' || !actor.user?.id) return false;
  if (!restricaoLigada(companyId)) return false;
  if (isAdmin(actor) || can(actor, 'crm.carteira')) return false;
  return marcado(companyId, actor.user.id);
}

/** Com a regra ligada, o cliente de outra carteira fica ESCONDIDO de quem é restrito? (padrão: sim) */
export const escondeLeitura = (companyId) => restricaoLigada(companyId) && companySetting(Number(companyId), CHAVE_LEITURA, '1') === '1';

/** Aceita { type:'user', user } ou o próprio usuário (req.user). */
const comoAtor = (a) => (a && a.type ? a : (a?.id ? { type: 'user', user: a } : a));

/** Id da pessoa quando ela é restrita à própria carteira E a empresa esconde a leitura; null = vê todos os clientes. */
export function carteiraDe(companyId, actor) {
  const a = comoAtor(actor);
  return escondeLeitura(companyId) && restrito(companyId, a) ? Number(a.user.id) : null;
}

/** Trecho de SQL que esconde cliente de outra carteira. `col` = coluna owner_id com o apelido da tabela customers. */
export const sqlCarteira = (uid, col = 'owner_id') => (uid ? ` AND (${col} IS NULL OR ${col} = ${Number(uid)})` : '');

/** Para tabelas que só têm o id do cliente: " AND (col IS NULL OR col IN (clientes visíveis))". Linha sem cliente continua. */
export const sqlCarteiraPorId = (uid, col = 'customer_id') => (uid
  ? ` AND (${col} IS NULL OR ${col} NOT IN (SELECT id FROM customers WHERE owner_id IS NOT NULL AND owner_id != ${Number(uid)}))` : '');

const linha = (companyId, customer) => (customer && typeof customer === 'object' ? customer
  : (Number(customer) ? db.prepare('SELECT id, owner_id FROM customers WHERE id = ? AND company_id = ?').get(Number(customer), Number(companyId)) : null));

/** O responsável do cliente deixa esta pessoa vê-lo? (uid = carteiraDe(...)). Cliente inexistente = true (quem chama trata). */
export function visivelPara(uid, companyId, customer) {
  if (!uid) return true;
  const c = linha(companyId, customer);
  return !c || c.owner_id == null || Number(c.owner_id) === Number(uid);
}
/** Esta pessoa VÊ o cliente? */
export const veCliente = (companyId, actor, customer) => visivelPara(carteiraDe(companyId, actor), companyId, customer);

/** Mesmo erro de cliente inexistente (src/crm/customers.js › getCustomer): quem é restrito não distingue um do outro. */
export const naoEncontrado = () => fail('NAO_ENCONTRADO', 'Cliente não encontrado', 404);
/** O mesmo 404, com a explicação para quem é restrito (vale para id inexistente e para cliente de outra carteira). */
export const naoEncontradoRestrito = () => fail('NAO_ENCONTRADO', 'Cliente não encontrado — ou é de outra carteira (você está restrito(a) à própria carteira; peça à gerência).', 404);
/** 404 quando o cliente é de outra carteira. */
export function exigirVer(companyId, actor, customer) {
  const uid = carteiraDe(companyId, actor);
  if (!uid || customer == null || customer === '' || customer === 0) return;
  const c = linha(companyId, customer);
  // quem é restrito recebe a MESMA resposta para "não existe" e "é de outra carteira" (não dá para distinguir um do outro)
  if (!c || !visivelPara(uid, companyId, c)) throw naoEncontradoRestrito();
}
/** Mantém só as linhas cujo cliente a pessoa vê. `campo` = nome do campo com o id do cliente (linha sem cliente fica). */
export function filtrarPorCliente(companyId, actor, rows, campo = 'customer_id') {
  const uid = carteiraDe(companyId, actor);
  if (!uid || !rows?.length) return rows;
  const fora = new Set(db.prepare('SELECT id FROM customers WHERE company_id = ? AND owner_id IS NOT NULL AND owner_id != ?').pluck().all(Number(companyId), uid));
  return rows.filter((r) => !fora.has(Number(r[campo])));
}

/** Para tabelas que só têm o CPF/CNPJ do cliente (faturas): esconde as linhas cujo documento é de cliente de outra carteira. */
export const sqlCarteiraPorDoc = (uid, companyId, col = 'customer_doc') => (uid
  ? ` AND (${col} IS NULL OR ${col} NOT IN (SELECT doc FROM customers WHERE company_id = ${Number(companyId)} AND doc IS NOT NULL AND owner_id IS NOT NULL AND owner_id != ${Number(uid)}))` : '');

/** Cliente dono de um registro ligado ao cadastro (endereço, contato, condutor, análise de crédito, Tarifa Acordo). null = não é de cliente. */
export function clienteDoRegistro(companyId, table, id) {
  const cid = Number(companyId); const n = Number(id);
  const get = (sql) => { try { return db.prepare(sql).get(n, cid) || null; } catch { return null; } };
  if (table === 'customers') return n;
  if (table === 'customer_drivers' || table === 'crm_condutores' || table === 'crm_credit_analyses' || table === 'rac_tariff_agreements' || table === 'customer_documents') return get(`SELECT customer_id FROM ${table} WHERE id = ? AND company_id = ?`)?.customer_id ?? null;
  if (table === 'crm_addresses' || table === 'crm_contacts') {
    const r = get(`SELECT customer_id, driver_id, condutor_id FROM ${table} WHERE id = ? AND company_id = ?`);
    if (!r) return null;
    if (r.customer_id) return r.customer_id;
    if (r.driver_id) return clienteDoRegistro(cid, 'customer_drivers', r.driver_id);
    if (r.condutor_id) return clienteDoRegistro(cid, 'crm_condutores', r.condutor_id);
  }
  return null;
}

/** Nome do responsável (para a mensagem de recusa). */
export const nomeDoDono = (ownerId) => db.prepare('SELECT name FROM users WHERE id = ?').get(ownerId)?.name || `usuário #${ownerId}`;

/**
 * Recusa com 403 dizendo DE QUEM é a carteira. Use só onde a pessoa já enxerga o cliente por outro caminho legítimo
 * (conversa do WhatsApp, CPF digitado no balcão): `frase` completa a oração "… e não pode <frase>".
 */
export function recusarOutraCarteira(companyId, actor, customer, frase = 'atender este cliente') {
  const a = comoAtor(actor);
  const uid = carteiraDe(companyId, a);
  const c = linha(companyId, customer);
  if (visivelPara(uid, companyId, c)) return;
  const dono = nomeDoDono(c.owner_id);
  audit(companyId, a, 'crm.carteira_recusa', 'customer', c.id, { oque: frase, carteira_de: c.owner_id });
  throw fail('CARTEIRA_DE_OUTRO', `Este cliente é da carteira de ${dono}. Você está restrito(a) à própria carteira e não pode ${frase}. Peça a ${dono} ou à gerência.`, 403);
}

/** Acha o cliente pelo CPF/CNPJ (só dígitos) para conferir a carteira antes de um pedido novo. */
export function clientePorDoc(companyId, doc) {
  const d = String(doc ?? '').replace(/\D/g, '');
  return d.length >= 11 ? db.prepare('SELECT id, owner_id FROM customers WHERE company_id = ? AND doc = ? AND anonymized_at IS NULL').get(Number(companyId), d) || null : null;
}

/**
 * Pedido NOVO (reserva, lista de espera, contrato de balcão) feito por uma pessoa: se o cliente informado (id, CPF/CNPJ
 * ou WhatsApp já ligado a um cadastro) é de outra carteira, recusa dizendo de quem é. Reservas, contratos, faturas e
 * cobranças que JÁ existem não passam por aqui (o balcão continua atendendo o que está em andamento).
 */
export function conferirPedidoNovo(companyId, actor, { customer_id = null, customer_doc = null, customer_phone = null } = {}, frase = 'abrir pedido novo para ele') {
  const uid = carteiraDe(companyId, actor);
  if (!uid) return;
  const cid = Number(companyId);
  let c = Number(customer_id) ? linha(cid, Number(customer_id)) : null;
  if (!c) c = clientePorDoc(cid, customer_doc);
  if (!c && customer_phone) {
    const d = String(customer_phone).replace(/\D/g, '');
    const alvos = [...new Set([d, d.startsWith('55') ? d.slice(2) : `55${d}`])].filter((x) => x.length >= 10);
    for (const v of alvos) {
      const i = db.prepare("SELECT customer_id FROM customer_identities WHERE company_id = ? AND channel = 'whatsapp' AND value = ?").get(cid, v);
      if (i) { c = linha(cid, i.customer_id); break; }
    }
  }
  if (c) recusarOutraCarteira(cid, actor, c, frase);
}

/**
 * 199 (P-197b): TROCAR O CLIENTE de uma reserva que já existe é pedido novo para o cliente de destino. `atual` = linha da
 * reserva (customer_id, customer_doc, customer_phone); `novo` = o que a pessoa mandou. Só confere o campo que MUDOU: salvar
 * de novo a reserva em andamento de um cliente de outra carteira (mesmo CPF, mesmo telefone) continua passando — o balcão
 * segue atendendo o que está em andamento. Regra desligada, pessoa não restrita ou Lion: não faz nada.
 */
export function conferirTrocaDeCliente(companyId, actor, atual = {}, novo = {}, frase = 'apontar esta reserva para ele') {
  if (!carteiraDe(companyId, actor)) return;
  const dig = (v) => String(v ?? '').replace(/\D/g, '');
  const idNovo = Number(novo.customer_id) || 0;
  if (idNovo && idNovo !== (Number(atual.customer_id) || 0)) conferirPedidoNovo(companyId, actor, { customer_id: idNovo }, frase);
  const docNovo = dig(novo.customer_doc);
  if (docNovo && docNovo !== dig(atual.customer_doc)) conferirPedidoNovo(companyId, actor, { customer_doc: docNovo }, frase);
  const semDdi = (d) => (d.length > 11 && d.startsWith('55') ? d.slice(2) : d); // "5565…" e "65…" são o mesmo telefone
  const telNovo = dig(novo.customer_phone);
  if (telNovo && semDdi(telNovo) !== semDdi(dig(atual.customer_phone))) conferirPedidoNovo(companyId, actor, { customer_phone: telNovo }, frase);
}
