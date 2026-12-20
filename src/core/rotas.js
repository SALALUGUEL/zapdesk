// ---------------------------------------------------------------------------
// 138 (SAL Security, rodada 4): lista de TODAS as rotas registradas no app Express (método + caminho completo),
// usada pela varredura automática de segurança (test/seguranca-rotas.test.js). Percorre a pilha do roteador do
// Express 5 (pacote router 2.x): camadas com `route` são rotas; camadas cujo `handle` tem `stack` são roteadores
// montados com app.use(prefixo, router) — o prefixo fica em `rawPath`.
// Só leitura: não muda nada no app. O servidor grava a lista num arquivo apenas quando a variável de ambiente
// ZAPDESK_ROTAS_ARQUIVO é informada (só nos testes).
// ---------------------------------------------------------------------------

const join = (a, b) => (`${a}/${b}`).replace(/\/+/g, '/').replace(/(.)\/$/, '$1');
const asPaths = (p) => (Array.isArray(p) ? p : [p]).filter((x) => typeof x === 'string');

function walk(stack, prefix, out, depth = 0) {
  if (!Array.isArray(stack) || depth > 8) return;
  for (const layer of stack) {
    if (layer.route) {
      const methods = Object.keys(layer.route.methods || {}).filter((m) => layer.route.methods[m] && m !== '_all').map((m) => m.toUpperCase());
      if (layer.route.methods?._all) methods.push('ALL');
      for (const p of asPaths(layer.route.path)) for (const m of methods) out.push({ method: m, path: join(prefix, p) });
    } else if (layer.handle && Array.isArray(layer.handle.stack)) {
      const paths = asPaths(layer.rawPath);
      for (const p of (paths.length ? paths : ['/'])) walk(layer.handle.stack, join(prefix, p), out, depth + 1);
    }
  }
}

/** [{ method, path }] de todas as rotas do app (sem repetição), em ordem de registro. */
export function listRoutes(app) {
  const out = [];
  walk(app?.router?.stack || app?._router?.stack, '', out);
  const seen = new Set();
  return out.filter((r) => { const k = `${r.method} ${r.path}`; if (seen.has(k)) return false; seen.add(k); return true; });
}
