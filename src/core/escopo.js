import { db } from '../db.js';
import { preparada as pq } from './preparada.js'; // 225 (P-224a): as quatro consultas de alcance abaixo rodam por linha de lista — preparadas uma vez
import { companyOf } from './tenancy.js';
import { AsyncLocalStorage } from 'node:async_hooks'; // 183: filtro por regional (só leitura)

// ---------------------------------------------------------------------------
// Escopo por unidade (Missão M07, migração 059 em src/unidades.js).
// Funcionário marcado como "restrito às suas unidades" só vê e altera os registros
// de carros das unidades a que pertence (user_units, migração 042). Carro sem unidade
// NÃO aparece para o restrito. Administrador e funcionários não restritos continuam
// vendo tudo (o escopo é null). O Lion e as automações não têm escopo.
//
// Este arquivo não registra migração de propósito: é importado pelos módulos da Frota,
// que são carregados antes das migrações 042/059 (ver src/lion/index.js).
// Documentação: docs/EMPRESAS.md (seção "Unidades e escopo").
// ---------------------------------------------------------------------------

let ready = false;
/** A migração 059 já rodou? (antes dela ninguém é restrito) */
function hasScopeTables() {
  if (ready) return true;
  const t = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'user_unit_scope'").get();
  const c = t && db.prepare('PRAGMA table_info(fleet_vehicles)').all().some((x) => x.name === 'unit_id');
  ready = !!(t && c);
  return ready;
}

const fail = (code, msg, status) => Object.assign(new Error(msg), { code, status });
export const notFound = () => fail('NAO_ENCONTRADO', 'Não encontrado (ou fora das suas unidades)', 404);
export const outOfScope = (msg = 'Este carro não é das suas unidades') => fail('FORA_DA_UNIDADE', msg, 403);

/** O usuário está marcado como restrito às suas unidades nesta empresa? */
export function isRestricted(userId, companyId) {
  if (!userId || !hasScopeTables()) return false;
  return !!pq('SELECT restricted FROM user_unit_scope WHERE user_id = ? AND company_id = ?', true).get(Number(userId), Number(companyId));
}

/** Unidades ativas do usuário nesta empresa (ids). */
export function userUnitIds(userId, companyId) {
  return pq(`SELECT un.id FROM user_units uu JOIN units un ON un.id = uu.unit_id
    WHERE uu.user_id = ? AND un.company_id = ? AND un.active = 1 ORDER BY un.id`, true).all(Number(userId), Number(companyId));
}

/**
 * Escopo do usuário: null = vê tudo (administrador, não restrito, Lion);
 * lista de unit_ids = só carros dessas unidades (lista vazia = nenhum carro).
 */
export function unitScope(user, companyId = companyOf(user)) {
  if (!user?.id) return null;
  return comRegional(escopoBase(user, companyId), companyId); // 183: sem filtro de regional, exatamente o escopo de sempre
}
function escopoBase(user, companyId) {
  if (user.role === 'admin' || user.is_superadmin) return null;
  if (!isRestricted(user.id, companyId)) return null;
  return userUnitIds(user.id, companyId);
}

// ---------------------------------------------------------------------------
// 183 — FILTRO POR REGIONAL nos relatórios e painéis (decisão de 22/12/2026, seção 10 de docs/DECISOES-2026-12-21.md).
// A regional se liga ao registro pela UNIDADE (regional_unidades, src/sistema-176.js): o filtro é o escopo de unidade
// da pessoa ∩ as unidades da regional ativa escolhida. Por isso NUNCA amplia o que a pessoa vê: administrador e não
// restritos passam a ver só as unidades da regional; o restrito vê só as SUAS unidades que estão na regional.
// Registro sem unidade não tem regional conhecida e fica de fora enquanto o filtro está ligado.
// O filtro vale só dentro de uma consulta de leitura (GET) das rotas listadas em src/regional-183.js, que abre o
// contexto com filtroRegional.run({ regionalId }, ...). Fora desse contexto nada muda. Regional de outra empresa,
// inativa ou inexistente = nenhuma unidade (lista vazia).
// ---------------------------------------------------------------------------
export const filtroRegional = new AsyncLocalStorage();
/** Há filtro de regional nesta consulta? */
export const regionalAtiva = () => !!filtroRegional.getStore()?.regionalId;
/** Unidades da regional ATIVA desta empresa (ids). Tabela ainda não criada, regional inativa ou de outra empresa = []. */
export function unidadesDaRegional(companyId, regionalId) {
  try {
    return db.prepare(`SELECT ru.unit_id FROM regional_unidades ru JOIN regionais r ON r.id = ru.regional_id AND r.company_id = ru.company_id
      WHERE ru.company_id = ? AND ru.regional_id = ? AND r.ativo = 1 ORDER BY ru.unit_id`).pluck().all(Number(companyId), Number(regionalId));
  } catch { return []; }
}
function comRegional(scope0, companyId) {
  const f = filtroRegional.getStore();
  // 195 (P-193a): limite extra de unidades na consulta (envio agendado do BI: o relatório roda com o escopo de quem
  // agendou ∩ o de quem recebe). Como a regional, só ESTREITA: nunca devolve unidade que a pessoa não via.
  const scope = Array.isArray(f?.limite) ? (scope0 ? scope0.filter((id) => f.limite.includes(Number(id))) : [...f.limite]) : scope0;
  if (!f?.regionalId) return scope;
  const units = unidadesDaRegional(companyId, f.regionalId);
  return scope ? scope.filter((id) => units.includes(Number(id))) : units;
}
/**
 * 195: roda fn com um limite extra de unidades (lista de ids; null/ausente = sem limite, roda direto). Dentro dela,
 * unitScope/scopeOf devolvem "escopo da pessoa ∩ limite" — inclusive para administrador e não restritos.
 */
export const comLimiteDeUnidades = (units, fn) => (Array.isArray(units)
  ? filtroRegional.run({ ...(filtroRegional.getStore() || {}), limite: units.map(Number) }, fn) : fn());

/** Escopo a partir do ator ({type:'user', user}); outros atores (Lion, sistema) não têm escopo. */
export const scopeOf = (actor, companyId) => (actor?.type === 'user' ? unitScope(actor.user, companyId) : null);

/** Ids dos carros visíveis no escopo (Set), ou null quando o escopo é "tudo". */
export function visibleVehicleIds(companyId, scope) {
  if (!scope) return null;
  if (!scope.length) return new Set();
  return new Set(db.prepare(`SELECT id FROM fleet_vehicles WHERE company_id = ? AND unit_id IN (${scope.map(() => '?').join(',')})`).pluck().all(Number(companyId), ...scope));
}

/** O carro está no escopo? (escopo null = sim) */
export function vehicleInScope(companyId, scope, vehicleId) {
  if (!scope) return true;
  if (!vehicleId) return false;
  const u = db.prepare('SELECT unit_id FROM fleet_vehicles WHERE id = ? AND company_id = ?').pluck().get(Number(vehicleId), Number(companyId));
  return u != null && scope.includes(u);
}

/**
 * Trecho SQL "o carro do registro está no escopo" para contadores (Painel do gestor e resumos).
 * `col` = coluna com o id do carro. Escopo null devolve trecho vazio (a consulta fica exatamente como antes).
 * Os ids de unidade vêm do banco (inteiros) e entram no texto já convertidos com Number, sem parâmetros:
 * assim o trecho serve tanto em consultas com `?` quanto com `@nome`.
 */
export function vehicleScopeSql(scope, col = 'vehicle_id') {
  if (!scope) return '';
  const ids = scope.map(Number).filter((n) => Number.isInteger(n) && n > 0);
  if (!ids.length) return ' AND 0';
  return ` AND ${col} IN (SELECT sv.id FROM fleet_vehicles sv WHERE sv.unit_id IN (${ids.join(',')}))`;
}

/** Erro 404 se o carro estiver fora do escopo. */
export function assertVehicleInScope(companyId, scope, vehicleId) {
  if (!vehicleInScope(companyId, scope, vehicleId)) throw notFound();
}

/** Id do carro pela placa (ou null). */
export const vehicleIdByPlate = (companyId, plate) => (plate
  ? pq("SELECT id FROM fleet_vehicles WHERE company_id = ? AND plate = upper(replace(replace(?, '-', ''), ' ', ''))", true).get(Number(companyId), String(plate)) ?? null
  : null);

/** Filtra uma lista pelo carro de cada item (vid(item) → id do carro). Escopo null devolve a lista como veio. */
export function keepInScope(companyId, scope, list, vid = (x) => x.vehicle_id) {
  if (!scope) return list;
  const vis = visibleVehicleIds(companyId, scope);
  return list.filter((x) => vis.has(Number(vid(x))));
}

/**
 * Middleware para rotas com :id. `resolve(cid, id, req)` devolve o id do carro do registro (ou lista de ids;
 * true = liberado; undefined = registro não existe, a própria rota responde). Para o restrito, fora do escopo = 404.
 * Leitura (GET) basta um carro no escopo; alteração exige todos. Roda o `auth` antes (a rota roda de novo).
 */
export function scopeGuard(auth, resolve) {
  return (req, res, next) => auth(req, res, () => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return next();
    const cid = companyOf(req.user);
    const scope = unitScope(req.user, cid);
    if (!scope) return next();
    let v;
    try { v = resolve(cid, id, req); } catch { return next(); }
    if (v === undefined || v === true) return next();
    const ids = (Array.isArray(v) ? v : [v]).filter((x) => x != null).map(Number);
    const vis = visibleVehicleIds(cid, scope);
    const ok = req.method === 'GET' ? ids.some((x) => vis.has(x)) : ids.length > 0 && ids.every((x) => vis.has(x));
    if (!ok) return res.status(404).json({ error: notFound().message, code: 'NAO_ENCONTRADO' });
    return next();
  });
}

/** Middleware: bloqueia a rota para o funcionário restrito (ex.: importação de planilha que mexe em toda a frota). */
export function denyRestricted(auth, msg = 'Funcionário restrito às suas unidades não usa esta função') {
  return (req, res, next) => auth(req, res, () => {
    if (unitScope(req.user, companyOf(req.user))) return res.status(403).json({ error: msg, code: 'FORA_DA_UNIDADE' });
    return next();
  });
}

/**
 * Valida a unidade escolhida para um carro. Restrito: só uma das suas unidades (obrigatória no cadastro;
 * com uma só unidade, ela é usada). Demais: qualquer unidade ativa da empresa, ou nenhuma (null).
 * Devolve undefined quando nada foi informado e nada precisa mudar.
 */
export function vehicleUnitFor(companyId, actor, raw, { creating = false } = {}) {
  if (!hasScopeTables()) return undefined;
  const scope = scopeOf(actor, companyId);
  const given = raw !== undefined;
  const id = raw === '' || raw == null ? null : Number(raw);
  if (given && id !== null && !(Number.isInteger(id) && id > 0)) throw fail('UNIDADE_INVALIDA', 'Unidade inválida', 400);
  if (scope) {
    if (!given && !creating) return undefined;
    if (id == null) {
      if (creating && scope.length === 1) return scope[0];
      throw fail('UNIDADE_OBRIGATORIA', scope.length ? 'Escolha uma das suas unidades para o carro' : 'Você ainda não está em nenhuma unidade: peça ao gestor', 400);
    }
    if (!scope.includes(id)) throw outOfScope('Escolha uma das suas unidades');
    return id;
  }
  if (!given) return undefined;
  if (id == null) return null;
  if (!db.prepare('SELECT 1 FROM units WHERE id = ? AND company_id = ? AND active = 1').get(id, Number(companyId))) throw fail('UNIDADE_INVALIDA', 'Unidade não encontrada', 400);
  return id;
}

// ---------------------------------------------------------------------------
// Escopo por unidade nos módulos que NÃO são do carro (migração 072 em src/unidades.js):
// contas e caixa, cobranças/pagamentos do Financeiro, faturas e recibos, colaboradores do RH,
// locais de estoque e requisições de compra. Mesma regra: escopo null = vê tudo e nada muda;
// restrito vê só o que é das suas unidades; registro sem unidade não aparece para ele.
// Documentação: docs/EMPRESAS.md (seção "Unidades e escopo").
// ---------------------------------------------------------------------------

/** A unidade está no escopo? (escopo null = sim; registro sem unidade = não, para o restrito) */
export function unitInScope(scope, unitId) {
  if (!scope) return true;
  return unitId != null && scope.includes(Number(unitId));
}

/** Erro 404 se a unidade do registro estiver fora do escopo (não revela que existe). */
export function assertUnitInScope(scope, unitId) {
  if (!unitInScope(scope, unitId)) throw notFound();
}

/**
 * Trecho SQL para filtrar listagens pela unidade (`expr` = coluna ou expressão da unidade do registro).
 * Escopo null devolve trecho vazio (a consulta fica exatamente como antes).
 */
export function unitClause(scope, expr) {
  if (!scope) return { sql: '', args: [] };
  if (!scope.length) return { sql: ' AND 0', args: [] };
  return { sql: ` AND ${expr} IN (${scope.map(() => '?').join(',')})`, args: [...scope] };
}

/** Unidade do carro pela placa (ou null). */
export const unitOfPlate = (companyId, plate) => {
  const id = vehicleIdByPlate(companyId, plate);
  return id ? pq('SELECT unit_id FROM fleet_vehicles WHERE id = ?', true).get(id) ?? null : null;
};

/** Unidades que o ator pode escolher num cadastro: as dele (restrito) ou todas as ativas. */
export function selectableUnits(companyId, actor) {
  const scope = scopeOf(actor, companyId);
  if (scope && !scope.length) return [];
  return db.prepare(`SELECT id, name, code FROM units WHERE company_id = ? AND active = 1 ${scope ? `AND id IN (${scope.map(() => '?').join(',')})` : ''} ORDER BY name`)
    .all(Number(companyId), ...(scope || []));
}

/**
 * Valida a unidade escolhida para um registro (conta, cobrança, fatura, recibo, colaborador, local, requisição).
 * `inherit`: unidade herdada de algo ligado (carro da placa, local de estoque, fatura), usada quando nada foi informado.
 * Restrito: só uma das suas unidades; no cadastro, com uma unidade só, ela é usada; sem unidade → 400; outra → 403.
 * Demais: qualquer unidade ativa ou nenhuma (null). Devolve undefined quando nada precisa mudar.
 */
export function recordUnitFor(companyId, actor, raw, { creating = false, inherit = null, label = 'o registro' } = {}) {
  if (!hasScopeTables()) return undefined;
  const scope = scopeOf(actor, companyId);
  const given = raw !== undefined;
  const id = raw === '' || raw == null ? null : Number(raw);
  if (given && id !== null && !(Number.isInteger(id) && id > 0)) throw fail('UNIDADE_INVALIDA', 'Unidade inválida', 400);
  const eff = given ? id : (inherit ?? null);
  if (scope) {
    if (!given && !creating) return undefined;
    if (eff == null) {
      if (creating && scope.length === 1) return scope[0];
      throw fail('UNIDADE_OBRIGATORIA', scope.length ? `Escolha uma das suas unidades para ${label}` : 'Você ainda não está em nenhuma unidade: peça ao gestor', 400);
    }
    if (!scope.includes(eff)) throw outOfScope('Escolha uma das suas unidades');
    return eff;
  }
  if (!given) return creating && inherit != null ? inherit : undefined;
  if (id == null) return null;
  if (!db.prepare('SELECT 1 FROM units WHERE id = ? AND company_id = ? AND active = 1').get(id, Number(companyId))) throw fail('UNIDADE_INVALIDA', 'Unidade não encontrada', 400);
  return id;
}

// ---------------------------------------------------------------------------
// 138 (SAL Security, rodada 4): pedidos de reserva e contratos (Locações). A unidade deles é opcional (migração 102:
// reservation_requests.unit_id e contracts.unit_id); a unidade efetiva é a informada ou, sem ela, a de retirada
// (mesma regra de RESV_UNIT_SQL / CONTRACT_UNIT_SQL em src/rent/config.js). Para o funcionário restrito:
//   - pedido/contrato de OUTRA unidade não aparece nas listas e responde 404 nas rotas com :id;
//   - pedido/contrato SEM unidade continua visível (o comercial atende pedidos ainda sem unidade — nada muda para ele).
// Escopo null (administrador, não restrito, Lion) = tudo como antes.
// ---------------------------------------------------------------------------

const hasCol = (t, c) => { try { return db.prepare(`PRAGMA table_info(${t})`).all().some((x) => x.name === c); } catch { return false; } };
const resvUnitExpr = (r = 'r') => {
  const a = hasCol('reservation_requests', 'unit_id'); const b = hasCol('reservation_requests', 'pickup_unit_id');
  return a && b ? `COALESCE(${r}.unit_id, ${r}.pickup_unit_id)` : a ? `${r}.unit_id` : b ? `${r}.pickup_unit_id` : 'NULL';
};
const unitVisible = (scope, u) => !scope || (u == null ? !regionalAtiva() : scope.includes(Number(u))); // 183: com filtro de regional, pedido sem unidade fica de fora

/** Unidade efetiva do pedido (ou null). undefined = pedido não existe nesta empresa. */
export function reservationUnit(companyId, resvId) {
  const row = db.prepare(`SELECT ${resvUnitExpr()} AS u FROM reservation_requests r WHERE r.id = ? AND r.company_id = ?`).get(Number(resvId), Number(companyId));
  return row ? (row.u ?? null) : undefined;
}
/** Unidade efetiva do contrato (a do contrato, senão a do pedido). undefined = contrato não existe nesta empresa. */
export function contractUnit(companyId, contractId) {
  const ku = hasCol('contracts', 'unit_id') ? 'k.unit_id' : 'NULL';
  const row = db.prepare(`SELECT COALESCE(${ku}, ${resvUnitExpr()}) AS u FROM contracts k LEFT JOIN reservation_requests r ON r.id = k.reservation_id
    WHERE k.id = ? AND k.company_id = ?`).get(Number(contractId), Number(companyId));
  return row ? (row.u ?? null) : undefined;
}
/** O pedido está visível no escopo? (inexistente = true: a própria rota responde) */
export const reservationVisible = (companyId, scope, resvId) => !scope || unitVisible(scope, reservationUnit(companyId, resvId));
export const contractVisible = (companyId, scope, contractId) => !scope || unitVisible(scope, contractUnit(companyId, contractId));

/** Filtra uma lista pelo pedido de cada item (rid(item) → id do pedido). Escopo null devolve a lista como veio. */
export function keepReservationsInScope(companyId, scope, list, rid = (x) => x.reservation_id) {
  if (!scope || !Array.isArray(list)) return list;
  return list.filter((x) => { const id = rid(x); return id == null || reservationVisible(companyId, scope, id); });
}
/** Filtra uma lista de contratos (cid(item) → id do contrato). */
export function keepContractsInScope(companyId, scope, list, kid = (x) => x.id) {
  if (!scope || !Array.isArray(list)) return list;
  return list.filter((x) => contractVisible(companyId, scope, kid(x)));
}

// ---------------------------------------------------------------------------
// 219 (P-215b): o MESMO escopo, escrito como trecho de consulta, para as listas com teto (LIMIT). Antes o banco cortava
// a lista (300/500) e só depois o JavaScript tirava o que era de outra unidade: a pessoa restrita podia receber menos
// registros do que existem dela, sem saber quantos são. Com o trecho na consulta, o corte e a contagem já são só do que
// ela enxerga. Cada trecho repete, linha a linha, a regra da função em JavaScript que ele acompanha (as listas continuam
// passando pelo filtro em JavaScript depois — o trecho nunca mostra mais do que ele). Escopo null = trecho vazio.
// Os ids de unidade vêm do banco (inteiros) e entram no texto já convertidos com Number, como em vehicleScopeSql.
// ---------------------------------------------------------------------------
const idsDe = (scope) => scope.map(Number).filter((n) => Number.isInteger(n) && n > 0);
/** unitVisible em SQL: sem unidade = visível (menos com filtro de regional); com unidade = só as do escopo. */
function unidadeVisivelSql(scope, expr) {
  const ids = idsDe(scope);
  const partes = [];
  if (!regionalAtiva()) partes.push(`${expr} IS NULL`);
  if (ids.length) partes.push(`${expr} IN (${ids.join(',')})`);
  return partes.length ? ` AND (${partes.join(' OR ')})` : ' AND 0';
}
/** Pedidos de reserva visíveis (mesma regra de reservationVisible). `r` = apelido de reservation_requests na consulta. */
export const reservationScopeSql = (scope, r = 'r') => (scope ? unidadeVisivelSql(scope, resvUnitExpr(r)) : '');
/** Contratos visíveis (mesma regra de contractVisible). `k` = apelido de contracts; `r` = o do pedido (LEFT/JOIN). */
export const contractScopeSql = (scope, k = 'k', r = 'r') => (scope
  ? unidadeVisivelSql(scope, `COALESCE(${hasCol('contracts', 'unit_id') ? `${k}.unit_id` : 'NULL'}, ${resvUnitExpr(r)})`) : '');
/**
 * Registros do carro visíveis (mesma regra de keepInScope): o carro do registro é de uma das unidades do escopo.
 * `t` = tabela/apelido com company_id e a coluna do carro; `porPlaca` = quando a coluna do carro está vazia, vale o
 * carro da placa (regra de vehicleIdByPlate), como na lista de multas.
 */
export function vehicleRecordScopeSql(scope, t, { col = 'vehicle_id', porPlaca = false } = {}) {
  if (!scope) return '';
  const ids = idsDe(scope);
  if (!ids.length) return ' AND 0';
  const carro = porPlaca
    ? `COALESCE(${t}.${col}, (SELECT pv.id FROM fleet_vehicles pv WHERE pv.company_id = ${t}.company_id AND pv.plate = upper(replace(replace(${t}.plate, '-', ''), ' ', ''))))`
    : `${t}.${col}`;
  return ` AND ${carro} IN (SELECT sv.id FROM fleet_vehicles sv WHERE sv.company_id = ${t}.company_id AND sv.unit_id IN (${ids.join(',')}))`;
}

/**
 * Middleware: 404 para o restrito quando o pedido/contrato do parâmetro é de outra unidade.
 * kind: 'reserva' | 'contrato' | function(cid, id) → id do pedido (para trocas, prorrogações, fechamentos).
 * Roda o `auth` antes (a rota roda de novo, como em scopeGuard).
 */
export function reservationGuard(auth, kind = 'reserva', param = 'id') {
  return (req, res, next) => auth(req, res, () => {
    const id = Number(req.params[param]);
    if (!Number.isInteger(id) || id <= 0) return next();
    const cid = companyOf(req.user);
    const scope = unitScope(req.user, cid);
    if (!scope) return next();
    let ok = true;
    try {
      if (kind === 'contrato') ok = contractVisible(cid, scope, id);
      else if (typeof kind === 'function') { const rid = kind(cid, id); ok = rid == null || reservationVisible(cid, scope, rid); }
      else ok = reservationVisible(cid, scope, id);
    } catch { ok = true; }
    if (!ok) return res.status(404).json({ error: notFound().message, code: 'NAO_ENCONTRADO' });
    return next();
  });
}
