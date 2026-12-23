// Frente 210 — leitura dos arquivos de tela (public/*.js) atrás de texto de usuário colocado no HTML sem escapar.
// Não executa nada: separa os textos-modelo (`...${x}...`) que montam HTML e olha cada ${...}.
// "Suspeito" = campo de um registro colocado cru (ex.: ${c.name}) num modelo que tem marcação HTML. Fragmentos de HTML
// já prontos (variáveis soltas), funções (que escapam por dentro), números e textos fixos não entram.

/** Quebra o fonte em textos-modelo; devolve [{ estatico, exprs: [{ texto, linha }], html }] (os aninhados também). */
export function modelos(src) {
  const out = [];
  let i = 0; let linha = 1;
  const n = src.length;
  function pular(fim) { // string comum
    i++;
    while (i < n && src[i] !== fim) { if (src[i] === '\\') i++; if (src[i] === '\n') linha++; i++; }
    i++;
  }
  function modelo(paiHtml) {
    const m = { estatico: '', exprs: [], html: false, linha, filhos: [] };
    i++;
    while (i < n && src[i] !== '`') {
      if (src[i] === '\\') { m.estatico += src[i + 1] || ''; i += 2; continue; }
      if (src[i] === '$' && src[i + 1] === '{') {
        i += 2; const ini = i; const l0 = linha; let prof = 1;
        while (i < n && prof > 0) {
          const c = src[i];
          if (c === '`') { m.filhos.push(modelo(true)); continue; }
          if (c === "'" || c === '"') { pular(c); continue; }
          if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue; }
          if (c === '{') prof++; else if (c === '}') prof--;
          if (c === '\n') linha++;
          i++;
        }
        m.exprs.push({ texto: src.slice(ini, i - 1), linha: l0, antes: m.estatico.slice(-80) });
        m.estatico += '\u0000';
        continue;
      }
      if (src[i] === '\n') linha++;
      m.estatico += src[i]; i++;
    }
    i++;
    m.html = /<\/?[a-zA-Z][^>]*>|<[a-zA-Z]+\s/.test(m.estatico) || (paiHtml === 'html');
    out.push(m);
    return m;
  }
  while (i < n) {
    const c = src[i];
    if (c === '`') { modelo(false); continue; }
    if (c === "'" || c === '"') { pular(c); continue; }
    if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') { while (i < n && !(src[i] === '*' && src[i + 1] === '/')) { if (src[i] === '\n') linha++; i++; } i += 2; continue; }
    if (c === '\n') linha++;
    i++;
  }
  return out;
}

const NUMERICO = /(^|[._?])(id|length|count|total|qty|qtd|size|page|pages|index|idx|i|n|pct|percent|cents|centavos|km|days|dias|year|ano|month|mes|position|order|seq|version|versao|score|nota|width|height|colspan|rows|cols|w|h|x|y|min|max|step|limit|offset)$|(_id|_cents|_at|_count|_pct|_km|_bp|_e4|_qty|_days|_dias|Id|Count|Cents|Total|Pct)$/;
/** Partes de uma expressão que podem ir para a tela: abre ternário, ||, &&, ?? no nível de cima. */
function saidas(e) {
  e = e.trim();
  while (e.startsWith('(') && fechaNoFim(e)) e = e.slice(1, -1).trim();
  let prof = 0; let asp = null;
  for (let k = 0; k < e.length; k++) {
    const c = e[k];
    if (asp) { if (c === '\\') k++; else if (c === asp) asp = null; continue; }
    if (c === "'" || c === '"' || c === '`') { asp = c; continue; }
    if ('([{'.includes(c)) prof++; else if (')]}'.includes(c)) prof--;
    if (prof !== 0) continue;
    if (c === '?' && e[k + 1] !== '.' && e[k + 1] !== '?') {
      // ternário: acha o ':' do mesmo nível
      let p2 = 0; let a2 = null; let q = 0;
      for (let j = k + 1; j < e.length; j++) {
        const d = e[j];
        if (a2) { if (d === '\\') j++; else if (d === a2) a2 = null; continue; }
        if (d === "'" || d === '"' || d === '`') { a2 = d; continue; }
        if ('([{'.includes(d)) p2++; else if (')]}'.includes(d)) p2--;
        if (p2 !== 0) continue;
        if (d === '?' && e[j + 1] !== '.' && e[j + 1] !== '?') q++;
        if (d === ':') { if (q === 0) return [...saidas(e.slice(k + 1, j)), ...saidas(e.slice(j + 1))]; q--; }
      }
      return [e];
    }
    if ((c === '|' && e[k + 1] === '|') || (c === '?' && e[k + 1] === '?')) return [...saidas(e.slice(0, k)), ...saidas(e.slice(k + 2))];
    if (c === '&' && e[k + 1] === '&') return saidas(e.slice(k + 2));
  }
  return [e];
}
function fechaNoFim(e) {
  let prof = 0; let asp = null;
  for (let k = 0; k < e.length; k++) {
    const c = e[k];
    if (asp) { if (c === '\\') k++; else if (c === asp) asp = null; continue; }
    if (c === "'" || c === '"' || c === '`') { asp = c; continue; }
    if (c === '(') prof++; else if (c === ')') { prof--; if (prof === 0 && k < e.length - 1) return false; }
  }
  return e.endsWith(')');
}
/** A parte é um campo de registro colocado cru? (a.b, a?.b, a.b.c, a[b]) */
function campoCru(p) {
  p = p.trim();
  if (!/^[A-Za-z_$][\w$]*(\??\.[A-Za-z_$][\w$]*|\[[^\]]+\])+$/.test(p)) return false;
  if (NUMERICO.test(p)) return false;
  if (/(html|Html|HTML|svg|Svg|icon|Icon|icone|badge|chip|markup|tpl|template)$/.test(p)) return false; // fragmento pronto
  if (/^(this|window|document|location|Math|Number|CSS|state\.ui|ui)\b/.test(p)) return false;
  return true;
}
/** Suspeitos de um arquivo: [{ linha, expr, antes }] */
export function suspeitos(src) {
  const out = [];
  for (const m of modelos(src)) {
    if (!m.html) continue;
    for (const x of m.exprs) for (const p of saidas(x.texto)) if (campoCru(p)) out.push({ linha: x.linha, expr: p.trim(), antes: x.antes.replace(/\s+/g, ' ').slice(-50) });
  }
  return out;
}

/** Campo cru cujo NOME parece texto digitado por alguém (nome, descrição, motivo, placa, e-mail…). */
export const NOME_DE_TEXTO = /(name|nome|title|titulo|descri|notes?|obs|text|texto|reason|motivo|email|phone|plate|placa|message|msg|subject|assunto|address|endereco|city|cidade|doc|label|summary|resumo|comment|coment|model|modelo|brand|marca|customer|cliente|supplier|fornecedor|user|usuario|who|by|author|autor|file|arquivo|number|numero|code|codigo|protocol)\w*$/i;

/** Rotas que recebem arquivo, lidas do fonte: [{ arquivo, method, sub, campo }] (campo = nome do campo do arquivo). */
export function rotasDeEnvio(fontes) {
  const out = [];
  for (const [arquivo, src] of Object.entries(fontes)) {
    const apelido = {};
    for (const m of src.matchAll(/(?:const|let)\s+(\w+)\s*=[^\n]*?\.(?:single|array)\('(\w+)'/g)) apelido[m[1]] = m[2];
    for (const linha of src.split('\n')) {
      const r = /\b(?:r|app|router)\.(post|put|patch)\(\s*'([^']+)'/.exec(linha);
      if (!r) continue;
      let campo = (/\.(?:single|array)\('(\w+)'/.exec(linha) || [])[1];
      if (!campo) for (const [a, c] of Object.entries(apelido)) if (new RegExp(`[,(]\\s*${a}\\s*[,)]`).test(linha)) campo = c;
      if (campo) out.push({ arquivo, method: r[1].toUpperCase(), sub: r[2], campo });
    }
  }
  return out;
}

/** Textos-modelo de SQL com valor do pedido colocado direto (req.…, body, query, params): [{ linha, expr }] */
export function sqlComPedido(src) {
  const out = [];
  for (const m of modelos(src)) {
    if (!/\b(SELECT\s|INSERT INTO|UPDATE\s+\w+\s+SET|DELETE FROM|\sWHERE\s|ORDER BY|PRAGMA)\b/.test(m.estatico)) continue;
    for (const x of m.exprs) {
      const t = x.texto.trim();
      if (/^[^?:]*\?[^.?]/.test(t) && !/^\s*(req|body|query|params)\b[^?]*$/.test(t)) { // condição ? 'trecho fixo' : '' — só o que SAI interessa
        const partes = t.split(/\?|:/).slice(1).join(' ');
        if (/\b(req\.(body|query|params)|body\.|query\.|params\.)/.test(partes.replace(/'[^']*'|"[^"]*"|`[^`]*`/g, ''))) out.push({ linha: x.linha, expr: t.slice(0, 90) });
        continue;
      }
      if (/\b(req\.(body|query|params|headers)|(^|[^\w.])(body|query|params)\.)/.test(t) && !/^(Number|parseInt|Math\.\w+)\(/.test(t)) out.push({ linha: x.linha, expr: t.slice(0, 90) });
    }
  }
  return out;
}
