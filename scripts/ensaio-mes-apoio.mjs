// Frente 207 — apoio do ENSAIO GERAL (scripts/ensaio-mes.mjs): servidor de verdade com o relógio de teste, um cliente
// HTTP por pessoa (cada ação é feita por quem a faria) e o caderno de conferências. Ferramenta de quem desenvolve:
// não roda no servidor, não entra em `npm test` nem na imagem. Dados 100% fictícios (CPF/CNPJ gerados aqui, com dígito
// verificador válido e sem dono; placas ENS…; nomes "Cliente Ensaio …").
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fixarRelogio } from '../test/apoio-relogio.js';
import { subirServidor, UA, RAIZ, comUmaNovaTentativa, podeRepetir, codigoDaQueda } from './ambiente-local.mjs';

export const DIA = 86400;
/** Dia (AAAA-MM-DD) de um instante em segundos, no horário de Cuiabá (UTC-4). */
export const diaDe = (ts) => new Date((ts - 4 * 3600) * 1000).toISOString().slice(0, 10);
/** Instante (segundos) de 'AAAA-MM-DD' às HH:MM de Cuiabá. */
export const ts = (dia, hora = '09:00') => Math.floor(Date.parse(`${dia}T${hora}:00-04:00`) / 1000);
export const reais = (c) => `R$ ${(Number(c || 0) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const dec = (c) => (Number(c) / 100).toFixed(2); // "1234.56" para os campos de valor

/** CPF fictício nº n (dígitos verificadores válidos). */
export function cpf(n) {
  const b = String(111222300 + n * 1013).padStart(9, '0').slice(0, 9).split('').map(Number);
  const dv = (a) => { const s = a.reduce((t, d, i) => t + d * (a.length + 1 - i), 0); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  const d1 = dv(b); const d2 = dv([...b, d1]);
  return [...b, d1, d2].join('');
}
/** CNPJ fictício nº n (dígitos verificadores válidos). */
export function cnpj(n) {
  const b = `${String(40100200 + n * 37).padStart(8, '0')}0001`.split('').map(Number);
  const dv = (a) => { const p = a.length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]; const r = a.reduce((t, d, i) => t + d * p[i], 0) % 11; return r < 2 ? 0 : 11 - r; };
  const d1 = dv(b); const d2 = dv([...b, d1]);
  return [...b, d1, d2].join('');
}

const pausa = (ms) => new Promise((r) => setTimeout(r, ms));

/** Erro de uma chamada que deveria ter dado certo (o roteiro para: o número seguinte dependeria dela). */
export class Recusa extends Error {
  constructor(quem, metodo, url, status, body) { super(`${quem} ${metodo} ${url} → ${status} ${JSON.stringify(body).slice(0, 500)}`); this.status = status; this.body = body; }
}

/**
 * O ambiente do ensaio: um DATA_DIR, o servidor de verdade (reiniciado a cada "dia" com o relógio naquele instante) e
 * as pessoas. `S.de('ana.atendente')` devolve o cliente HTTP daquela pessoa.
 */
export async function ambiente(dataDir, { senha = 'Ensaio@Mes2026', log = () => {} } = {}) {
  const S = { dataDir, base: null, child: null, out: null, pessoas: {}, senhas: { admin: 'admin123' }, agora: null, chamadas: 0, porPessoa: {} };

  async function parar() {
    const c = S.child; S.child = null;
    if (!c || c.exitCode != null) return;
    const fim = new Promise((r) => c.once('exit', r));
    c.kill('SIGTERM');
    await Promise.race([fim, pausa(8000)]);
    if (c.exitCode == null && c.signalCode == null) c.kill('SIGKILL');
  }
  /** Leva o relógio (deste processo e do servidor) para `iso` — ex. '2026-12-05T09:00:00-04:00' — reiniciando o servidor. */
  async function irPara(iso) {
    await parar();
    fixarRelogio(iso);
    const s = await subirServidor(dataDir, { demo: true });
    S.child = s.child; S.base = s.base; S.out = s.out; S.agora = iso;
    for (const u of Object.keys(S.pessoas)) S.pessoas[u].cookie = null; // a sessão é refeita no primeiro uso
    log(`— relógio em ${iso} (servidor ${s.base}, PID ${s.child.pid})`);
  }
  async function entrar(username) {
    const r = await fetch(`${S.base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': UA }, body: JSON.stringify({ username, password: S.senhas[username] || senha, adiar: true }) });
    if (!r.ok) throw new Error(`login ${username}: ${r.status} ${await r.text()}`);
    return (r.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
  }
  /** Chamada crua: { status, body, texto, tipo }. Nunca lança por status. */
  async function chamar(username, metodo, url, corpo) {
    const p = (S.pessoas[username] ||= { cookie: null });
    if (!p.cookie) p.cookie = await entrar(username);
    const form = corpo instanceof FormData;
    // 224 (P-222b): o roteiro lê o banco e gera arquivos sem devolver a vez ao Node por vários segundos; nesse tempo o servidor
    // fecha a conexão parada e o Node só fica sabendo quando volta a olhar a rede. Uma volta pela rede antes de cada pedido
    // deixa o Node descartar a conexão fechada em vez de escrever nela.
    await new Promise((r) => setTimeout(r, 0)); await new Promise((r) => setImmediate(r));
    // 224 (P-222b): uma nova tentativa (só uma) quando a conexão ociosa caiu — leitura sempre; envio só com EPIPE (o pedido nem saiu)
    const res = await comUmaNovaTentativa(() => fetch(S.base + url, { method: metodo, headers: { ...(form ? {} : { 'content-type': 'application/json' }), 'user-agent': UA, cookie: p.cookie }, body: corpo == null ? undefined : (form ? corpo : JSON.stringify(corpo)) }),
      { pode: (e) => podeRepetir(metodo, e), aviso: (e) => { S.novasTentativas = (S.novasTentativas || 0) + 1; log(`   (a conexão caiu em ${metodo} ${url.split('?')[0]}: ${codigoDaQueda(e) || e.message} — nova tentativa, uma vez)`); } });
    const buf = Buffer.from(await res.arrayBuffer());
    const tipo = res.headers.get('content-type') || '';
    const texto = /pdf|octet|zip|spreadsheet|image/.test(tipo) ? '' : buf.toString('utf8');
    let body; try { body = JSON.parse(texto); } catch { body = { _texto: texto.slice(0, 400) }; }
    S.chamadas++;
    if (metodo !== 'GET') S.porPessoa[username] = (S.porPessoa[username] || 0) + 1;
    return { status: res.status, body, texto, tipo, bytes: buf };
  }
  /** Cliente de uma pessoa. get/post/put/del devolvem o corpo e LANÇAM se o servidor recusar; `tenta` devolve { status, body }. */
  function de(username) {
    const exige = (metodo) => async (url, corpo) => {
      const r = await chamar(username, metodo, url, corpo ?? (metodo === 'GET' || metodo === 'DELETE' ? null : {}));
      if (r.status >= 400) throw new Recusa(username, metodo, url, r.status, r.body);
      return r.body;
    };
    return {
      nome: username,
      get: exige('GET'), post: exige('POST'), put: exige('PUT'), del: exige('DELETE'),
      tenta: (metodo, url, corpo) => chamar(username, metodo, url, corpo ?? (metodo === 'GET' ? null : {})),
      cru: (url) => chamar(username, 'GET', url, null),
    };
  }
  /** O banco, só para LER nas conferências (as gravações são todas pela API). */
  function banco() {
    const Database = createRequire(path.join(RAIZ, 'package.json'))('better-sqlite3');
    return new Database(path.join(dataDir, 'zapdesk.db'), { readonly: true, fileMustExist: true });
  }
  function ler(sql, ...args) { const d = banco(); try { return d.prepare(sql).all(...args); } finally { d.close(); } }
  return { S, irPara, parar, de, chamar, ler, um: (sql, ...a) => ler(sql, ...a)[0] };
}

/** Caderno de conferências: cada invariante com a conta escrita. */
export function caderno(log = console.log) {
  const linhas = [];
  const achados = [];
  return {
    linhas, achados,
    /** `fecha` verdadeiro/falso; `conta` = a conta por extenso. */
    confere(invariante, conta, fecha, obs = '') {
      linhas.push({ invariante, conta, fecha: !!fecha, obs });
      log(`${fecha ? '  ✔' : '  ✘'} ${invariante}: ${conta}${obs ? ` — ${obs}` : ''}`);
      return !!fecha;
    },
    igual(invariante, rotuloA, a, rotuloB, b, obs = '') {
      return this.confere(invariante, `${rotuloA} ${reais(a)} = ${rotuloB} ${reais(b)}`, Number(a) === Number(b), Number(a) === Number(b) ? obs : `${obs} diferença ${reais(a - b)}`.trim());
    },
    achado(tipo, texto) { achados.push({ tipo, texto }); log(`  ⚠ [${tipo}] ${texto}`); },
    relatorio() {
      const t = ['| Invariante | Conta | Fecha? | Observação |', '|---|---|---|---|', ...linhas.map((l) => `| ${l.invariante} | ${l.conta} | ${l.fecha ? 'sim' : '**NÃO**'} | ${l.obs || ''} |`)];
      const a = achados.map((x) => `- [${x.tipo}] ${x.texto}`);
      return `${t.join('\n')}\n\n${a.length ? `Achados:\n${a.join('\n')}\n` : ''}`;
    },
    salvar(arq) { fs.writeFileSync(arq, this.relatorio()); },
  };
}

/**
 * Agenda do mês: cada história (uma locação, um contrato de frota, uma compra…) é escrita em linha reta e espera os
 * dias com `await em('2026-12-05')`. A agenda leva o relógio dia a dia (reiniciando o servidor naquele dia, às 17h de
 * Cuiabá) e roda UMA história por vez, na ordem em que pediram o dia — nada acontece em paralelo.
 */
export function agenda(E, { hora = '17:00', log = () => {}, ate = '9999-12-31' } = {}) {
  const fila = []; const historias = []; const erros = [];
  let seq = 0; let avisar = null; let hoje = null;
  const estacionar = () => { const a = avisar; avisar = null; a?.(); };
  const em = (dia) => new Promise((resolve) => { fila.push({ dia, seq: seq++, resolve }); estacionar(); });
  const historia = (nome, fn) => { historias.push({ nome, fn }); };
  async function rodar() {
    const iniciar = (h) => new Promise((r) => { avisar = r; Promise.resolve().then(h.fn).then(estacionar, (e) => { erros.push({ nome: h.nome, erro: e }); log(`  ✘ história "${h.nome}" parou: ${e.message}`); estacionar(); }); });
    for (const h of historias) await iniciar(h);
    while (fila.length) {
      fila.sort((a, b) => (a.dia < b.dia ? -1 : a.dia > b.dia ? 1 : a.seq - b.seq));
      const w = fila.shift();
      if (w.dia > ate) continue; // a história fica parada (--ate)
      if (w.dia !== hoje) { await E.irPara(`${w.dia}T${hora}:00-04:00`); hoje = w.dia; }
      await new Promise((r) => { avisar = r; w.resolve(); });
    }
    return erros;
  }
  return { em, historia, rodar, erros, get hoje() { return hoje; } };
}
