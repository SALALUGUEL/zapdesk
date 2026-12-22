// ---------------------------------------------------------------------------
// 183 — TARIFA POR CALENDÁRIO (decisão do dono de 22/12/2026, seção 10 de docs/DECISOES-2026-12-21.md; P-172).
// Documentação: docs/PRECIFICACAO.md (seção "Tarifa por calendário").
//
// A diária da locação varia sozinha por REGRA DE CALENDÁRIO: acréscimo percentual em fins de semana, feriados e datas
// comemorativas. A regra é cadastro do administrador, POR EMPRESA (permissão precos.calendario, só pessoa):
//   - ligada/desligada; percentual do fim de semana e quais dias da semana contam;
//   - lista de datas: feriado ou data comemorativa, data ou intervalo, nome, percentual próprio, repetir todo ano
//     (sim/não) ou MÓVEL (calculada pela Páscoa: Carnaval, Semana Santa — sem cadastrar ano a ano).
// Cada diária recebe o MAIOR acréscimo aplicável ao seu dia (nunca um somado sobre o outro). O cálculo em centavos é a
// função única calendarSurcharge (src/lion/pricing.js): site, Lion, painel e a prévia desta tela usam o mesmo caminho
// (quoteFromCatalog → calendarioDaCotacao). O Lion só LÊ o preço calculado; nunca altera a regra.
//
// PADRÃO DO DONO (percentuais e períodos informados e confirmados pelo dono em 22/12/2026 — não inventados):
//   fim de semana (sábado e domingo) 15%; feriados nacionais de data fixa 25%; Natal e final de ano (20/12 a 05/01),
//   Carnaval (sábado à quarta-feira de cinzas) e Semana Santa (quinta-feira ao domingo de Páscoa) 50%.
//   Nasce LIGADO em toda empresa que ainda não tem cadastro próprio (migração 183_b para as existentes; empresa criada
//   depois recebe na primeira leitura). Empresa que já mexeu na regra nunca é sobrescrita. O administrador desliga e
//   edita tudo na tela; desligada, o preço é exatamente o de tabela (nem chave nova na cotação).
//
// NÃO se aplica: Tarifa Acordo com cliente (preço negociado), contrato master Fleet (cálculo próprio em
// src/fleet-master), locação cobrada pela tarifa semanal/mensal, nem contratos, reservas aprovadas e propostas já
// emitidas (os valores congelados não são recalculados; prorrogação/troca/fechamento seguem os preços congelados).
// ---------------------------------------------------------------------------
import express from 'express';
import { db } from './db.js';
import { migration } from './core/migrate.js';
import { audit, companyOf } from './core/tenancy.js';
import { requirePerm, PermissionError, can } from './core/permissions.js';
import { calendarSurcharge, MAX_DAYS } from './lion/pricing.js';

export const PERM = 'precos.calendario';
export const TIPOS = { feriado: 'Feriado', comemorativa: 'Data comemorativa' };
export const MODOS = { fixa: 'Data ou intervalo', movel: 'Móvel (pela Páscoa)' };
export const DIAS_SEMANA = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'];
export const PCT_MAX_BP = 50000; // 500%: só para barrar erro de digitação

migration('183_tarifa_calendario', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS tarifa_calendario (
    company_id INTEGER PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
    ativo INTEGER NOT NULL DEFAULT 0,
    fds_pct_bp INTEGER NOT NULL DEFAULT 0,            -- centésimos de % (15% = 1500)
    dias_semana TEXT NOT NULL DEFAULT '',             -- dias que contam como fim de semana: 0 (domingo) a 6 (sábado), separados por vírgula
    origem TEXT,                                      -- 'padrao_dono' enquanto ninguém mexeu
    updated_by INTEGER, updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS tarifa_calendario_datas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    nome TEXT NOT NULL,
    tipo TEXT NOT NULL DEFAULT 'feriado',             -- feriado | comemorativa
    modo TEXT NOT NULL DEFAULT 'fixa',                -- fixa (data/intervalo) | movel (dias contados a partir do domingo de Páscoa)
    data_inicio TEXT, data_fim TEXT,                  -- AAAA-MM-DD (modo fixa)
    repetir INTEGER NOT NULL DEFAULT 0,               -- modo fixa: repete todo ano (vale dia e mês)
    movel_de INTEGER, movel_ate INTEGER,              -- modo movel: dias em relação à Páscoa (−50 = sábado de Carnaval; 0 = Páscoa)
    pct_bp INTEGER NOT NULL DEFAULT 0,
    ativo INTEGER NOT NULL DEFAULT 1,
    origem TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_by INTEGER, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_tarifa_cal_datas ON tarifa_calendario_datas(company_id, ativo);`);
});

// Empresas que já existem: recebem o padrão do dono LIGADO (só as que não têm cadastro próprio). Idempotente.
migration('183_b_tarifa_calendario_padrao', (d) => {
  for (const c of d.prepare('SELECT id FROM companies ORDER BY id').all()) garantirPadrao(c.id);
});

const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const who = (actor) => ({ type: 'user', id: actor.user.id });
const tabelaOk = () => { try { return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'tarifa_calendario'").get(); } catch { return false; } };

// =========================================================================== datas (funções puras)
const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const isIso = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T12:00:00Z`)) && new Date(`${s}T12:00:00Z`).toISOString().slice(0, 10) === s;
/** Dia da semana de uma data AAAA-MM-DD: 0 (domingo) a 6 (sábado). */
export const diaDaSemana = (iso) => new Date(`${iso}T12:00:00Z`).getUTCDay();

/**
 * Domingo de Páscoa do ano (calendário gregoriano) — algoritmo anônimo gregoriano ("computus" de Meeus/Jones/Butcher).
 * Conferido nos testes para 2027 (28/03), 2028 (16/04), 2029 (01/04) e 2030 (21/04).
 */
export function pascoa(ano) {
  const a = ano % 19, b = Math.floor(ano / 100), c = ano % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31), dia = ((h + l - 7 * m + 114) % 31) + 1;
  return `${ano}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
}

/** A data cai neste item da lista? (item = linha de tarifa_calendario_datas) */
export function dataBate(item, iso) {
  if (item.modo === 'movel') {
    const p = pascoa(Number(iso.slice(0, 4)));
    return iso >= addDays(p, Number(item.movel_de) || 0) && iso <= addDays(p, Number(item.movel_ate) || 0);
  }
  if (!item.data_inicio) return false;
  const fim = item.data_fim || item.data_inicio;
  if (!item.repetir) return iso >= item.data_inicio && iso <= fim;
  const md = iso.slice(5), a = item.data_inicio.slice(5), b = fim.slice(5);
  return a <= b ? md >= a && md <= b : md >= a || md <= b; // intervalo que vira o ano (20/12 a 05/01)
}

/**
 * Acréscimo de UM dia pela regra: o MAIOR percentual entre o fim de semana e as datas que batem (nunca soma).
 * regra = { fds_pct_bp, dias_semana: [0..6], datas: [...] }. Devolve { pctBp, nome, tipo } (pctBp 0 = sem acréscimo).
 * Empate: fica a data cadastrada (feriado/comemorativa) em vez do fim de semana; entre datas, a primeira da lista.
 */
export function acrescimoDoDia(regra, iso) {
  let melhor = { pctBp: 0, nome: null, tipo: null };
  for (const x of regra.datas || []) {
    if (x.ativo === 0 || !(x.pct_bp > 0) || !dataBate(x, iso)) continue;
    if (x.pct_bp > melhor.pctBp) melhor = { pctBp: x.pct_bp, nome: x.nome, tipo: x.tipo };
  }
  if (regra.fds_pct_bp > melhor.pctBp && (regra.dias_semana || []).includes(diaDaSemana(iso))) melhor = { pctBp: regra.fds_pct_bp, nome: 'Fim de semana', tipo: 'fim_de_semana' };
  return melhor;
}
/** Acréscimo de cada data da lista, no formato que calculateQuote/calendarSurcharge recebem. */
export function acrescimosDasDatas(regra, datas) {
  const dias = datas.map((iso) => ({ data: iso, ...acrescimoDoDia(regra, iso) }));
  return { dayPctBp: dias.map((x) => x.pctBp), dias };
}
/** Datas (AAAA-MM-DD, horário de Cuiabá) de cada diária: diária i = data da retirada + i dias (mesma regra das temporadas, 110). */
export const datasDasDiarias = (startAt, days) => Array.from({ length: days }, (_, i) => new Date((startAt + i * 86400 - 4 * 3600) * 1000).toISOString().slice(0, 10));

// =========================================================================== padrão do dono
/** Padrão informado e confirmado pelo dono em 22/12/2026 (ver cabeçalho). Percentuais em centésimos de %. */
export const PADRAO_DONO = {
  fds_pct_bp: 1500, dias_semana: [0, 6],
  datas: [
    ...[['Confraternização Universal', '01-01'], ['Tiradentes', '04-21'], ['Dia do Trabalho', '05-01'], ['Independência do Brasil', '09-07'], ['Nossa Senhora Aparecida', '10-12'],
      ['Finados', '11-02'], ['Proclamação da República', '11-15'], ['Dia da Consciência Negra', '11-20'], ['Natal', '12-25']]
      .map(([nome, md]) => ({ nome, tipo: 'feriado', modo: 'fixa', data_inicio: `2026-${md}`, data_fim: `2026-${md}`, repetir: 1, pct_bp: 2500 })),
    { nome: 'Natal e final de ano', tipo: 'comemorativa', modo: 'fixa', data_inicio: '2026-12-20', data_fim: '2027-01-05', repetir: 1, pct_bp: 5000 },
    { nome: 'Carnaval (sábado à quarta-feira de cinzas)', tipo: 'comemorativa', modo: 'movel', movel_de: -50, movel_ate: -46, pct_bp: 5000 },
    { nome: 'Semana Santa (quinta-feira ao domingo de Páscoa)', tipo: 'comemorativa', modo: 'movel', movel_de: -3, movel_ate: 0, pct_bp: 5000 },
  ],
};
const inserirData = (cid, x, userId, origem = null) => Number(db.prepare(`INSERT INTO tarifa_calendario_datas
    (company_id, nome, tipo, modo, data_inicio, data_fim, repetir, movel_de, movel_ate, pct_bp, ativo, origem, created_by, created_at, updated_by, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(cid, x.nome, x.tipo, x.modo, x.data_inicio ?? null, x.data_fim ?? null, x.repetir ? 1 : 0,
  x.movel_de ?? null, x.movel_ate ?? null, x.pct_bp, x.ativo === 0 ? 0 : 1, origem, userId, now(), userId, now()).lastInsertRowid);

/**
 * Empresa SEM cadastro próprio (nenhuma linha em tarifa_calendario) recebe o padrão do dono LIGADO. Quem já tem linha
 * (mesmo desligada ou com a lista vazia) nunca é tocado. Devolve true quando gravou.
 */
export function garantirPadrao(cid) {
  cid = Number(cid);
  if (!cid || !tabelaOk()) return false;
  if (db.prepare('SELECT 1 FROM tarifa_calendario WHERE company_id = ?').get(cid)) return false;
  if (!db.prepare('SELECT 1 FROM companies WHERE id = ?').get(cid)) return false;
  db.transaction(() => {
    db.prepare("INSERT INTO tarifa_calendario (company_id, ativo, fds_pct_bp, dias_semana, origem, updated_by, updated_at) VALUES (?, 1, ?, ?, 'padrao_dono', NULL, ?)")
      .run(cid, PADRAO_DONO.fds_pct_bp, PADRAO_DONO.dias_semana.join(','), now());
    if (!db.prepare('SELECT 1 FROM tarifa_calendario_datas WHERE company_id = ?').get(cid)) for (const x of PADRAO_DONO.datas) inserirData(cid, x, null, 'padrao_dono');
    audit(cid, { type: 'system' }, 'tarifa_calendario.padrao_dono', 'tarifa_calendario', cid, { ativo: true, fds_pct: 15, feriados_pct: 25, comemorativas_pct: 50, datas: PADRAO_DONO.datas.length });
  })();
  return true;
}

// =========================================================================== leitura
const diasDe = (txt) => String(txt || '').split(',').map((x) => x.trim()).filter((x) => x !== '').map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6);
/** Regra da empresa (cria o padrão do dono na primeira leitura de empresa sem cadastro). */
export function regraDe(cid) {
  cid = Number(cid);
  if (!tabelaOk()) return { ativo: false, fds_pct_bp: 0, dias_semana: [], datas: [] };
  garantirPadrao(cid);
  const c = db.prepare('SELECT * FROM tarifa_calendario WHERE company_id = ?').get(cid);
  const datas = db.prepare('SELECT * FROM tarifa_calendario_datas WHERE company_id = ? ORDER BY ativo DESC, modo, substr(COALESCE(data_inicio, \'\'), 6), id').all(cid);
  return { ativo: !!c?.ativo, fds_pct_bp: c?.fds_pct_bp || 0, dias_semana: diasDe(c?.dias_semana), origem: c?.origem || null, updated_at: c?.updated_at || null, datas };
}

/**
 * Acréscimo de calendário das diárias de uma cotação NOVA. undefined = nada a aplicar (regra desligada, sem data de
 * retirada ou nenhuma diária com acréscimo) — a cotação fica exatamente como sempre foi.
 * `mesmoDesligada` é só para a PRÉVIA da tela do administrador.
 */
export function calendarioDaCotacao(cid, startAt, days, { mesmoDesligada = false } = {}) {
  if (!startAt || !Number.isInteger(days) || days < 1 || days > MAX_DAYS) return undefined;
  const regra = regraDe(cid);
  if (!regra.ativo && !mesmoDesligada) return undefined;
  const r = acrescimosDasDatas(regra, datasDasDiarias(Number(startAt), days));
  return r.dayPctBp.some((x) => x) ? r : undefined;
}

const pct = (bp) => Math.round(bp) / 100;
const dataView = (x) => ({
  id: x.id, nome: x.nome, tipo: x.tipo, tipo_label: TIPOS[x.tipo] || x.tipo, modo: x.modo, data_inicio: x.data_inicio, data_fim: x.data_fim, repetir: !!x.repetir,
  movel_de: x.movel_de, movel_ate: x.movel_ate, pct: pct(x.pct_bp), pct_bp: x.pct_bp, ativo: !!x.ativo, padrao_dono: x.origem === 'padrao_dono',
  ...(x.modo === 'movel' ? { proximas: [0, 1].map((k) => { const p = pascoa(Number(hoje().slice(0, 4)) + k); return { de: addDays(p, x.movel_de || 0), ate: addDays(p, x.movel_ate || 0) }; }) } : {}),
});
const hoje = () => new Date((now() - 4 * 3600) * 1000).toISOString().slice(0, 10);

export function verRegra(cid, actor) {
  pessoa(actor); requirePerm(actor, PERM);
  const r = regraDe(cid);
  let temporadas = 0;
  try {
    if (db.prepare("SELECT value FROM company_settings WHERE company_id = ? AND key = 'rent_temporada_cotacao'").pluck().get(cid) === '1') temporadas = db.prepare('SELECT COUNT(*) FROM price_seasons WHERE company_id = ? AND active = 1').pluck().get(cid);
  } catch { /* Precificação ainda sem tabela */ }
  return {
    ativo: r.ativo, fds_pct: pct(r.fds_pct_bp), dias_semana: r.dias_semana, padrao_dono: r.origem === 'padrao_dono', updated_at: r.updated_at,
    datas: r.datas.map(dataView), tipos: TIPOS, modos: MODOS, dias_nomes: DIAS_SEMANA, pct_max: PCT_MAX_BP / 100, pascoa_ano: pascoa(Number(hoje().slice(0, 4))),
    // as temporadas da Precificação (110) são outra regra; ligadas ao mesmo tempo, os dois ajustes entram na cotação
    aviso_temporadas: temporadas > 0 ? `As temporadas da Precificação também estão ligadas na cotação (${temporadas} ativa(s)): os dois ajustes entram no preço. Confira para não cobrar o mesmo feriado duas vezes.` : null,
  };
}

// =========================================================================== gravação (só pessoa com precos.calendario)
function pessoa(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Somente uma pessoa com permissão altera a tarifa por calendário (o Lion não).');
}
function gestor(actor) { pessoa(actor); requirePerm(actor, PERM, 'Você não tem permissão para alterar a tarifa por calendário.'); }
function pctBp(v, campo) {
  if (v === '' || v == null) return 0;
  const n = Number(String(v).replace(',', '.'));
  if (!Number.isFinite(n) || n < 0) throw fail('PERCENTUAL', `Percentual inválido em ${campo}`);
  const bp = Math.round(n * 100);
  if (bp > PCT_MAX_BP) throw fail('PERCENTUAL', `O percentual de ${campo} passa de ${PCT_MAX_BP / 100}%: confira o valor`);
  return bp;
}
const bool = (v) => v === true || v === 1 || v === '1' || v === 'true' || v === 'on';

export function salvarConfig(cid, actor, b = {}) {
  gestor(actor);
  const antes = regraDe(cid);
  const ativo = b.ativo === undefined ? antes.ativo : bool(b.ativo);
  const fds = b.fds_pct === undefined ? antes.fds_pct_bp : pctBp(b.fds_pct, 'fim de semana');
  let dias = antes.dias_semana;
  if (b.dias_semana !== undefined) {
    const lista = Array.isArray(b.dias_semana) ? b.dias_semana : String(b.dias_semana).split(',');
    dias = [...new Set(lista.filter((x) => x !== '' && x != null).map(Number))].sort();
    if (dias.some((n) => !Number.isInteger(n) || n < 0 || n > 6)) throw fail('DIAS', 'Dia da semana inválido');
  }
  db.transaction(() => {
    db.prepare('UPDATE tarifa_calendario SET ativo = ?, fds_pct_bp = ?, dias_semana = ?, origem = NULL, updated_by = ?, updated_at = ? WHERE company_id = ?')
      .run(ativo ? 1 : 0, fds, dias.join(','), actor.user.id, now(), cid);
    audit(cid, who(actor), ativo !== antes.ativo ? (ativo ? 'tarifa_calendario.ligada' : 'tarifa_calendario.desligada') : 'tarifa_calendario.config', 'tarifa_calendario', cid, {
      antes: { ativo: antes.ativo, fds_pct: pct(antes.fds_pct_bp), dias_semana: antes.dias_semana },
      depois: { ativo, fds_pct: pct(fds), dias_semana: dias },
    });
  })();
  return verRegra(cid, actor);
}

function limparData(b, atual = {}) {
  const x = { ...atual, ...Object.fromEntries(Object.entries(b || {}).filter(([, v]) => v !== undefined)) };
  const nome = String(x.nome || '').trim().slice(0, 80);
  if (nome.length < 2) throw fail('NOME', 'Informe o nome da data');
  const tipo = Object.hasOwn(TIPOS, x.tipo) ? x.tipo : null;
  if (!tipo) throw fail('TIPO', 'Escolha se é feriado ou data comemorativa');
  const modo = Object.hasOwn(MODOS, x.modo || 'fixa') ? (x.modo || 'fixa') : null;
  if (!modo) throw fail('MODO', 'Tipo de data inválido');
  const out = { nome, tipo, modo, pct_bp: b?.pct !== undefined ? pctBp(b.pct, `"${nome}"`) : (atual.pct_bp || 0), ativo: x.ativo === undefined ? 1 : (bool(x.ativo) ? 1 : 0),
    data_inicio: null, data_fim: null, repetir: 0, movel_de: null, movel_ate: null };
  if (modo === 'movel') {
    const de = Number(x.movel_de), ate = Number(x.movel_ate);
    if (!Number.isInteger(de) || !Number.isInteger(ate) || de > ate || de < -120 || ate > 120) throw fail('MOVEL', 'Informe de quantos dias antes/depois da Páscoa até quantos dias (de −120 a 120; o início não pode ser depois do fim)');
    out.movel_de = de; out.movel_ate = ate;
  } else {
    const ini = String(x.data_inicio || ''); const fim = String(x.data_fim || '') || ini;
    if (!isIso(ini) || !isIso(fim)) throw fail('DATA', 'Informe a data (ou o início e o fim do intervalo)');
    out.repetir = bool(x.repetir) ? 1 : 0;
    if (!out.repetir && fim < ini) throw fail('DATA', 'O fim do intervalo não pode ser antes do início');
    if (out.repetir && Math.abs(Date.parse(`${fim}T12:00:00Z`) - Date.parse(`${ini}T12:00:00Z`)) > 200 * 86400000) throw fail('DATA', 'Intervalo que repete todo ano: no máximo 200 dias');
    if (!out.repetir && (Date.parse(`${fim}T12:00:00Z`) - Date.parse(`${ini}T12:00:00Z`)) > 366 * 86400000) throw fail('DATA', 'Intervalo de no máximo 1 ano');
    out.data_inicio = ini; out.data_fim = fim;
  }
  return out;
}
const linha = (cid, id) => {
  const x = db.prepare('SELECT * FROM tarifa_calendario_datas WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!x) throw fail('NAO_ENCONTRADO', 'Data não encontrada', 404);
  return x;
};
const resumoData = (x) => ({ nome: x.nome, tipo: x.tipo, modo: x.modo, data_inicio: x.data_inicio, data_fim: x.data_fim, repetir: !!x.repetir, movel_de: x.movel_de, movel_ate: x.movel_ate, pct: pct(x.pct_bp), ativo: !!x.ativo });
const marcarAlterada = (cid, actor) => db.prepare('UPDATE tarifa_calendario SET origem = NULL, updated_by = ?, updated_at = ? WHERE company_id = ?').run(actor.user.id, now(), cid);

export function criarData(cid, actor, b = {}) {
  gestor(actor); regraDe(cid);
  if (db.prepare('SELECT COUNT(*) FROM tarifa_calendario_datas WHERE company_id = ?').pluck().get(cid) >= 400) throw fail('LIMITE', 'No máximo 400 datas por empresa');
  const x = limparData(b);
  db.transaction(() => {
    const id = inserirData(cid, x, actor.user.id);
    marcarAlterada(cid, actor);
    audit(cid, who(actor), 'tarifa_calendario.data_criada', 'tarifa_calendario_data', id, resumoData(x));
  })();
  return verRegra(cid, actor);
}
export function alterarData(cid, actor, id, b = {}) {
  gestor(actor);
  const cur = linha(cid, id);
  const x = limparData(b, cur);
  db.transaction(() => {
    db.prepare(`UPDATE tarifa_calendario_datas SET nome = ?, tipo = ?, modo = ?, data_inicio = ?, data_fim = ?, repetir = ?, movel_de = ?, movel_ate = ?, pct_bp = ?, ativo = ?, origem = NULL,
      updated_by = ?, updated_at = ? WHERE id = ? AND company_id = ?`).run(x.nome, x.tipo, x.modo, x.data_inicio, x.data_fim, x.repetir, x.movel_de, x.movel_ate, x.pct_bp, x.ativo, actor.user.id, now(), cur.id, cid);
    marcarAlterada(cid, actor);
    audit(cid, who(actor), 'tarifa_calendario.data_alterada', 'tarifa_calendario_data', cur.id, { antes: resumoData(cur), depois: resumoData(x) });
  })();
  return verRegra(cid, actor);
}
export function excluirData(cid, actor, id) {
  gestor(actor);
  const cur = linha(cid, id);
  db.transaction(() => {
    db.prepare('DELETE FROM tarifa_calendario_datas WHERE id = ? AND company_id = ?').run(cur.id, cid);
    marcarAlterada(cid, actor);
    audit(cid, who(actor), 'tarifa_calendario.data_excluida', 'tarifa_calendario_data', cur.id, resumoData(cur)); // o que foi excluído fica na auditoria
  })();
  return verRegra(cid, actor);
}

/**
 * PRÉVIA: dada a retirada e a devolução, quanto cada diária recebe (mesmo com a regra desligada, para o administrador
 * conferir antes de ligar). `diaria` (R$) é opcional: com ela, mostra também os centavos pelo mesmo cálculo da cotação.
 */
export function previa(cid, actor, q = {}) {
  pessoa(actor); requirePerm(actor, PERM);
  const ts = (v, campo) => {
    const s = String(v || '');
    const m = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}):(\d{2}))?$/.exec(s);
    if (!m || !isIso(m[1])) throw fail('DATA', `Informe a data de ${campo}`);
    return Math.floor(Date.parse(`${m[1]}T${m[2] || '10'}:${m[3] || '00'}:00-04:00`) / 1000); // horário de Cuiabá
  };
  const ini = ts(q.retirada, 'retirada'); const fim = ts(q.devolucao, 'devolução');
  if (fim <= ini) throw fail('PERIODO', 'A devolução precisa ser depois da retirada');
  const days = Math.max(1, Math.ceil((fim - ini) / 86400));
  if (days > MAX_DAYS) throw fail('PERIODO', `No máximo ${MAX_DAYS} diárias`);
  const regra = regraDe(cid);
  const r = acrescimosDasDatas(regra, datasDasDiarias(ini, days));
  const diariaCents = q.diaria != null && q.diaria !== '' ? Math.round(Number(String(q.diaria).replace(',', '.')) * 100) : null;
  if (diariaCents != null && !(diariaCents > 0 && diariaCents < 1e9)) throw fail('VALOR', 'Valor da diária inválido');
  const calc = diariaCents ? calendarSurcharge(r, diariaCents, days) : null;
  return {
    ativo: regra.ativo, dias: days, diaria_cents: diariaCents,
    diarias: r.dias.map((x, i) => ({ dia: i + 1, data: x.data, dia_semana: DIAS_SEMANA[diaDaSemana(x.data)], pct: pct(x.pctBp), motivo: x.nome, tipo: x.tipo, acrescimo_cents: calc ? calc.dias[i].cents : (diariaCents ? 0 : null) })),
    locacao_cents: diariaCents ? diariaCents * days : null, acrescimo_cents: diariaCents ? (calc?.cents || 0) : null,
    aviso: regra.ativo ? null : 'Regra DESLIGADA: esta prévia mostra o que valeria se estivesse ligada. Os preços não mudam até ligar.',
  };
}

// =========================================================================== rotas (/api/tarifa-calendario)
export function tarifaCalendarioRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const status = (err) => err.status || (err.name === 'PermissionError' ? 403 : 400);
  const wrap = (fn) => (req, res) => {
    try { res.json(fn(req)); } catch (err) {
      if (status(err) >= 500) console.error('Tarifa por calendário:', err);
      res.status(status(err)).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  r.get('/posso', auth, wrap((req) => ({ pode: can(actor(req), PERM) })));
  r.get('/', auth, wrap((req) => verRegra(cid(req), actor(req))));
  r.put('/config', auth, wrap((req) => salvarConfig(cid(req), actor(req), req.body || {})));
  r.get('/previa', auth, wrap((req) => previa(cid(req), actor(req), req.query || {})));
  r.post('/datas', auth, wrap((req) => criarData(cid(req), actor(req), req.body || {})));
  r.put('/datas/:id', auth, wrap((req) => alterarData(cid(req), actor(req), req.params.id, req.body || {})));
  r.delete('/datas/:id', auth, wrap((req) => excluirData(cid(req), actor(req), req.params.id)));
  return r;
}
