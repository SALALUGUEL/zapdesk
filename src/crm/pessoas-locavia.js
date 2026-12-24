// ---------------------------------------------------------------------------
// Frente 169: paridade com o cadastro de pessoas do LOCAVIA (manual 09, Cadastros > Pessoas).
//
//  CLIENTE, aba Principal: estrangeiro, passaporte, RG, órgão emissor, data de emissão e validade do RG,
//    tipo de assinatura (integração), sexo, estado civil, inscrição estadual e municipal, nacionalidade, área de
//    atuação, a opção "alterar status para Em Débito automaticamente em caso de atraso", o número de dias de atraso,
//    grupo econômico, risco de inadimplência, situação e motivo do bloqueio. Os campos entram pela MESMA rota do
//    cadastro (POST/PUT /api/crm/customers), pelo gancho cleanHooks de src/crm/customers.js.
//  Abas Endereços e Contatos (vários por pessoa), Análise de Crédito (registro MANUAL de resultado, limite e
//    validade; só pessoa com credito.analisar, nunca o Lion) e Categorias (várias por cliente).
//  SITUAÇÃO: em curso, aprovado, em débito e bloqueado (com motivo). DECIDIDO PELO DONO EM 21/12/2026: cliente
//    inadimplente fica BLOQUEADO — "em débito" e "bloqueado" impedem APROVAR a reserva e EMITIR o contrato ("em curso"
//    impede o contrato, como no LOCAVIA); só o ADMINISTRADOR desbloqueia (crm.desbloquear, com motivo, auditado).
//    A empresa pode trocar para "aviso" (crm_bloqueio_modo), só pelo administrador. Sem situação informada = como sempre.
//    EM DÉBITO AUTOMÁTICO (ligado para todos por padrão; o cliente pode ter a opção desligada): cobrança em aberto vencida
//    há mais que os dias de tolerância (padrão 3, ou o do cliente) → "em débito". Pagar NÃO desbloqueia sozinho.
//  CONDUTORES: filiação, município, RG, e-mail, motorista interno, perfil, forma de contato e os dados completos
//    da CNH (nº, registro, nº de segurança, órgão emissor, primeira habilitação, emissão, validade, observação).
//    Condutor ligado ao cliente usa customer_drivers (gancho driverHooks); condutor que AINDA NÃO é cliente fica em
//    crm_condutores (customer_drivers.customer_id é obrigatório e a migração só adiciona). Ações: gerar condutor e
//    gerar fornecedor a partir do cliente; gerar cliente a partir do condutor.
//  TABELAS auxiliares: motivo de bloqueio, categoria do cliente, grupo econômico, área de atuação, perfil do
//    condutor e forma de contato, com cadastro rápido.
// Documentação: docs/CRM.md › "Cadastro completo de pessoas (169)".
// ---------------------------------------------------------------------------
import express from 'express';
import { db } from '../db.js';
import { comTeto, juntarTeto, comLista } from '../core/lista-teto.js'; // 222 (P-221a): a lista de condutores informa o total
import { migration, hasColumn } from '../core/migrate.js';
import { audit, companyOf, companySetting, setCompanySetting } from '../core/tenancy.js';
import { requirePerm, PermissionError } from '../core/permissions.js';
import { digits, isCpf, isCnpj, isoDate, isEmail, normPhone } from '../core/validate.js';
import { registerCustomerAlert } from '../core/avisos-cliente.js';
import { precheckHooks } from '../contracts/store.js';
import { approveGuards } from '../lion/reservations.js';
import { cleanHooks, writeGuards, driverHooks, CUSTOMER_REFS, createCustomer, getCustomer } from './customers.js';
import { conferirCarteira, clienteDoVinculo } from './carteira-196.js'; // 196: restrição por carteira (desligada por padrão)
import { carteiraDe, exigirVer, sqlCarteira, visivelPara } from './carteira-197.js'; // 197: restrito à própria carteira não vê cliente de outra
import { anonymizeHooks } from './hooks.js';
import { toleranciaDias, setToleranciaDias, desbloqueioAtivo } from '../core/inadimplencia.js'; // 171; 207: desbloqueio do administrador

export const SITUATIONS = { em_curso: 'Em curso (cadastro em análise)', aprovado: 'Aprovado', em_debito: 'Em débito', bloqueado: 'Bloqueado' };
export const GENDERS = { nao_definido: 'Não definido', feminino: 'Feminino', masculino: 'Masculino', outro: 'Outro' };
export const MARITAL = { solteiro: 'Solteiro(a)', casado: 'Casado(a)', uniao_estavel: 'União estável', separado: 'Separado(a)', divorciado: 'Divorciado(a)', viuvo: 'Viúvo(a)' };
export const RISKS = { baixa: 'Baixa', media: 'Média', alta: 'Alta' };
export const CREDIT_RESULTS = { em_analise: 'Em análise', aprovado: 'Aprovado', aprovado_restricao: 'Aprovado com restrição', reprovado: 'Reprovado' };
export const AUX_KINDS = { motivo_bloqueio: 'Motivos de bloqueio', categoria_cliente: 'Categorias do cliente', grupo_economico: 'Grupos econômicos', area_atuacao: 'Áreas de atuação', perfil_condutor: 'Perfis do condutor', forma_contato: 'Formas de contato' };
export const ADDRESS_KINDS = { residencial: 'Residencial', comercial: 'Comercial', cobranca: 'Cobrança', entrega: 'Entrega', outro: 'Outro' };
export const BLOCK_MODES = { bloqueio: 'Bloquear: cliente bloqueado/inadimplente não tem reserva aprovada nem contrato (padrão — decidido pelo dono em 21/12/2026)', aviso: 'Só avisar a equipe' };
const BLOCKING = ['em_curso', 'em_debito', 'bloqueado'];
const INADIMPLENTE = ['em_debito', 'bloqueado'];

const COLS_CLIENTE = [
  ['foreigner', 'INTEGER'], ['passport', 'TEXT'], ['rg', 'TEXT'], ['rg_issuer', 'TEXT'], ['rg_issue_date', 'TEXT'], ['rg_valid_until', 'TEXT'],
  ['signature_type', 'TEXT'], ['gender', 'TEXT'], ['marital_status', 'TEXT'], ['state_registration', 'TEXT'], ['municipal_registration', 'TEXT'],
  ['nationality', 'TEXT'], ['business_area_id', 'INTEGER'], ['auto_debt', 'INTEGER'], ['debt_days', 'INTEGER'], ['economic_group_id', 'INTEGER'],
  ['default_risk', 'TEXT'], ['situation', 'TEXT'], ['situation_before', 'TEXT'], ['block_reason_id', 'INTEGER'], ['debt_auto_set', 'INTEGER'],
  ['credit_limit_cents', 'INTEGER'], ['credit_valid_until', 'TEXT'],
];
/** Campos do condutor (iguais em customer_drivers e em crm_condutores). */
const COLS_CONDUTOR = [
  ['foreigner', 'INTEGER'], ['passport', 'TEXT'], ['rg', 'TEXT'], ['rg_issuer', 'TEXT'], ['rg_issue_date', 'TEXT'], ['rg_valid_until', 'TEXT'],
  ['birth_date', 'TEXT'], ['gender', 'TEXT'], ['marital_status', 'TEXT'], ['email', 'TEXT'], ['internal_driver', 'INTEGER'],
  ['economic_group_id', 'INTEGER'], ['driver_profile_id', 'INTEGER'], ['contact_pref_id', 'INTEGER'], ['notes', 'TEXT'],
  ['mother_name', 'TEXT'], ['father_name', 'TEXT'], ['doc_city', 'TEXT'], ['doc_state', 'TEXT'],
  ['cnh_register_number', 'TEXT'], ['cnh_security_number', 'TEXT'], ['cnh_issuer_state', 'TEXT'], ['cnh_first_license', 'TEXT'], ['cnh_issue_date', 'TEXT'], ['cnh_notes', 'TEXT'],
];

migration('169_crm_pessoas', (d) => {
  const add = (t, list) => { const have = new Set(d.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name)); for (const [c, ty] of list) if (!have.has(c)) d.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${ty}`); };
  add('customers', COLS_CLIENTE);
  add('customer_drivers', COLS_CONDUTOR);
  d.exec(`
  CREATE TABLE IF NOT EXISTS crm_condutores (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    customer_id INTEGER,                    -- preenchido quando "Gerar cliente" cria o cadastro
    name TEXT NOT NULL, cpf TEXT, cnh_number TEXT, cnh_category TEXT, cnh_expires TEXT, phone TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    ${COLS_CONDUTOR.map(([c, t]) => `${c} ${t}`).join(', ')},
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_crm_condutores ON crm_condutores(company_id, name);
  CREATE TABLE IF NOT EXISTS crm_aux (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    kind TEXT NOT NULL,                     -- AUX_KINDS
    name TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS ux_crm_aux ON crm_aux(company_id, kind, name);
  CREATE TABLE IF NOT EXISTS customer_category_links (
    company_id INTEGER NOT NULL, customer_id INTEGER NOT NULL, category_id INTEGER NOT NULL, created_at INTEGER NOT NULL,
    PRIMARY KEY (customer_id, category_id)
  );
  CREATE TABLE IF NOT EXISTS crm_addresses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    customer_id INTEGER, driver_id INTEGER, condutor_id INTEGER,   -- dono: cliente, condutor do cliente ou condutor avulso
    kind TEXT NOT NULL DEFAULT 'residencial',
    cep TEXT, street TEXT, number TEXT, complement TEXT, district TEXT, city TEXT, state TEXT, country TEXT,
    is_main INTEGER NOT NULL DEFAULT 0, notes TEXT, active INTEGER NOT NULL DEFAULT 1,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_crm_addr ON crm_addresses(company_id, customer_id);
  CREATE TABLE IF NOT EXISTS crm_contacts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    customer_id INTEGER, driver_id INTEGER, condutor_id INTEGER,
    name TEXT NOT NULL, role TEXT, phone TEXT, email TEXT, contact_form_id INTEGER,
    is_main INTEGER NOT NULL DEFAULT 0, notes TEXT, active INTEGER NOT NULL DEFAULT 1,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_crm_contacts ON crm_contacts(company_id, customer_id);
  CREATE TABLE IF NOT EXISTS crm_credit_analyses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    customer_id INTEGER NOT NULL,
    analyzed_at TEXT NOT NULL,
    result TEXT NOT NULL,                   -- CREDIT_RESULTS
    limit_cents INTEGER, valid_until TEXT,
    source TEXT,                            -- onde consultou (digitado; o sistema não consulta birô)
    notes TEXT,
    analyst_id INTEGER, analyst_name TEXT, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_crm_credit ON crm_credit_analyses(company_id, customer_id, analyzed_at);
  CREATE TABLE IF NOT EXISTS crm_situation_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    customer_id INTEGER NOT NULL,
    from_situation TEXT, to_situation TEXT, block_reason_id INTEGER,
    reason TEXT, automatic INTEGER NOT NULL DEFAULT 0,
    actor_id INTEGER, at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_crm_sitlog ON crm_situation_log(company_id, customer_id, at);`);
});

// Unir cadastros (mergeCustomers) leva junto o que é deste módulo.
CUSTOMER_REFS.push(['crm_addresses', 'customer_id'], ['crm_contacts', 'customer_id'], ['crm_credit_analyses', 'customer_id'],
  ['customer_category_links', 'customer_id'], ['crm_situation_log', 'customer_id'], ['crm_condutores', 'customer_id']);

const now = () => Math.floor(Date.now() / 1000);
const todayCuiaba = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const sim = (v) => v === true || v === 1 || v === '1' || v === 'true' || v === 'on' || v === 'sim';
const humano = (actor) => { if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só um funcionário faz esta operação (o Lion nunca).'); };
const dateOrNull = (v, label) => { if (v === '' || v == null) return null; const x = isoDate(v); if (!x) throw fail('DATA_INVALIDA', `${label}: data inválida`); return x; };
const enumOrNull = (v, map, label) => { if (v === '' || v == null) return null; if (!Object.hasOwn(map, v)) throw fail('VALOR_INVALIDO', `${label} inválido`); return v; };
const auxOrNull = (companyId, v, kind, label) => {
  if (v === '' || v == null || Number(v) === 0) return null;
  const row = db.prepare('SELECT id FROM crm_aux WHERE id = ? AND company_id = ? AND kind = ?').get(Number(v), companyId, kind);
  if (!row) throw fail('VALOR_INVALIDO', `${label}: escolha um item da tabela (Cadastros › Tabelas)`);
  return row.id;
};
const cents = (v, label) => {
  if (v === '' || v == null) return null;
  // 181: "5000.50" (ponto decimal, sem vírgula) é R$ 5.000,50 — antes virava R$ 500.050,00. "5.000" e "5.000,50" continuam milhar.
  const s = typeof v === 'number' ? String(v) : String(v).replace(/[R$\s]/g, '');
  const n = Math.round(Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : /^\d{1,3}(\.\d{3})+$/.test(s) ? s.replace(/\./g, '') : s) * 100);
  if (!Number.isFinite(n) || n < 0) throw fail('VALOR_INVALIDO', `${label}: valor inválido`);
  return n;
};
const uf = (v, label) => { const s = txt(v, 2)?.toUpperCase() || null; if (s && !/^[A-Z]{2}$/.test(s)) throw fail('VALOR_INVALIDO', `${label}: use a sigla (ex.: MT)`); return s; };

/** Valida um campo e devolve o valor atual quando ele não veio no pedido (a gravação atualiza todas as colunas). */
function pick(b, cur, k, fn) { return b[k] === undefined ? (cur[k] ?? null) : fn(b[k]); }

function personFields(companyId, b, cur, { driver = false } = {}) {
  const out = {
    foreigner: pick(b, cur, 'foreigner', (v) => (sim(v) ? 1 : 0)),
    passport: pick(b, cur, 'passport', (v) => txt(v, 30)),
    rg: pick(b, cur, 'rg', (v) => txt(v, 20)),
    rg_issuer: pick(b, cur, 'rg_issuer', (v) => txt(v, 20)),
    rg_issue_date: pick(b, cur, 'rg_issue_date', (v) => dateOrNull(v, 'Data de emissão do RG')),
    rg_valid_until: pick(b, cur, 'rg_valid_until', (v) => dateOrNull(v, 'Validade do RG')),
    gender: pick(b, cur, 'gender', (v) => enumOrNull(v, GENDERS, 'Sexo')),
    marital_status: pick(b, cur, 'marital_status', (v) => enumOrNull(v, MARITAL, 'Estado civil')),
    economic_group_id: pick(b, cur, 'economic_group_id', (v) => auxOrNull(companyId, v, 'grupo_economico', 'Grupo econômico')),
  };
  if (driver) {
    Object.assign(out, {
      birth_date: pick(b, cur, 'birth_date', (v) => dateOrNull(v, 'Data de nascimento')),
      email: pick(b, cur, 'email', (v) => { const e = txt(v, 120)?.toLowerCase() || null; if (e && !isEmail(e)) throw fail('EMAIL_INVALIDO', 'E-mail do condutor inválido'); return e; }),
      internal_driver: pick(b, cur, 'internal_driver', (v) => (sim(v) ? 1 : 0)),
      driver_profile_id: pick(b, cur, 'driver_profile_id', (v) => auxOrNull(companyId, v, 'perfil_condutor', 'Perfil do condutor')),
      contact_pref_id: pick(b, cur, 'contact_pref_id', (v) => auxOrNull(companyId, v, 'forma_contato', 'Forma de contato')),
      notes: pick(b, cur, 'notes', (v) => txt(v, 2000)),
      mother_name: pick(b, cur, 'mother_name', (v) => txt(v, 160)),
      father_name: pick(b, cur, 'father_name', (v) => txt(v, 160)),
      doc_city: pick(b, cur, 'doc_city', (v) => txt(v, 80)),
      doc_state: pick(b, cur, 'doc_state', (v) => uf(v, 'UF do município')),
      cnh_register_number: pick(b, cur, 'cnh_register_number', (v) => digits(v).slice(0, 20) || null),
      cnh_security_number: pick(b, cur, 'cnh_security_number', (v) => digits(v).slice(0, 20) || null),
      cnh_issuer_state: pick(b, cur, 'cnh_issuer_state', (v) => uf(v, 'Órgão emissor da CNH')),
      cnh_first_license: pick(b, cur, 'cnh_first_license', (v) => dateOrNull(v, 'Data da primeira habilitação')),
      cnh_issue_date: pick(b, cur, 'cnh_issue_date', (v) => dateOrNull(v, 'Data de emissão da CNH')),
      cnh_notes: pick(b, cur, 'cnh_notes', (v) => txt(v, 2000)),
    });
  }
  return out;
}

// --------------------------------------------------------------- cadastro do cliente (gancho do CRM)
cleanHooks.push((b, cur) => {
  const companyId = cur.company_id;
  return {
    ...personFields(companyId, b, cur),
    signature_type: pick(b, cur, 'signature_type', (v) => txt(v, 40)),
    state_registration: pick(b, cur, 'state_registration', (v) => txt(v, 20)),
    municipal_registration: pick(b, cur, 'municipal_registration', (v) => txt(v, 20)),
    nationality: pick(b, cur, 'nationality', (v) => txt(v, 60)),
    business_area_id: pick(b, cur, 'business_area_id', (v) => auxOrNull(companyId, v, 'area_atuacao', 'Área de atuação')),
    auto_debt: pick(b, cur, 'auto_debt', (v) => (v === '' || v == null ? null : sim(v) ? 1 : 0)), // 182: vazio = regra da empresa (antes virava "não")
    debt_days: pick(b, cur, 'debt_days', (v) => { if (v === '' || v == null) return null; const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > 365) throw fail('VALOR_INVALIDO', 'Número de dias de atraso: de 0 a 365'); return n; }),
    default_risk: pick(b, cur, 'default_risk', (v) => enumOrNull(v, RISKS, 'Risco de inadimplência')),
  };
});

// 182 (decisão delegada de 22/12/2026, P-181c): "em débito automático" (auto_debt) e "dias de atraso tolerados"
// (debt_days) do cliente decidem se o bloqueio por inadimplência vale para ele. Mudar qualquer um dos dois é só de
// PESSOA com a permissão de desbloquear cliente (crm.desbloquear — hoje o administrador), com MOTIVO (debt_reason) e
// auditoria. Quem tem só crm.editar continua gravando os demais campos; se tentar mudar estes dois, recebe 403.
writeGuards.push((companyId, actor, b, cur, f) => {
  const campos = ['auto_debt', 'debt_days'].filter((k) => (f[k] ?? null) !== (cur?.[k] ?? null));
  if (!campos.length) return null;
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só uma pessoa muda o débito automático e os dias de atraso do cliente (o Lion nunca).');
  requirePerm(actor, 'crm.desbloquear', 'Só quem pode desbloquear cliente (o administrador) muda "Em débito automático" e "Dias de atraso tolerados". Os demais campos você pode gravar: deixe esses dois como estão.');
  const motivo = txt(b.debt_reason, 500);
  if (!motivo || motivo.length < 5) throw fail('JUSTIFICATIVA_OBRIGATORIA', 'Escreva o motivo da mudança do débito automático / dias de atraso (mín. 5 letras)');
  const de = Object.fromEntries(campos.map((k) => [k, cur?.[k] ?? null])); const para = Object.fromEntries(campos.map((k) => [k, f[k] ?? null]));
  return (customerId) => audit(companyId, actor, 'crm.regra_debito_alterada', 'customer', customerId, { de, para, motivo });
});

// --------------------------------------------------------------- condutor do cliente (gancho do CRM)
driverHooks.push((companyId, driverId, b) => {
  const cur = db.prepare('SELECT * FROM customer_drivers WHERE id = ? AND company_id = ?').get(driverId, companyId);
  if (!cur) return;
  const f = personFields(companyId, b, cur, { driver: true });
  db.prepare(`UPDATE customer_drivers SET ${Object.keys(f).map((k) => `${k} = @${k}`).join(', ')} WHERE id = @id`).run({ ...f, id: driverId });
});

// --------------------------------------------------------------- tabelas auxiliares
export function listAux(companyId, { kind = '', all = false } = {}) {
  return db.prepare(`SELECT id, kind, name, active FROM crm_aux WHERE company_id = ? ${kind ? 'AND kind = ?' : ''} ${all ? '' : 'AND active = 1'} ORDER BY kind, name`)
    .all(...[companyId, ...(kind ? [kind] : [])]);
}
export function saveAux(companyId, actor, id, b = {}) {
  const kind = id ? null : enumOrNull(b.kind, AUX_KINDS, 'Tabela');
  if (!id && !kind) throw fail('VALOR_INVALIDO', 'Escolha a tabela');
  const cur = id ? db.prepare('SELECT * FROM crm_aux WHERE id = ? AND company_id = ?').get(Number(id), companyId) : null;
  if (id && !cur) throw fail('NAO_ENCONTRADO', 'Item não encontrado', 404);
  requirePerm(actor, (kind || cur.kind) === 'motivo_bloqueio' ? 'credito.analisar' : 'crm.editar');
  const name = b.name === undefined && cur ? cur.name : txt(b.name, 80);
  if (!name) throw fail('NOME_OBRIGATORIO', 'Informe o nome');
  const active = b.active === undefined ? (cur ? cur.active : 1) : (sim(b.active) ? 1 : 0);
  const t = now();
  try {
    if (cur) db.prepare('UPDATE crm_aux SET name = ?, active = ?, updated_at = ? WHERE id = ?').run(name, active, t, cur.id);
    else id = Number(db.prepare('INSERT INTO crm_aux (company_id, kind, name, active, created_by, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?, ?)').run(companyId, kind, name, actor.user?.id || null, t, t).lastInsertRowid);
  } catch (err) { if (/UNIQUE/.test(err.message)) throw fail('DUPLICADO', 'Já existe um item com este nome nesta tabela'); throw err; }
  audit(companyId, actor, cur ? 'crm.tabela_alterada' : 'crm.tabela_criada', 'crm_aux', Number(id), { kind: kind || cur.kind, name });
  return db.prepare('SELECT id, kind, name, active FROM crm_aux WHERE id = ?').get(Number(id));
}

// --------------------------------------------------------------- endereços e contatos
const OWNER_KEYS = ['customer_id', 'driver_id', 'condutor_id'];
function ownerOf(companyId, b, cur) {
  if (cur) return { customer_id: cur.customer_id, driver_id: cur.driver_id, condutor_id: cur.condutor_id };
  const k = OWNER_KEYS.find((x) => Number(b[x]) > 0);
  if (!k) throw fail('VALOR_INVALIDO', 'Informe de quem é (cliente ou condutor)');
  const table = { customer_id: 'customers', driver_id: 'customer_drivers', condutor_id: 'crm_condutores' }[k];
  if (!db.prepare(`SELECT 1 FROM ${table} WHERE id = ? AND company_id = ?`).get(Number(b[k]), companyId)) throw fail('NAO_ENCONTRADO', 'Cadastro não encontrado', 404);
  return { customer_id: null, driver_id: null, condutor_id: null, [k]: Number(b[k]) };
}
export function saveAddress(companyId, actor, id, b = {}) {
  requirePerm(actor, 'crm.editar');
  const cur = id ? db.prepare('SELECT * FROM crm_addresses WHERE id = ? AND company_id = ?').get(Number(id), companyId) : null;
  if (id && !cur) throw fail('NAO_ENCONTRADO', 'Endereço não encontrado', 404);
  const c = cur || {};
  const f = {
    ...ownerOf(companyId, b, cur),
    kind: pick(b, c, 'kind', (v) => enumOrNull(v, ADDRESS_KINDS, 'Tipo de endereço')) || 'residencial',
    cep: pick(b, c, 'cep', (v) => digits(v).slice(0, 8) || null),
    street: pick(b, c, 'street', (v) => txt(v, 160)), number: pick(b, c, 'number', (v) => txt(v, 20)), complement: pick(b, c, 'complement', (v) => txt(v, 80)),
    district: pick(b, c, 'district', (v) => txt(v, 80)), city: pick(b, c, 'city', (v) => txt(v, 80)), state: pick(b, c, 'state', (v) => uf(v, 'UF')),
    country: pick(b, c, 'country', (v) => txt(v, 60)), notes: pick(b, c, 'notes', (v) => txt(v, 500)),
    is_main: pick(b, c, 'is_main', (v) => (sim(v) ? 1 : 0)) || 0, active: pick(b, c, 'active', (v) => (sim(v) ? 1 : 0)) ?? 1,
  };
  exigirVer(companyId, actor, clienteDoVinculo(companyId, f)); // 197
  conferirCarteira(companyId, actor, clienteDoVinculo(companyId, f), 'os endereços do cliente'); // 196
  if (f.active && !f.street && !f.city) throw fail('ENDERECO_VAZIO', 'Informe ao menos a rua ou a cidade');
  const t = now();
  if (cur) db.prepare(`UPDATE crm_addresses SET ${Object.keys(f).map((k) => `${k} = @${k}`).join(', ')}, updated_at = @t WHERE id = @id`).run({ ...f, t, id: cur.id });
  else id = Number(db.prepare(`INSERT INTO crm_addresses (company_id, ${Object.keys(f).join(', ')}, created_by, created_at, updated_at) VALUES (@co, ${Object.keys(f).map((k) => `@${k}`).join(', ')}, @by, @t, @t)`).run({ ...f, co: companyId, by: actor.user?.id || null, t }).lastInsertRowid);
  audit(companyId, actor, cur ? 'crm.endereco_alterado' : 'crm.endereco_criado', 'crm_address', Number(id), { customer: f.customer_id, driver: f.driver_id, condutor: f.condutor_id });
  return db.prepare('SELECT * FROM crm_addresses WHERE id = ?').get(Number(id));
}
export function saveContact(companyId, actor, id, b = {}) {
  requirePerm(actor, 'crm.editar');
  const cur = id ? db.prepare('SELECT * FROM crm_contacts WHERE id = ? AND company_id = ?').get(Number(id), companyId) : null;
  if (id && !cur) throw fail('NAO_ENCONTRADO', 'Contato não encontrado', 404);
  const c = cur || {};
  const f = {
    ...ownerOf(companyId, b, cur),
    name: pick(b, c, 'name', (v) => txt(v, 120)), role: pick(b, c, 'role', (v) => txt(v, 80)),
    phone: pick(b, c, 'phone', (v) => { if (!v) return null; const p = normPhone(v); if (!p) throw fail('TELEFONE_INVALIDO', 'Telefone inválido (use DDD + número)'); return p; }),
    email: pick(b, c, 'email', (v) => { const e = txt(v, 120)?.toLowerCase() || null; if (e && !isEmail(e)) throw fail('EMAIL_INVALIDO', 'E-mail inválido'); return e; }),
    contact_form_id: pick(b, c, 'contact_form_id', (v) => auxOrNull(companyId, v, 'forma_contato', 'Forma de contato')),
    notes: pick(b, c, 'notes', (v) => txt(v, 500)),
    is_main: pick(b, c, 'is_main', (v) => (sim(v) ? 1 : 0)) || 0, active: pick(b, c, 'active', (v) => (sim(v) ? 1 : 0)) ?? 1,
  };
  exigirVer(companyId, actor, clienteDoVinculo(companyId, f)); // 197
  conferirCarteira(companyId, actor, clienteDoVinculo(companyId, f), 'os contatos do cliente'); // 196
  if (!f.name) throw fail('NOME_OBRIGATORIO', 'Informe o nome do contato');
  const t = now();
  if (cur) db.prepare(`UPDATE crm_contacts SET ${Object.keys(f).map((k) => `${k} = @${k}`).join(', ')}, updated_at = @t WHERE id = @id`).run({ ...f, t, id: cur.id });
  else id = Number(db.prepare(`INSERT INTO crm_contacts (company_id, ${Object.keys(f).join(', ')}, created_by, created_at, updated_at) VALUES (@co, ${Object.keys(f).map((k) => `@${k}`).join(', ')}, @by, @t, @t)`).run({ ...f, co: companyId, by: actor.user?.id || null, t }).lastInsertRowid);
  audit(companyId, actor, cur ? 'crm.contato_alterado' : 'crm.contato_criado', 'crm_contact', Number(id), { customer: f.customer_id, driver: f.driver_id, condutor: f.condutor_id });
  return db.prepare('SELECT * FROM crm_contacts WHERE id = ?').get(Number(id));
}

// --------------------------------------------------------------- categorias, situação e crédito
export function setCategories(companyId, actor, customerId, ids = []) {
  requirePerm(actor, 'crm.editar');
  const c = getCustomer(companyId, customerId);
  conferirCarteira(companyId, actor, c, 'as categorias do cliente'); // 196
  const list = [...new Set((Array.isArray(ids) ? ids : []).map(Number).filter((x) => x > 0))].map((x) => auxOrNull(companyId, x, 'categoria_cliente', 'Categoria'));
  db.transaction(() => {
    db.prepare('DELETE FROM customer_category_links WHERE customer_id = ? AND company_id = ?').run(c.id, companyId); // vínculo (não é dado do cliente): a lista nova substitui a anterior
    for (const x of list) db.prepare('INSERT INTO customer_category_links (company_id, customer_id, category_id, created_at) VALUES (?, ?, ?, ?)').run(companyId, c.id, x, now());
  })();
  audit(companyId, actor, 'crm.categorias_alteradas', 'customer', c.id, { categorias: list });
  return categoriesOf(companyId, c.id);
}
const categoriesOf = (companyId, customerId) => db.prepare(`SELECT a.id, a.name FROM customer_category_links l JOIN crm_aux a ON a.id = l.category_id AND a.company_id = l.company_id
  WHERE l.customer_id = ? AND l.company_id = ? ORDER BY a.name`).all(customerId, companyId);

function logSituation(companyId, customerId, from, to, { reason = null, blockReason = null, automatic = 0, actorId = null } = {}) {
  db.prepare('INSERT INTO crm_situation_log (company_id, customer_id, from_situation, to_situation, block_reason_id, reason, automatic, actor_id, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(companyId, customerId, from || null, to || null, blockReason, reason, automatic, actorId, now());
}

/**
 * Muda a situação do cliente (com credito.analisar). DESBLOQUEAR (sair de "bloqueado" ou "em débito") só o administrador
 * (crm.desbloquear, decisão do dono em 21/12/2026), sempre com motivo. Bloquear exige o motivo da tabela e a justificativa.
 */
export function setSituation(companyId, actor, customerId, b = {}) {
  humano(actor);
  requirePerm(actor, 'credito.analisar');
  const c = getCustomer(companyId, customerId);
  if (c.anonymized_at) throw fail('ANONIMIZADO', 'Cadastro anonimizado (LGPD) não pode ser alterado');
  const to = b.situation === '' || b.situation == null ? null : enumOrNull(b.situation, SITUATIONS, 'Situação');
  if (to === c.situation) return situationView(companyId, c);
  const reason = txt(b.reason, 500);
  // 181: sair de "bloqueado" (bloqueio manual, com motivo) também é desbloquear, mesmo indo para "em débito" — senão quem só tem
  // análise de crédito tirava o bloqueio manual e o desbloqueio financeiro do administrador (Faturamento/Fleet) passava a liberar o cliente
  const unblock = (INADIMPLENTE.includes(c.situation) && !INADIMPLENTE.includes(to)) || (c.situation === 'bloqueado' && to !== 'bloqueado');
  if (unblock) requirePerm(actor, 'crm.desbloquear', 'Só o administrador desbloqueia cliente bloqueado ou em débito (decisão do dono).');
  const blockReason = to === 'bloqueado' ? auxOrNull(companyId, b.block_reason_id, 'motivo_bloqueio', 'Motivo do bloqueio') : null;
  if (to === 'bloqueado' && !blockReason) throw fail('MOTIVO_OBRIGATORIO', 'Escolha o motivo do bloqueio (cadastre em Tabelas › Motivos de bloqueio)');
  if ((to === 'bloqueado' || unblock) && (!reason || reason.length < 5)) throw fail('JUSTIFICATIVA_OBRIGATORIA', 'Escreva o motivo (mín. 5 letras)');
  db.prepare('UPDATE customers SET situation = ?, block_reason_id = ?, debt_auto_set = 0, situation_before = NULL, updated_at = ? WHERE id = ?').run(to, blockReason, now(), c.id);
  logSituation(companyId, c.id, c.situation, to, { reason, blockReason, actorId: actor.user.id });
  audit(companyId, actor, unblock ? 'crm.cliente_desbloqueado' : 'crm.situacao_alterada', 'customer', c.id, { de: c.situation, para: to, motivo: blockReason, justificativa: reason });
  return situationView(companyId, getCustomer(companyId, c.id));
}

/** Registro MANUAL da análise de crédito (o sistema não consulta birô de crédito: a fonte é digitada). */
export function addCreditAnalysis(companyId, actor, customerId, b = {}) {
  humano(actor);
  requirePerm(actor, 'credito.analisar');
  const c = getCustomer(companyId, customerId);
  const result = enumOrNull(b.result, CREDIT_RESULTS, 'Resultado');
  if (!result) throw fail('VALOR_INVALIDO', 'Escolha o resultado da análise');
  const at = dateOrNull(b.analyzed_at, 'Data da análise') || todayCuiaba();
  const limit = cents(b.limit, 'Limite de crédito');
  const valid = dateOrNull(b.valid_until, 'Validade');
  if (valid && valid < at) throw fail('DATA_INVALIDA', 'A validade não pode ser antes da data da análise');
  const id = Number(db.prepare(`INSERT INTO crm_credit_analyses (company_id, customer_id, analyzed_at, result, limit_cents, valid_until, source, notes, analyst_id, analyst_name, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(companyId, c.id, at, result, limit, valid, txt(b.source, 120), txt(b.notes, 2000), actor.user.id, actor.user.name || null, now()).lastInsertRowid);
  db.prepare('UPDATE customers SET credit_limit_cents = ?, credit_valid_until = ?, updated_at = ? WHERE id = ?').run(result === 'reprovado' ? 0 : limit, valid, now(), c.id);
  audit(companyId, actor, 'crm.credito_analisado', 'customer', c.id, { analise: id, resultado: result, limite_cents: limit, validade: valid });
  return { id, analyses: creditOf(companyId, c.id) };
}
const creditOf = (companyId, customerId) => db.prepare('SELECT * FROM crm_credit_analyses WHERE customer_id = ? AND company_id = ? ORDER BY analyzed_at DESC, id DESC').all(customerId, companyId)
  .map((x) => ({ ...x, result_label: CREDIT_RESULTS[x.result] || x.result }));

const blockReasonName = (companyId, id) => (id ? db.prepare('SELECT name FROM crm_aux WHERE id = ? AND company_id = ?').get(id, companyId)?.name || null : null);
function situationView(companyId, c) {
  return { situation: c.situation || null, situation_label: c.situation ? SITUATIONS[c.situation] : 'Não informada', block_reason_id: c.block_reason_id || null,
    block_reason: blockReasonName(companyId, c.block_reason_id), debt_auto_set: !!c.debt_auto_set, situation_before: c.situation_before || null,
    credit_limit_cents: c.credit_limit_cents ?? null, credit_valid_until: c.credit_valid_until || null, modo: blockMode(companyId),
    cobrancas_vencidas: lateCount(companyId, c), auto_debt_efetivo: (c.auto_debt ?? (autoDebtDefault(companyId) ? 1 : 0)) === 1, debt_days_efetivo: c.debt_days ?? debtDaysDefault(companyId) };
}
/** Regra da empresa: "bloqueio" (padrão, decisão do dono em 21/12/2026) ou "aviso". Só o administrador muda. */
export const blockMode = (companyId) => (companySetting(companyId, 'crm_bloqueio_modo', 'bloqueio') === 'aviso' ? 'aviso' : 'bloqueio');
/** Em débito automático: ligado para todos por padrão (o cliente pode ter a opção desligada no cadastro). */
export const autoDebtDefault = (companyId) => companySetting(companyId, 'crm_debito_auto', '1') !== '0';
/** Dias de atraso tolerados antes do "em débito" (padrão 3, para dar tempo da compensação de boleto/PIX agendado). */
export const debtDaysDefault = (companyId) => toleranciaDias(companyId); // 171: tolerância única da empresa (src/core/inadimplencia.js)
export function setBlockConfig(companyId, actor, b = {}) {
  humano(actor);
  if (actor.user.role !== 'admin' && !actor.user.is_superadmin) throw new PermissionError('Só o administrador muda esta regra (definida pelo dono).');
  if (b.modo !== undefined) {
    if (!BLOCK_MODES[b.modo]) throw fail('VALOR_INVALIDO', 'Escolha "bloqueio" ou "aviso"');
    setCompanySetting(companyId, 'crm_bloqueio_modo', b.modo);
  }
  if (b.debito_auto !== undefined) setCompanySetting(companyId, 'crm_debito_auto', sim(b.debito_auto) ? '1' : '0');
  if (b.debito_dias !== undefined) {
    const n = Number(b.debito_dias);
    if (!Number.isInteger(n) || n < 0 || n > 365) throw fail('VALOR_INVALIDO', 'Dias de atraso: de 0 a 365');
    setToleranciaDias(companyId, n); // 171: um lugar só (vale também para o Faturamento e o Fleet master)
  }
  const out = blockConfig(companyId);
  audit(companyId, actor, 'crm.bloqueio_config', 'company', companyId, out);
  return out;
}
export const setBlockMode = (companyId, actor, mode) => setBlockConfig(companyId, actor, { modo: mode });
export const blockConfig = (companyId) => ({ modo: blockMode(companyId), debito_auto: autoDebtDefault(companyId), debito_dias: debtDaysDefault(companyId), modos: BLOCK_MODES });

/** Texto do impedimento/aviso para a situação (null quando a situação não restringe nada). */
function situationMessage(companyId, c) {
  if (!c || !BLOCKING.includes(c.situation)) return null;
  if (c.situation === 'bloqueado') return `Cliente BLOQUEADO${blockReasonName(companyId, c.block_reason_id) ? `: ${blockReasonName(companyId, c.block_reason_id)}` : ''}`;
  if (c.situation === 'em_debito') return 'Cliente EM DÉBITO (inadimplente: cobrança vencida em aberto)';
  return 'Cadastro do cliente "Em curso": ainda não foi aprovado';
}
const customerByRef = (companyId, { customerId, doc }) => {
  if (customerId) return db.prepare('SELECT * FROM customers WHERE id = ? AND company_id = ?').get(Number(customerId), companyId);
  const d = digits(doc);
  return d ? db.prepare('SELECT * FROM customers WHERE doc = ? AND company_id = ? AND anonymized_at IS NULL').get(d, companyId) : null;
};
const fresh = (companyId, c) => { if (!c) return c; sweepDebts(companyId, c.id); return db.prepare('SELECT * FROM customers WHERE id = ?').get(c.id); };

// Aviso para quem decide (aprovação da reserva, emissão do contrato): sempre que a situação restringe.
registerCustomerAlert('crm_situacao_169', (companyId, ref) => {
  const c = customerByRef(companyId, ref);
  const msg = situationMessage(companyId, c);
  return msg ? [{ id: c.id, category: c.situation, category_label: SITUATIONS[c.situation], since: null, message: msg }] : [];
});
// 207: o DESBLOQUEIO DO ADMINISTRADOR em vigor (🧾 Faturamento › Parâmetros › inadimplentes, ou Fleet master) libera o
// "em débito" também aqui — é o conceito único da 171 (src/core/inadimplencia.js), que o Faturamento e o Fleet já
// seguiam. Antes o administrador desbloqueava lá e a reserva continuava recusada; e tirar o "em débito" pela ficha do
// CRM não adiantava com a cobrança ainda vencida (a conferência antes de aprovar marcava de novo na mesma hora).
// "Bloqueado" manual (com motivo) continua saindo só pelo CRM.
const liberadoPeloAdministrador = (companyId, c) => !!c && c.situation === 'em_debito' && !!c.doc && !!desbloqueioAtivo(companyId, c.doc);
const ONDE_DESBLOQUEAR = 'Só o administrador desbloqueia: em Faturamento › Parâmetros › Clientes inadimplentes (com motivo e validade), ou recebendo a cobrança vencida e mudando a situação na ficha do CRM';
// Modo "bloqueio" (padrão): cliente bloqueado ou inadimplente não tem a reserva APROVADA...
approveGuards.push((companyId, r) => {
  if (blockMode(companyId) !== 'bloqueio') return;
  const c = fresh(companyId, customerByRef(companyId, { customerId: r.customer_id, doc: r.customer_doc }));
  if (c && INADIMPLENTE.includes(c.situation) && !liberadoPeloAdministrador(companyId, c)) throw fail('CLIENTE_BLOQUEADO', `${situationMessage(companyId, c)}. Reserva não pode ser aprovada. ${c.situation === 'em_debito' ? ONDE_DESBLOQUEAR : 'Só o administrador desbloqueia o cliente (CRM › ficha › Situação)'}.`, 409);
});
// ...e nenhum contrato é emitido (também "Em curso", como no LOCAVIA).
precheckHooks.push((companyId, { customer }) => {
  if (blockMode(companyId) !== 'bloqueio') return {};
  const c = fresh(companyId, customer);
  const msg = situationMessage(companyId, c);
  if (!msg || liberadoPeloAdministrador(companyId, c)) return {}; // 207: desbloqueio do administrador em vigor
  return { blockers: [`${msg}. ${c.situation === 'em_curso' ? 'Aprove o cadastro no CRM (quem tem "análise de crédito") antes de emitir' : c.situation === 'em_debito' ? ONDE_DESBLOQUEAR : 'Só o administrador desbloqueia o cliente (CRM › ficha › Situação)'}`] };
});

// --------------------------------------------------------------- em débito automático
/**
 * Inadimplência (decisão do dono, 21/12/2026): cobrança do cliente (fin_entries, em aberto) vencida há mais que os dias
 * de tolerância → "em débito" (bloqueado para reserva e contrato). Vale para todos por padrão (crm_debito_auto), salvo
 * cliente com a opção desligada no cadastro. NÃO desbloqueia sozinho quando paga: o administrador desbloqueia.
 * Roda de hora em hora, antes de aprovar/emitir para o cliente e sob demanda (POST /api/crm/pessoas/debitos/verificar).
 */
export function sweepDebts(companyId = null, customerId = null) {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'fin_entries'").get()) return { changed: 0 };
  const rec = hasColumn('fin_entries', 'received_cents') ? ' - COALESCE(f.received_cents, 0)' : '';
  const today = todayCuiaba();
  const companies = companyId ? [Number(companyId)] : db.prepare('SELECT DISTINCT company_id FROM customers').pluck().all();
  let changed = 0;
  for (const co of companies) {
    const def = autoDebtDefault(co) ? 1 : 0; const days = debtDaysDefault(co);
    const list = db.prepare(`SELECT c.*, (SELECT COUNT(*) FROM fin_entries f WHERE f.company_id = c.company_id AND f.audience = 'cliente' AND f.status = 'aberto' AND f.due_date IS NOT NULL
        AND f.due_date < date(?, '-' || COALESCE(c.debt_days, ?) || ' days') AND (f.amount_cents${rec}) > 0 AND (f.customer_id = c.id OR (c.doc IS NOT NULL AND f.doc = c.doc))) AS late
      FROM customers c WHERE c.company_id = ? AND c.anonymized_at IS NULL AND COALESCE(c.auto_debt, ?) = 1 AND COALESCE(c.situation, '') NOT IN ('em_debito', 'bloqueado') ${customerId ? 'AND c.id = ?' : ''}`)
      .all(today, days, co, def, ...(customerId ? [Number(customerId)] : []));
    for (const c of list.filter((x) => x.late > 0)) {
      db.prepare("UPDATE customers SET situation_before = situation, situation = 'em_debito', debt_auto_set = 1, updated_at = ? WHERE id = ?").run(now(), c.id);
      logSituation(co, c.id, c.situation, 'em_debito', { reason: `${c.late} cobrança(s) vencida(s) há mais de ${c.debt_days ?? days} dia(s)`, automatic: 1 });
      audit(co, { type: 'system' }, 'crm.em_debito_automatico', 'customer', c.id, { cobrancas: c.late });
      changed++;
    }
  }
  return { changed };
}
/** Cobranças vencidas em aberto do cliente agora (para a ficha mostrar "regularizado, aguardando desbloqueio"). */
export function lateCount(companyId, c) {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'fin_entries'").get()) return 0;
  const rec = hasColumn('fin_entries', 'received_cents') ? ' - COALESCE(received_cents, 0)' : '';
  return db.prepare(`SELECT COUNT(*) FROM fin_entries WHERE company_id = ? AND audience = 'cliente' AND status = 'aberto' AND due_date IS NOT NULL AND due_date < ? AND (amount_cents${rec}) > 0
    AND (customer_id = ? OR (? IS NOT NULL AND doc = ?))`).pluck().get(companyId, todayCuiaba(), c.id, c.doc, c.doc);
}
setInterval(() => { try { sweepDebts(); } catch (err) { console.error('CRM em débito (169):', err.message); } }, 3600 * 1000).unref();

// --------------------------------------------------------------- condutores sem cadastro de cliente
const condutorRow = (companyId, id) => { const x = db.prepare('SELECT * FROM crm_condutores WHERE id = ? AND company_id = ?').get(Number(id), companyId); if (!x) throw fail('NAO_ENCONTRADO', 'Condutor não encontrado', 404); return x; };
export function saveCondutor(companyId, actor, id, b = {}) {
  requirePerm(actor, 'crm.editar');
  const cur = id ? condutorRow(companyId, id) : {};
  const name = pick(b, cur, 'name', (v) => txt(v, 160));
  if (!name) throw fail('NOME_OBRIGATORIO', 'Informe o nome completo do condutor');
  const cpf = pick(b, cur, 'cpf', (v) => digits(v) || null);
  const foreigner = pick(b, cur, 'foreigner', (v) => (sim(v) ? 1 : 0));
  if (cpf && !isCpf(cpf)) throw fail('CPF_INVALIDO', 'CPF do condutor inválido');
  if (!cpf && !foreigner) throw fail('CPF_OBRIGATORIO', 'Informe o CPF (ou marque estrangeiro e informe o passaporte)');
  const f = {
    name, cpf,
    cnh_number: pick(b, cur, 'cnh_number', (v) => digits(v) || null), cnh_category: pick(b, cur, 'cnh_category', (v) => txt(v, 5)?.toUpperCase() || null),
    cnh_expires: pick(b, cur, 'cnh_expires', (v) => dateOrNull(v, 'Validade da CNH')),
    phone: pick(b, cur, 'phone', (v) => { if (!v) return null; const p = normPhone(v); if (!p) throw fail('TELEFONE_INVALIDO', 'Telefone inválido'); return p; }),
    active: pick(b, cur, 'active', (v) => (sim(v) ? 1 : 0)) ?? 1,
    ...personFields(companyId, b, cur, { driver: true }),
  };
  if (foreigner && !cpf && !f.passport) throw fail('PASSAPORTE_OBRIGATORIO', 'Condutor estrangeiro sem CPF: informe o passaporte');
  const t = now();
  if (id) db.prepare(`UPDATE crm_condutores SET ${Object.keys(f).map((k) => `${k} = @${k}`).join(', ')}, updated_at = @t WHERE id = @id`).run({ ...f, t, id: cur.id });
  else id = Number(db.prepare(`INSERT INTO crm_condutores (company_id, ${Object.keys(f).join(', ')}, created_by, created_at, updated_at) VALUES (@co, ${Object.keys(f).map((k) => `@${k}`).join(', ')}, @by, @t, @t)`).run({ ...f, co: companyId, by: actor.user?.id || null, t }).lastInsertRowid);
  audit(companyId, actor, cur.id ? 'crm.condutor_alterado' : 'crm.condutor_criado', 'crm_condutor', Number(id));
  return condutorDetail(companyId, id);
}
const cnhMissing = (d) => [['cnh_number', 'nº da CNH'], ['cnh_register_number', 'nº do registro'], ['cnh_security_number', 'nº de segurança'], ['cnh_issuer_state', 'órgão emissor'], ['cnh_category', 'categoria'],
  ['cnh_first_license', 'primeira habilitação'], ['cnh_issue_date', 'emissão'], ['cnh_expires', 'validade'], ['mother_name', 'nome da mãe'], ['doc_city', 'município']].filter(([k]) => !d[k]).map(([, l]) => l);
export function condutorDetail(companyId, id) {
  const d = condutorRow(companyId, id);
  return { ...d, cnh_faltando: cnhMissing(d), addresses: db.prepare('SELECT * FROM crm_addresses WHERE condutor_id = ? AND company_id = ? AND active = 1 ORDER BY is_main DESC, id').all(d.id, companyId),
    contacts: db.prepare('SELECT * FROM crm_contacts WHERE condutor_id = ? AND company_id = ? AND active = 1 ORDER BY is_main DESC, id').all(d.id, companyId) };
}
/** Lista "Condutores" do LOCAVIA: os condutores ligados a clientes e os que ainda não são clientes. */
export function listCondutores(companyId, { q = '', carteira = null } = {}) { // 197: carteira = id de quem é restrito à própria carteira
  const like = `%${String(q).trim()}%`;
  const a = comTeto(`SELECT 'cliente' AS origem, d.id, d.name, d.cpf, d.passport, d.foreigner, d.cnh_number, d.cnh_expires, d.active, d.customer_id, c.name AS customer_name
    FROM customer_drivers d JOIN customers c ON c.id = d.customer_id WHERE d.company_id = ? AND (d.name LIKE ? OR IFNULL(d.cpf, '') LIKE ?)${sqlCarteira(carteira, 'c.owner_id')} ORDER BY d.name`, [companyId, like, like], 300);
  const b = comTeto(`SELECT 'avulso' AS origem, d.id, d.name, d.cpf, d.passport, d.foreigner, d.cnh_number, d.cnh_expires, d.active, d.customer_id, c.name AS customer_name
    FROM crm_condutores d LEFT JOIN customers c ON c.id = d.customer_id AND c.company_id = d.company_id WHERE d.company_id = ? AND (d.name LIKE ? OR IFNULL(d.cpf, '') LIKE ?)${sqlCarteira(carteira, 'c.owner_id')} ORDER BY d.name`, [companyId, like, like], 300);
  return juntarTeto([...a, ...b].sort((x, y) => x.name.localeCompare(y.name, 'pt-BR')), a, b); // 222: total = clientes + avulsos
}
const DRIVER_COPY = COLS_CONDUTOR.map(([c]) => c);

/** Gerar Cliente a partir de um condutor (avulso ou ligado a outro cliente). */
export function generateCustomerFromDriver(companyId, actor, origem, id) {
  requirePerm(actor, 'crm.editar');
  const d = origem === 'cliente' ? db.prepare('SELECT * FROM customer_drivers WHERE id = ? AND company_id = ?').get(Number(id), companyId) : condutorRow(companyId, id);
  if (!d) throw fail('NAO_ENCONTRADO', 'Condutor não encontrado', 404);
  if (d.cpf && db.prepare('SELECT 1 FROM customers WHERE company_id = ? AND doc = ?').get(companyId, d.cpf)) throw fail('DOC_DUPLICADO', 'Já existe um cliente com este CPF');
  const pf = { type: 'pf', name: d.name, doc: d.cpf || '', phone: d.phone || '', email: d.email || '', birth_date: d.birth_date || '', cnh_number: d.cnh_number || '', cnh_category: d.cnh_category || '',
    cnh_expires: d.cnh_expires || '', source: 'manual', ...Object.fromEntries(['foreigner', 'passport', 'rg', 'rg_issuer', 'rg_issue_date', 'rg_valid_until', 'gender', 'marital_status', 'economic_group_id'].map((k) => [k, d[k] ?? ''])) };
  const c = db.transaction(() => {
    const novo = createCustomer(companyId, actor, pf);
    if (origem !== 'cliente') db.prepare('UPDATE crm_condutores SET customer_id = ?, updated_at = ? WHERE id = ?').run(novo.id, now(), d.id);
    return novo;
  })();
  audit(companyId, actor, 'crm.cliente_gerado_do_condutor', 'customer', c.id, { origem, condutor: d.id });
  return { customer_id: c.id };
}
/** Gerar Condutor a partir do cliente PF: copia nome, CPF, contato e CNH; os dados da CNH que faltam ficam listados. */
export function generateDriverFromCustomer(companyId, actor, customerId) {
  requirePerm(actor, 'crm.editar');
  const c = getCustomer(companyId, customerId);
  conferirCarteira(companyId, actor, c, 'os condutores do cliente'); // 196
  if (c.type !== 'pf') throw fail('SO_PF', 'Só cliente pessoa física vira condutor (em PJ, cadastre os condutores na ficha)');
  if (c.doc && db.prepare('SELECT 1 FROM customer_drivers WHERE customer_id = ? AND cpf = ?').get(c.id, c.doc)) throw fail('JA_CONDUTOR', 'Este cliente já está na lista de condutores dele');
  const base = { name: c.name, cpf: c.doc, cnh_number: c.cnh_number, cnh_category: c.cnh_category, cnh_expires: c.cnh_expires, phone: c.phone, birth_date: c.birth_date, email: c.email,
    ...Object.fromEntries(['foreigner', 'passport', 'rg', 'rg_issuer', 'rg_issue_date', 'rg_valid_until', 'gender', 'marital_status', 'economic_group_id'].map((k) => [k, c[k] ?? null])) };
  const cols = Object.keys(base).filter((k) => DRIVER_COPY.includes(k) || ['name', 'cpf', 'cnh_number', 'cnh_category', 'cnh_expires', 'phone'].includes(k));
  const id = Number(db.prepare(`INSERT INTO customer_drivers (company_id, customer_id, ${cols.join(', ')}, active, created_at) VALUES (?, ?, ${cols.map(() => '?').join(', ')}, 1, ?)`)
    .run(companyId, c.id, ...cols.map((k) => base[k] ?? null), now()).lastInsertRowid);
  audit(companyId, actor, 'crm.condutor_gerado_do_cliente', 'customer', c.id, { condutor: id });
  return { driver_id: id, cnh_faltando: cnhMissing({ ...base }) };
}
/** Gerar Fornecedor a partir do cliente (fica "em análise" no cadastro de fornecedores até alguém aprovar). */
export function generateSupplierFromCustomer(companyId, actor, customerId) {
  humano(actor);
  requirePerm(actor, 'compras.gerenciar');
  const c = getCustomer(companyId, customerId);
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'suppliers'").get()) throw fail('INDISPONIVEL', 'Cadastro de fornecedores indisponível');
  const doc = digits(c.doc);
  if (!(isCnpj(doc) || isCpf(doc))) throw fail('DOC_OBRIGATORIO', 'O cliente precisa ter CPF ou CNPJ válido');
  const ex = db.prepare('SELECT id FROM suppliers WHERE company_id = ? AND cnpj = ?').get(companyId, doc);
  if (ex) return { supplier_id: ex.id, ja_existia: true };
  const addr = [c.street, c.number, c.district, c.city, c.state].filter(Boolean).join(', ') || null;
  const id = Number(db.prepare(`INSERT INTO suppliers (company_id, cnpj, name, contact_name, phone, email, categories, cities, address, status, notes, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, '[]', ?, ?, 'em_analise', ?, ?, ?)`).run(companyId, doc, c.trade_name || c.name, c.legal_rep_name || null, c.phone || null, c.email || null, c.city || null, addr,
    `Gerado a partir do cliente #${c.id} (CRM)`, now(), now()).lastInsertRowid);
  audit(companyId, actor, 'crm.fornecedor_gerado_do_cliente', 'customer', c.id, { fornecedor: id });
  return { supplier_id: id, ja_existia: false };
}

// --------------------------------------------------------------- ficha (extras do cliente)
export function personDetail(companyId, customerId) {
  const c = getCustomer(companyId, customerId);
  const aux = (id) => (id ? db.prepare('SELECT name FROM crm_aux WHERE id = ? AND company_id = ?').get(id, companyId)?.name || null : null);
  return {
    customer_id: c.id, ...situationView(companyId, c),
    business_area: aux(c.business_area_id), economic_group: aux(c.economic_group_id),
    categories: categoriesOf(companyId, c.id),
    addresses: db.prepare('SELECT * FROM crm_addresses WHERE customer_id = ? AND company_id = ? AND active = 1 ORDER BY is_main DESC, id').all(c.id, companyId),
    contacts: db.prepare('SELECT * FROM crm_contacts WHERE customer_id = ? AND company_id = ? AND active = 1 ORDER BY is_main DESC, id').all(c.id, companyId),
    credit: creditOf(companyId, c.id),
    situation_log: db.prepare('SELECT * FROM crm_situation_log WHERE customer_id = ? AND company_id = ? ORDER BY at DESC, id DESC LIMIT 50').all(c.id, companyId),
    drivers: db.prepare('SELECT * FROM customer_drivers WHERE customer_id = ? AND company_id = ? ORDER BY active DESC, name').all(c.id, companyId).map((d) => ({ ...d, cnh_faltando: cnhMissing(d) })),
  };
}
export function meta(companyId) {
  return { situations: SITUATIONS, genders: GENDERS, marital: MARITAL, risks: RISKS, credit_results: CREDIT_RESULTS, aux_kinds: AUX_KINDS, address_kinds: ADDRESS_KINDS,
    block_modes: BLOCK_MODES, modo: blockMode(companyId), config: blockConfig(companyId), aux: listAux(companyId) };
}

// LGPD: anonimizar o titular apaga também os dados pessoais deste módulo.
anonymizeHooks.push((companyId, customerId) => {
  db.prepare(`UPDATE customers SET passport = NULL, rg = NULL, rg_issuer = NULL, rg_issue_date = NULL, rg_valid_until = NULL, gender = NULL, marital_status = NULL,
    nationality = NULL, state_registration = NULL, municipal_registration = NULL WHERE id = ? AND company_id = ?`).run(customerId, companyId);
  db.prepare('DELETE FROM crm_addresses WHERE customer_id = ? AND company_id = ?').run(customerId, companyId);
  db.prepare('DELETE FROM crm_contacts WHERE customer_id = ? AND company_id = ?').run(customerId, companyId);
  // 181: endereços e contatos dos CONDUTORES do titular (os condutores já foram apagados pelo CRM, as linhas ficavam órfãs com rua,
  // telefone e e-mail) e do condutor avulso que virou este cliente
  for (const t of ['crm_addresses', 'crm_contacts']) {
    db.prepare(`DELETE FROM ${t} WHERE company_id = ? AND driver_id IS NOT NULL AND driver_id NOT IN (SELECT id FROM customer_drivers WHERE company_id = ?)`).run(companyId, companyId);
    db.prepare(`DELETE FROM ${t} WHERE company_id = ? AND condutor_id IN (SELECT id FROM crm_condutores WHERE customer_id = ? AND company_id = ?)`).run(companyId, customerId, companyId);
  }
  // 180: o condutor avulso que virou este cliente ("Gerar cliente") é a mesma pessoa — o cadastro dele guardava nome, CPF, CNH, filiação
  db.prepare(`UPDATE crm_condutores SET name = ?, cpf = NULL, cnh_number = NULL, cnh_category = NULL, cnh_expires = NULL, phone = NULL, active = 0,
    ${COLS_CONDUTOR.filter(([c]) => !['foreigner', 'internal_driver', 'economic_group_id', 'driver_profile_id', 'contact_pref_id'].includes(c)).map(([c]) => `${c} = NULL`).join(', ')}, updated_at = ?
    WHERE customer_id = ? AND company_id = ?`).run(`Titular anonimizado #${customerId}`, now(), customerId, companyId);
});

// ------------------------------------------------------------------ rotas (/api/crm/pessoas/...)
export function pessoasRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.code === 'NAO_ENCONTRADO' ? 404 : (err.status || 400);
      if (status >= 500 || !err.code) console.error('CRM/pessoas 169:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const perm = (p) => (req, res, next) => { try { requirePerm(actor(req), p); next(); } catch (err) { res.status(403).json({ error: err.message, code: err.code }); } };
  const ver = perm('crm.ver');
  const b = (req) => req.body || {};
  // 197 — restrição por carteira (leitura): cliente de outra carteira = 404 em tudo de /pessoas/clientes/:id; condutor
  // avulso ligado a cliente de outra carteira = 404 também. Opção desligada ou pessoa não restrita: não faz nada.
  const nf = (res, msg) => res.status(404).json({ error: msg, code: 'NAO_ENCONTRADO' });
  r.use('/pessoas/clientes/:id', auth, (req, res, next) => { try { exigirVer(cid(req), actor(req), req.params.id); next(); } catch { nf(res, 'Cliente não encontrado'); } });
  r.use('/pessoas/condutores/:id', auth, (req, res, next) => {
    const uid = carteiraDe(cid(req), actor(req));
    if (!uid) return next();
    const origem = String(req.query.origem || req.body?.origem || 'avulso');
    const dono = origem === 'cliente' && /gerar-cliente/.test(req.path)
      ? db.prepare('SELECT customer_id FROM customer_drivers WHERE id = ? AND company_id = ?').get(Number(req.params.id), cid(req))?.customer_id
      : db.prepare('SELECT customer_id FROM crm_condutores WHERE id = ? AND company_id = ?').get(Number(req.params.id), cid(req))?.customer_id;
    return visivelPara(uid, cid(req), dono) ? next() : nf(res, 'Condutor não encontrado');
  });
  r.get('/pessoas/meta', auth, ver, wrap((req) => meta(cid(req))));
  r.get('/pessoas/tabelas', auth, ver, wrap((req) => ({ list: listAux(cid(req), { kind: String(req.query.kind || ''), all: req.query.all === '1' }) })));
  r.post('/pessoas/tabelas', auth, wrap((req) => saveAux(cid(req), actor(req), null, b(req))));
  r.put('/pessoas/tabelas/:id', auth, wrap((req) => saveAux(cid(req), actor(req), req.params.id, b(req))));
  r.get('/pessoas/config', auth, ver, wrap((req) => blockConfig(cid(req))));
  r.put('/pessoas/config', auth, wrap((req) => setBlockConfig(cid(req), actor(req), b(req))));
  r.post('/pessoas/debitos/verificar', auth, perm('credito.analisar'), wrap((req) => sweepDebts(cid(req))));
  r.get('/pessoas/clientes/:id', auth, ver, wrap((req) => { sweepDebts(cid(req), Number(req.params.id) || -1); return personDetail(cid(req), req.params.id); }));
  r.put('/pessoas/clientes/:id/situacao', auth, wrap((req) => setSituation(cid(req), actor(req), req.params.id, b(req))));
  r.post('/pessoas/clientes/:id/credito', auth, wrap((req) => addCreditAnalysis(cid(req), actor(req), req.params.id, b(req))));
  r.put('/pessoas/clientes/:id/categorias', auth, wrap((req) => ({ list: setCategories(cid(req), actor(req), req.params.id, b(req).ids) })));
  r.post('/pessoas/clientes/:id/gerar-condutor', auth, wrap((req) => generateDriverFromCustomer(cid(req), actor(req), req.params.id)));
  r.post('/pessoas/clientes/:id/gerar-fornecedor', auth, wrap((req) => generateSupplierFromCustomer(cid(req), actor(req), req.params.id)));
  r.post('/pessoas/enderecos', auth, wrap((req) => saveAddress(cid(req), actor(req), null, b(req))));
  r.put('/pessoas/enderecos/:id', auth, wrap((req) => saveAddress(cid(req), actor(req), req.params.id, b(req))));
  r.post('/pessoas/contatos', auth, wrap((req) => saveContact(cid(req), actor(req), null, b(req))));
  r.put('/pessoas/contatos/:id', auth, wrap((req) => saveContact(cid(req), actor(req), req.params.id, b(req))));
  r.get('/pessoas/condutores', auth, ver, wrap((req) => comLista(listCondutores(cid(req), { q: String(req.query.q || ''), carteira: carteiraDe(cid(req), actor(req)) }))));
  r.post('/pessoas/condutores', auth, wrap((req) => saveCondutor(cid(req), actor(req), null, b(req))));
  r.get('/pessoas/condutores/:id', auth, ver, wrap((req) => condutorDetail(cid(req), req.params.id)));
  r.put('/pessoas/condutores/:id', auth, wrap((req) => saveCondutor(cid(req), actor(req), req.params.id, b(req))));
  r.post('/pessoas/condutores/:id/gerar-cliente', auth, wrap((req) => generateCustomerFromDriver(cid(req), actor(req), String(req.query.origem || b(req).origem || 'avulso'), req.params.id)));
  return r;
}
