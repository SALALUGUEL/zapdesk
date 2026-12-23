// Frente 212 — ENSAIO DE CARGA, parte 2: TEMPO DE CADA ROTA GET e 30 PESSOAS NAVEGANDO ao mesmo tempo, sobre a base
// grande de scripts/ensaio-carga-base.mjs. O inventário das rotas vem de docs/AUDITORIA-ACESSO-210-rotas.md (gerado pela
// frente 210). Ferramenta de quem desenvolve: fora do `npm test` e da imagem. Dados fictícios; nada sai para a internet.
import fs from 'node:fs';
import path from 'node:path';
import { RAIZ, UA } from './ambiente-local.mjs';

// rotas GET que não são tela (ou que mexem em coisa de fora): ficam fora da medição
const NAO_MEDIR = /^\/(webhooks|mcp)\b|^\/api\/(logout|licitacoes\/pncp\/buscar|whatsapp|canal-oficial|backup\/(download|dropbox|arquivos)|system\/(restart|update)|wa-groups|groups|email\/(sync|oauth)|integracoes\/[^/]+\/testar|push\/|social\/(oauth|callback))|\/(oauth|callback)\b/;

/** GETs do inventário da auditoria 210: [{ caminho, classe }]. */
export function rotasGet() {
  const md = fs.readFileSync(path.join(RAIZ, 'docs', 'AUDITORIA-ACESSO-210-rotas.md'), 'utf8');
  const out = [];
  for (const l of md.split('\n')) { const m = l.match(/^\| GET \| `([^`]+)` \| (\w+) \|/); if (m) out.push({ caminho: m[1], classe: m[2] }); }
  return out;
}

/** Um id que EXISTE na base grande para o `:id` de cada família de rota (senão a rota responde 404 na hora e não mede nada). */
function idsReais(ler) {
  const meio = (t, where = '') => { try { const r = ler(`SELECT id FROM "${t}" ${where} ORDER BY id LIMIT 1 OFFSET (SELECT COUNT(*) / 2 FROM "${t}" ${where})`)[0]; return r ? String(r.id) : '1'; } catch { return '1'; } };
  const I = {
    cliente: meio('customers'), carro: meio('fleet_vehicles'), reserva: meio('reservation_requests'), contrato: meio('contracts'), fatura: meio('invoices'), lancamento: meio('fin_entries'),
    os: meio('fleet_work_orders'), multa: meio('fleet_fines'), uso: meio('fleet_uses'), vistoria: meio('fleet_inspections'), conta: meio('fin_accounts'), usuario: meio('users'), mov: meio('fin_movements'),
    conversa: ler('SELECT id FROM chats ORDER BY last_at DESC LIMIT 1')[0]?.id || 'x', lote: meio('migr_batches'), doc: ler('SELECT doc FROM customers WHERE doc IS NOT NULL ORDER BY id LIMIT 1 OFFSET 1500')[0]?.doc || '0',
  };
  const regras = [
    [/^\/api\/chats\//, I.conversa], [/^\/api\/crm\/(customers|pessoas)|\/clientes?\//, I.cliente], [/^\/api\/(lion\/reservations|rent\/reservas|reservas-17\d)|\/reservas?\//, I.reserva],
    [/^\/api\/contracts|\/contratos?\//, I.contrato], [/^\/api\/(faturamento\/faturas|pagamentos\/faturas)|\/faturas?\//, I.fatura], [/^\/api\/(financeiro\/lancamentos|cobranca\/lancamentos)|\/lancamentos\//, I.lancamento],
    [/^\/api\/(manutencao\/os|locavia-187\/os|faturamento\/os)|\/os\//, I.os], [/multas/, I.multa], [/\/usos\//, I.uso], [/vistorias?\//, I.vistoria], [/^\/api\/caixa\/contas/, I.conta], [/^\/api\/caixa\/movimentacoes/, I.mov],
    [/^\/api\/(users|seguranca\/usuarios|rh)/, I.usuario], [/^\/api\/migracao\/lotes/, I.lote], [/^\/api\/(frota|frota-patrimonio|combustivel|sinistros)\b.*(veiculos|carros)/, I.carro], [/^\/api\/frota\//, I.carro],
  ];
  return { I, de: (caminho) => (regras.find(([re]) => re.test(caminho)) || [null, '1'])[1] };
}

/** Consultas que as telas fazem com filtro/pesquisa (o inventário só tem o caminho). */
export const EXTRAS = (I) => [
  '/api/financeiro/lancamentos.csv?status=&audience=cliente', // 212: exportação completa (27 mil linhas na base do ensaio)
  '/api/crm/customers?q=silva', '/api/crm/customers?q=ficticio', `/api/crm/customers?q=${I.doc}`, '/api/crm/customers?limit=200&offset=2000', '/api/busca?q=silva', '/api/busca-global?q=silva', '/api/busca-global?q=ENS',
  '/api/financeiro/lancamentos?status=&audience=cliente', '/api/financeiro/lancamentos?status=aberto&audience=cliente', '/api/financeiro/lancamentos?status=pago&audience=cliente', '/api/financeiro/lancamentos?status=&audience=fornecedor', '/api/financeiro/lancamentos?q=silva',
  '/api/faturamento/faturas?status=emitida', '/api/faturamento/faturas?status=paga', '/api/faturamento/faturas?q=silva', '/api/faturamento/a-faturar?origem=rac', '/api/faturamento/a-faturar?origem=multa',
  '/api/lion/reservations?status=aprovada', '/api/lion/reservations?q=silva', '/api/contracts?q=silva', '/api/frota/multas?status=', '/api/manutencao/os?status=', '/api/combustivel/abastecimentos',
  '/api/caixa/movimentacoes?from=2025-01-01&to=2026-12-31', '/api/caixa/fluxo?from=2026-01-01&to=2026-12-31', '/api/seguranca/auditoria?q=fatura', '/api/audit?limit=200', '/api/chats?filter=todas', '/api/chats?q=silva',
  '/api/reports?from=2025-01-01&to=2026-12-31', '/api/reports.csv?from=2025-01-01&to=2026-12-31', '/api/bi/painel?from=2025-01-01&to=2026-12-31', '/api/diretoria/painel?from=2025-01-01&to=2026-12-31',
  '/api/frota/rentabilidade?from=2025-01-01&to=2026-12-31', '/api/rent/mapa?days=60', '/api/rent/calendario?from=2026-12-01&days=60', `/api/crm/customers/${I.cliente}/360`,
];

/** Sessão de uma pessoa (cookie) e um GET cronometrado: { status, ms, bytes, linhas }. */
export async function entrar(base, username, password) {
  const r = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': UA }, body: JSON.stringify({ username, password, adiar: true }) });
  if (!r.ok) throw new Error(`login ${username}: ${r.status} ${await r.text()}`);
  return (r.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
}
export async function cronometrar(base, cookie, url, { metodo = 'GET', corpo = null, limite = 120000 } = {}) {
  const t0 = performance.now();
  try {
    const res = await fetch(base + url, { method: metodo, headers: { 'user-agent': UA, cookie, ...(corpo ? { 'content-type': 'application/json' } : {}) }, body: corpo ? JSON.stringify(corpo) : undefined, signal: AbortSignal.timeout(limite) });
    const buf = Buffer.from(await res.arrayBuffer());
    const ms = performance.now() - t0;
    let linhas = null;
    if (/json/.test(res.headers.get('content-type') || '') && buf.length < 60e6) {
      try { const j = JSON.parse(buf.toString('utf8')); const arr = Array.isArray(j) ? j : Object.values(j || {}).filter(Array.isArray).sort((a, b) => b.length - a.length)[0]; linhas = arr ? arr.length : null; } catch { /* não é JSON */ }
    }
    return { status: res.status, ms: Math.round(ms), bytes: buf.length, linhas };
  } catch (e) { return { status: 0, ms: Math.round(performance.now() - t0), bytes: 0, linhas: null, erro: e.message }; }
}

/** Mede todas as rotas GET (2 passadas; fica o MENOR tempo de cada uma). Devolve a lista ordenada pelo tempo. */
export async function medirRotas(E, { log = console.log, so = null } = {}) {
  const base = E.S.base; const cookie = await entrar(base, 'admin', 'admin123');
  const { I, de } = idsReais(E.ler);
  const urls = [];
  for (const r of rotasGet()) {
    if (NAO_MEDIR.test(r.caminho) || r.classe === 'publica') continue;
    const url = r.caminho.replace(/:fmt\b/g, 'csv').replace(/:(\w+)\??/g, (m, nome) => (/id$/i.test(nome) ? de(r.caminho) : nome === 'doc' ? I.doc : nome === 'origem' ? 'rac' : nome === 'kind' ? 'cliente' : 'x')).replace(/\*\w*/g, 'x');
    urls.push({ url, rota: r.caminho });
  }
  for (const u of EXTRAS(I)) urls.push({ url: u, rota: u, extra: true });
  const lista = so ? urls.filter((u) => so.some((s) => u.url.includes(s))) : urls;
  const res = [];
  for (const u of lista) {
    const a = await cronometrar(base, cookie, u.url);
    const b = a.status === 200 && a.ms > 150 ? await cronometrar(base, cookie, u.url) : a;
    res.push({ ...u, status: a.status, ms: Math.min(a.ms, b.ms), ms1: a.ms, bytes: a.bytes, linhas: a.linhas, erro: a.erro });
    if (a.ms > 1000 || a.status >= 500 || a.status === 0) log(`   ${a.status} ${String(Math.min(a.ms, b.ms)).padStart(6)} ms ${u.url}${a.linhas != null ? ` (${a.linhas} linhas, ${Math.round(a.bytes / 1024)} KB)` : ''}${a.erro ? ` — ${a.erro}` : ''}`);
  }
  res.sort((x, y) => y.ms - x.ms);
  return { rotas: res, ids: I };
}

const pct = (v, p) => { if (!v.length) return 0; const s = [...v].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]; };
const rssMb = (pid) => { try { return Math.round(Number(fs.readFileSync(`/proc/${pid}/status`, 'utf8').match(/VmRSS:\s+(\d+)/)[1]) / 1024); } catch { return null; } };
export const memoria = rssMb;

/**
 * 30 pessoas navegando por `minutos`: cada uma abre telas (listas, fichas, pesquisa, painéis) com 1 a 3 s entre um
 * clique e outro e, de vez em quando, grava algo leve (anotação na ficha, cotação). Devolve p50/p95/p99, erros e memória.
 */
export async function navegar(E, pessoas, { minutos = 5, log = console.log, senha = 'Ensaio@Mes2026' } = {}) {
  const base = E.S.base; const pid = E.S.child.pid;
  const { I } = idsReais(E.ler);
  const clientes = E.ler('SELECT id FROM customers ORDER BY id').map((r) => r.id);
  const reservas = E.ler('SELECT id FROM reservation_requests ORDER BY id DESC LIMIT 3000').map((r) => r.id);
  const carros = E.ler('SELECT id FROM fleet_vehicles ORDER BY id').map((r) => r.id);
  const conversas = E.ler('SELECT id FROM chats ORDER BY last_at DESC LIMIT 400').map((r) => r.id);
  const faturas = E.ler('SELECT id FROM invoices ORDER BY id DESC LIMIT 3000').map((r) => r.id);
  const nomes = ['silva', 'souza', 'maria', 'jose', 'ficticio', 'oliveira', 'santos', 'ana'];
  const de = (v) => v[Math.floor(Math.random() * v.length)];
  // o que cada perfil abre no dia a dia (rótulo → URL); telas sem permissão respondem 403 e contam como "sem acesso", não erro
  const TELAS = {
    comum: [['conversas', () => '/api/chats'], ['mensagens da conversa', () => `/api/chats/${encodeURIComponent(de(conversas))}/messages`], ['clientes (lista)', () => '/api/crm/customers'], ['clientes (pesquisa)', () => `/api/crm/customers?q=${de(nomes)}`], ['ficha do cliente', () => `/api/crm/customers/${de(clientes)}`],
      ['reservas (lista)', () => '/api/lion/reservations'], ['reserva (ficha)', () => `/api/lion/reservations/${de(reservas)}`], ['tarefas', () => '/api/tarefas'], ['eu', () => '/api/me'], ['catálogo', () => '/api/lion/catalog']],
    gerente_comercial: [['contratos', () => '/api/contracts'], ['mapa de disponibilidade', () => '/api/rent/mapa'], ['painel comercial', () => '/api/lion/dashboard'], ['locações', () => '/api/rent/locacoes']],
    frota: [['frota (lista)', () => '/api/frota/veiculos'], ['ficha do carro', () => `/api/frota/veiculos/${de(carros)}`], ['OS', () => '/api/manutencao/os'], ['multas', () => '/api/frota/multas'], ['painel da frota', () => '/api/frota/painel']],
    financeiro: [['financeiro (lista)', () => '/api/financeiro/lancamentos?status=&audience=cliente'], ['faturas', () => '/api/faturamento/faturas'], ['fatura (ficha)', () => `/api/faturamento/faturas/${de(faturas)}`], ['caixa', () => '/api/caixa/contas'], ['a faturar', () => '/api/faturamento/a-faturar?origem=rac'], ['inadimplência', () => '/api/cobranca/painel']],
    balcao: [['locações', () => '/api/rent/locacoes'], ['frota (lista)', () => '/api/frota/veiculos'], ['contratos', () => '/api/contracts']],
  };
  const fim = Date.now() + minutos * 60000;
  const lat = []; const porTela = {}; const erros = []; let semAcesso = 0; let gravacoes = 0;
  const mem = []; const amostra = setInterval(() => mem.push(rssMb(pid)), 5000);
  async function pessoa(p) {
    let cookie;
    try { cookie = await entrar(base, p.username, senha); } catch (e) { erros.push(`login ${p.username}: ${e.message}`); return; }
    const telas = [...TELAS.comum, ...(TELAS[p.perfil] || [])];
    await new Promise((r) => setTimeout(r, Math.random() * 3000));
    while (Date.now() < fim) {
      const grava = Math.random() < 0.06;
      const [rotulo, url] = grava ? ['gravar anotação na ficha', () => `/api/crm/customers/${de(clientes)}/notes`] : de(telas);
      const r = await cronometrar(base, cookie, url(), grava ? { metodo: 'POST', corpo: { text: 'Cliente ligou para confirmar a reserva (ensaio de carga).', kind: 'nota' } } : {});
      if (r.status === 403 || r.status === 404) semAcesso++;
      else if (r.status >= 400 || r.status === 0) erros.push(`${rotulo}: ${r.status} ${r.erro || ''}`);
      else { lat.push(r.ms); (porTela[rotulo] ||= []).push(r.ms); if (grava) gravacoes++; }
      await new Promise((res) => setTimeout(res, 1000 + Math.random() * 2000));
    }
  }
  const t0 = Date.now();
  await Promise.all(pessoas.map(pessoa));
  clearInterval(amostra);
  const telas = Object.entries(porTela).map(([k, v]) => ({ tela: k, n: v.length, p50: pct(v, 50), p95: pct(v, 95), max: Math.max(...v) })).sort((a, b) => b.p95 - a.p95);
  const out = { pessoas: pessoas.length, minutos, segundos: Math.round((Date.now() - t0) / 1000), pedidos: lat.length, por_segundo: Math.round(lat.length / ((Date.now() - t0) / 1000) * 10) / 10, p50: pct(lat, 50), p95: pct(lat, 95), p99: pct(lat, 99), max: lat.length ? Math.max(...lat) : 0, erros: erros.length, exemplos_de_erro: [...new Set(erros)].slice(0, 8), sem_acesso: semAcesso, gravacoes, memoria_mb: { inicio: mem[0] ?? null, pico: mem.length ? Math.max(...mem.filter(Boolean)) : null, fim: mem.at(-1) ?? null }, telas };
  log(`   ${out.pessoas} pessoas por ${out.segundos} s: ${out.pedidos} pedidos (${out.por_segundo}/s), p50 ${out.p50} ms, p95 ${out.p95} ms, p99 ${out.p99} ms, máx ${out.max} ms; ${out.erros} erro(s); memória ${JSON.stringify(out.memoria_mb)} MB`);
  return out;
}
