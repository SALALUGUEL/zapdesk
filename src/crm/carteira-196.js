// ---------------------------------------------------------------------------
// Frente 196 — CRM: RESTRIÇÃO POR CARTEIRA de vendedor (P-182a; decisão do dono de 22/12/2026,
// docs/DECISOES-2026-12-21.md § 9 item 6: "a restrição por carteira vale para acordos, taxa administrativa e ficha
// do cliente").
//
//  DESLIGADA POR PADRÃO. É uma opção da empresa (company_settings 'crm_carteira_restricao' = '1'), ligada só pelo
//  ADMINISTRADOR. Com a opção ligada, a pessoa MARCADA como "restrita à própria carteira" (crm_carteira_restritos,
//  por empresa; marca quem é administrador ou tem crm.carteira) só ALTERA clientes cujo responsável (customers.owner_id,
//  a carteira da 174) é ela mesma, em três pontos:
//    1. ficha do cliente — dados do cadastro, condutores, endereços, contatos, categorias, gerar condutor, unir cadastros;
//    2. Tarifa Acordo do cliente — incluir, alterar, desativar (src/rent/rac-locavia.js);
//    3. taxa administrativa do cliente (src/rent/rac-locavia.js).
//  Cliente SEM responsável segue a regra de hoje. LEITURA não muda: ninguém deixa de ver cliente por causa desta regra.
//  Não são alcançados: administrador, quem tem crm.carteira (gerência) e quem não está marcado.
//  A recusa é 403 (CARTEIRA_DE_OUTRO), diz de quem é a carteira e vai para a auditoria (crm.carteira_recusa).
//  Só vale para pessoa (actor.type === 'user'); o Lion e as rotinas não alteram esses dados em nome de ninguém
//  (as funções alcançadas já exigem funcionário ou permissão que o Lion não tem).
// Documentação: docs/CARTEIRA-RESTRICAO.md.
// ---------------------------------------------------------------------------
import express from 'express';
import { db } from '../db.js';
import { migration } from '../core/migrate.js';
import { audit, companyOf, companySetting, setCompanySetting } from '../core/tenancy.js';
import { can, requirePerm, PermissionError } from '../core/permissions.js';
import { writeGuards, getCustomer } from './customers.js';

import { CHAVE, CHAVE_LEITURA, restricaoLigada, escondeLeitura, marcado, restrito, exigirVer } from './carteira-197.js'; // 197: o núcleo da regra mudou de arquivo (leitura)
export { CHAVE, restricaoLigada, marcado, restrito };

migration('196_carteira_restricao', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS crm_carteira_restritos (
    company_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    marked_by INTEGER NOT NULL,
    marked_at INTEGER NOT NULL,
    PRIMARY KEY (company_id, user_id)
  );`);
});

const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const sim = (v) => v === true || v === 1 || v === '1' || v === 'true' || v === 'on' || v === 'sim';
const isAdmin = (actor) => actor?.user?.role === 'admin' || !!actor?.user?.is_superadmin;
const humano = (actor) => { if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só um funcionário faz esta operação (o Lion nunca).'); return actor.user; };

/** Pode esta pessoa ALTERAR o cliente pela regra da carteira? { pode, restrito, dono_id, dono_nome } — não lança. */
export function acessoCarteira(companyId, actor, customer) {
  const c = customer && typeof customer === 'object' ? customer : db.prepare('SELECT id, owner_id FROM customers WHERE id = ? AND company_id = ?').get(Number(customer), Number(companyId));
  const r = restrito(companyId, actor);
  if (!c || !r || c.owner_id == null || Number(c.owner_id) === Number(actor.user.id)) return { pode: true, restrito: r, dono_id: c?.owner_id ?? null, dono_nome: null };
  const dono = db.prepare('SELECT name FROM users WHERE id = ?').get(c.owner_id)?.name || `usuário #${c.owner_id}`;
  return { pode: false, restrito: true, dono_id: c.owner_id, dono_nome: dono };
}

/**
 * Confere a regra antes de ALTERAR dados do cliente. `oque` entra na mensagem e na auditoria (ex.: "a ficha do cliente").
 * Cliente inexistente/de outra empresa não é assunto daqui (quem chama responde 404 como sempre).
 */
export function conferirCarteira(companyId, actor, customer, oque = 'os dados deste cliente') {
  const a = acessoCarteira(companyId, actor, customer);
  if (a.pode) return;
  const id = typeof customer === 'object' ? customer.id : Number(customer);
  audit(companyId, actor, 'crm.carteira_recusa', 'customer', id, { oque, carteira_de: a.dono_id });
  throw fail('CARTEIRA_DE_OUTRO', `Este cliente é da carteira de ${a.dono_nome}. Você está restrito(a) à própria carteira e não pode alterar ${oque}. Peça a ${a.dono_nome} ou à gerência.`, 403);
}

// 1. Ficha do cliente — a alteração do cadastro (PUT /api/crm/customers/:id) passa pelos writeGuards da 182.
writeGuards.push((companyId, actor, _b, atual) => { if (atual) conferirCarteira(companyId, actor, atual, 'a ficha do cliente'); });

/** Cliente dono de um endereço/contato (direto, pelo condutor do cliente ou pelo condutor avulso que virou cliente). */
export function clienteDoVinculo(companyId, { customer_id = null, driver_id = null, condutor_id = null } = {}) {
  if (customer_id) return Number(customer_id);
  if (driver_id) return db.prepare('SELECT customer_id FROM customer_drivers WHERE id = ? AND company_id = ?').get(Number(driver_id), companyId)?.customer_id ?? null;
  if (condutor_id) return db.prepare('SELECT customer_id FROM crm_condutores WHERE id = ? AND company_id = ?').get(Number(condutor_id), companyId)?.customer_id ?? null;
  return null;
}

// ------------------------------------------------------------------ configuração e marcação
function usuariosDaEmpresa(cid) {
  const extra = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'user_companies'").get()
    ? 'OR id IN (SELECT user_id FROM user_companies WHERE company_id = @cid AND revoked_at IS NULL)' : '';
  return db.prepare(`SELECT id, name, role, permissions, active FROM users WHERE (company_id = @cid ${extra}) ORDER BY name`).all({ cid });
}

/** Situação da regra na empresa, para a tela. Ver: crm.ver. */
export function situacao(companyId, actor) {
  const u = humano(actor);
  requirePerm(actor, 'crm.ver');
  const ligada = restricaoLigada(companyId);
  const marcas = new Map(db.prepare(`SELECT r.user_id, r.marked_at, m.name AS por FROM crm_carteira_restritos r LEFT JOIN users m ON m.id = r.marked_by WHERE r.company_id = ?`).all(companyId).map((r) => [r.user_id, r]));
  const podeMarcar = isAdmin(actor) || can(actor, 'crm.carteira');
  const usuarios = usuariosDaEmpresa(companyId).filter((x) => x.active || marcas.has(x.id)).map((x) => {
    const isento = x.role === 'admin' || can({ type: 'user', user: x }, 'crm.carteira');
    const m = marcas.get(x.id);
    return { id: x.id, name: x.name, active: !!x.active, marcado: !!m, marcado_em: m?.marked_at ?? null, marcado_por: m?.por ?? null,
      isento, isento_motivo: isento ? (x.role === 'admin' ? 'administrador' : 'pode transferir carteira (gerência)') : null,
      clientes: db.prepare('SELECT COUNT(*) FROM customers WHERE company_id = ? AND owner_id = ? AND anonymized_at IS NULL').pluck().get(companyId, x.id) };
  });
  // 197: esconde = com a regra ligada, quem é restrito NÃO VÊ o cliente de outra carteira (padrão); false = vê, mas não altera
  const esconde = companySetting(Number(companyId), CHAVE_LEITURA, '1') === '1';
  return { ligada, esconde, pode_configurar: isAdmin(actor), pode_marcar: podeMarcar, usuarios: podeMarcar ? usuarios : [],
    eu: { marcado: marcado(companyId, u.id), restrito: restrito(companyId, actor), nao_ve: restrito(companyId, actor) && escondeLeitura(companyId) } };
}

/** Liga/desliga a regra na empresa: só o administrador. */
export function configurar(companyId, actor, b = {}) {
  humano(actor);
  if (!isAdmin(actor)) throw new PermissionError('Só o administrador liga ou desliga a restrição por carteira.');
  if (b.ligada === undefined && b.esconder === undefined) throw fail('VALOR_INVALIDO', 'Informe se a restrição fica ligada ou desligada');
  if (b.esconder !== undefined) { // 197: alcance da regra — esconder (padrão) ou só impedir a alteração
    const esconder = sim(b.esconder);
    const era = companySetting(Number(companyId), CHAVE_LEITURA, '1') === '1';
    if (esconder !== era) {
      setCompanySetting(companyId, CHAVE_LEITURA, esconder ? '1' : '0');
      audit(companyId, actor, esconder ? 'crm.carteira_leitura_escondida' : 'crm.carteira_leitura_liberada', 'company', companyId, { antes: era, depois: esconder });
    }
  }
  const antes = restricaoLigada(companyId);
  const ligar = b.ligada === undefined ? antes : sim(b.ligada);
  if (ligar !== antes) {
    setCompanySetting(companyId, CHAVE, ligar ? '1' : '0');
    audit(companyId, actor, ligar ? 'crm.carteira_restricao_ligada' : 'crm.carteira_restricao_desligada', 'company', companyId, { antes, depois: ligar });
  }
  return situacao(companyId, actor);
}

/** Marca/desmarca a pessoa como "restrita à própria carteira": administrador ou quem tem crm.carteira. */
export function marcar(companyId, actor, userId, b = {}) {
  const u = humano(actor);
  if (!isAdmin(actor)) requirePerm(actor, 'crm.carteira', 'Só o administrador ou quem pode transferir carteira marca quem é restrito à própria carteira.');
  const alvo = usuariosDaEmpresa(companyId).find((x) => x.id === Number(userId));
  if (!alvo) throw fail('NAO_ENCONTRADO', 'Usuário não encontrado nesta empresa', 404);
  if (b.restrito === undefined) throw fail('VALOR_INVALIDO', 'Informe se a pessoa fica restrita à própria carteira');
  const on = sim(b.restrito);
  const antes = marcado(companyId, alvo.id);
  if (on !== antes) {
    if (on) db.prepare('INSERT OR IGNORE INTO crm_carteira_restritos (company_id, user_id, marked_by, marked_at) VALUES (?, ?, ?, ?)').run(companyId, alvo.id, u.id, now());
    else db.prepare('DELETE FROM crm_carteira_restritos WHERE company_id = ? AND user_id = ?').run(companyId, alvo.id); // marca (não é dado de cliente); a auditoria guarda quem tirou
    audit(companyId, actor, on ? 'crm.carteira_restrito_marcado' : 'crm.carteira_restrito_desmarcado', 'user', alvo.id, { usuario: alvo.name });
  }
  return situacao(companyId, actor);
}

/** Selo da ficha: esta pessoa pode alterar este cliente pela regra da carteira? Ver: crm.ver. */
export function acessoDoCliente(companyId, actor, customerId) {
  humano(actor);
  requirePerm(actor, 'crm.ver');
  const c = getCustomer(companyId, customerId);
  exigirVer(companyId, actor, c); // 197: com a leitura escondida, o selo de cliente de outra carteira também é 404
  const a = acessoCarteira(companyId, actor, c);
  return { customer_id: c.id, pode_alterar: a.pode, restrito: a.restrito, carteira_de: a.pode ? null : a.dono_nome,
    aviso: a.pode ? null : `Cliente da carteira de ${a.dono_nome}: você pode ver, mas não alterar a ficha, a Tarifa Acordo nem a taxa administrativa.` };
}

// ------------------------------------------------------------------ rotas (/api/crm-196)
export function crm196Router({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.code === 'NAO_ENCONTRADO' ? 404 : (err.status || (err.name === 'PermissionError' ? 403 : 400));
      if (status >= 500) console.error('CRM 196:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  r.get('/carteira/restricao', auth, wrap((req) => situacao(cid(req), actor(req))));
  r.put('/carteira/restricao', auth, wrap((req) => configurar(cid(req), actor(req), req.body || {})));
  r.put('/carteira/restritos/:userId', auth, wrap((req) => marcar(cid(req), actor(req), req.params.userId, req.body || {})));
  r.get('/carteira/clientes/:id/acesso', auth, wrap((req) => acessoDoCliente(cid(req), actor(req), req.params.id)));
  return r;
}
