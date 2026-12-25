// ---------------------------------------------------------------------------
// Manutenção › 🔰 Garantia de peças e serviços por OS (frente SAL FLEET, migração 101_frota_garantia).
//  - Na OS concluída, a equipe registra a garantia de cada peça/serviço: o que é (item da OS ou texto), sistema
//    (freios, suspensão, motor…), prazo em meses e/ou km (o que a oficina/fabricante deu — o sistema não inventa),
//    início (data e km da conclusão) e oficina. Validade = o que vencer primeiro.
//  - DEFEITO QUE VOLTA: quando o mesmo carro tem OUTRA OS aberta dentro da validade e o problema/itens dela batem com
//    a garantia (mesmo sistema ou mesma peça na descrição), a OS nova mostra o alerta, a aba 🔰 Garantias lista e o
//    carro ganha a pendência (aba ⚠️). A equipe decide: "acionar garantia" (registra o acionamento na OS nova e,
//    depois, aceito/recusado pela oficina) ou "não é o mesmo defeito" (com o motivo). Nada é decidido sozinho, nada
//    é cobrado nem pago automaticamente.
// Permissões: manutencao.ver (ver) e manutencao.editar (registrar, acionar, decidir). Só pessoas (o Lion nunca).
// Escopo de unidade (M07). Nada é apagado (garantia cancelada fica com o motivo). Documentação: docs/MANUTENCAO.md › "Garantia".
// ---------------------------------------------------------------------------
import express from 'express';
import { db } from '../db.js';
import { comTeto, levarTeto, tetoDe } from '../core/lista-teto.js'; // 221 (P-219a): a lista informa o total do filtro
import { migration } from '../core/migrate.js';
import { audit, companyOf } from '../core/tenancy.js';
import { isoDate } from '../core/validate.js';
import { can, requirePerm, PermissionError } from '../core/permissions.js';
import { scopeOf, assertVehicleInScope, keepInScope, scopeGuard, vehicleScopeSql } from '../core/escopo.js';
import * as f from './store.js';
import { osNumber } from './ordens.js'; // 047 (ordens de serviço) antes desta migração

migration('101_frota_garantia', (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS fleet_warranties (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    vehicle_id INTEGER NOT NULL REFERENCES fleet_vehicles(id),
    work_order_id INTEGER,                     -- OS em que a peça/serviço foi feito
    item_id INTEGER,                           -- item do orçamento da OS (fleet_work_order_items), se escolhido
    kind TEXT NOT NULL DEFAULT 'peca',         -- peca | servico
    description TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'outro',    -- sistema do carro (CATEGORIES)
    keywords TEXT,                             -- palavras extras para reconhecer o mesmo defeito
    supplier_name TEXT,
    start_date TEXT NOT NULL, start_km INTEGER,
    months INTEGER, km_limit INTEGER,          -- pelo menos um
    end_date TEXT, end_km INTEGER,
    status TEXT NOT NULL DEFAULT 'ativa',      -- ativa | cancelada
    cancel_reason TEXT, notes TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_warr_vehicle ON fleet_warranties(vehicle_id, status);
  CREATE INDEX IF NOT EXISTS idx_warr_os ON fleet_warranties(work_order_id);
  CREATE TABLE IF NOT EXISTS fleet_warranty_claims (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    warranty_id INTEGER NOT NULL REFERENCES fleet_warranties(id),
    work_order_id INTEGER NOT NULL,            -- OS em que o defeito voltou
    status TEXT NOT NULL,                      -- acionada | aceita | recusada | descartado (não é o mesmo defeito)
    note TEXT, result_note TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL, decided_by INTEGER, decided_at INTEGER,
    UNIQUE (warranty_id, work_order_id)
  );
  CREATE INDEX IF NOT EXISTS idx_warr_claims_os ON fleet_warranty_claims(work_order_id);`);
});

export const KINDS = { peca: 'Peça', servico: 'Serviço / mão de obra' };
export const CATEGORIES = {
  motor: { label: 'Motor', words: ['motor', 'cabecote', 'junta', 'pistao', 'biela', 'virabrequim', 'comando', 'correia dentada', 'tensor'] },
  freios: { label: 'Freios', words: ['freio', 'frear', 'freada', 'freando', 'frenagem', 'pastilha', 'disco', 'lona', 'tambor', 'pinca', 'cilindro mestre', 'abs', 'fluido de freio'] },
  suspensao: { label: 'Suspensão', words: ['suspensao', 'amortecedor', 'mola', 'bandeja', 'pivo', 'bucha', 'batente', 'coxim', 'barra estabilizadora', 'bieleta'] },
  direcao: { label: 'Direção', words: ['direcao', 'caixa de direcao', 'terminal', 'cremalheira', 'bomba hidraulica', 'barra axial'] },
  transmissao: { label: 'Câmbio / embreagem / transmissão', words: ['cambio', 'embreagem', 'plato', 'atuador', 'semieixo', 'homocinetica', 'transmissao', 'diferencial'] },
  eletrica: { label: 'Elétrica', words: ['bateria', 'alternador', 'motor de partida', 'chicote', 'eletrica', 'fusivel', 'rele'] },
  arrefecimento: { label: 'Arrefecimento', words: ['radiador', 'bomba d agua', 'bomba dagua', 'ventoinha', 'termostatica', 'superaquec', 'arrefecimento', 'reservatorio'] },
  ar_condicionado: { label: 'Ar-condicionado', words: ['ar condicionado', 'compressor', 'condensador', 'evaporador', 'gas do ar'] },
  injecao: { label: 'Injeção / ignição / combustível', words: ['injecao', 'bico injetor', 'bomba de combustivel', 'sonda', 'corpo de borboleta', 'vela', 'bobina', 'ignicao'] },
  escapamento: { label: 'Escapamento', words: ['escapamento', 'catalisador', 'silencioso', 'abafador'] },
  pneus: { label: 'Pneus e rodas', words: ['pneu', 'roda', 'alinhamento', 'balanceamento'] },
  carroceria: { label: 'Carroceria / vidros / pintura', words: ['lataria', 'pintura', 'parachoque', 'para choque', 'vidro', 'porta', 'retrovisor'] },
  outro: { label: 'Outro', words: [] },
};
export const CLAIM_STATUS = { acionada: 'Garantia acionada (aguardando a oficina)', aceita: 'Aceita pela oficina', recusada: 'Recusada pela oficina', descartado: 'Não é o mesmo defeito' };
const OPEN_OS = ['aberta', 'orcamento', 'aprovada', 'em_execucao'];
// palavras genéricas que não identificam a peça
const STOP = new Set(['troca', 'trocar', 'servico', 'servicos', 'revisao', 'substituicao', 'substituir', 'conserto', 'reparo', 'verificacao', 'verificar', 'mao de obra', 'peca', 'pecas', 'dianteiro', 'dianteira', 'traseiro', 'traseira', 'esquerdo', 'esquerda', 'direito', 'direita', 'barulho', 'ruido', 'problema', 'carro', 'veiculo', 'original', 'novo', 'nova', 'completo', 'completa', 'jogo', 'kit']);

const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const norm = (s) => ` ${String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;
const int = (v, max = 9_999_999) => {
  if (v === '' || v == null) return null;
  const n = Math.round(Number(String(v).replace(/\s|km/gi, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')));
  return Number.isFinite(n) && n >= 0 && n <= max ? n : undefined;
};
const addMonths = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 10); };
const br = (iso) => (iso ? iso.split('-').reverse().join('/') : '');

function human(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só pessoas da equipe mexem nas garantias (o Lion não)');
  return actor.user;
}
const viewer = (actor) => { const u = human(actor); requirePerm(actor, 'manutencao.ver', 'Sem permissão: ver as ordens de serviço e garantias'); return u; };
const editor = (actor) => { const u = human(actor); requirePerm(actor, 'manutencao.editar', 'Sem permissão: registrar e acionar garantias de manutenção'); return u; };
const who = (u) => ({ type: 'user', id: u.id });
function orderOf(cid, actor, id) {
  const w = db.prepare('SELECT * FROM fleet_work_orders WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!w) throw fail('NAO_ENCONTRADO', 'Ordem de serviço não encontrada', 404);
  assertVehicleInScope(cid, scopeOf(actor, cid), w.vehicle_id);
  return w;
}
function warrantyOf(cid, actor, id) {
  const x = db.prepare('SELECT * FROM fleet_warranties WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!x) throw fail('NAO_ENCONTRADO', 'Garantia não encontrada', 404);
  assertVehicleInScope(cid, scopeOf(actor, cid), x.vehicle_id);
  return x;
}
const osLog = (woId, userId, body) => db.prepare('INSERT INTO fleet_work_order_events (work_order_id, user_id, body, at) VALUES (?, ?, ?, ?)').run(woId, userId || null, body, now());

/** Vigente na data/km? (o que vencer primeiro) */
export function inForce(x, date, km) {
  if (x.status !== 'ativa') return false;
  if (date && date < x.start_date) return false;
  if (x.end_date && date && date > x.end_date) return false;
  if (x.end_km != null && km != null && km > x.end_km) return false;
  return true;
}

/** O texto da OS nova bate com a garantia? Devolve o motivo (ou null). */
export function defectMatch(x, text) { return bate(x, norm(text)); }

// ---- 224 (P-222a): cruzamento garantias × ordens de serviço com TETO e sem consulta nova a cada par ----
// O que derrubou o servidor de ensaio (1.003 garantias × 606 OS no mesmo carro, mais de 7 GB): para CADA par que batia
// o código preparava quatro consultas novas (`db.prepare`) e montava a garantia completa (`view`). Consulta preparada
// é memória do SQLite, fora da memória que o Node vigia: centenas de milhares delas acumulam antes de serem soltas.
// Agora: (1) as consultas são preparadas uma vez (`q`); (2) o texto da OS é normalizado uma vez e as palavras de cada
// garantia também; (3) as decisões da OS vêm numa consulta só; (4) só os primeiros TETO_HITS pares viram garantia
// completa — o resto é só contado (`total`, `cortada`). Para volumes normais o resultado é o mesmo, na mesma ordem
// (test/224-a-garantia-cruzamento.test.js compara com o cálculo antigo).
export const TETO_HITS = 50; // garantias mostradas por OS
export const TETO_OS_CARRO = 200; // OS em aberto conferidas por carro na pendência da frota
export const TETO_ALERTAS = 500; // linhas de "defeito que voltou" na aba Garantias
const preparadas = new Map();
/** Consulta preparada uma vez só (pluck = devolve só a primeira coluna). */
function q(sql, pluck = false) {
  const k = pluck ? `\u0001${sql}` : sql;
  let s = preparadas.get(k);
  if (!s) { s = db.prepare(sql); if (pluck) s.pluck(); preparadas.set(k, s); }
  return s;
}
const palavrasDe = new WeakMap(); // garantia (linha lida do banco) → palavras que identificam a peça
function bate(x, t) {
  const cat = CATEGORIES[x.category];
  if (cat && x.category !== 'outro') {
    const w = cat.words.find((word) => t.includes(` ${word}`));
    if (w) return `mesmo sistema (${cat.label}: "${w}")`;
  }
  let words = palavrasDe.get(x);
  if (!words) { words = norm(`${x.description} ${x.keywords || ''}`).trim().split(' ').filter((w) => w.length >= 4 && !STOP.has(w)); palavrasDe.set(x, words); }
  const hit = words.find((w) => t.includes(` ${w}`));
  return hit ? `mesma peça/serviço ("${hit}")` : null;
}

const osText = (w) => [w.problem, ...q('SELECT description FROM fleet_work_order_items WHERE work_order_id = ? AND removed_at IS NULL', true).all(w.id)].join(' ');
/** Garantias ativas do carro, na ordem de sempre. `memo` (Map) evita reler a cada OS do mesmo carro. */
function ativasDoCarro(cid, vehicleId, memo) {
  const k = `${cid}:${vehicleId}`;
  let rows = memo?.get(k);
  if (!rows) { rows = q("SELECT * FROM fleet_warranties WHERE company_id = ? AND vehicle_id = ? AND status = 'ativa'").all(cid, vehicleId); memo?.set(k, rows); }
  return rows;
}
/**
 * Percorre, em fluxo, as garantias vigentes do carro que batem com a OS (exceto as registradas nela mesma) e chama
 * `cada({ x, reason, claim })` para cada uma; se `cada` devolver false, as seguintes só são contadas. Devolve o total.
 * `semDecisao`: só as que a equipe ainda não decidiu nesta OS.
 */
function cruzar(cid, w, cada, { semDecisao = false, memo = null } = {}) {
  const ativas = ativasDoCarro(cid, w.vehicle_id, memo);
  if (!ativas.length) return 0;
  const t = norm(osText(w));
  let decisoes = null; // Map(garantia → decisão desta OS), lido só quando a primeira garantia bate
  let total = 0; let segue = true;
  for (const x of ativas) {
    if ((x.work_order_id || 0) === w.id || !inForce(x, w.opened_date, w.km)) continue;
    const reason = bate(x, t);
    if (!reason) continue;
    if (!decisoes) decisoes = new Map(q('SELECT * FROM fleet_warranty_claims WHERE work_order_id = ?').all(w.id).map((c) => [c.warranty_id, c]));
    const claim = decisoes.get(x.id) || null;
    if (semDecisao && claim) continue;
    total += 1;
    if (segue) segue = cada({ x, reason, claim }) !== false;
  }
  return total;
}

/**
 * Garantias vigentes do carro que batem com esta OS (exceto as registradas nela mesma) — no máximo `teto`
 * (TETO_HITS). A lista devolvida leva `.total` (quantas batem) e `.cortada` (há mais do que as devolvidas).
 */
export function hitsForOrder(cid, w, { teto = TETO_HITS, semDecisao = false, memo = null } = {}) {
  const out = [];
  const total = cruzar(cid, w, ({ x, reason, claim }) => {
    out.push({ warranty: view(x), reason, claim: claim ? { ...claim, status_label: CLAIM_STATUS[claim.status] } : null });
    return out.length < teto;
  }, { semDecisao, memo });
  Object.defineProperty(out, 'total', { value: total, enumerable: false });
  Object.defineProperty(out, 'cortada', { value: total > out.length, enumerable: false });
  return out;
}

function view(x) {
  const day = f.today();
  const km = q('SELECT km FROM fleet_vehicles WHERE id = ?', true).get(x.vehicle_id);
  const valid = inForce(x, day, km);
  const os = x.work_order_id ? q('SELECT number FROM fleet_work_orders WHERE id = ?', true).get(x.work_order_id) : null;
  return {
    ...x, kind_label: KINDS[x.kind] || x.kind, category_label: CATEGORIES[x.category]?.label || x.category, os_code: os ? osNumber(os) : null,
    validity: x.status === 'cancelada' ? 'cancelada' : valid ? 'vigente' : 'vencida',
    validity_label: x.status === 'cancelada' ? 'Cancelada' : valid ? `Vigente${x.end_date ? ` até ${br(x.end_date)}` : ''}${x.end_km != null ? `${x.end_date ? ' ou ' : ' até '}${x.end_km.toLocaleString('pt-BR')} km` : ''}` : 'Vencida',
    claims: q('SELECT c.*, w.number FROM fleet_warranty_claims c JOIN fleet_work_orders w ON w.id = c.work_order_id WHERE c.warranty_id = ? ORDER BY c.created_at').all(x.id)
      .map((c) => ({ ...c, os_code: osNumber(c.number), status_label: CLAIM_STATUS[c.status] })),
  };
}

// ---------------------------------------------------------------- registrar e cancelar

/** Registra a garantia de uma peça/serviço da OS (concluída) — ou do carro, sem OS. */
export function createWarranty(cid, actor, b = {}) {
  const u = editor(actor);
  let w = null; let vehicleId = Number(b.vehicle_id) || null;
  if (b.work_order_id) {
    w = orderOf(cid, actor, b.work_order_id);
    if (w.status !== 'concluida') throw fail('OS_NAO_CONCLUIDA', 'Registre a garantia depois de concluir a OS');
    vehicleId = w.vehicle_id;
  }
  const v = vehicleId ? db.prepare('SELECT * FROM fleet_vehicles WHERE id = ? AND company_id = ?').get(vehicleId, cid) : null;
  if (!v) throw fail('VEICULO_INVALIDO', 'Escolha a OS ou o carro', 404);
  assertVehicleInScope(cid, scopeOf(actor, cid), v.id);
  let item = null;
  if (b.item_id) {
    item = w ? db.prepare('SELECT * FROM fleet_work_order_items WHERE id = ? AND work_order_id = ? AND removed_at IS NULL').get(Number(b.item_id), w.id) : null;
    if (!item) throw fail('ITEM_INVALIDO', 'Item não encontrado nesta OS');
  }
  const description = txt(b.description, 300) || item?.description || null;
  if (!description) throw fail('DESCRICAO_OBRIGATORIA', 'Diga qual peça ou serviço tem garantia');
  const kind = KINDS[b.kind] ? b.kind : item?.kind === 'servico' ? 'servico' : 'peca';
  const category = CATEGORIES[b.category] ? b.category : 'outro';
  const months = int(b.months, 240); const kmLimit = int(b.km_limit);
  if (months === undefined || kmLimit === undefined) throw fail('PRAZO_INVALIDO', 'Prazo inválido');
  if (!months && !kmLimit) throw fail('PRAZO_OBRIGATORIO', 'Informe o prazo da garantia em meses, em km ou os dois (o que a oficina/fabricante deu)');
  const start = b.start_date ? isoDate(b.start_date) : w?.finished_date || f.today();
  if (!start) throw fail('DATA_INVALIDA', 'Data de início inválida');
  const startKm = b.start_km !== undefined && b.start_km !== '' ? int(b.start_km) : w?.km ?? v.km ?? null;
  if (startKm === undefined) throw fail('KM_INVALIDO', 'Km inicial inválido');
  if (kmLimit && startKm == null) throw fail('KM_OBRIGATORIO', 'Para garantia por km, informe o km do carro no início');
  const t = now();
  const id = Number(db.prepare(`INSERT INTO fleet_warranties (company_id, vehicle_id, work_order_id, item_id, kind, description, category, keywords, supplier_name, start_date, start_km, months, km_limit, end_date, end_km, notes, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(cid, v.id, w?.id ?? null, item?.id ?? null, kind, description, category, txt(b.keywords, 200), txt(b.supplier_name, 160) || w?.supplier_name || null,
    start, startKm, months || null, kmLimit || null, months ? addMonths(start, months) : null, kmLimit ? startKm + kmLimit : null, txt(b.notes, 1000), u.id, t, t).lastInsertRowid);
  if (w) osLog(w.id, u.id, `🔰 Garantia registrada: ${description} (${[months ? `${months} meses` : null, kmLimit ? `${kmLimit.toLocaleString('pt-BR')} km` : null].filter(Boolean).join(' ou ')})`);
  audit(cid, who(u), 'manutencao.garantia_registrada', 'fleet_warranty', id, { vehicle_id: v.id, work_order_id: w?.id ?? null });
  return view(db.prepare('SELECT * FROM fleet_warranties WHERE id = ?').get(id));
}

export function cancelWarranty(cid, actor, id, b = {}) {
  const u = editor(actor);
  const x = warrantyOf(cid, actor, id);
  if (x.status !== 'ativa') throw fail('JA_CANCELADA', 'Garantia já cancelada', 409);
  const reason = txt(b.reason, 500);
  if (!reason) throw fail('MOTIVO_OBRIGATORIO', 'Diga o motivo do cancelamento');
  db.prepare("UPDATE fleet_warranties SET status = 'cancelada', cancel_reason = ?, updated_at = ? WHERE id = ?").run(reason, now(), x.id);
  audit(cid, who(u), 'manutencao.garantia_cancelada', 'fleet_warranty', x.id, { motivo: reason });
  return view(db.prepare('SELECT * FROM fleet_warranties WHERE id = ?').get(x.id));
}

// ---------------------------------------------------------------- defeito que voltou

/** A equipe decide sobre o alerta: action = acionar | descartar (não é o mesmo defeito, com motivo). */
export function claim(cid, actor, warrantyId, b = {}) {
  const u = editor(actor);
  const x = warrantyOf(cid, actor, warrantyId);
  const w = orderOf(cid, actor, b.work_order_id);
  if (w.vehicle_id !== x.vehicle_id || w.id === x.work_order_id) throw fail('OS_INVALIDA', 'Esta OS não é de outro serviço do mesmo carro');
  if (!inForce(x, w.opened_date, w.km)) throw fail('FORA_DA_GARANTIA', 'A OS foi aberta fora da validade desta garantia');
  if (db.prepare('SELECT 1 FROM fleet_warranty_claims WHERE warranty_id = ? AND work_order_id = ?').get(x.id, w.id)) throw fail('JA_DECIDIDO', 'Já decidido para esta OS', 409);
  const action = b.action === 'descartar' ? 'descartado' : b.action === 'acionar' ? 'acionada' : null;
  if (!action) throw fail('ACAO_INVALIDA', 'Escolha: acionar a garantia ou "não é o mesmo defeito"');
  const note = txt(b.note, 1000);
  if (action === 'descartado' && !note) throw fail('MOTIVO_OBRIGATORIO', 'Diga por que não é o mesmo defeito');
  db.prepare('INSERT INTO fleet_warranty_claims (company_id, warranty_id, work_order_id, status, note, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(cid, x.id, w.id, action, note, u.id, now());
  osLog(w.id, u.id, action === 'acionada'
    ? `🔰 Garantia acionada: ${x.description}${x.work_order_id ? ` (feita na ${osNumber(db.prepare('SELECT number FROM fleet_work_orders WHERE id = ?').pluck().get(x.work_order_id))})` : ''}${x.supplier_name ? ` · oficina ${x.supplier_name}` : ''}${note ? ` · ${note}` : ''}`
    : `🔰 Alerta de garantia descartado (${x.description}): ${note}`);
  audit(cid, who(u), action === 'acionada' ? 'manutencao.garantia_acionada' : 'manutencao.garantia_descartada', 'fleet_warranty', x.id, { work_order_id: w.id });
  return orderWarranty(cid, actor, w.id);
}

/** Resposta da oficina ao acionamento: aceita | recusada. */
export function decideClaim(cid, actor, claimId, b = {}) {
  const u = editor(actor);
  const c = db.prepare('SELECT * FROM fleet_warranty_claims WHERE id = ? AND company_id = ?').get(Number(claimId), cid);
  if (!c) throw fail('NAO_ENCONTRADO', 'Acionamento não encontrado', 404);
  const w = orderOf(cid, actor, c.work_order_id);
  if (c.status !== 'acionada') throw fail('JA_DECIDIDO', 'Este acionamento já foi respondido', 409);
  const result = ['aceita', 'recusada'].includes(b.result) ? b.result : null;
  if (!result) throw fail('RESULTADO_INVALIDO', 'Escolha: aceita ou recusada pela oficina');
  const note = txt(b.note, 1000);
  if (result === 'recusada' && !note) throw fail('MOTIVO_OBRIGATORIO', 'Diga o motivo da recusa da oficina');
  db.prepare('UPDATE fleet_warranty_claims SET status = ?, result_note = ?, decided_by = ?, decided_at = ? WHERE id = ?').run(result, note, u.id, now(), c.id);
  osLog(w.id, u.id, `🔰 Garantia ${result === 'aceita' ? 'aceita' : 'recusada'} pela oficina${note ? `: ${note}` : ''}`);
  audit(cid, who(u), 'manutencao.garantia_resposta', 'fleet_warranty', c.warranty_id, { work_order_id: w.id, resultado: result });
  return orderWarranty(cid, actor, w.id);
}

// ---------------------------------------------------------------- leitura

/** Bloco da OS: garantias registradas nela + alertas de garantia de serviços anteriores. */
export function orderWarranty(cid, actor, osId) {
  viewer(actor);
  const w = orderOf(cid, actor, osId);
  const hits = hitsForOrder(cid, w);
  return {
    work_order_id: w.id, status: w.status,
    registered: db.prepare('SELECT * FROM fleet_warranties WHERE work_order_id = ? AND company_id = ? ORDER BY id').all(w.id, cid).map(view),
    hits, hits_total: hits.total, hits_cortada: hits.cortada, // 224: no máximo TETO_HITS; o total diz quantas batem
    items: db.prepare('SELECT id, kind, description FROM fleet_work_order_items WHERE work_order_id = ? AND removed_at IS NULL ORDER BY position, id').all(w.id),
    categories: Object.fromEntries(Object.entries(CATEGORIES).map(([k, c]) => [k, c.label])), kinds: KINDS,
    can_edit: can(actor, 'manutencao.editar'),
  };
}

/**
 * OS em aberto em que um defeito com garantia vigente voltou e ninguém decidiu ainda: { list, total, cortada }.
 * `list` tem no máximo `teto` linhas (TETO_ALERTAS); `total` conta todas. `sc` = escopo de unidade de quem olha.
 */
export function alertasPendentes(cid, { teto = TETO_ALERTAS, sc = null } = {}) {
  const list = []; let total = 0; const memo = new Map();
  const sql = `SELECT * FROM fleet_work_orders WHERE company_id = ? AND status IN (${OPEN_OS.map(() => '?').join(',')})${sc ? vehicleScopeSql(sc, 'vehicle_id') : ''}`;
  for (const w of (sc ? db.prepare(sql) : q(sql)).all(cid, ...OPEN_OS)) { // com escopo o texto muda por pessoa: não guarda
    total += cruzar(cid, w, ({ x, reason }) => {
      if (list.length >= teto) return false;
      list.push({ work_order_id: w.id, os_code: osNumber(w.number), vehicle_id: w.vehicle_id, plate: w.plate, problem: w.problem, opened_date: w.opened_date, warranty: view(x), reason });
      return list.length < teto;
    }, { semDecisao: true, memo });
  }
  return { list, total, cortada: total > list.length };
}
/** A lista de alertasPendentes (até TETO_ALERTAS linhas). */
export function pendingAlerts(cid) { return alertasPendentes(cid).list; }

export function listWarranties(cid, actor, { status = 'vigentes', vehicle_id = '' } = {}) {
  viewer(actor);
  // 221 (P-219a): o escopo de unidade e a parte "cancelada ou não" do filtro vão NA CONSULTA. Vigente × vencida depende do
  // km do carro e continua em JavaScript: lista cortada e filtrada sai sem total ("existem mais").
  const sc = scopeOf(actor, cid);
  const stSql = status === 'todas' ? '' : status === 'canceladas' ? " AND x.status = 'cancelada'" : " AND x.status <> 'cancelada'";
  const brutas = comTeto(`SELECT x.*, v.plate, v.brand, v.model FROM fleet_warranties x JOIN fleet_vehicles v ON v.id = x.vehicle_id WHERE x.company_id = ? AND (? = '' OR x.vehicle_id = ?)${stSql}${vehicleScopeSql(sc, 'x.vehicle_id')} ORDER BY x.start_date DESC, x.id DESC`,
    [cid, String(vehicle_id || ''), Number(vehicle_id) || 0], 1000);
  const rows = brutas.map((x) => ({ ...view(x), plate: x.plate, car: [x.brand, x.model].filter(Boolean).join(' ') }));
  const scoped = keepInScope(cid, sc, rows);
  const list = status === 'todas' ? scoped : scoped.filter((x) => (status === 'vencidas' ? x.validity === 'vencida' : status === 'canceladas' ? x.validity === 'cancelada' : x.validity === 'vigente'));
  const acionadas = db.prepare(`SELECT c.*, x.description, x.vehicle_id, x.supplier_name, w.number, w.plate FROM fleet_warranty_claims c JOIN fleet_warranties x ON x.id = c.warranty_id JOIN fleet_work_orders w ON w.id = c.work_order_id
    WHERE c.company_id = ? AND c.status = 'acionada' ORDER BY c.created_at`).all(cid).map((c) => ({ ...c, os_code: osNumber(c.number), status_label: CLAIM_STATUS[c.status] }));
  const pend = alertasPendentes(cid, { sc }); // 224 (P-222a): com teto, e o escopo de unidade já na consulta
  return {
    list, ...tetoDe(levarTeto(brutas, list)), alerts: keepInScope(cid, sc, pend.list), alerts_total: pend.total, alerts_cortada: pend.cortada, claims_open: keepInScope(cid, scopeOf(actor, cid), acionadas),
    summary: { vigentes: scoped.filter((x) => x.validity === 'vigente').length },
    categories: Object.fromEntries(Object.entries(CATEGORIES).map(([k, c]) => [k, c.label])), kinds: KINDS, can_edit: can(actor, 'manutencao.editar'),
  };
}

// pendência do carro: defeito com garantia vigente voltou numa OS em aberto (sem decisão da equipe)
f.extraAlerts.push((v) => {
  if (!v.company_id) return [];
  // 137: carro sem garantia ativa não tem o que conferir (antes lia todas as OS abertas e os itens de cada uma)
  const withW = f.batchRows('warranty_on', v.id, (j) => db.prepare(`SELECT DISTINCT vehicle_id FROM fleet_warranties WHERE vehicle_id IN ${f.BATCH_IDS} AND status = 'ativa'`).all(j)); // 141: em lote nas listas
  if (withW ? !withW.length : !db.prepare("SELECT 1 FROM fleet_warranties WHERE vehicle_id = ? AND status = 'ativa' LIMIT 1").get(v.id)) return [];
  const out = [];
  // 224 (P-222a): até TETO_OS_CARRO ordens em aberto por carro e até TETO_HITS nomes de garantia por ordem; sem montar a
  // garantia completa (aqui só o nome dela é usado). O que passar do teto é dito no próprio aviso.
  const abertas = q(`SELECT * FROM fleet_work_orders WHERE vehicle_id = ? AND status IN (${OPEN_OS.map(() => '?').join(',')}) ORDER BY id LIMIT ${TETO_OS_CARRO + 1}`).all(v.id, ...OPEN_OS);
  const memo = new Map();
  for (const w of abertas.slice(0, TETO_OS_CARRO)) {
    const nomes = [];
    const total = cruzar(v.company_id, w, ({ x }) => { nomes.push(x.description); return nomes.length < TETO_HITS; }, { semDecisao: true, memo });
    if (total) out.push({ kind: 'garantia', level: 'vencido', text: `${osNumber(w.number)} pode estar na garantia: ${nomes.join(', ')}${total > nomes.length ? ` e mais ${total - nomes.length}` : ''}` });
  }
  if (abertas.length > TETO_OS_CARRO) out.push({ kind: 'garantia', level: 'info', text: `Garantias: só as ${TETO_OS_CARRO} primeiras ordens de serviço em aberto deste carro foram conferidas (há mais)` });
  return out;
});

// ---------------------------------------------------------------- rotas (montadas em /api/frota)

export function garantiaRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Garantia:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  r.use('/garantias/:id', scopeGuard(auth, (c, id) => db.prepare('SELECT vehicle_id FROM fleet_warranties WHERE id = ? AND company_id = ?').pluck().get(id, c) ?? undefined));
  r.get('/garantias', auth, wrap((req) => listWarranties(cid(req), actor(req), { status: String(req.query.status || 'vigentes'), vehicle_id: String(req.query.vehicle_id || '') })));
  r.post('/garantias', auth, wrap((req) => createWarranty(cid(req), actor(req), req.body || {})));
  r.post('/garantias/:id/cancelar', auth, wrap((req) => cancelWarranty(cid(req), actor(req), req.params.id, req.body || {})));
  r.post('/garantias/:id/acionamento', auth, wrap((req) => claim(cid(req), actor(req), req.params.id, req.body || {})));
  r.post('/garantias-acionamentos/:cid/resposta', auth, wrap((req) => decideClaim(cid(req), actor(req), req.params.cid, req.body || {})));
  r.get('/garantias-os/:os', auth, wrap((req) => orderWarranty(cid(req), actor(req), req.params.os)));
  return r;
}
