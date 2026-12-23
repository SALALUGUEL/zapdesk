// ---------------------------------------------------------------------------
// CONTRATOS (Missão 013)
//
//  RESERVA APROVADA → EMITIR CONTRATO (pessoa) → ACEITE PELO LINK ou PAPEL ASSINADO
//
//  - Só uma PESSOA com "contratos.emitir" emite ou cancela. O Lion nunca.
//  - Só sai contrato de reserva aprovada, e da MESMA versão aprovada (hash).
//  - O texto do contrato é gerado uma vez e congelado (HTML + SHA-256).
//    Mudou a reserva depois? O contrato fica "desatualizado": não pode mais
//    ser aceito; cancele e emita outro.
//  - Pendências (documentos não aprovados, CNH vencendo) exigem justificativa.
//  - Aceite eletrônico: link pessoal (token guardado só como hash, validade
//    de 7 dias). O cliente confirma o CPF/CNPJ e marca "li e aceito".
//    Ficam registrados data/hora, IP, navegador e o hash do texto aceito.
//  - O modelo de contrato é texto simples com campos {{...}}. Todo valor é
//    escapado: ninguém consegue injetar HTML/JS pelo modelo ou pelo cadastro.
// ---------------------------------------------------------------------------
import crypto from 'node:crypto';
import { db } from '../db.js';
import { contractScopeSql } from '../core/escopo.js'; // 219 (P-215b): filtro de unidade na consulta da lista
import { semAcento } from '../core/sem-acento.js'; // 219 (P-215c): procura sem acento (função crm_norm)
import { migration } from '../core/migrate.js';
import { audit, companySetting, setCompanySetting } from '../core/tenancy.js';
import { requirePerm, PermissionError } from '../core/permissions.js';
import { ValidationError, NotFoundError, isCpf, isCnpj, fmtDoc, digits } from '../core/validate.js';
import { anonymizeHooks } from '../crm/customers.js';
import { DOC_TYPES, REQUIRED } from '../crm/documents.js';
import { brl, calendarLabel183 } from '../lion/pricing.js';
import { customerAlerts, alertsText } from '../core/avisos-cliente.js'; // 102: aviso de restrição interna (só informa)
import { publicar, isoS, contatoDe } from '../core/eventos.js'; // 106: webhooks de saída (nunca atrasa nem quebra)
import { ehMarcaSal, marcaHtml, MARCA_CSS, SAL_VERMELHO, marcaOuLogo } from '../core/marca.js'; // 163: logo oficial (docs/MARCA-SAL.md)

export const CONTRACT_STATUS = { emitido: 'Emitido — aguardando aceite/assinatura', aceito: 'Aceito eletronicamente', assinado: 'Assinado (papel)', cancelado: 'Cancelado' };
const RESERVATION_OK = new Set(['aprovada', 'aguardando_pagamento', 'confirmada']);
const LINK_DAYS = 7;
const MAX_ACCEPT_TRIES = 5;

migration('009_contracts', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS contract_templates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    version INTEGER NOT NULL,
    body TEXT NOT NULL,
    note TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL,
    UNIQUE (company_id, version)
  );
  CREATE TABLE IF NOT EXISTS contracts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    number TEXT NOT NULL,
    reservation_id INTEGER NOT NULL REFERENCES reservation_requests(id),
    reservation_version INTEGER NOT NULL, reservation_hash TEXT NOT NULL,
    customer_id INTEGER,
    template_version INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'emitido',
    data_json TEXT NOT NULL,                 -- dados congelados usados no texto
    html TEXT NOT NULL,                      -- texto final congelado
    sha256 TEXT NOT NULL,                    -- hash do html
    total_cents INTEGER NOT NULL,
    pending_json TEXT,                       -- pendências no momento da emissão
    override_reason TEXT,                    -- justificativa para emitir com pendências
    link_hash TEXT, link_expires_at INTEGER, link_tries INTEGER NOT NULL DEFAULT 0,
    accepted_at INTEGER, accepted_ip TEXT, accepted_ua TEXT, accepted_doc TEXT, accepted_evidence TEXT,
    signed_document_id INTEGER, signed_at INTEGER, signed_by INTEGER,
    cancel_reason TEXT, cancelled_by INTEGER, cancelled_at INTEGER,
    created_by INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    UNIQUE (company_id, number)
  );
  CREATE INDEX IF NOT EXISTS idx_contracts_resv ON contracts(reservation_id);
  CREATE UNIQUE INDEX IF NOT EXISTS ux_contracts_link ON contracts(link_hash) WHERE link_hash IS NOT NULL;
  CREATE TABLE IF NOT EXISTS contract_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    contract_id INTEGER NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
    actor_type TEXT NOT NULL, actor_id TEXT, actor_name TEXT,
    action TEXT NOT NULL, detail TEXT, at INTEGER NOT NULL
  );`);
  // Quem já aprova reservas passa a poder emitir contratos (mesma chave "Aprova reservas")
  for (const u of d.prepare("SELECT id, permissions FROM users WHERE permissions LIKE '%reservas.aprovar%'").all()) {
    let p = []; try { p = JSON.parse(u.permissions || '[]'); } catch { p = []; }
    if (p.includes('reservas.aprovar') && !p.includes('contratos.emitir')) d.prepare('UPDATE users SET permissions = ? WHERE id = ?').run(JSON.stringify([...p, 'contratos.emitir']), u.id);
  }
});

const now = () => Math.floor(Date.now() / 1000);
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const txt = (v, max = 2000) => String(v ?? '').trim().slice(0, max);
// Cuiabá: UTC−4 fixo (sem horário de verão)
const local = (ts) => new Date((Number(ts) - 4 * 3600) * 1000);
const pad = (n) => String(n).padStart(2, '0');
export const fmtDate = (ts) => { if (!ts) return ''; const d = local(ts); return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`; };
export const fmtDateTime = (ts) => { if (!ts) return ''; const d = local(ts); return `${fmtDate(ts)} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`; };
const isoToTs = (iso) => (iso ? Math.floor(Date.parse(`${iso}T23:59:59-04:00`) / 1000) : null);
/** Telefone brasileiro legível: 5565999991234 → (65) 99999-1234 */
export const fmtPhone = (p) => { let x = digits(p); if (!x) return ''; if (x.length >= 12 && x.startsWith('55')) x = x.slice(2); return x.length === 11 ? `(${x.slice(0, 2)}) ${x.slice(2, 7)}-${x.slice(7)}` : x.length === 10 ? `(${x.slice(0, 2)}) ${x.slice(2, 6)}-${x.slice(6)}` : String(p); };
/** CPF/CNPJ com o meio escondido (para a prova do aceite). */
export const maskDoc = (d) => { const x = digits(d); if (!x) return ''; return x.length === 11 ? `***.${x.slice(3, 6)}.***-${x.slice(9)}` : `**.${x.slice(2, 5)}.***/${x.slice(8, 12)}-**`; };

// 010: dados da SAL (empresa 1) informados pela empresa em 06/12/2026. Só preenche campos vazios.
/** 205: empresa fictícia do banco de demonstração (CNPJ de teste, domínio reservado .example, telefone que não existe). */
export const EMPRESA_DEMO = {
  contract_razao: 'LOCADORA EXEMPLO LTDA', contract_cnpj: '11222333000181', contract_telefone: '(65) 99999-0000',
  contract_endereco: 'Avenida das Flores, 100, Centro, Cuiabá/MT, CEP 78000-000',
  contract_email: 'contato@locadoraexemplo.example', contract_site: 'www.locadoraexemplo.example', contract_foro: 'Cuiabá/MT',
};
migration('010_sal_dados_contrato', (d) => {
  const SAL = {
    contract_razao: 'SAL ALUGUEL DE CARROS LTDA', contract_cnpj: '19226325000115', contract_telefone: '(65) 3626-1030',
    contract_endereco: 'Avenida Dom Orlando Chaves, 99, Bairro Ponte Nova, Várzea Grande/MT, CEP 78115-097',
    contract_email: 'juridico@aluguenasal.com.br', contract_site: 'www.aluguenasal.com.br', contract_foro: 'Cuiabá/MT',
  };
  if (!d.prepare('SELECT 1 FROM companies WHERE id = 1').get()) return;
  // 205 (P-198c): ZAPDESK_DEMO=1 faz o banco NOVO nascer com uma empresa fictícia (demonstração, capturas do Manual e QA
  // de telas). Sem a variável nada muda. Banco que já existe não é tocado: a migração roda uma vez só.
  const dados = process.env.ZAPDESK_DEMO === '1' ? EMPRESA_DEMO : SAL;
  for (const [key, value] of Object.entries(dados)) {
    d.prepare("INSERT INTO company_settings (company_id, key, value) VALUES (1, ?, ?) ON CONFLICT(company_id, key) DO UPDATE SET value = excluded.value WHERE company_settings.value IS NULL OR company_settings.value = ''")
      .run(key, value);
  }
});

// ---------- dados da empresa (contratante) ----------
const COMPANY_KEYS = { razao: 'contract_razao', cnpj: 'contract_cnpj', endereco: 'contract_endereco', foro: 'contract_foro', telefone: 'contract_telefone', email: 'contract_email', site: 'contract_site' };
export function contractCompany(companyId) {
  return Object.fromEntries(Object.entries(COMPANY_KEYS).map(([k, key]) => [k, companySetting(companyId, key, '') || '']));
}
export function saveContractCompany(companyId, actor, b) {
  if (actor?.type !== 'user' || actor.user.role !== 'admin') throw new PermissionError('Apenas administradores');
  const cnpj = digits(b.cnpj);
  if (cnpj && !isCnpj(cnpj)) throw new ValidationError('CNPJ_INVALIDO', 'CNPJ da empresa inválido');
  for (const [k, key] of Object.entries(COMPANY_KEYS)) if (b[k] !== undefined) setCompanySetting(companyId, key, k === 'cnpj' ? cnpj : txt(b[k], 300));
  audit(companyId, { type: 'user', id: actor.user.id }, 'contrato.dados_empresa', 'company', companyId, null);
  return contractCompany(companyId);
}

// ---------- CNPJ emissor do contrato (Multiempresa; coluna contracts.entity_id, migração 070 em src/frota/checkout.js) ----------
// Regras:
//  - Quem não escolhe nada continua exatamente como antes: os dados da LOCADORA vêm de Ajustes do contrato
//    (contractCompany) e o entity_id gravado é a empresa do grupo com o mesmo CNPJ (ou nulo).
//  - Escolhendo a empresa do grupo com o MESMO CNPJ de Ajustes do contrato, o texto também sai como sempre.
//  - Escolhendo outra empresa do grupo (legal_entities), razão, CNPJ e endereço do texto vêm dela; telefone e
//    e-mail dela, quando houver; site e foro de Ajustes do contrato. Sem razão, CNPJ ou endereço completos,
//    avisa e usa os dados de Ajustes do contrato (como hoje).
//  - Renovação herda o CNPJ do contrato renovado; aditivo usa os dados congelados do contrato (aditivos.js).
//  - A numeração NÃO muda: é uma sequência só por empresa do sistema (3218/1, 3218/2…), qualquer que seja o
//    CNPJ emissor. Sequência por CNPJ só com ordem do dono.
//  - Contratos já emitidos não mudam: a migração 070 só acrescenta a coluna (nula), sem preencher nada.
// (Consultas diretas em legal_entities: importar ../empresas.js aqui mudaria a ordem das migrações 042/009/010.)
const entityRow = (companyId, id) => db.prepare('SELECT * FROM legal_entities WHERE id = ? AND company_id = ?').get(Number(id), companyId) || null;
const entityByCnpj = (companyId, cnpj) => (digits(cnpj) ? db.prepare('SELECT * FROM legal_entities WHERE company_id = ? AND cnpj = ?').get(companyId, digits(cnpj)) || null : null);
const entityAddress = (e) => [e.endereco, e.cidade && `${e.cidade}${e.uf ? `/${e.uf}` : ''}`, e.cep && `CEP ${String(e.cep).replace(/^(\d{5})(\d{3})$/, '$1-$2')}`].filter(Boolean).join(', ');
/** Falta algum dado da empresa do grupo para o texto do contrato? (razão, CNPJ, endereço) */
export function entityMissing(e) {
  const miss = [];
  if (!txt(e?.razao)) miss.push('razão social');
  if (!isCnpj(digits(e?.cnpj))) miss.push('CNPJ');
  if (!txt(e?.endereco)) miss.push('endereço');
  return miss;
}
/** Empresas do grupo que podem emitir contrato, com o aviso de dados incompletos. */
export function contractEntities(companyId) {
  const aj = contractCompany(companyId);
  const same = entityByCnpj(companyId, aj.cnpj);
  return {
    ajustes: { razao: aj.razao, cnpj: aj.cnpj, entity_id: same?.id || null },
    list: db.prepare('SELECT id, razao, fantasia, cnpj, endereco, cidade, uf, cep, telefone, email, is_default FROM legal_entities WHERE company_id = ? AND active = 1 ORDER BY is_default DESC, razao').all(companyId)
      .map((e) => ({ ...e, missing: entityMissing(e), complete: !entityMissing(e).length, same_as_ajustes: !!same && same.id === e.id })),
  };
}
/**
 * Dados da LOCADORA para um contrato novo: { empresa, entity_id, warning }.
 * entityId vazio = como sempre foi (Ajustes do contrato). renews = linha do contrato renovado (herda o CNPJ).
 */
export function issuerFor(companyId, entityId, renews = null) {
  const aj = contractCompany(companyId);
  const fromAjustes = (warning = null) => ({ empresa: aj, entity_id: entityByCnpj(companyId, aj.cnpj)?.id || null, warning });
  if (renews) {
    if (entityId && renews.entity_id && Number(entityId) !== renews.entity_id) throw new ValidationError('EMISSOR_RENOVACAO', `A renovação herda o CNPJ emissor do contrato ${renews.number}`);
    if (!renews.entity_id) {
      if (entityId) throw new ValidationError('EMISSOR_RENOVACAO', `A renovação herda o CNPJ emissor do contrato ${renews.number} (dados de Ajustes do contrato)`);
      return fromAjustes();
    }
    const e = entityRow(companyId, renews.entity_id);
    // mesmo CNPJ de Ajustes do contrato: texto igual ao de sempre
    if (e && digits(e.cnpj) === digits(aj.cnpj)) return fromAjustes();
    let prev = {}; try { prev = JSON.parse(renews.data_json || '{}').empresa || {}; } catch { prev = {}; }
    if (e && !entityMissing(e).length) return { empresa: entityCompany(aj, e), entity_id: e.id, warning: null };
    // sem os dados completos na empresa do grupo: repete os dados congelados do contrato renovado (mesmo CNPJ)
    return { empresa: prev.cnpj ? prev : aj, entity_id: renews.entity_id, warning: prev.cnpj ? null : 'A empresa emissora do contrato renovado está sem dados completos: usados os dados de Ajustes do contrato' };
  }
  if (!entityId) return fromAjustes();
  const e = entityRow(companyId, entityId);
  if (!e) throw new NotFoundError('NAO_ENCONTRADO', 'Empresa do grupo não encontrada');
  if (!e.active) throw new ValidationError('EMPRESA_INATIVA', 'Esta empresa do grupo está inativa');
  if (digits(e.cnpj) === digits(aj.cnpj)) return fromAjustes(); // mesmo CNPJ de Ajustes do contrato: texto igual ao de sempre
  const miss = entityMissing(e);
  if (miss.length) return fromAjustes(`A empresa ${e.razao || ''} está sem ${miss.join(', ')} em Ajustes › Empresas e unidades: o contrato sai com os dados de Ajustes do contrato`);
  return { empresa: entityCompany(aj, e), entity_id: e.id, warning: null };
}
function entityCompany(aj, e) {
  return { razao: txt(e.razao, 300), cnpj: digits(e.cnpj), endereco: entityAddress(e), foro: aj.foro, telefone: e.telefone || aj.telefone, email: e.email || aj.email, site: aj.site };
}

// ---------- regras e valores do contrato (editáveis pelo administrador) ----------
// Valores sugeridos de mercado; a empresa ajusta em Comercial › Contratos › Dados da empresa.
export const RULES = {
  caucao: { label: 'Caução (pré-autorização no cartão)', kind: 'money', def: 100000 },
  tolerancia_horas: { label: 'Tolerância na devolução (horas)', kind: 'int', def: 1 },
  combustivel_litro: { label: 'Combustível faltante (por litro)', kind: 'money', def: 990 },
  limpeza_simples: { label: 'Limpeza simples', kind: 'money', def: 6000 },
  limpeza_especial: { label: 'Limpeza especial (cigarro, pelos, manchas)', kind: 'money', def: 30000 },
  taxa_multa: { label: 'Taxa administrativa por multa de trânsito', kind: 'money', def: 5000 },
  idade_minima: { label: 'Idade mínima do condutor (anos)', kind: 'int', def: 21 },
  cnh_anos: { label: 'Tempo mínimo de CNH (anos)', kind: 'int', def: 2 },
  area_circulacao: { label: 'Área de circulação permitida', kind: 'text', def: 'Estados de Mato Grosso e Mato Grosso do Sul' },
  chave: { label: 'Perda da chave ou do documento', kind: 'money', def: 60000 },
  cancelamento_horas: { label: 'Cancelamento sem custo até (horas antes)', kind: 'int', def: 48 },
  cancelamento_multa: { label: 'Retenção em cancelamento tardio ou não comparecimento', kind: 'text', def: 'uma diária' },
  // Franquia por proteção: vale quando o plano não tem a franquia escrita em Tabela de preços › Proteções
  franquia_bronze: { label: 'Franquia da proteção Bronze', kind: 'money', def: 600000 },
  franquia_prata: { label: 'Franquia da proteção Prata', kind: 'money', def: 400000 },
  franquia_ouro: { label: 'Franquia da proteção Ouro', kind: 'money', def: 200000 },
};
export function contractRules(companyId) {
  return Object.fromEntries(Object.entries(RULES).map(([k, r]) => {
    const v = companySetting(companyId, `contract_rule_${k}`, null);
    return [k, v == null || v === '' ? r.def : r.kind === 'text' ? v : Number(v)];
  }));
}
export function saveContractRules(companyId, actor, b) {
  if (actor?.type !== 'user' || actor.user.role !== 'admin') throw new PermissionError('Apenas administradores');
  for (const [k, r] of Object.entries(RULES)) {
    if (b[k] === undefined) continue;
    let v = b[k];
    if (r.kind === 'text') { v = txt(v, 200); if (!v) throw new ValidationError('VALOR_OBRIGATORIO', `Preencha: ${r.label}`); }
    else {
      v = Math.round(Number(String(v).replace(',', '.')));
      if (!Number.isFinite(v) || v < 0 || v > (r.kind === 'money' ? 100000000 : 1000)) throw new ValidationError('VALOR_INVALIDO', `Valor inválido: ${r.label}`);
    }
    setCompanySetting(companyId, `contract_rule_${k}`, v);
  }
  audit(companyId, { type: 'user', id: actor.user.id }, 'contrato.regras', 'company', companyId, null);
  return contractRules(companyId);
}
const ruleText = (k, v) => (RULES[k].kind === 'money' ? brl(Number(v) || 0) : String(v));

// ---------- modelo ----------
/** Campos que o modelo pode usar. */
export const FIELDS = {
  'contrato.numero': 'Número do contrato', 'contrato.renova': 'Contrato renovado (nº anterior)', 'contrato.data': 'Data de emissão',
  'empresa.razao': 'Razão social da locadora', 'empresa.cnpj': 'CNPJ da locadora', 'empresa.endereco': 'Endereço da locadora', 'empresa.telefone': 'Telefone da locadora', 'empresa.email': 'E-mail da locadora', 'empresa.site': 'Site da locadora', 'empresa.foro': 'Foro (cidade/UF)',
  'cliente.nome': 'Nome / razão social do cliente', 'cliente.documento': 'CPF/CNPJ do cliente', 'cliente.tipo_documento': '"CPF" ou "CNPJ"', 'cliente.endereco': 'Endereço do cliente',
  'cliente.telefone': 'Telefone do cliente', 'cliente.email': 'E-mail do cliente', 'cliente.cnh': 'CNH (número, categoria, validade)', 'cliente.representante': 'Representante legal (PJ)',
  'condutores': 'Lista de condutores adicionais',
  'reserva.codigo': 'Código da reserva', 'veiculo.descricao': 'Veículo (marca, modelo, ano)', 'veiculo.categoria': 'Categoria do veículo',
  'periodo.retirada': 'Data/hora de retirada', 'periodo.devolucao': 'Data/hora de devolução', 'periodo.dias': 'Quantidade de diárias',
  'km.pacote': 'Pacote de km', 'km.franquia': 'Franquia de km', 'km.excedente': 'Valor do km excedente',
  'protecao.nome': 'Proteção contratada', 'protecao.coberturas': 'Coberturas da proteção', 'protecao.franquia': 'Participação do cliente (franquia)', 'protecao.exclusoes': 'Exclusões da proteção',
  ...Object.fromEntries(Object.entries(RULES).map(([k, r]) => [`regras.${k}`, r.label])),
  'valores.tabela': 'Tabela com os valores (itens e total)', 'valores.total': 'Valor total',
  partes: 'Pessoas e papéis do contrato (avalista, fiador, responsável financeiro, condutores…)', // 169
};
/** 169 (src/rent/rac-locavia.js): impedimentos/avisos extras na emissão. fn(companyId, { reservation, customer }) → { blockers: [], avisos: [] }. */
export const precheckHooks = [];
/** 169: dados extras congelados no contrato (ex.: pessoas e papéis). fn(companyId, reservation, customer) → { chave: valor }. */
export const contractDataHooks = [];

export const DEFAULT_TEMPLATE = `# CONTRATO DE LOCAÇÃO DE VEÍCULO Nº {{contrato.numero}}

**LOCADORA:** {{empresa.razao}}, CNPJ {{empresa.cnpj}}, com sede em {{empresa.endereco}}, telefone {{empresa.telefone}}, e-mail {{empresa.email}}, site {{empresa.site}}.

**LOCATÁRIO(A):** {{cliente.nome}}, {{cliente.tipo_documento}} {{cliente.documento}}, com endereço em {{cliente.endereco}}, telefone {{cliente.telefone}}, e-mail {{cliente.email}}.
CNH: {{cliente.cnh}}
{{cliente.representante}}

As partes acima identificadas celebram este contrato de locação de veículo, que se rege pelas cláusulas a seguir.

## 1. Objeto
A LOCADORA aluga ao LOCATÁRIO o veículo {{veiculo.descricao}} (categoria {{veiculo.categoria}}), conforme a reserva {{reserva.codigo}}. O veículo é entregue limpo, abastecido e em perfeito estado de conservação e funcionamento, conforme o termo de vistoria feito na retirada, que faz parte deste contrato. Na devolução é feita nova vistoria.

## 2. Período, atraso e prorrogação
Retirada: {{periodo.retirada}}
Devolução: {{periodo.devolucao}}
Total de diárias: {{periodo.dias}}

Cada diária corresponde a 24 horas, contadas a partir do horário da retirada. Há tolerância de {{regras.tolerancia_horas}} hora(s) na devolução. Passada a tolerância, é cobrado 1/6 (um sexto) do valor da diária por hora de atraso, até 6 horas; acima de 6 horas, é cobrada uma diária completa.

A prorrogação deve ser pedida antes do fim do período e depende de concordância da LOCADORA. Se o veículo não for devolvido no prazo e sem concordância da LOCADORA, ela poderá tomar as medidas para reaver o veículo, inclusive comunicar as autoridades.

## 3. Condutores
Só podem dirigir o veículo o LOCATÁRIO e os condutores adicionais indicados neste contrato, todos com idade mínima de {{regras.idade_minima}} anos e CNH válida, emitida há pelo menos {{regras.cnh_anos}} ano(s).
Condutores adicionais autorizados: {{condutores}}

Se o veículo for dirigido por pessoa não autorizada, o LOCATÁRIO responde integralmente por todos os danos, mesmo que tenha contratado proteção.

## 4. Quilometragem
Pacote: {{km.pacote}}. Franquia: {{km.franquia}}. Quilômetro excedente: {{km.excedente}}.

## 5. Valores e pagamento
{{valores.tabela}}

O pagamento segue a proposta aprovada. Valores apurados na devolução (quilômetros excedentes, combustível, limpeza, horas de atraso, avarias, multas, pedágios e demais despesas deste contrato) serão informados ao LOCATÁRIO com o detalhamento e cobrados em até 5 (cinco) dias. Atraso no pagamento gera multa de 2% e juros de 1% ao mês.

## 6. Caução
Na retirada é feita uma caução de {{regras.caucao}}, por pré-autorização no cartão de crédito do LOCATÁRIO ou por depósito do mesmo valor. A caução é liberada após a devolução e a conferência do veículo, descontados os valores devidos pelo LOCATÁRIO. No cartão, o prazo para o limite voltar depende da administradora.

## 7. Combustível
O veículo é entregue com o tanque cheio e deve ser devolvido com o tanque cheio. Se faltar combustível, será cobrado {{regras.combustivel_litro}} por litro necessário para completar o tanque.

## 8. Limpeza
O veículo deve ser devolvido em condições normais de limpeza. Será cobrada limpeza simples de {{regras.limpeza_simples}} quando houver sujeira acima do uso normal, e limpeza especial de {{regras.limpeza_especial}} em caso de cheiro de cigarro, pelos de animais, manchas nos bancos, areia ou lama em excesso.

## 9. Proteção e responsabilidade por danos
Proteção contratada: {{protecao.nome}}
Coberturas: {{protecao.coberturas}}
Participação do LOCATÁRIO em caso de dano (franquia): {{protecao.franquia}}
Exclusões: {{protecao.exclusoes}}

Sem proteção contratada, o LOCATÁRIO responde pelo valor integral dos danos, roubo, furto, incêndio ou perda total, limitado ao valor de mercado do veículo pela tabela FIPE.

Em qualquer caso, nenhuma proteção cobre: danos causados por condutor não autorizado ou sob efeito de álcool ou drogas; uso em competições, rachas ou vias impróprias; transporte de pessoas ou cargas acima do permitido; descumprimento das regras deste contrato; objetos pessoais deixados no veículo.

## 10. Acidente, roubo ou furto
Em caso de acidente, roubo, furto ou qualquer dano, o LOCATÁRIO deve avisar a LOCADORA imediatamente, registrar boletim de ocorrência em até 24 horas e entregar uma cópia à LOCADORA. Não pode fazer acordos com terceiros nem consertos sem autorização da LOCADORA. Descumprir estas providências pode excluir a proteção contratada.

## 11. Multas, pedágios e despesas
O LOCATÁRIO responde pelas infrações de trânsito, pedágios, estacionamentos, guincho e remoção ao pátio ocorridos durante a locação, mesmo que a notificação chegue depois da devolução. A LOCADORA indicará o condutor responsável ao órgão de trânsito e cobrará o valor da multa acrescido de taxa administrativa de {{regras.taxa_multa}} por infração. Enquanto o veículo estiver apreendido por culpa do LOCATÁRIO, as diárias continuam sendo cobradas.

## 12. Uso do veículo
É proibido: sublocar ou emprestar o veículo; usá-lo para transporte remunerado de passageiros ou cargas (inclusive por aplicativos) sem autorização por escrito da LOCADORA; rebocar outros veículos; participar de competições; transportar pessoas ou peso acima do permitido; transportar substâncias ilegais; fumar no veículo; transportar animais fora de caixa de transporte.

Área de circulação: {{regras.area_circulacao}}. Sair dessa área só com autorização prévia por escrito da LOCADORA.

Perda ou dano da chave ou do documento do veículo: será cobrado {{regras.chave}}.

## 13. Manutenção e panes
O desgaste natural do veículo e as manutenções programadas são da LOCADORA. O LOCATÁRIO deve observar os avisos do painel e, em caso de pane ou luz de alerta, parar o veículo em local seguro e avisar a LOCADORA. Consertos feitos sem autorização não serão reembolsados.

## 14. Rastreamento e dados pessoais
O veículo pode ter rastreador, usado para segurança e recuperação em caso de roubo ou furto. Os dados pessoais do LOCATÁRIO e dos condutores são usados pela LOCADORA para executar este contrato, cumprir obrigações legais (inclusive de trânsito) e proteger o veículo, conforme a Lei Geral de Proteção de Dados (Lei 13.709/2018). O LOCATÁRIO pode pedir acesso ou correção dos seus dados pelos canais de atendimento da LOCADORA.

## 15. Cancelamento
Cancelamento feito com mais de {{regras.cancelamento_horas}} horas de antecedência da retirada: devolução integral do valor pago. Cancelamento com menos antecedência ou não comparecimento na retirada: retenção de {{regras.cancelamento_multa}}.

## 16. Rescisão
O descumprimento de qualquer cláusula permite à LOCADORA encerrar este contrato e retomar o veículo, sem prejuízo da cobrança dos valores devidos.

## 17. Disposições gerais e foro
O aceite deste contrato pelo link enviado pela LOCADORA, com confirmação do CPF/CNPJ, tem o mesmo valor da assinatura em papel (assinatura eletrônica — Lei 14.063/2020). Fica eleito o foro de {{empresa.foro}} para resolver questões deste contrato.

Emitido em {{contrato.data}}.`;

/** Modelo em uso: o último salvo, ou o modelo padrão (versão 0). */
export function getTemplate(companyId) {
  const t = db.prepare('SELECT version, body, note, created_at, created_by FROM contract_templates WHERE company_id = ? ORDER BY version DESC LIMIT 1').get(companyId);
  return t || { version: 0, body: DEFAULT_TEMPLATE, note: 'Modelo padrão do sistema (revise com o jurídico)', created_at: null, created_by: null };
}
export function listTemplateVersions(companyId) {
  return db.prepare(`SELECT t.version, t.note, t.created_at, u.name AS created_by_name FROM contract_templates t LEFT JOIN users u ON u.id = t.created_by
    WHERE t.company_id = ? ORDER BY t.version DESC LIMIT 50`).all(companyId);
}
export function templateVersion(companyId, version) {
  if (Number(version) === 0) return { version: 0, body: DEFAULT_TEMPLATE };
  const t = db.prepare('SELECT version, body, note, created_at FROM contract_templates WHERE company_id = ? AND version = ?').get(companyId, Number(version));
  if (!t) throw new NotFoundError('NAO_ENCONTRADO', 'Versão do modelo não encontrada');
  return t;
}
export function checkTemplate(body) {
  const errors = [];
  const b = String(body || '');
  if (b.trim().length < 50) errors.push('O modelo está curto demais');
  if (b.length > 60000) errors.push('O modelo está grande demais (máx. 60 mil caracteres)');
  const unknown = [...new Set([...b.matchAll(/\{\{\s*([^}]*?)\s*\}\}/g)].map((m) => m[1]).filter((k) => !FIELDS[k]))];
  if (unknown.length) errors.push(`Campos desconhecidos: ${unknown.map((k) => `{{${k}}}`).join(', ')}`);
  if (!/\{\{\s*cliente\.nome\s*\}\}/.test(b)) errors.push('O modelo precisa ter o campo {{cliente.nome}}');
  return errors;
}
export function saveTemplate(companyId, actor, body, note) {
  if (actor?.type !== 'user' || actor.user.role !== 'admin') throw new PermissionError('Apenas administradores podem alterar o modelo de contrato');
  const errors = checkTemplate(body);
  if (errors.length) throw new ValidationError('MODELO_INVALIDO', errors.join('. '));
  const cur = getTemplate(companyId);
  if (cur.body === String(body)) return cur;
  const version = cur.version + 1;
  db.prepare('INSERT INTO contract_templates (company_id, version, body, note, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(companyId, version, String(body), txt(note, 200) || null, actor.user.id, now());
  audit(companyId, { type: 'user', id: actor.user.id }, 'contrato.modelo_salvo', 'contract_template', version, null);
  return getTemplate(companyId);
}

// ---------- texto ----------
function valuesTable(q) {
  const rows = [];
  rows.push([`Locação — ${q.days} diária(s) × ${brl(q.rental.dailyCents)}`, q.rental.season || q.rental.calendar ? q.rental.baseCents : q.rental.cents]);
  if (q.rental.season) rows.push([`Temporada/feriado (${(q.rental.season.hits || []).map((h) => h.name).join(', ') || 'ajuste'}; média ${String(q.rental.season.avgPct).replace('.', ',')}%)`, q.rental.season.cents]); // 110
  if (q.rental.calendar) rows.push([`Acréscimo de calendário (${calendarLabel183(q.rental.calendar)})`, q.rental.calendar.cents]); // 183
  if (q.km?.cents) rows.push([`Pacote de km (${q.km.label})`, q.km.cents]);
  if (q.discount?.cents) rows.push([`Desconto (${q.discount.pct}%)`, -q.discount.cents]);
  if (q.protection?.cents) rows.push([/^prote/i.test(q.protection.name) ? q.protection.name : `Proteção ${q.protection.name}`, q.protection.cents]);
  for (const f of q.fees || []) rows.push([`${f.name}${f.qty > 1 ? ` × ${f.qty}` : ''}${f.perDay ? ' (por dia)' : ''}`, f.cents]);
  return `<table class="ct-values"><tbody>${rows.map(([l, c]) => `<tr><td>${esc(l)}</td><td class="num">${esc(brl(c))}</td></tr>`).join('')}`
    + `<tr class="total"><td>Total</td><td class="num">${esc(brl(q.totalCents))}</td></tr></tbody></table>`;
}
const HTML_FIELDS = new Set(['valores.tabela']);

/** Monta os valores dos campos a partir de dados congelados. */
function fieldValues(data) {
  const { empresa: e, cliente: c, reserva: r, quote: q, contrato: k } = data;
  const addr = [c.street && `${c.street}${c.number ? `, ${c.number}` : ''}`, c.complement, c.district, c.city && `${c.city}${c.state ? `/${c.state}` : ''}`, c.cep && `CEP ${c.cep}`].filter(Boolean).join(' — ');
  const v = q.vehicle || {};
  const pl = data.protecao_plano || {};
  const rules = { ...Object.fromEntries(Object.entries(RULES).map(([key, r]) => [key, r.def])), ...(data.regras || {}) };
  return {
    'contrato.numero': k.numero, 'contrato.renova': k.renova || '', 'contrato.data': fmtDate(k.emitido_em),
    'empresa.razao': e.razao, 'empresa.cnpj': fmtDoc(e.cnpj), 'empresa.endereco': e.endereco, 'empresa.telefone': e.telefone, 'empresa.email': e.email, 'empresa.site': e.site, 'empresa.foro': e.foro,
    'cliente.nome': c.name, 'cliente.documento': fmtDoc(c.doc), 'cliente.tipo_documento': digits(c.doc).length === 14 ? 'CNPJ' : 'CPF',
    'cliente.endereco': addr, 'cliente.telefone': fmtPhone(c.phone), 'cliente.email': c.email,
    'cliente.cnh': c.cnh_number ? `${c.cnh_number}${c.cnh_category ? ` — categoria ${c.cnh_category}` : ''}${c.cnh_expires ? ` — validade ${c.cnh_expires.split('-').reverse().join('/')}` : ''}` : '',
    'cliente.representante': c.type === 'pj' && c.legal_rep_name ? `Representante legal: ${c.legal_rep_name}${c.legal_rep_doc ? `, CPF ${fmtDoc(c.legal_rep_doc)}` : ''}` : '',
    condutores: (data.condutores || []).map((d) => `${d.name}${d.cpf ? ` (CPF ${fmtDoc(d.cpf)})` : ''}${d.cnh_number ? ` — CNH ${d.cnh_number}` : ''}`).join('; ') || 'nenhum',
    partes: (data.partes || []).map((p) => `${p.role_label}: ${p.name}${p.doc ? ` (${digits(p.doc).length === 14 ? 'CNPJ' : 'CPF'} ${fmtDoc(p.doc)})` : ''}`).join('; ') || 'nenhuma', // 169
    'reserva.codigo': r.code,
    'veiculo.descricao': [v.brand, v.model, v.version, v.year].filter(Boolean).join(' '), 'veiculo.categoria': v.category || '',
    'periodo.retirada': fmtDateTime(q.period?.start_at), 'periodo.devolucao': fmtDateTime(q.period?.end_at), 'periodo.dias': String(q.days ?? ''),
    'km.pacote': q.km?.label || '', 'km.franquia': q.km?.franchiseKm == null ? 'livre' : `${q.km.franchiseKm} km`,
    'km.excedente': q.km?.extraKmCents != null ? `${brl(q.km.extraKmCents)} por km` : 'conforme tabela vigente',
    'protecao.nome': q.protection ? `${q.protection.name} — ${brl(q.protection.cents || 0)}` : 'Sem proteção contratada',
    'valores.tabela': valuesTable(q), 'valores.total': brl(q.totalCents),
    'protecao.coberturas': q.protection ? (pl.coverages || 'colisão, roubo, furto, incêndio e perda total do veículo alugado, com a participação do LOCATÁRIO indicada abaixo') : 'nenhuma (sem proteção contratada)',
    'protecao.franquia': q.protection ? (pl.deductible || (rules[`franquia_${q.protection.code}`] != null ? `${brl(Number(rules[`franquia_${q.protection.code}`]))} por ocorrência (ou o valor do conserto, se for menor)` : 'conforme a tabela de proteções da LOCADORA')) : 'valor integral do dano, limitado ao valor de mercado do veículo (FIPE)',
    'protecao.exclusoes': q.protection ? (pl.exclusions || 'as listadas abaixo') : 'não se aplica',
    ...Object.fromEntries(Object.keys(RULES).map((key) => [`regras.${key}`, ruleText(key, rules[key])])),
  };
}

/**
 * Motor comum dos modelos (contrato, Jurídico M14): texto simples com campos {{...}} → HTML seguro.
 * "# " título, "## " subtítulo, **negrito**. Todo valor é escapado, menos os campos de `htmlFields`
 * (HTML montado pelo próprio sistema). Campo desconhecido fica como está; valor vazio vira "—".
 */
export function renderMarkup(body, vals, htmlFields = new Set()) {
  const fill = (escapedLine) => escapedLine.replace(/\{\{\s*([^}]*?)\s*\}\}/g, (m, k) => {
    if (!(k in vals)) return m;
    return htmlFields.has(k) ? vals[k] : esc(vals[k] || '—');
  });
  const inline = (s) => fill(esc(s)).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  const blocks = String(body).replace(/\r/g, '').split(/\n{2,}/);
  return blocks.map((b) => {
    const t = b.trim();
    if (!t) return '';
    const only = t.match(/^\{\{\s*([^}]*?)\s*\}\}$/);
    if (only && htmlFields.has(only[1]) && only[1] in vals) return vals[only[1]];
    if (t.startsWith('# ')) return `<h1>${inline(t.slice(2))}</h1>`;
    if (t.startsWith('## ')) {
      const [h, ...rest] = t.split('\n');
      return `<h2>${inline(h.slice(3))}</h2>${rest.length ? `<p>${rest.map(inline).join('<br>')}</p>` : ''}`;
    }
    const lines = t.split('\n').map(inline).filter((l) => l.trim() !== '' && l !== '—');
    return lines.length ? `<p>${lines.join('<br>')}</p>` : '';
  }).filter(Boolean).join('\n');
}

/** Transforma o modelo (texto simples) em HTML seguro. */
export function renderTemplate(body, data) {
  return renderMarkup(body, fieldValues(data), HTML_FIELDS);
}

// ---------- emissão ----------
const actorInfo = (actor) => ({ type: actor.type, id: actor.type === 'user' ? String(actor.user.id) : null, name: actor.type === 'user' ? actor.user.name : actor.type === 'public' ? 'Cliente (link)' : actor.type });
function logEvent(contract, actor, action, detail = null) {
  const a = actorInfo(actor);
  db.prepare('INSERT INTO contract_events (contract_id, actor_type, actor_id, actor_name, action, detail, at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(contract.id, a.type, a.id, a.name, action, detail ? String(detail).slice(0, 500) : null, now());
  audit(contract.company_id, { type: a.type, id: a.id }, `contrato.${action}`, 'contract', contract.id, { number: contract.number });
}
function humanOnly(actor) {
  if (actor?.type !== 'user') throw new PermissionError('Somente um funcionário pode emitir ou cancelar contratos.');
  requirePerm(actor, 'contratos.emitir', 'Você não tem permissão para emitir contratos.');
}
// ---------- numeração (038) ----------
// Padrão SAL: número-base + sufixo de renovação (3218/1, 3218/2, 3218/3…). Renovação NÃO é aditivo:
// é um contrato novo (novo período/reserva) que herda o número-base do contrato renovado.
// Modo "ct" (padrão antigo, CT-AAAA-00001) continua valendo enquanto o administrador não ligar o modo "base".
migration('038_contratos_numeracao', (d) => {
  const cols = d.prepare('PRAGMA table_info(contracts)').all().map((c) => c.name);
  if (!cols.includes('base_number')) d.exec('ALTER TABLE contracts ADD COLUMN base_number TEXT');
  if (!cols.includes('renewal_seq')) d.exec('ALTER TABLE contracts ADD COLUMN renewal_seq INTEGER');
  if (!cols.includes('renews_contract_id')) d.exec('ALTER TABLE contracts ADD COLUMN renews_contract_id INTEGER');
  d.exec("UPDATE contracts SET base_number = number, renewal_seq = 1 WHERE base_number IS NULL");
  d.exec('CREATE INDEX IF NOT EXISTS idx_contracts_base ON contracts(company_id, base_number)');
});
export function numberingConfig(companyId) {
  const mode = companySetting(companyId, 'contract_numbering', 'ct') === 'base' ? 'base' : 'ct';
  const next = Number(companySetting(companyId, 'contract_next_base', '')) || null;
  return { mode, next_base: next, suggested_next: suggestNextBase(companyId) };
}
function suggestNextBase(companyId) {
  const rows = db.prepare("SELECT base_number FROM contracts WHERE company_id = ? AND base_number GLOB '[0-9]*'").all(companyId);
  const max = rows.reduce((m, r) => Math.max(m, Number(r.base_number) || 0), 0);
  return max ? max + 1 : null;
}
export function saveNumbering(companyId, actor, b = {}) {
  if (actor?.type !== 'user' || actor.user.role !== 'admin') throw new PermissionError('Apenas administradores');
  const mode = b.mode === 'base' ? 'base' : 'ct';
  let next = b.next_base === '' || b.next_base == null ? null : Number(String(b.next_base).replace(/\D/g, ''));
  if (mode === 'base') {
    if (!Number.isInteger(next) || next < 1 || next > 99999999) throw new ValidationError('NUMERO_INVALIDO', 'Informe o próximo número-base de contrato (ex.: 3219)');
    const used = suggestNextBase(companyId);
    if (used && next < used) throw new ValidationError('NUMERO_JA_USADO', `O número ${next} já foi usado. O próximo livre é ${used} ou maior.`);
  }
  setCompanySetting(companyId, 'contract_numbering', mode);
  if (next) setCompanySetting(companyId, 'contract_next_base', String(next));
  audit(companyId, { type: 'user', id: actor.user.id }, 'contrato.numeracao', 'company', companyId, { mode, next_base: next });
  return numberingConfig(companyId);
}
/** Próximo número: { number, base, seq }. Renovação herda a base e soma 1 no sufixo. */
function nextNumber(companyId, renewsId = null) {
  if (renewsId) {
    const prev = db.prepare('SELECT id, base_number, number FROM contracts WHERE id = ? AND company_id = ?').get(Number(renewsId), companyId);
    if (!prev) throw new NotFoundError('NAO_ENCONTRADO', 'Contrato a renovar não encontrado');
    const base = prev.base_number || prev.number;
    const seq = (db.prepare('SELECT MAX(renewal_seq) AS m FROM contracts WHERE company_id = ? AND base_number = ?').get(companyId, base).m || 1) + 1;
    return { number: `${base}/${seq}`, base, seq };
  }
  const cfg = numberingConfig(companyId);
  if (cfg.mode === 'base') {
    let n = Math.max(cfg.next_base || 1, cfg.suggested_next || 1);
    while (db.prepare('SELECT 1 FROM contracts WHERE company_id = ? AND (base_number = ? OR number = ?)').get(companyId, String(n), `${n}/1`)) n += 1;
    setCompanySetting(companyId, 'contract_next_base', String(n + 1));
    return { number: `${n}/1`, base: String(n), seq: 1 };
  }
  const year = new Date().getFullYear();
  const c = db.prepare('SELECT COUNT(*) AS n FROM contracts WHERE company_id = ? AND number LIKE ? AND renewal_seq = 1').get(companyId, `CT-${year}-%`).n + 1;
  const number = `CT-${year}-${String(c).padStart(5, '0')}`;
  return { number, base: number, seq: 1 };
}
/** Contratos que podem ser renovados por esta reserva: do mesmo cliente, aceitos/assinados, último da série. */
export function renewalCandidates(companyId, reservationId) {
  const r = loadReservation(companyId, reservationId);
  if (!r.customer_id) return [];
  return db.prepare(`SELECT k.id, k.number, k.base_number, k.renewal_seq, k.status, k.created_at, rr.code AS reservation_code FROM contracts k
      JOIN reservation_requests rr ON rr.id = k.reservation_id
      WHERE k.company_id = ? AND k.customer_id = ? AND k.status IN ('aceito','assinado') AND k.reservation_id != ?
        AND k.renewal_seq = (SELECT MAX(renewal_seq) FROM contracts x WHERE x.company_id = k.company_id AND x.base_number = k.base_number AND x.status != 'cancelado')
      ORDER BY k.created_at DESC LIMIT 20`).all(companyId, r.customer_id, r.id)
    .map((k) => ({ ...k, status_label: CONTRACT_STATUS[k.status] }));
}
/** Série de renovações de um contrato (3218/1, 3218/2…). */
export function contractSeries(companyId, id) {
  const k = getContractRow(companyId, id);
  return db.prepare('SELECT id, number, renewal_seq, status, created_at, reservation_id FROM contracts WHERE company_id = ? AND base_number = ? ORDER BY renewal_seq, id')
    .all(companyId, k.base_number || k.number).map((x) => ({ ...x, status_label: CONTRACT_STATUS[x.status] }));
}
function loadReservation(companyId, id) {
  const r = db.prepare('SELECT * FROM reservation_requests WHERE id = ? AND company_id = ?').get(Number(id), companyId);
  if (!r) throw new NotFoundError('NAO_ENCONTRADO', 'Pedido de reserva não encontrado');
  return r;
}
function customerOf(companyId, r) {
  const c = r.customer_id ? db.prepare('SELECT * FROM customers WHERE id = ? AND company_id = ?').get(r.customer_id, companyId) : null;
  if (c?.anonymized_at) throw new ValidationError('ANONIMIZADO', 'O cadastro deste cliente foi anonimizado (LGPD)');
  return c;
}

/**
 * Confere se dá para emitir: { blockers: [...] impedem, pending: [...] pedem justificativa }.
 */
export function precheck(companyId, reservationId, { entity_id = null } = {}) {
  const r = loadReservation(companyId, reservationId);
  const blockers = []; const pending = [];
  const issuer = issuerFor(companyId, entity_id || null);
  if (!RESERVATION_OK.has(r.status)) blockers.push('A reserva precisa estar aprovada por um funcionário');
  else if (!r.approved_version || r.approved_version !== r.version || r.approved_hash !== r.quote_hash) blockers.push('A proposta mudou depois da aprovação: aprove de novo antes de emitir o contrato');
  if (db.prepare("SELECT 1 FROM contracts WHERE reservation_id = ? AND status != 'cancelado'").get(r.id)) blockers.push('Já existe um contrato ativo para esta reserva (cancele-o para emitir outro)');
  const e = issuer.empresa;
  if (!e.razao || !e.cnpj) blockers.push('Preencha a razão social e o CNPJ da locadora (Comercial › Contratos › Dados da empresa)');
  const c = customerOf(companyId, r);
  if (!c) blockers.push('Esta reserva não está ligada a um cliente do CRM');
  else {
    const doc = digits(c.doc);
    if (!(c.type === 'pj' ? isCnpj(doc) : isCpf(doc))) blockers.push(`Cadastro do cliente: falta o ${c.type === 'pj' ? 'CNPJ' : 'CPF'} válido`);
    if (!c.street || !c.city) blockers.push('Cadastro do cliente: falta o endereço (rua e cidade)');
    if (c.type === 'pf' && !c.cnh_number) blockers.push('Cadastro do cliente: falta o número da CNH');
    if (c.type === 'pj' && !c.legal_rep_name) blockers.push('Cadastro do cliente: falta o representante legal');
    const approved = db.prepare("SELECT DISTINCT type FROM customer_documents WHERE customer_id = ? AND company_id = ? AND status = 'aprovado'").all(c.id, companyId).map((x) => x.type);
    const missing = (REQUIRED[c.type] || REQUIRED.pf).filter((t) => !approved.includes(t));
    if (missing.length) pending.push(`Documentos ainda não aprovados: ${missing.map((t) => DOC_TYPES[t]).join(', ')}`);
    const q = JSON.parse(r.quote_json);
    const end = q.period?.end_at;
    if (c.type === 'pf' && c.cnh_expires && end && isoToTs(c.cnh_expires) < end) pending.push(`A CNH vence (${c.cnh_expires.split('-').reverse().join('/')}) antes do fim da locação`);
  }
  // 102: restrição interna ativa do cliente — só AVISO (não entra em blockers nem em pending)
  const avisos_cliente = customerAlerts(companyId, { customerId: c?.id || r.customer_id, doc: c?.doc || r.customer_doc });
  for (const fn of precheckHooks) { const x = fn(companyId, { reservation: r, customer: c }) || {}; blockers.push(...(x.blockers || [])); avisos_cliente.push(...(x.avisos || [])); } // 169
  return { reservation: r, customer: c, blockers, pending, issuer_warning: issuer.warning, avisos_cliente };
}

function protectionDetails(companyId, code) {
  if (!code) return null;
  const p = db.prepare('SELECT coverages, deductible, exclusions FROM protection_plans WHERE company_id = ? AND code = ?').get(companyId, code);
  return p ? { coverages: p.coverages || '', deductible: p.deductible || '', exclusions: p.exclusions || '' } : null;
}

/**
 * Emite o contrato (pessoa com contratos.emitir). Pendências exigem justificativa.
 * renews_contract_id: id do contrato renovado; null = contrato novo; omitido (undefined) = usa o
 * contrato indicado no pedido de renovação (reservation_requests.renews_contract_id, M05).
 */
export function issueContract(companyId, actor, reservationId, { override_reason, renews_contract_id, entity_id } = {}) {
  humanOnly(actor);
  const { reservation: r, customer: c, blockers, pending, avisos_cliente } = precheck(companyId, reservationId);
  if (blockers.length) throw new ValidationError('NAO_PODE_EMITIR', blockers.join('. '));
  const reason = txt(override_reason, 500);
  if (pending.length && reason.length < 5) throw Object.assign(new ValidationError('PENDENCIAS', `Pendências: ${pending.join('. ')}. Para emitir mesmo assim, escreva a justificativa.`), { pending });
  let renews = null;
  const renewsId = renews_contract_id === undefined ? (r.renews_contract_id || null) : renews_contract_id;
  if (renewsId) {
    renews = getContractRow(companyId, renewsId);
    if (!renewalCandidates(companyId, r.id).some((x) => x.id === renews.id)) throw new ValidationError('NAO_RENOVAVEL', `Só dá para renovar o último contrato aceito ou assinado do mesmo cliente${renews_contract_id === undefined ? ` (este pedido foi preparado como renovação do contrato ${renews.number}; para emitir como contrato novo, informe que não é renovação)` : ''}`);
  }
  // CNPJ emissor: escolhido (entity_id), herdado da renovação ou, sem escolha, os dados de Ajustes do contrato (como sempre)
  const issuer = issuerFor(companyId, Number(entity_id) || null, renews);
  if (!issuer.empresa.razao || !issuer.empresa.cnpj) throw new ValidationError('NAO_PODE_EMITIR', 'Preencha a razão social e o CNPJ da locadora (Comercial › Contratos › Dados da empresa)');
  const tpl = getTemplate(companyId);
  const t = now();
  const drivers = db.prepare('SELECT name, cpf, cnh_number, cnh_category, cnh_expires FROM customer_drivers WHERE customer_id = ?').all(c.id);
  const id = db.transaction(() => {
    const { number, base, seq } = nextNumber(companyId, renews?.id);
    const data = {
      contrato: { numero: number, emitido_em: t, numero_base: base, renovacao: seq, renova: renews ? renews.number : null },
      empresa: issuer.empresa,
      cliente: { type: c.type, name: c.name, doc: c.doc, phone: c.phone || r.customer_phone, email: c.email || r.customer_email, cnh_number: c.cnh_number, cnh_category: c.cnh_category, cnh_expires: c.cnh_expires,
        legal_rep_name: c.legal_rep_name, legal_rep_doc: c.legal_rep_doc, cep: c.cep, street: c.street, number: c.number, complement: c.complement, district: c.district, city: c.city, state: c.state },
      condutores: drivers,
      regras: contractRules(companyId),
      protecao_plano: protectionDetails(companyId, JSON.parse(r.quote_json).protection?.code),
      reserva: { id: r.id, code: r.code, version: r.version },
      quote: JSON.parse(r.quote_json),
    };
    for (const fn of contractDataHooks) Object.assign(data, fn(companyId, r, c) || {}); // 169: pessoas e papéis
    let html = renderTemplate(tpl.body, data);
    // 169: pessoas e papéis cadastradas e modelo sem o campo {{partes}} → lista os dados (sem cláusula nova) no fim do texto
    if (data.partes?.length && !String(tpl.body).includes('{{partes}}')) html += `<h3>Pessoas e papéis neste contrato</h3><ul>${data.partes.map((p) => `<li>${esc(p.role_label)}: ${esc(p.name)}${p.doc ? ` (${digits(p.doc).length === 14 ? 'CNPJ' : 'CPF'} ${esc(fmtDoc(p.doc))})` : ''}</li>`).join('')}</ul>`;
    const cid = Number(db.prepare(`INSERT INTO contracts (company_id, number, reservation_id, reservation_version, reservation_hash, customer_id, template_version, status, data_json, html, sha256,
        total_cents, pending_json, override_reason, created_by, created_at, updated_at, base_number, renewal_seq, renews_contract_id, entity_id) VALUES (?, ?, ?, ?, ?, ?, ?, 'emitido', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(companyId, number, r.id, r.version, r.quote_hash, c.id, tpl.version, JSON.stringify(data), html, sha(html), r.total_cents,
        pending.length ? JSON.stringify(pending) : null, pending.length ? reason : null, actor.user.id, t, t, base, seq, renews?.id || null, issuer.entity_id).lastInsertRowid);
    const notes = [renews ? `Renovação do contrato ${renews.number}` : null, `Emissor: ${issuer.empresa.razao} (CNPJ ${fmtDoc(issuer.empresa.cnpj)})`, issuer.warning,
      pending.length ? `Emitido com pendências: ${pending.join('; ')} — justificativa: ${reason}` : null,
      avisos_cliente.length ? `Emitido ciente: ${alertsText(avisos_cliente)}` : null].filter(Boolean).join(' · ');
    logEvent(getContractRow(companyId, cid), actor, 'emitido', notes || null);
    return cid;
  })();
  publicar(companyId, 'contrato.emitido', () => {
    const k = getContractRow(companyId, id);
    return {
      dados: { contrato_id: k.id, numero: k.number, reserva_id: r.id, codigo_reserva: r.code, total_centavos: k.total_cents, renovacao_de: renews ? renews.number : null, emitido_em: isoS(k.created_at) },
      contato: contatoDe(c.name, c.phone || r.customer_phone),
    };
  });
  return { ...contractDetail(companyId, id), issuer_warning: issuer.warning, avisos_cliente };
}

function getContractRow(companyId, id) {
  const k = db.prepare('SELECT * FROM contracts WHERE id = ? AND company_id = ?').get(Number(id), companyId);
  if (!k) throw new NotFoundError('NAO_ENCONTRADO', 'Contrato não encontrado');
  return k;
}
/** O contrato ainda corresponde à reserva (mesma versão)? */
function isOutdated(k) {
  const r = db.prepare('SELECT quote_hash, status FROM reservation_requests WHERE id = ?').get(k.reservation_id);
  return !r || r.quote_hash !== k.reservation_hash || ['cancelada', 'rejeitada'].includes(r.status);
}
const pub = (k) => {
  const { html, data_json, link_hash, accepted_evidence, pending_json, ...rest } = k;
  let emp = {}; try { emp = JSON.parse(data_json || '{}').empresa || {}; } catch { emp = {}; }
  return { ...rest, status_label: CONTRACT_STATUS[k.status], pending: pending_json ? JSON.parse(pending_json) : [], intact: sha(html) === k.sha256,
    emissor_razao: emp.razao || null, emissor_cnpj: emp.cnpj || null, // dados da LOCADORA congelados no texto (vale também para contratos antigos)
    outdated: k.status !== 'cancelado' && isOutdated(k), link_active: !!link_hash && k.link_expires_at > now() && k.status === 'emitido' };
};
export function contractDetail(companyId, id) {
  const k = getContractRow(companyId, id);
  const events = db.prepare('SELECT actor_type, actor_name, action, detail, at FROM contract_events WHERE contract_id = ? ORDER BY at, id').all(k.id);
  const users = (uid) => (uid ? db.prepare('SELECT name FROM users WHERE id = ?').get(uid)?.name : null);
  return { ...pub(k), events, created_by_name: users(k.created_by), signed_by_name: users(k.signed_by), cancelled_by_name: users(k.cancelled_by) };
}
// 215 (P-212c): a tela recebe até 300 contratos. `listContractsInfo` devolve também `contar()` (quantos o filtro tem no
// banco) para a rota montar o "Mostrando X de Y" depois do filtro de unidade.
export const CONTRATOS_MAX = 300;
export const listContracts = (companyId, f = {}) => listContractsInfo(companyId, f).list;
// 219 (P-215b): `scope` = unidades de quem é restrito (null = tudo); o filtro de unidade entra na consulta, antes do corte.
// 219 (P-215c): a procura pelo nome do cliente não diferencia acento nem maiúsculas; número e código como antes.
export function listContractsInfo(companyId, { reservation_id = null, status = '', q = '', scope = null } = {}) {
  const like = `%${txt(q, 80)}%`;
  const de = `FROM contracts k JOIN reservation_requests r ON r.id = k.reservation_id
    WHERE k.company_id = ? AND (? IS NULL OR k.reservation_id = ?) AND (? = '' OR k.status = ?) AND (? = '%%' OR k.number LIKE ? OR r.customer_name LIKE ? OR r.code LIKE ? OR instr(crm_norm(r.customer_name), ?) > 0)${contractScopeSql(scope, 'k', 'r')}`;
  const args = [companyId, reservation_id, reservation_id, status, status, like, like, like, like, semAcento(txt(q, 80))];
  const list = db.prepare(`SELECT k.*, r.code AS reservation_code, r.customer_name ${de}
    ORDER BY k.created_at DESC LIMIT ${CONTRATOS_MAX}`).all(...args)
    .map((k) => ({ ...pub(k), reservation_code: k.reservation_code, customer_name: k.customer_name }));
  return { list, brutas: list.length, limite: CONTRATOS_MAX, contar: () => db.prepare(`SELECT COUNT(*) ${de}`).pluck().get(...args) };
}

/** Cria (ou renova) o link de aceite. O token só existe na resposta; o banco guarda o hash. */
export function createAcceptLink(companyId, actor, id) {
  humanOnly(actor);
  const k = getContractRow(companyId, id);
  if (k.status !== 'emitido') throw new ValidationError('STATUS_INVALIDO', `Contrato ${CONTRACT_STATUS[k.status].toLowerCase()}: não precisa de link de aceite`);
  if (isOutdated(k)) throw new ValidationError('DESATUALIZADO', 'A reserva mudou depois da emissão. Cancele este contrato e emita outro.');
  const token = crypto.randomBytes(32).toString('base64url');
  db.prepare('UPDATE contracts SET link_hash = ?, link_expires_at = ?, link_tries = 0, updated_at = ? WHERE id = ?').run(sha(token), now() + LINK_DAYS * 86400, now(), k.id);
  logEvent(k, actor, 'link_gerado', `Válido por ${LINK_DAYS} dias`);
  return { token, expires_at: now() + LINK_DAYS * 86400 };
}

/** Mensagem de WhatsApp com o link. */
export function linkMessage(k, url) {
  return `Olá! Segue o seu contrato de locação *${k.number}* para leitura e aceite:\n\n${url}\n\nPara aceitar, confirme o seu CPF/CNPJ na página. O link vale por ${LINK_DAYS} dias.`;
}

function byToken(token) {
  if (!/^[A-Za-z0-9_-]{30,60}$/.test(String(token || ''))) return null;
  return db.prepare('SELECT * FROM contracts WHERE link_hash = ?').get(sha(token)) || null;
}
/** Situação do link público (sem dados além do necessário). */
export function publicView(token) {
  const k = byToken(token);
  if (!k) return { state: 'invalido' };
  // 179 (P-176a): a marca do documento (SAL oficial, logo próprio da empresa de outra marca, ou nenhuma) vai junto em
  // todos os estados — a página pública não tem a empresa do documento para calcular de novo
  const marca = { marca_sal: marcaSalDe(k), marca_html: marcaHtmlDe(k) };
  const base = { number: k.number, html: k.html, sha256: k.sha256, company: JSON.parse(k.data_json).empresa?.razao || '', ...marca };
  if (k.link_expires_at < now()) return { state: 'expirado', number: k.number, ...marca };
  // depois do aceite o mesmo link só mostra o contrato aceito (até vencer)
  if (k.status === 'aceito') return { ...base, state: 'aceito', accepted_at: k.accepted_at };
  if (k.status !== 'emitido') return { state: 'indisponivel', number: k.number, ...marca };
  if (isOutdated(k)) return { state: 'indisponivel', number: k.number, ...marca };
  if (k.link_tries >= MAX_ACCEPT_TRIES) return { state: 'bloqueado', number: k.number, ...marca };
  const doc = digits(JSON.parse(k.data_json).cliente?.doc);
  return { ...base, state: 'pendente', doc_kind: doc.length === 14 ? 'CNPJ' : 'CPF', expires_at: k.link_expires_at };
}

/** 109: evento contrato.aceito (aceite no link ou assinatura em papel); sem dado pessoal nos dados. */
function publicarAceite(companyId, contractId, forma) {
  publicar(companyId, 'contrato.aceito', () => {
    const k = db.prepare('SELECT * FROM contracts WHERE id = ? AND company_id = ?').get(contractId, companyId);
    if (!k) return null;
    const r = k.reservation_id ? db.prepare('SELECT code, customer_name, customer_phone FROM reservation_requests WHERE id = ?').get(k.reservation_id) : null;
    const c = k.customer_id ? db.prepare('SELECT name, phone FROM customers WHERE id = ? AND company_id = ?').get(k.customer_id, companyId) : null;
    return {
      dados: { contrato_id: k.id, numero: k.number, reserva_id: k.reservation_id || null, codigo_reserva: r?.code || null, total_centavos: k.total_cents, forma,
        aceito_em: isoS(forma === 'link' ? k.accepted_at : k.signed_at) },
      contato: contatoDe(c?.name || r?.customer_name, c?.phone || r?.customer_phone),
    };
  });
}

/** Aceite pelo cliente (link público). */
export function acceptByToken(token, { doc, agree, ip, ua }) {
  const k = byToken(token);
  const view = publicView(token);
  if (!k || view.state !== 'pendente') throw new ValidationError('LINK_INDISPONIVEL', view.state === 'aceito' ? 'Este contrato já foi aceito' : 'Este link não está mais disponível. Fale com a locadora.');
  if (agree !== true) throw new ValidationError('ACEITE_OBRIGATORIO', 'Marque que leu e aceita o contrato');
  const expected = digits(JSON.parse(k.data_json).cliente?.doc);
  if (!expected || digits(doc) !== expected) {
    db.prepare('UPDATE contracts SET link_tries = link_tries + 1 WHERE id = ?').run(k.id);
    const left = MAX_ACCEPT_TRIES - (k.link_tries + 1);
    logEvent(k, { type: 'public' }, 'aceite_documento_errado', `Tentativa com documento diferente (restam ${Math.max(0, left)})`);
    throw new ValidationError('DOC_NAO_CONFERE', left > 0 ? `O documento não confere com o contrato. Restam ${left} tentativa(s).` : 'Link bloqueado por tentativas erradas. Fale com a locadora.');
  }
  const t = now();
  const cleanIp = txt(ip, 64); const cleanUa = txt(ua, 300);
  const evidence = sha(JSON.stringify({ contract: k.number, sha256: k.sha256, at: t, ip: cleanIp, ua: cleanUa, doc: maskDoc(expected) }));
  const aceitou = db.prepare(`UPDATE contracts SET status = 'aceito', accepted_at = ?, accepted_ip = ?, accepted_ua = ?, accepted_doc = ?, accepted_evidence = ?, updated_at = ? WHERE id = ? AND status = 'emitido'`)
    .run(t, cleanIp, cleanUa, maskDoc(expected), evidence, t, k.id).changes;
  logEvent(k, { type: 'public' }, 'aceito', `IP ${cleanIp}`);
  if (aceitou) publicarAceite(k.company_id, k.id, 'link'); // 109: webhooks de saída (nunca atrasa nem quebra)
  return { ok: true, number: k.number, accepted_at: t, chat_id: db.prepare('SELECT chat_id FROM reservation_requests WHERE id = ?').get(k.reservation_id)?.chat_id || null, company_id: k.company_id };
}

/** Registra que o contrato foi assinado em papel (o arquivo vai para os documentos do cliente). */
export function markSigned(companyId, actor, id, documentId) {
  humanOnly(actor);
  const k = getContractRow(companyId, id);
  if (k.status !== 'emitido') throw new ValidationError('STATUS_INVALIDO', `Contrato ${CONTRACT_STATUS[k.status].toLowerCase()}`);
  if (isOutdated(k)) throw new ValidationError('DESATUALIZADO', 'A reserva mudou depois da emissão. Cancele este contrato e emita outro.');
  const d = db.prepare('SELECT id FROM customer_documents WHERE id = ? AND company_id = ? AND customer_id = ?').get(Number(documentId), companyId, k.customer_id);
  if (!d) throw new ValidationError('ARQUIVO_OBRIGATORIO', 'Anexe a foto ou o PDF do contrato assinado');
  db.prepare("UPDATE contracts SET status = 'assinado', signed_document_id = ?, signed_at = ?, signed_by = ?, link_hash = NULL, updated_at = ? WHERE id = ?").run(d.id, now(), actor.user.id, now(), k.id);
  logEvent(k, actor, 'assinado_papel', `Documento #${d.id}`);
  publicarAceite(companyId, k.id, 'papel'); // 109: webhooks de saída (nunca atrasa nem quebra)
  return contractDetail(companyId, k.id);
}

export function cancelContract(companyId, actor, id, reason) {
  humanOnly(actor);
  const k = getContractRow(companyId, id);
  if (k.status === 'cancelado') throw new ValidationError('STATUS_INVALIDO', 'Contrato já cancelado');
  const why = txt(reason, 500);
  if (why.length < 5) throw new ValidationError('MOTIVO_OBRIGATORIO', 'Escreva o motivo do cancelamento');
  db.prepare("UPDATE contracts SET status = 'cancelado', cancel_reason = ?, cancelled_by = ?, cancelled_at = ?, link_hash = NULL, updated_at = ? WHERE id = ?").run(why, actor.user.id, now(), now(), k.id);
  logEvent(k, actor, 'cancelado', why);
  return contractDetail(companyId, k.id);
}

// ---------- página do contrato (impressão / link do cliente) ----------
export const PAGE_CSS = `
  :root { color-scheme: light; }
  body { font-family: Georgia, 'Times New Roman', serif; color: #111; background: #f3f3f3; margin: 0; }
  .ct-page { max-width: 800px; margin: 24px auto; background: #fff; padding: 48px 56px; box-shadow: 0 1px 4px rgba(0,0,0,.12); line-height: 1.55; font-size: 15px; }
  .ct-page h1 { font-size: 19px; text-align: center; margin: 0 0 24px; }
  .ct-page h2 { font-size: 16px; margin: 22px 0 6px; }
  .ct-values { border-collapse: collapse; width: 100%; margin: 8px 0; }
  .ct-values td { border-bottom: 1px solid #ddd; padding: 5px 4px; }
  .ct-values .num { text-align: right; white-space: nowrap; }
  .ct-values .total td { font-weight: bold; border-top: 2px solid #111; }
  .ct-evidence { margin-top: 32px; padding: 12px 14px; border: 1px solid #999; font-family: system-ui, sans-serif; font-size: 12.5px; background: #fafafa; }
  .ct-sign { margin-top: 56px; display: flex; gap: 48px; }
  .ct-sign div { flex: 1; border-top: 1px solid #111; padding-top: 4px; text-align: center; font-size: 13px; }
  .ct-foot { margin-top: 28px; font: 11px system-ui, sans-serif; color: #555; word-break: break-all; }
  .ct-bar { max-width: 800px; margin: 16px auto 0; font-family: system-ui, sans-serif; display: flex; gap: 8px; align-items: center; padding: 0 16px; }
  .ct-bar button { font: inherit; min-height: 40px; padding: 8px 14px; border-radius: 8px; border: 1px solid #888; background: #fff; cursor: pointer; }
  .ct-warn { color: #a40000; font-weight: bold; }
  /* 163: marca SAL (logo oficial + fio vermelho #B62025) acima do texto; o texto do contrato (com SHA-256) não muda */
  ${MARCA_CSS}
  @media (max-width: 700px) { .ct-page { margin: 0; padding: 22px 16px; box-shadow: none; font-size: 15px; } .ct-sign { flex-direction: column; gap: 40px; } }
  /* 148: no celular, textos sem espaço (código da prova, navegador, hash) e tabelas largas não estouram a tela; a impressão (A4) não muda */
  @media screen and (max-width: 700px) { .ct-page { overflow-wrap: anywhere; } .ct-evidence { word-break: break-word; overflow-wrap: anywhere; } .ct-page table { display: block; max-width: 100%; overflow-x: auto; } .ct-page img { max-width: 100%; height: auto; } .ct-bar { flex-wrap: wrap; } }
  @media print { body { background: #fff; } .ct-bar, .no-print { display: none !important; } .ct-page { box-shadow: none; margin: 0; padding: 0; max-width: none; } }`;

export function evidenceHtml(k) {
  // a prova continua aparecendo mesmo se o contrato for cancelado depois
  if (k.accepted_at) {
    return `<div class="ct-evidence"><b>Aceite eletrônico</b><br>Aceito pelo titular do documento ${esc(k.accepted_doc)} em ${esc(fmtDateTime(k.accepted_at))} (horário de Cuiabá),
      pelo link pessoal enviado pela locadora.<br>IP: ${esc(k.accepted_ip)} · Navegador: ${esc(k.accepted_ua)}<br>Código da prova: ${esc(k.accepted_evidence)}</div>`;
  }
  if (k.signed_at) return `<div class="ct-evidence"><b>Assinado em papel</b> — registrado em ${esc(fmtDateTime(k.signed_at))}. A via assinada está nos documentos do cliente.</div>`;
  return '';
}
/**
 * 163: o documento leva o logo SAL? Empresa da SAL e locadora (empresa do grupo gravada no documento) que não é
 * outra marca. `marca_sal` (já calculado, ex.: página pública) tem prioridade.
 */
export function marcaSalDe(k) {
  if (k && typeof k.marca_sal === 'boolean') return k.marca_sal;
  let emp = {};
  try { emp = JSON.parse(k?.data_json || '{}').empresa || {}; } catch { /* sem dados: segue com a empresa */ }
  return ehMarcaSal(k?.company_id, emp.razao, emp.fantasia, emp.nome);
}
/** 176: bloco do logo do contrato/aditivo — o oficial SAL, ou o logo próprio da empresa de outra marca (fora do texto com SHA-256). */
export function marcaHtmlDe(k) {
  if (typeof k?.marca_html === 'string') return k.marca_html; // 179 (P-176a): já calculado com o documento inteiro (página pública)
  if (marcaSalDe(k)) return marcaHtml({ faixa: true });
  if (k?.company_id == null) return '';
  let emp = {};
  try { emp = JSON.parse(k?.data_json || '{}').empresa || {}; } catch { /* sem dados */ }
  return marcaOuLogo(k.company_id, [emp.razao, emp.fantasia, emp.nome].some(Boolean) ? [emp.razao, emp.fantasia, emp.nome] : [k.company], { faixa: true });
}
/** Página completa do contrato. `extra` = HTML adicional (ex.: formulário de aceite). */
export function contractPage(k, { title, banner = '', extra = '', signatures = true } = {}) {
  const intact = sha(k.html) === k.sha256;
  const marca = marcaHtmlDe(k); // 176
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>${esc(title || `Contrato ${k.number}`)}</title><style>${PAGE_CSS}</style></head><body>
${banner}
<main class="ct-page">${marca}${k.html}
${signatures && !k.accepted_at ? '<div class="ct-sign"><div>LOCADORA</div><div>LOCATÁRIO(A)</div></div>' : ''}
${evidenceHtml(k)}
<p class="ct-foot">Contrato ${esc(k.number)} · Código de verificação do texto (SHA-256): ${esc(k.sha256)}${intact ? '' : ' · <span class="ct-warn">ATENÇÃO: o texto não confere com o código</span>'}</p>
${extra}</main></body></html>`;
}
export const contractRowForPage = (companyId, id) => getContractRow(companyId, id);
export { esc as escHtml };

// LGPD: contratos ainda não aceitos/assinados são apagados na anonimização.
// Contratos aceitos ou assinados ficam guardados (execução de contrato e defesa
// em processo — LGPD art. 7º, V e VI, e art. 16), com o motivo registrado.
anonymizeHooks.push((companyId, customerId) => {
  const rows = db.prepare("SELECT id FROM contracts WHERE company_id = ? AND customer_id = ? AND status IN ('emitido','cancelado')").all(companyId, customerId);
  for (const r of rows) {
    db.prepare("UPDATE contracts SET status = 'cancelado', html = '', sha256 = ?, data_json = '{}', link_hash = NULL, cancel_reason = COALESCE(cancel_reason, 'Anonimização (LGPD)'), updated_at = ? WHERE id = ?")
      .run(sha(''), now(), r.id);
  }
});
