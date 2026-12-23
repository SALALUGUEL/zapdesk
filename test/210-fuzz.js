// Frente 210 — entradas inesperadas para a varredura "nenhuma rota responde 500" (não é teste).
import { preencher, pedir, vazouInterno } from './210-apoio.js';

const G = 'A'.repeat(4000); // 60 campos × 4 mil caracteres ≈ 240 KB (abaixo do teto de 1 MB do corpo)
const CAMPOS = ['name', 'title', 'description', 'notes', 'reason', 'text', 'q', 'email', 'phone', 'doc', 'plate', 'value', 'amount_cents', 'date', 'due_date', 'start_at', 'end_at', 'from', 'to',
  'id', 'ids', 'items', 'customer_id', 'vehicle_id', 'reservation_id', 'contract_id', 'unit_id', 'user_id', 'status', 'kind', 'type', 'key', 'month', 'year', 'password', 'username', 'code', 'token', 'file', 'body', 'message', 'justification', 'decision', 'on', 'data', 'list', 'rows', 'lines', 'payload', 'method', 'paid_at', 'km', 'category', 'model_id', 'entity', 'action'];
const corpoGigante = Object.fromEntries(CAMPOS.map((c) => [c, G]));
const corpoTorto = Object.fromEntries(CAMPOS.map((c, i) => [c, [{}, [], null, -1, 'x', 1e308, true, [[1]], { a: { b: 1 } }, "'; DROP TABLE users; --", '<script>alert(1)</script>', '../../etc/passwd', 0, '9999-99-99'][i % 14]]));
// aspas nos VALORES e também nos NOMES dos campos (um UPDATE montado com os nomes que vêm do pedido quebraria aqui)
const corpoSql = { ...Object.fromEntries(CAMPOS.map((c) => [c, "x' OR '1'='1"])), "x' = 1 --": 1, 'name" = 1; --': 'x', 'id = id; DROP TABLE users; --': 1, 'a, b) VALUES (1); --': 1 };
const QS = `?q=${'%27'.repeat(40)}%22%3Cscript%3E&id=abc&page=-1&limit=999999999&per_page=1e9&from=xx&to=9999-99-99&month=13&year=abc&start=x&end=y&status[]=1&unit_id=abc&customer_id=%27&vehicle_id[a]=1&sort=id;drop&order=%27&format=xx&de=x&ate=y&mes=2026-99&data=x&periodo=x&tipo=%27&kind=%27`;

/** As variações pedidas a cada rota. */
export const VARIACOES = [
  { nome: 'id inexistente + corpo vazio {}', url: (p) => preencher(p, '999999999', 'x'), opt: { body: {} } },
  { nome: 'id de texto + sem corpo', url: (p) => preencher(p, 'abc', '%27x%22'), opt: { raw: '' } },
  { nome: 'JSON malformado', url: (p) => preencher(p, '1', 'x'), opt: { raw: '{"a":' }, soEscrita: true, espera: 400 },
  { nome: 'campos gigantes', url: (p) => preencher(p, '0', G.slice(0, 300)), opt: { body: corpoGigante } },
  { nome: 'tipos trocados', url: (p) => preencher(p, '-1', '..%2F..%2Fetc') + QS, opt: { body: corpoTorto } },
  { nome: 'aspas em tudo', url: (p) => preencher(p, "1%27", "x%27%20OR%201=1") + "?q=%27&id=%27", opt: { body: corpoSql } },
];

// Rotas chamadas por MÁQUINAS (Meta, gateway, cliente MCP), nunca pela tela: a resposta curta em inglês do protocolo é esperada.
export const MAQUINA = /^\/(webhooks|mcp)(\/|$)/;
const INGLES = /^(Not Found|Bad Request|Internal Server Error|Unauthorized|Forbidden)$|Cannot (GET|POST|PUT|PATCH|DELETE) |<pre>|<title>Error<\/title>/;

/** Confere uma resposta: devolve o texto do problema ou null. */
export function problema(res, v, { maquina = false } = {}) {
  if (typeof res.status !== 'number') return `sem resposta (${res.status})`;
  if (res.status === 500) return `500: ${res.text.slice(0, 160).replace(/\s+/g, ' ')}`;
  if (res.status > 504) return `${res.status}: ${res.text.slice(0, 120)}`;
  if (res.status >= 400) {
    const vz = vazouInterno(res.text);
    if (vz) return `${res.status} revela detalhe interno ("${vz}"): ${res.text.slice(0, 200).replace(/\s+/g, ' ')}`;
    if (!maquina && INGLES.test(res.text.slice(0, 600))) return `${res.status} com página/mensagem padrão em inglês: ${res.text.slice(0, 80).replace(/\s+/g, ' ')}`;
    if (res.status >= 500 && !maquina) { try { if (!JSON.parse(res.text).error) return `${res.status} sem mensagem`; } catch { return `${res.status} sem JSON: ${res.text.slice(0, 80)}`; } }
  }
  if (v?.espera && res.status !== v.espera && ![401, 403, 404, 405, 413, 429].includes(res.status)) return `esperado ${v.espera}, veio ${res.status}: ${res.text.slice(0, 100)}`;
  return null;
}

export async function varrer(base, rotas, cookie, { pular = () => false, relogin } = {}) {
  const achados = []; const contagem = {};
  let ck = cookie;
  for (const r of rotas) {
    if (pular(r)) continue;
    for (const v of VARIACOES) {
      if (v.soEscrita && ['GET', 'HEAD', 'ALL'].includes(r.method)) continue;
      const url = v.url(r.path);
      let res = await pedir(base, r.method, url, { cookie: ck, ...v.opt });
      if (res.status === 401 && relogin && ck) { ck = await relogin(); res = await pedir(base, r.method, url, { cookie: ck, ...v.opt }); }
      contagem[res.status] = (contagem[res.status] || 0) + 1;
      const p = problema(res, v, { maquina: MAQUINA.test(r.path) });
      if (p) achados.push(`${r.method} ${r.path} [${v.nome}] → ${p}`);
    }
  }
  return { achados, contagem };
}
