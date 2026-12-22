// ---------------------------------------------------------------------------
// SAL DOCS — busca única e vencimentos de documentos de TODOS os módulos (só leitura, sem copiar nada).
// Cada fonte é consultada no lugar onde o documento já mora, com a PERMISSÃO DO PRÓPRIO MÓDULO:
//   repositório (SAL DOCS, etiqueta de confidencialidade) · Empresas (empresas.gerenciar) · RH (rh.gerenciar) ·
//   Licitações/certidões (licitacoes.ver) · Sinistros e apólices (sinistros.ver) · Jurídico (juridico.ver) ·
//   Clientes/LION DOCS (docs.ver) · Patrimônio (patrimonio.ver) · Manutenção/OS (manutencao.ver) ·
//   Compras (compras.gerenciar) · Licenciamento (licenciamento.ver/gerenciar, só na matriz) · Qualidade, certificados
//   de treinamento externos e internos (qualidade.ver/gerenciar) — as duas últimas desde a 106.
// Quem não tem a permissão de um módulo simplesmente não recebe resultados dele (nem a contagem). Funcionário
// restrito às suas unidades não recebe as fontes ligadas a carros (OS e sinistros): consulta pelo próprio módulo,
// que aplica o escopo. O resultado traz só metadados (tipo, dono, número, validade) e onde abrir; o arquivo
// continua sendo aberto pelo módulo de origem, que registra o download na auditoria dele.
// Documentação: docs/SAL-DOCS.md
// ---------------------------------------------------------------------------
import { db } from '../db.js';
import { audit } from '../core/tenancy.js';
import { PermissionError, can } from '../core/permissions.js';
import { unitScope } from '../core/escopo.js';
import { DOC_TYPES as ENTITY_DOC } from '../empresas.js';
import { DOC_TYPES as HR_DOC } from '../rh.js';
import { CERT_KINDS } from '../licitacoes/store.js';
import { FILE_KINDS as LEGAL_FILE } from '../juridico.js';
import { DOC_TYPES as CUSTOMER_DOC } from '../crm/documents.js';
import { FILE_KINDS as PAT_FILE } from '../patrimonio.js';
import { FILE_KINDS as CLAIM_FILE } from '../frota/sinistros.js';
import { FILE_KINDS as WO_FILE } from '../frota/ordens.js';
import { listDocuments, today, addDays, CATEGORIES } from './store.js';
import { carteiraDe, sqlCarteira } from '../crm/carteira-197.js'; // 197: restrição por carteira (leitura)

const LIMIT = 30;                 // por fonte
const has = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
const pad = (p, n) => `${p}-${String(n).padStart(5, '0')}`;
const likeOf = (s) => `%${String(s).replace(/[%_]/g, '')}%`;
/** Códigos cujo rótulo contém o termo (para achar "alvará" pelo nome do tipo). */
const codesFor = (map, q) => { const s = q.toLowerCase(); return Object.entries(map || {}).filter(([k, v]) => k.includes(s) || String(v).toLowerCase().includes(s)).map(([k]) => k); };
const inList = (col, codes) => (codes.length ? ` OR ${col} IN (${codes.map(() => '?').join(',')})` : '');
function expiry(iso, day, days = 30) {
  if (!iso) return 'sem_validade';
  if (iso < day) return 'vencido';
  if (iso <= addDays(day, days)) return 'vencendo';
  return 'ok';
}

/**
 * Fontes externas ao repositório. Cada uma: perm (permissão do módulo), table, search(q) → {sql, args} e,
 * se tiver validade, expiring(cid, limitDate) → {sql, args}. `open` diz onde abrir (botão do menu e caminho).
 */
const SOURCES = [
  {
    key: 'empresas', label: 'Empresas do grupo', perm: 'empresas.gerenciar', table: 'entity_documents', open: { btn: null, path: 'Ajustes › Empresas do grupo' },
    select: `SELECT d.id, d.type, d.number, d.expires_at, (d.file IS NOT NULL) AS has_file, e.razao AS owner FROM entity_documents d JOIN legal_entities e ON e.id = d.entity_id
      WHERE e.company_id = ? AND d.archived_at IS NULL`,
    text: (q) => { const c = codesFor(ENTITY_DOC, q); return { where: `(d.number LIKE ? OR d.note LIKE ? OR d.file_name LIKE ? OR e.razao LIKE ?${inList('d.type', c)})`, args: [likeOf(q), likeOf(q), likeOf(q), likeOf(q), ...c] }; },
    expCol: 'd.expires_at', extraExp: ' AND e.active = 1',
    shape: (r) => ({ title: ENTITY_DOC[r.type] || r.type, owner: r.owner, number: r.number, expires_at: r.expires_at, has_file: !!r.has_file }),
  },
  {
    key: 'rh', label: 'RH (documentos dos colaboradores)', perm: 'rh.gerenciar', table: 'hr_documents', open: { btn: '#btnRh', path: 'RH › colaborador › Documentos' },
    select: `SELECT d.id, d.type, d.number, d.expires_at, (d.file IS NOT NULL) AS has_file, x.name AS owner FROM hr_documents d JOIN hr_employees x ON x.id = d.employee_id
      WHERE d.company_id = ? AND d.archived_at IS NULL`,
    text: (q) => { const c = codesFor(HR_DOC, q); return { where: `(d.number LIKE ? OR d.note LIKE ? OR d.file_name LIKE ? OR x.name LIKE ?${inList('d.type', c)})`, args: [likeOf(q), likeOf(q), likeOf(q), likeOf(q), ...c] }; },
    expCol: 'd.expires_at', extraExp: '',
    shape: (r) => ({ title: HR_DOC[r.type] || r.type, owner: r.owner, number: r.number, expires_at: r.expires_at, has_file: !!r.has_file }),
  },
  {
    key: 'licitacoes', label: 'Licitações (certidões da empresa)', perm: 'licitacoes.ver', table: 'gov_certificates', open: { btn: '#btnLic', path: 'Licitações › Certidões' },
    select: `SELECT c.id, c.kind, c.name, c.number, c.issuer, c.valid_until AS expires_at, (c.file IS NOT NULL) AS has_file FROM gov_certificates c WHERE c.company_id = ?`,
    text: (q) => { const c = codesFor(CERT_KINDS, q); return { where: `(c.name LIKE ? OR c.number LIKE ? OR c.issuer LIKE ? OR c.notes LIKE ?${inList('c.kind', c)})`, args: [likeOf(q), likeOf(q), likeOf(q), likeOf(q), ...c] }; },
    expCol: 'c.valid_until', extraExp: '',
    shape: (r) => ({ title: r.name || CERT_KINDS[r.kind] || r.kind, owner: r.issuer, number: r.number, expires_at: r.expires_at, has_file: !!r.has_file }),
  },
  {
    key: 'apolices', label: 'Seguros (apólices da frota)', perm: 'sinistros.ver', table: 'fleet_insurance_policies', fleet: true, open: { btn: '#btnFrota', path: 'Frota › Sinistros e seguros › Apólices' },
    select: `SELECT p.id, p.policy_number AS number, p.insurer_name AS owner, p.end_date AS expires_at, p.scope FROM fleet_insurance_policies p WHERE p.company_id = ? AND p.status = 'ativa'`,
    text: (q) => ({ where: '(p.policy_number LIKE ? OR p.insurer_name LIKE ? OR p.broker_name LIKE ? OR p.coverages LIKE ?)', args: [likeOf(q), likeOf(q), likeOf(q), likeOf(q)] }),
    expCol: 'p.end_date', extraExp: '',
    shape: (r) => ({ title: `Apólice ${r.scope === 'frota' ? 'da frota' : 'de veículo'}`, owner: r.owner, number: r.number, expires_at: r.expires_at, has_file: null }),
  },
  {
    key: 'sinistros', label: 'Sinistros e apólices (anexos)', perm: 'sinistros.ver', table: 'fleet_insurance_files', fleet: true, open: { btn: '#btnFrota', path: 'Frota › Sinistros e seguros' },
    select: `SELECT f.id, f.kind, f.name AS file_name, f.owner AS owner_kind, f.owner_id, c.number AS claim_number, c.plate, p.policy_number FROM fleet_insurance_files f
      LEFT JOIN fleet_claims c ON f.owner = 'sinistro' AND c.id = f.owner_id LEFT JOIN fleet_insurance_policies p ON f.owner = 'apolice' AND p.id = f.owner_id WHERE f.company_id = ?`,
    text: (q) => { const c = codesFor(CLAIM_FILE, q); return { where: `(f.name LIKE ? OR c.plate LIKE ? OR p.policy_number LIKE ?${inList('f.kind', c)})`, args: [likeOf(q), likeOf(q), likeOf(q), ...c] }; },
    shape: (r) => ({ title: `${CLAIM_FILE[r.kind] || r.kind} · ${r.file_name}`, owner: r.owner_kind === 'sinistro' ? `${pad('SIN', r.claim_number)} · ${r.plate || ''}` : `Apólice ${r.policy_number || ''}`, number: null, expires_at: null, has_file: true }),
  },
  {
    key: 'juridico', label: 'Jurídico (documentos dos processos)', perm: 'juridico.ver', table: 'legal_files', open: { btn: '#btnJur', path: 'Jurídico › processo › Documentos' },
    select: `SELECT f.id, f.kind, f.title, f.file_name, c.number AS case_number, c.subject FROM legal_files f JOIN legal_cases c ON c.id = f.case_id WHERE f.company_id = ? AND f.archived_at IS NULL`,
    text: (q) => { const c = codesFor(LEGAL_FILE, q); return { where: `(f.title LIKE ? OR f.file_name LIKE ? OR c.subject LIKE ? OR c.cnj_number LIKE ?${inList('f.kind', c)})`, args: [likeOf(q), likeOf(q), likeOf(q), likeOf(q), ...c] }; },
    shape: (r) => ({ title: r.title || `${LEGAL_FILE[r.kind] || r.kind} · ${r.file_name || ''}`, owner: `${pad('JUR', r.case_number)} · ${r.subject || ''}`, number: null, expires_at: null, has_file: true }),
  },
  {
    key: 'clientes', label: 'Clientes (LION DOCS)', perm: 'docs.ver', table: 'customer_documents', open: { btn: '#btnCrm', path: 'CRM › cliente › Documentos' },
    select: `SELECT d.id, d.type, d.status, d.expires_at, d.original_name, (d.file IS NOT NULL) AS has_file, c.name AS owner FROM customer_documents d JOIN customers c ON c.id = d.customer_id
      WHERE d.company_id = ? AND d.file IS NOT NULL AND c.anonymized_at IS NULL`,
    text: (q) => { const c = codesFor(CUSTOMER_DOC, q); return { where: `(c.name LIKE ? OR d.original_name LIKE ?${inList('d.type', c)})`, args: [likeOf(q), likeOf(q), ...c] }; },
    shape: (r) => ({ title: CUSTOMER_DOC[r.type] || r.type, owner: r.owner, number: null, expires_at: r.expires_at, has_file: !!r.has_file, status: r.status }),
  },
  {
    key: 'patrimonio', label: 'Patrimônio (anexos dos bens)', perm: 'patrimonio.ver', table: 'pat_files', open: { btn: '#btnPat', path: 'Patrimônio › bem › Anexos' },
    select: `SELECT f.id, f.kind, f.file_name, a.number AS asset_number, a.description FROM pat_files f JOIN pat_assets a ON a.id = f.asset_id WHERE f.company_id = ? AND f.archived_at IS NULL`,
    text: (q) => { const c = codesFor(PAT_FILE, q); return { where: `(f.file_name LIKE ? OR a.description LIKE ?${inList('f.kind', c)})`, args: [likeOf(q), likeOf(q), ...c] }; },
    shape: (r) => ({ title: `${PAT_FILE[r.kind] || r.kind} · ${r.file_name || ''}`, owner: `${pad('PAT', r.asset_number)} · ${r.description || ''}`, number: null, expires_at: null, has_file: true }),
  },
  {
    key: 'manutencao', label: 'Manutenção (anexos das OS)', perm: 'manutencao.ver', table: 'fleet_work_order_files', fleet: true, open: { btn: '#btnFrota', path: 'Frota › Ordens de serviço' },
    select: `SELECT f.id, f.kind, f.name AS file_name, w.number AS wo_number, w.plate FROM fleet_work_order_files f JOIN fleet_work_orders w ON w.id = f.work_order_id WHERE w.company_id = ?`,
    text: (q) => { const c = codesFor(WO_FILE, q); return { where: `(f.name LIKE ? OR w.plate LIKE ?${inList('f.kind', c)})`, args: [likeOf(q), likeOf(q), ...c] }; },
    shape: (r) => ({ title: `${WO_FILE[r.kind] || r.kind} · ${r.file_name}`, owner: `${pad('OS', r.wo_number)} · ${r.plate}`, number: null, expires_at: null, has_file: true }),
  },
  {
    key: 'compras', label: 'Compras (cotações e notas)', perm: 'compras.gerenciar', table: 'purchase_files', open: { btn: '#btnCompras', path: 'Compras › requisição › Anexos' },
    select: `SELECT f.id, f.kind, f.name AS file_name, p.number AS rq_number, p.title FROM purchase_files f JOIN purchases p ON p.id = f.purchase_id WHERE p.company_id = ?`,
    text: (q) => ({ where: '(f.name LIKE ? OR p.title LIKE ?)', args: [likeOf(q), likeOf(q)] }),
    shape: (r) => ({ title: `${{ cotacao: 'Cotação', nota: 'Nota fiscal', xml: 'XML da nota', outro: 'Anexo' }[r.kind] || r.kind} · ${r.file_name}`, owner: `${pad('RQ', r.rq_number)} · ${r.title || ''}`, number: null, expires_at: null, has_file: true }),
  },
  // 106: Licenciamento (contratos e documentos dos licenciados) — o cadastro só existe na matriz (empresa 1) e só
  // quem tem "Licenciamento: ver/gerenciar" na matriz o vê (mesma regra de src/licenciamento.js).
  {
    key: 'licenciamento', label: 'Licenciamento (documentos dos licenciados)', allow: (actor, cid) => cid === 1 && (can(actor, 'licenciamento.ver') || can(actor, 'licenciamento.gerenciar')),
    table: 'lic_documents', open: { btn: '#btnLicenciados', path: 'Licenciamento › licenciado › Documentos' },
    select: `SELECT d.id, d.title, d.file_name, l.razao_social AS owner FROM lic_documents d JOIN lic_licensees l ON l.id = d.licensee_id WHERE d.company_id = ? AND d.status = 'ativo'`,
    text: (q) => ({ where: '(d.title LIKE ? OR d.file_name LIKE ? OR l.razao_social LIKE ? OR l.nome_fantasia LIKE ?)', args: [likeOf(q), likeOf(q), likeOf(q), likeOf(q)] }),
    shape: (r) => ({ title: `${r.title}${r.file_name ? ` · ${r.file_name}` : ''}`, owner: r.owner, number: null, expires_at: null, has_file: true }),
  },
  {
    key: 'licenciamento_contratos', label: 'Licenciamento (vigência dos contratos de licença)', allow: (actor, cid) => cid === 1 && (can(actor, 'licenciamento.ver') || can(actor, 'licenciamento.gerenciar')),
    table: 'lic_licensees', open: { btn: '#btnLicenciados', path: 'Licenciamento › Licenciados' },
    select: `SELECT l.id, l.razao_social AS owner, l.nome_fantasia, l.contract_end AS expires_at, l.status FROM lic_licensees l WHERE l.company_id = ? AND l.status IN ('ativo','suspenso')`,
    text: (q) => ({ where: '(l.razao_social LIKE ? OR l.nome_fantasia LIKE ?)', args: [likeOf(q), likeOf(q)] }),
    expCol: 'l.contract_end', extraExp: '',
    shape: (r) => ({ title: `Contrato de licença${r.nome_fantasia ? ` · ${r.nome_fantasia}` : ''}`, owner: r.owner, number: null, expires_at: r.expires_at, has_file: null }),
  },
  // 106: Qualidade — certificados de treinamentos externos/presenciais (com validade) e certificados internos emitidos.
  {
    key: 'qualidade_externos', label: 'Qualidade (certificados de treinamentos externos)', allow: (actor) => can(actor, 'qualidade.ver') || can(actor, 'qualidade.gerenciar'),
    table: 'qa_external', open: { btn: '#btnQual', path: 'Qualidade › Registros › Treinamentos externos' },
    select: `SELECT x.id, x.title, x.provider, x.person_name AS owner, x.expires_at, (x.file IS NOT NULL) AS has_file FROM qa_external x WHERE x.company_id = ? AND x.status = 'ativo'`,
    text: (q) => ({ where: '(x.title LIKE ? OR x.provider LIKE ? OR x.person_name LIKE ? OR x.file_name LIKE ?)', args: [likeOf(q), likeOf(q), likeOf(q), likeOf(q)] }),
    expCol: 'x.expires_at', extraExp: '',
    shape: (r) => ({ title: `Certificado · ${r.title}${r.provider ? ` (${r.provider})` : ''}`, owner: r.owner, number: null, expires_at: r.expires_at, has_file: !!r.has_file }),
  },
  {
    key: 'qualidade_certificados', label: 'Qualidade (certificados internos emitidos)', allow: (actor) => can(actor, 'qualidade.ver') || can(actor, 'qualidade.gerenciar'),
    table: 'qa_certificates', open: { btn: '#btnQual', path: 'Qualidade › Registros › Verificar certificado' },
    select: `SELECT c.id, c.code, c.title, c.person_name AS owner FROM qa_certificates c WHERE c.company_id = ?`,
    text: (q) => ({ where: '(c.title LIKE ? OR c.person_name LIKE ? OR c.code LIKE ?)', args: [likeOf(q), likeOf(q), likeOf(q)] }),
    shape: (r) => ({ title: `Certificado · ${r.title}`, owner: r.owner, number: r.code, expires_at: null, has_file: null }),
  },
];

function human(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Somente pessoas da equipe usam a busca de documentos. O Lion não vê nem altera.');
  return actor.user;
}
/** Fontes que a pessoa pode consultar (permissão do módulo + escopo de unidade para as fontes de carros). */
export function allowedSources(cid, actor) {
  const u = human(actor);
  const restricted = !!unitScope(u, cid);
  const uid197 = carteiraDe(cid, actor); // 197: documento de cliente de outra carteira não aparece para quem é restrito
  return SOURCES.filter((s) => (s.allow ? s.allow(actor, cid) : can(actor, s.perm)) && has(s.table) && !(restricted && s.fleet))
    .map((s) => (uid197 && s.key === 'clientes' ? { ...s, select: s.select + sqlCarteira(uid197, 'c.owner_id') } : s));
}
/** 106: fontes com validade (para o aviso automático), cada uma com allowed(actor, cid) = a mesma regra da busca. */
export function expiringSourcesFor(cid) {
  return SOURCES.filter((s) => s.expCol && has(s.table)).map((s) => ({
    ...s,
    allowed: (actor, c = cid) => actor?.type === 'user' && (s.allow ? s.allow(actor, c) : can(actor, s.perm)) && !(s.fleet && unitScope(actor.user, c)) && !(s.key === 'clientes' && carteiraDe(c, actor)), // 197: o aviso automático junta os clientes de todas as carteiras
  }));
}
const canRepo = (actor) => can(actor, 'ged.ver') || can(actor, 'ged.gerenciar');

/** Busca única por texto em todas as fontes que a pessoa pode ver. */
export function searchAll(cid, actor, { q = '' } = {}) {
  const u = human(actor);
  const s = String(q || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (s.length < 2) throw Object.assign(new Error('Digite ao menos 2 letras para buscar'), { status: 400, code: 'BUSCA_CURTA' });
  const day = today();
  const groups = [];
  if (canRepo(actor)) {
    const list = listDocuments(cid, actor, { q: s, status: 'todos' }).slice(0, LIMIT);
    groups.push({ key: 'ged', label: 'Documentos da empresa (SAL DOCS)', open: { btn: '#btnGed', path: '🗂️ Documentos' }, items: list.map((x) => ({ id: x.id, title: `${x.code} · ${x.title}`, owner: x.counterparty || x.entity_name, number: x.doc_number, expires_at: x.expires_at, expiry: x.expiry, has_file: !!x.current_version, type_label: x.category_label, archived: x.status !== 'ativo' })) });
  }
  for (const src of allowedSources(cid, actor)) {
    const t = src.text(s);
    const rows = db.prepare(`${src.select} AND ${t.where} ORDER BY 1 DESC LIMIT ${LIMIT}`).all(cid, ...t.args);
    groups.push({ key: src.key, label: src.label, open: src.open, items: rows.map((r) => { const x = src.shape(r); return { id: r.id, ...x, expiry: expiry(x.expires_at, day) }; }) });
  }
  const total = groups.reduce((n, g) => n + g.items.length, 0);
  audit(cid, { type: 'user', id: u.id }, 'ged.busca_unica', 'company', cid, { termo_tamanho: s.length, fontes: groups.length, resultados: total });
  return { q: s, total, groups: groups.filter((g) => g.items.length), searched: groups.map((g) => g.label), limit_per_source: LIMIT };
}

/** Vencimentos unificados: vencidos e que vencem em até `days` dias, de todas as fontes com validade que a pessoa pode ver. */
export function expiringAll(cid, actor, { dias } = {}) {
  human(actor);
  const days = Math.max(1, Math.min(365, Number(dias) || 60));
  const day = today();
  const limit = addDays(day, days);
  const items = [];
  if (canRepo(actor)) {
    for (const x of listDocuments(cid, actor, {})) {
      if (!x.expires_at || x.expires_at > limit) continue;
      items.push({ source: 'ged', source_label: 'Documentos da empresa', open: { btn: '#btnGed', path: '🗂️ Documentos' }, id: x.id, title: `${x.code} · ${x.title}`, type_label: x.category_label, owner: x.counterparty || x.entity_name, number: x.doc_number, expires_at: x.expires_at, responsible: x.responsible_name });
    }
  }
  for (const src of allowedSources(cid, actor).filter((s) => s.expCol)) {
    const rows = db.prepare(`${src.select}${src.extraExp} AND ${src.expCol} IS NOT NULL AND ${src.expCol} <= ? ORDER BY ${src.expCol} LIMIT 500`).all(cid, limit);
    for (const r of rows) { const x = src.shape(r); items.push({ source: src.key, source_label: src.label, open: src.open, id: r.id, ...x }); }
  }
  items.sort((a, b) => (a.expires_at < b.expires_at ? -1 : a.expires_at > b.expires_at ? 1 : 0));
  for (const x of items) x.expiry = x.expires_at < day ? 'vencido' : 'vencendo';
  return { days, today: day, total: items.length, vencidos: items.filter((x) => x.expiry === 'vencido').length, list: items };
}

/** Quais fontes entram para esta pessoa (a tela mostra "você busca em: …"). */
export function sourcesInfo(cid, actor) {
  human(actor);
  const list = allowedSources(cid, actor).map((s) => ({ key: s.key, label: s.label, has_expiry: !!s.expCol }));
  if (canRepo(actor)) list.unshift({ key: 'ged', label: 'Documentos da empresa (SAL DOCS)', has_expiry: true });
  return { list, restricted: !!unitScope(actor.user, cid), categories: CATEGORIES };
}
