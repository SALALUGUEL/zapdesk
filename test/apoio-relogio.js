// Apoio dos testes: RELÓGIO FIXO. Não é um teste (não termina em .test.js).
//
// 189 (instabilidade da suíte): vários testes foram escritos com datas absolutas ("vence em 31/01/2027", "ciclo de
// 01/12/2026 a 01/01/2027", "janeiro a novembro deste ano") e, ao mesmo tempo, usam o "hoje" do sistema. Passam no dia
// em que foram escritos e passam a falhar quando o calendário anda (virada do mês, do ano, uma data que deixa de ser
// futura) — sem defeito nenhum no código — e aí NENHUMA publicação entra no ar, porque o build só troca a versão com
// todos os testes passando.
//
// Quem depende do calendário fixa o relógio no começo do arquivo:
//     import { fixarRelogio } from './apoio-relogio.js';
//     fixarRelogio('2026-12-22T10:00:00-04:00');   // antes de qualquer conta com data
// A partir daí `new Date()` e `Date.now()` começam naquele instante e CONTINUAM ANDANDO (um segundo dura um segundo:
// esperas, validade de sessão e ordem dos registros funcionam como sempre); só o "que dia é hoje" deixa de depender
// do dia em que a suíte roda. `new Date(valor)`, `Date.parse` e `Date.UTC` não mudam. setTimeout/setInterval não mudam.
//
// Processos filhos (o servidor de verdade de test/e2e-servidor.js e test/apoio-servidor.js) recebem o MESMO relógio:
// fixarRelogio grava o deslocamento em ZAPDESK_TESTE_RELOGIO_MS e pede ao Node do filho para carregar este arquivo
// antes de tudo (NODE_OPTIONS --import), que então aplica o deslocamento. Só existe na pasta test/ — a imagem de
// produção apaga essa pasta depois de rodar os testes.
//
// 211 (P-189c) — o relógio do BANCO acompanha: os gatilhos que gravam "agora" pelo SQLite (strftime('%s','now') — a data
// da última troca de senha da migração 176 e o histórico de situação da 187) usavam o relógio de verdade, e por isso os
// testes de troca/expiração de senha não podiam ser validados em datas simuladas. Com o relógio fixado, toda conexão
// better-sqlite3 deste processo (e dos filhos) ganha a função zapdesk_teste_agora() — o "agora" do relógio dos testes —
// e o texto strftime('%s','now') é trocado por ela ao preparar/executar o SQL (inclusive ao criar o gatilho). Só existe
// na pasta test/; em produção nada muda. Limite: date('now')/datetime('now') escritos em SQL não são trocados (o código
// de src/ não usa; o teste test/211-g-relogio-ano-todo.test.js cobra isso).
import { pathToFileURL, fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const REAL = globalThis.__zapdeskDateReal || Date;
globalThis.__zapdeskDateReal = REAL;

const AGORA_SQL = /strftime\(\s*'%s'\s*,\s*'now'\s*\)/gi;
let bancoLigado = false;
/** 211 (P-189c): liga o relógio dos testes ao SQLite (uma vez por processo). Ver o comentário do alto. */
function relogioDoBanco() {
  if (bancoLigado) return;
  bancoLigado = true;
  let Database;
  try { Database = createRequire(import.meta.url)('better-sqlite3'); } catch { return; } // processo sem o banco: nada a fazer
  const comFuncao = new WeakSet();
  const registrar = (db) => {
    if (comFuncao.has(db)) return;
    try { db.function('zapdesk_teste_agora', { deterministic: false }, () => Math.floor(globalThis.Date.now() / 1000)); comFuncao.add(db); } catch { /* conexão ocupada ou fechada: tenta na próxima */ }
  };
  for (const metodo of ['prepare', 'exec']) {
    const original = Database.prototype[metodo];
    Database.prototype[metodo] = function relogioDosTestes(sql, ...resto) {
      registrar(this);
      return original.call(this, typeof sql === 'string' ? sql.replace(AGORA_SQL, 'zapdesk_teste_agora()') : sql, ...resto);
    };
  }
}

function instalar(offMs) {
  relogioDoBanco();
  const relogio = () => REAL.now() + offMs;
  // 211 (P-189d): teste que PARA o relógio ("Date.now = () => fixo") continua valendo com a data simulada — a troca fica
  // guardada aqui e é desfeita quando o teste devolve o Date.now que tinha pegado antes.
  let trocado = null;
  const agora = () => (trocado ? trocado() : relogio());
  globalThis.Date = new Proxy(REAL, {
    construct(alvo, args, novo) { return Reflect.construct(alvo, args.length ? args : [agora()], novo === globalThis.Date ? alvo : novo); },
    apply() { return new REAL(agora()).toString(); },
    get(alvo, chave, rec) { return chave === 'now' ? (trocado || relogio) : Reflect.get(alvo, chave, rec); },
    set(alvo, chave, valor, rec) { if (chave !== 'now') return Reflect.set(alvo, chave, valor, rec); trocado = valor === relogio ? null : valor; return true; },
  });
}

/**
 * Fixa o "agora" deste processo (e dos processos que ele subir) em `iso` — um instante com fuso, ex.
 * '2026-12-22T10:00:00-04:00'. Devolve o instante em milissegundos.
 */
export function fixarRelogio(iso) {
  const alvo = REAL.parse(iso);
  if (!Number.isFinite(alvo) || !/(Z|[+-]\d\d:\d\d)$/.test(String(iso))) throw new Error(`fixarRelogio: informe um instante com fuso (ex. 2026-12-22T10:00:00-04:00); veio ${iso}`);
  const off = alvo - REAL.now();
  instalar(off);
  process.env.ZAPDESK_TESTE_RELOGIO_MS = String(off);
  const imp = `--import ${JSON.stringify(pathToFileURL(fileURLToPath(import.meta.url)).href)}`;
  if (!(process.env.NODE_OPTIONS || '').includes(imp)) process.env.NODE_OPTIONS = `${process.env.NODE_OPTIONS || ''} ${imp}`.trim();
  return alvo;
}

/**
 * Afasta o relógio da VIRADA DO DIA (meia-noite de Cuiabá, UTC-4): se faltam menos de `margemMin` minutos para a
 * meia-noite, atrasa o relógio em `margemMin` minutos — continua o MESMO dia, só que longe da virada. Fora dessa meia hora
 * não faz nada (devolve 0). Para os testes de ponta a ponta, que guardam o "hoje" no começo do arquivo e depois conversam
 * com o servidor por vários segundos: se o dia virasse no meio, o servidor passava a responder com o dia seguinte
 * ("vencimento antes da emissão", "previsão de retorno antes da entrada") e o arquivo inteiro falhava.
 */
export function afastarDaViradaDoDia(margemMin = 30) {
  if (process.env.ZAPDESK_TESTE_RELOGIO_MS) return 0; // já há um relógio fixado (por este processo ou pelo pai)
  const segDoDia = (((Math.floor(REAL.now() / 1000) - 4 * 3600) % 86400) + 86400) % 86400;
  if (86400 - segDoDia > margemMin * 60) return 0;
  const off = -margemMin * 60 * 1000;
  instalar(off);
  process.env.ZAPDESK_TESTE_RELOGIO_MS = String(off);
  const imp = `--import ${JSON.stringify(pathToFileURL(fileURLToPath(import.meta.url)).href)}`;
  if (!(process.env.NODE_OPTIONS || '').includes(imp)) process.env.NODE_OPTIONS = `${process.env.NODE_OPTIONS || ''} ${imp}`.trim();
  return off;
}

/** Volta ao relógio do sistema (neste processo; não afeta filhos já no ar). */
export function soltarRelogio() {
  globalThis.Date = REAL;
  delete process.env.ZAPDESK_TESTE_RELOGIO_MS;
}

// processo filho de um teste com relógio fixo: aplica o mesmo deslocamento ao ser carregado pelo --import
if (process.env.ZAPDESK_TESTE_RELOGIO_MS && globalThis.Date === REAL) {
  const off = Number(process.env.ZAPDESK_TESTE_RELOGIO_MS);
  if (Number.isFinite(off)) instalar(off);
}
