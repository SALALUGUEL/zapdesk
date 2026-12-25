// ---------------------------------------------------------------------------
// Busca de oportunidades no PNCP (Portal Nacional de Contratações Públicas) — API PÚBLICA de consulta, sem login
// nem credencial: https://pncp.gov.br/api/consulta (documentação em https://pncp.gov.br/api/consulta/swagger-ui/index.html).
//  - GET /v1/contratacoes/proposta?dataFinal=AAAAMMDD&uf=MT&pagina=N&tamanhoPagina=50  → contratações com
//    recebimento de propostas em aberto (a API aceita no máximo 50 por página; não filtra por palavra).
//  - GET /v1/orgaos/{cnpj}/compras/{ano}/{sequencial}                                  → uma contratação.
// O sistema só LÊ e só quando a pessoa clica em "Buscar" (nada automático, nada é enviado ao portal).
// Importar cria a licitação em "Prospecção"; a equipe confere o edital (datas, exigências) antes de seguir.
// fetch é injetável para os testes (sem rede). Resultado de cada chamada vai para o log das integrações ('pncp').
// ComprasNet/Compras.gov.br, BLL, Licitanet etc. exigem cadastro/credencial: ficam como pendência.
// ---------------------------------------------------------------------------
import { db } from '../db.js';
import { audit } from '../core/tenancy.js';
import { logIntegration } from '../core/integracoes-log.js';
import { createBid, getBid, today } from './store.js';
import { pessoaCom229 } from '../core/autor-229.js'; // 229 (P-228a)

export const PNCP_BASE = 'https://pncp.gov.br/api/consulta';
const PAGE = 50;
const MAX_PAGES = 6;
const TIMEOUT_MS = 20000;
/** Palavras usadas quando a pessoa não digita nada (objeto ligado a locação de veículos). */
export const DEFAULT_TERMS = ['veicul', 'automov', 'caminhonete', 'pick-up', 'pickup', 'frota', 'utilitario', 'onibus', 'van '];
const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'];
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const ymd = (iso) => iso.replace(/-/g, '');
const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const ID_RE = /^(\d{14})-(\d+)-(\d{1,6})\/(\d{4})$/;

async function getJson(url, fetchImpl) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, { headers: { Accept: 'application/json' }, signal: ctrl.signal });
    if (res.status === 204) return null;
    if (!res.ok) throw fail('PNCP_ERRO', `O PNCP respondeu ${res.status}. Tente de novo mais tarde.`, 502);
    return await res.json();
  } catch (err) {
    if (err.code === 'PNCP_ERRO') throw err;
    throw fail('PNCP_INDISPONIVEL', err.name === 'AbortError' ? 'O PNCP demorou demais para responder. Tente de novo.' : 'Não foi possível consultar o PNCP agora.', 502);
  } finally { clearTimeout(timer); }
}

const money = (v) => (v == null || !Number.isFinite(Number(v)) ? null : Math.round(Number(v) * 100));
const pncpUrl = (x) => { const m = ID_RE.exec(x.numeroControlePNCP || ''); return m ? `https://pncp.gov.br/app/editais/${m[1]}/${m[4]}/${Number(m[3])}` : null; };
/** Contratação do PNCP → formato da tela. */
export function shape(x) {
  const org = x.orgaoEntidade || {}; const un = x.unidadeOrgao || {};
  return {
    pncp_id: x.numeroControlePNCP, organ: org.razaoSocial || '', unit: un.nomeUnidade || null, city: un.municipioNome || null, uf: un.ufSigla || null,
    modality: x.modalidadeNome || null, number: x.numeroCompra ? `${x.numeroCompra}/${x.anoCompra}` : null, process: x.processo || null,
    object: x.objetoCompra || '', opening: x.dataAberturaProposta || null, closing: x.dataEncerramentoProposta || null,
    estimated_cents: money(x.valorTotalEstimado), srp: !!x.srp, situation: x.situacaoCompraNome || null,
    link: x.linkSistemaOrigem || pncpUrl(x), pncp_url: pncpUrl(x),
  };
}

/** Busca contratações com proposta em aberto na UF, filtrando o objeto pelas palavras. */
export async function search(companyId, { uf = 'MT', q = '', dias = 60 } = {}, fetchImpl = globalThis.fetch) {
  const u = String(uf || 'MT').toUpperCase();
  if (!UFS.includes(u)) throw fail('UF_INVALIDA', 'UF inválida');
  const terms = String(q || '').trim() ? norm(q).split(/\s+/).filter((t) => t.length >= 3) : null;
  const until = addDays(today(), Math.min(Math.max(Number(dias) || 60, 1), 365));
  const found = []; let pages = 0; let total = 0;
  try {
    for (let p = 1; p <= MAX_PAGES; p += 1) {
      const data = await getJson(`${PNCP_BASE}/v1/contratacoes/proposta?dataFinal=${ymd(until)}&uf=${u}&pagina=${p}&tamanhoPagina=${PAGE}`, fetchImpl);
      pages = p;
      if (!data || !Array.isArray(data.data) || !data.data.length) break;
      total = Number(data.totalRegistros) || total;
      for (const x of data.data) {
        const o = norm(x.objetoCompra);
        if (terms ? terms.every((t) => o.includes(t)) : DEFAULT_TERMS.some((t) => o.includes(t))) found.push(shape(x));
      }
      if (!data.paginasRestantes) break;
    }
  } catch (err) { logIntegration(companyId, 'pncp', false, `Busca ${u}: ${err.message}`); throw err; }
  logIntegration(companyId, 'pncp', true, `Busca ${u}: ${found.length} de ${total} contratação(ões) em aberto`);
  const imported = new Map(db.prepare('SELECT pncp_id, id FROM gov_bids WHERE company_id = ? AND pncp_id IS NOT NULL').all(companyId).map((r) => [r.pncp_id, r.id]));
  return {
    uf: u, until, terms: terms || DEFAULT_TERMS, total_open: total, pages_read: pages, truncated: pages === MAX_PAGES && total > MAX_PAGES * PAGE,
    list: found.map((x) => ({ ...x, imported_bid_id: imported.get(x.pncp_id) || null })),
  };
}

/** Importa uma contratação pelo nº de controle PNCP (o servidor relê no portal; não confia no que veio da tela). */
export async function importOne(companyId, actor, pncpId, fetchImpl = globalThis.fetch) {
  pessoaCom229(actor, 'licitacoes.editar', 'importa licitação do PNCP'); // 229 (P-228a): antes só a rota conferia
  const m = ID_RE.exec(String(pncpId || '').trim());
  if (!m) throw fail('PNCP_ID_INVALIDO', 'Número de controle PNCP inválido (ex.: 03347101000121-1-000279/2025)');
  const id = m[0];
  const dup = db.prepare('SELECT id FROM gov_bids WHERE company_id = ? AND pncp_id = ?').get(companyId, id);
  if (dup) return { ...getBid(companyId, dup.id), already: true };
  let x;
  try { x = await getJson(`${PNCP_BASE}/v1/orgaos/${m[1]}/compras/${m[4]}/${Number(m[3])}`, fetchImpl); } catch (err) { logIntegration(companyId, 'pncp', false, `Importar ${id}: ${err.message}`); throw err; }
  if (!x || x.numeroControlePNCP !== id) throw fail('PNCP_NAO_ENCONTRADA', 'Contratação não encontrada no PNCP', 404);
  const s = shape(x);
  let host = null; try { host = s.link ? new URL(s.link).hostname.replace(/^www\./, '') : null; } catch { host = null; }
  const bid = createBid(companyId, actor, {
    organ: [s.organ, s.unit && s.unit !== s.organ ? s.unit : null].filter(Boolean).join(' — ').slice(0, 160) || 'Órgão (PNCP)',
    modality: s.modality, number: s.number, process: s.process, object: s.object, platform: host || 'PNCP',
    link: s.link && /^https?:\/\//i.test(s.link) ? s.link : s.pncp_url,
    proposal_due: s.closing ? s.closing.slice(0, 16) : null,
    estimated: s.estimated_cents != null ? (s.estimated_cents / 100).toFixed(2) : null,
    status: 'prospeccao',
    notes: `Importada do PNCP (nº de controle ${id}) em ${today().split('-').reverse().join('/')}. ${s.srp ? 'Registro de preços. ' : ''}Prazo da proposta = encerramento informado no PNCP; confira no edital a data da sessão e as exigências.`,
  });
  db.prepare('UPDATE gov_bids SET pncp_id = ? WHERE id = ?').run(id, bid.id);
  audit(companyId, { type: 'user', id: actor?.user?.id || null }, 'licitacao.importada_pncp', 'gov_bid', bid.id, { pncp_id: id });
  logIntegration(companyId, 'pncp', true, `Importada ${id}`);
  return getBid(companyId, bid.id);
}
