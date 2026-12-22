// ---------------------------------------------------------------------------
// Frente 203 (P-199f) — "Carro reservado para cliente" (fleet_vehicles.reserved_customer_id, campo do cadastro completo
// da frente 169 que só era preenchido pela migração/integração): tela na ficha do carro (Frota).
//   GET /api/frota-203/veiculos/:id/cliente-reservado  → quem vê a frota (frota.ver), carro das suas unidades
//   PUT /api/frota-203/veiculos/:id/cliente-reservado  → quem edita a frota (frota.editar); { customer_id } (vazio = retirar)
// Regras que JÁ existiam e continuam valendo (nada novo): unidade do carro (src/core/escopo.js) e restrição por carteira
// (frente 199, src/frota/cadastro-locavia.js › vehicleExtras: reservar para cliente de outra carteira é recusado dizendo
// de quem é). O nome do cliente só aparece para quem vê esse cliente; para os demais sai "cliente de outra carteira".
// Só PESSOA grava. O campo é uma MARCAÇÃO: não bloqueia a disponibilidade nem cria reserva (isso é das Locações).
// ---------------------------------------------------------------------------
import express from 'express';
import { db } from '../db.js';
import { audit, companyOf } from '../core/tenancy.js';
import { requirePerm, can, PermissionError } from '../core/permissions.js';
import { scopeOf, vehicleInScope, notFound } from '../core/escopo.js';
import { veCliente } from '../crm/carteira-197.js';
import { updateVehicle } from './store.js';
import './cadastro-locavia.js'; // coluna reserved_customer_id (169) e a conferência de carteira (199)

const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
function pessoa(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só uma pessoa marca o carro como reservado para um cliente (o Lion e as rotinas não).');
  return actor.user;
}
function carro(cid, actor, id) {
  const v = /^\d{1,12}$/.test(String(id)) ? db.prepare('SELECT id, plate, brand, model, reserved_customer_id FROM fleet_vehicles WHERE id = ? AND company_id = ?').get(Number(id), cid) : null;
  const scope = scopeOf(actor, cid);
  if (!v || (scope && !vehicleInScope(cid, scope, v.id))) throw notFound();
  return v;
}
const mask = (d) => { const x = String(d || '').replace(/\D/g, ''); return x.length === 11 ? `***.${x.slice(3, 6)}.***-${x.slice(9)}` : x.length === 14 ? `**.${x.slice(2, 5)}.***/${x.slice(8, 12)}-**` : ''; };

export function reservedCustomer(cid, actor, vehicleId) {
  pessoa(actor); requirePerm(actor, 'frota.ver');
  const v = carro(cid, actor, vehicleId);
  const c = v.reserved_customer_id ? db.prepare('SELECT id, name, doc, phone, owner_id FROM customers WHERE id = ? AND company_id = ?').get(v.reserved_customer_id, cid) : null;
  const ve = !!c && veCliente(cid, actor, c);
  return { vehicle_id: v.id, plate: v.plate, reserved: !!v.reserved_customer_id,
    customer: ve ? { id: c.id, name: c.name, doc: mask(c.doc) } : null, outra_carteira: !!c && !ve,
    pode_editar: can(actor, 'frota.editar') && (!c || ve), pode_buscar: can(actor, 'crm.ver') };
}

/** Marca (ou retira) o cliente para quem o carro está reservado. Unidade e carteira: as conferências que já existiam. */
export function setReservedCustomer(cid, actor, vehicleId, b = {}) {
  const u = pessoa(actor); requirePerm(actor, 'frota.editar');
  const v = carro(cid, actor, vehicleId);
  const id = b.customer_id === '' || b.customer_id == null ? null : Number(b.customer_id);
  if (id != null && (!Number.isInteger(id) || id <= 0)) throw fail('VALOR_INVALIDO', 'Cliente inválido');
  const antes = v.reserved_customer_id ? db.prepare('SELECT id, name, owner_id FROM customers WHERE id = ? AND company_id = ?').get(v.reserved_customer_id, cid) : null;
  // quem é restrito à própria carteira não desfaz a reserva feita para cliente de outra carteira (só reduz acesso)
  if (antes && !veCliente(cid, actor, antes) && id !== antes.id) throw fail('CARTEIRA_DE_OUTRO', 'Este carro está reservado para um cliente de outra carteira. Peça à gerência para alterar.', 403);
  if ((id || null) === (v.reserved_customer_id || null)) return reservedCustomer(cid, actor, v.id);
  if (id && !db.prepare('SELECT 1 FROM customers WHERE id = ? AND company_id = ? AND anonymized_at IS NULL').get(id, cid)) throw fail('VALOR_INVALIDO', 'Cliente não encontrado');
  db.transaction(() => {
    updateVehicle(cid, actor, v.id, { reserved_customer_id: id }); // unidade do carro + recusa nomeada de outra carteira (199)
    const novo = id ? db.prepare('SELECT name FROM customers WHERE id = ?').pluck().get(id) : null;
    audit(cid, { type: 'user', id: u.id }, id ? 'frota.carro_reservado_cliente' : 'frota.carro_reserva_cliente_retirada', 'fleet_vehicle', v.id, { placa: v.plate, cliente: novo, cliente_antes: antes?.name || null });
  })();
  return reservedCustomer(cid, actor, v.id);
}

export function reservado203Router({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const status = (err) => err.status || (err.name === 'PermissionError' ? 403 : err.code === 'NAO_ENCONTRADO' ? 404 : 400);
  const wrap = (fn) => (req, res) => { try { res.json(fn(req)); } catch (err) { if (status(err) >= 500) console.error('Frente 203 (carro reservado):', err); res.status(status(err)).json({ error: err.message || 'Erro', code: err.code || null }); } };
  r.get('/veiculos/:id/cliente-reservado', auth, wrap((req) => reservedCustomer(cid(req), actor(req), req.params.id)));
  r.put('/veiculos/:id/cliente-reservado', auth, wrap((req) => setReservedCustomer(cid(req), actor(req), req.params.id, req.body || {})));
  return r;
}
