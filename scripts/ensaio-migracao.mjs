// Frente 209 — ENSAIO DA MIGRAÇÃO, de ponta a ponta, com uma base de origem 100% FICTÍCIA e GRANDE (~3.000 clientes,
// ~150 veículos, contratos, faturas, títulos, multas…), no servidor de verdade e pelas MESMAS rotas que a tela 📥
// Migração usa: carregar → mapear → simular (prévia) → importar → conferir → desfazer → reimportar. Depois OPERA em cima
// da base migrada e mede pesquisa e listas. No fim escreve a tabela "invariante → conta → fecha?" (docs/ENSAIO-MIGRACAO-209.md).
//
// Como rodar (fora do `npm test` e da imagem — é ferramenta de quem desenvolve):
//     TMPDIR=/algum/lugar node scripts/ensaio-migracao.mjs [--manter] [--relatorio=arquivo.md] [--json=arquivo.json]
//                                                          [--arquivos=pasta] [--clientes=3000] [--veiculos=150] [--so-migrar]
// --arquivos=pasta grava os CSV gerados (para abrir no Excel ou subir pela tela).  --manter deixa o banco no lugar.
// O layout dos arquivos é INVENTADO (o do LOCAVIA não está confirmado — P-23); o servidor é encerrado pelo PID que este
// roteiro subiu. Nenhum dado real; nada sai para a internet.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ambiente, caderno, reais, ts, diaDe, DIA } from './ensaio-mes-apoio.mjs';
import { gerarBase, gravar, cnpjDe, cpfDe, mascDoc, foneEsperado, diaMais } from './ensaio-migracao-dados.mjs';

const arg = (nome) => process.argv.find((a) => a === `--${nome}` || a.startsWith(`--${nome}=`));
const valor = (nome) => { const a = arg(nome); return a && a.includes('=') ? a.slice(a.indexOf('=') + 1) : null; };
const log = (...a) => console.log(...a);
const ms = (t0) => Math.round(performance.now() - t0);
const HOJE = '2026-12-28'; // o "dia da migração" do ensaio
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ensaio-migracao-'));
const E = await ambiente(dataDir, { log });
const C = caderno(log);
const T = { tempos: [], lotes: {}, achados: C.achados }; // tudo o que o roteiro mede
const tempo = (o_que, t, extra = '') => { T.tempos.push({ o_que, ms: t, extra }); log(`   ⏱ ${o_que}: ${t} ms${extra ? ` (${extra})` : ''}`); };
let codigo = 0;

/** Retrato do banco: de cada tabela, a contagem e a soma de todas as colunas numéricas (para comparar antes/depois). */
function retrato() {
  const out = {};
  const tabelas = E.ler("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").map((r) => r.name);
  for (const t of tabelas) {
    const cols = E.ler(`PRAGMA table_info("${t}")`).map((c) => c.name);
    const soma = cols.map((c) => `COALESCE(SUM(CASE WHEN typeof("${c}") IN ('integer','real') THEN "${c}" ELSE length(CAST("${c}" AS TEXT)) END), 0)`).join(' + ');
    const r = E.um(`SELECT COUNT(*) AS n, ${soma || 0} AS s FROM "${t}"`);
    out[t] = `${r.n}|${r.s}`;
  }
  return out;
}
const diferencas = (a, b) => Object.keys({ ...a, ...b }).filter((t) => a[t] !== b[t]);
const FORA_DO_DESFAZER = /^(migr_batches|migr_rows|migr_mappings|audit_log|audit_.*|sessions|.*_log|.*_logs|user_sessions|rate_.*|login_.*|.*_cache|notific.*|presence.*|app_events|.*_metrics?)$/;

try {
  // ================================================================================================ 0. base de teste
  await E.irPara(`${HOJE}T08:00:00-04:00`);
  const adm = E.de('admin');
  log('\n== 0. Preparação da base de teste (pré-cadastros que a migração exige)');
  const empresas = (await adm.get('/api/empresas')).list || [];
  const entA = empresas.find((e) => e.is_default) || empresas[0];
  const cnpjB = cnpjDe(424242);
  const entB = await adm.post('/api/empresas', { razao: 'Filial Fictícia do Ensaio Ltda', fantasia: 'Filial Ensaio', cnpj: cnpjB, cidade: 'Várzea Grande', uf: 'MT' });
  const cnpjs = { a: String(entA.cnpj).replace(/\D/g, ''), b: cnpjB };
  const unidade = await adm.post('/api/empresas/unidades', { name: 'Matriz Cuiabá', code: 'CBA', cidade: 'Cuiabá', uf: 'MT', endereco: 'Avenida das Flores, 100 — Centro', entity_id: entA.id });
  await adm.post('/api/decisoes-172/aplicar', {});
  await adm.post('/api/decisoes-178/aplicar', {});
  const cat = await adm.get('/api/lion/catalog');
  const modelo = (m) => cat.models.find((x) => x.model === m);
  const MOD = { popular: modelo('Onix'), sedan: modelo('Onix Plus'), pickup: modelo('S10') };
  for (const m of cat.models) await adm.put(`/api/lion/models/${m.id}`, { units: m.id === MOD.popular?.id ? 30 : m.id === MOD.sedan?.id ? 30 : m.id === MOD.pickup?.id ? 30 : 0 });
  await adm.put('/api/rent/regras/0', { fuel_eighth_cents: 4000, wash_cents: 6000, wash_special_cents: 15000, late_tolerance_min: 60 });
  const conta = (await adm.post('/api/caixa/contas', { name: 'Banco Ensaio — conta movimento', type: 'conta_corrente', entity_id: entA.id, opening_balance: '50.000,00', opening_date: '2026-12-01' })).id;
  await adm.post('/api/contabil/contas/sugerido', {});
  await adm.post('/api/users', { name: 'Ana Atendente', username: 'ana.atendente', password: 'Ensaio@Mes2026', role: 'agent', phone: '65999990010' });
  log(`   empresas: ${cnpjs.a} (padrão) e ${cnpjs.b}; unidade #${unidade.id}; conta bancária #${conta}`);

  // ================================================================================================ 1. base de origem
  log('\n== 1. Base de origem fictícia');
  const t0g = performance.now();
  const G = gerarBase({ hoje: HOJE, cnpjs, n: { clientes: valor('clientes') ? Number(valor('clientes')) : undefined, veiculos: valor('veiculos') ? Number(valor('veiculos')) : undefined } });
  tempo('gerar a base de origem', ms(t0g), `${G.arquivos.length} arquivos, ${G.arquivos.reduce((s, a) => s + a.linhas.length, 0)} linhas`);
  if (valor('arquivos')) gravar(valor('arquivos'), G.arquivos);
  const B = G.base;
  for (const a of G.arquivos) log(`   ${a.nome.padEnd(30)} ${String(a.linhas.length).padStart(5)} linhas · ${a.formato}`);

  // ================================================================================================ 2. migração pela API
  const meta = await adm.get('/api/migracao/meta');
  /** Sobe um arquivo (como a tela faz) e devolve o lote. */
  async function carregar(a) {
    const fd = new FormData(); fd.set('entity', a.entidade); fd.set('file', new Blob([a.buf]), a.nome);
    const t0 = performance.now();
    const r = await adm.tenta('POST', '/api/migracao/lotes', fd);
    return { r, t: ms(t0) };
  }
  /** carregar → mapear (salvando o mapeamento) → simular. Devolve tudo o que mediu. */
  async function previa(a, { salvar = true } = {}) {
    const up = await carregar(a);
    if (up.r.status >= 400) throw new Error(`carregar ${a.nome}: ${up.r.status} ${JSON.stringify(up.r.body)}`);
    const lote = up.r.body;
    const sugerido = lote.mapping.map((x) => x || '');
    const quer = lote.headers.map((h) => { const i = a.titulos.indexOf(h); return i < 0 ? '' : a.mapa[i]; });
    const corrigir = quer.map((m, i) => (m !== sugerido[i] ? `${lote.headers[i]}: sugerido "${sugerido[i] || '(sem par)'}", certo "${m || '(sem par)'}"` : null)).filter(Boolean);
    await adm.put(`/api/migracao/lotes/${lote.id}/mapeamento`, { mapping: quer, ...(salvar ? { save_as: `Ensaio 209 — ${a.nome}` } : {}) });
    const t0 = performance.now();
    const sim = await adm.post(`/api/migracao/lotes/${lote.id}/simular`, {});
    return { lote, tCarregar: up.t, tSimular: ms(t0), sim, corrigir, aviso: lote.warning, linhas_titulo: lote.header_line, titulos_lidos: lote.headers };
  }
  /** Todas as linhas do lote com o resultado (paginado como a tela). */
  async function linhasDoLote(id) {
    const out = []; let inicio = 0;
    for (;;) { const r = await adm.get(`/api/migracao/lotes/${id}/linhas?limite=1000&inicio=${inicio}`); out.push(...r.list); inicio += r.list.length; if (!r.list.length || out.length >= r.total) break; }
    return out;
  }
  /** Compara, linha a linha, o que o sistema decidiu com o que o gerador esperava. */
  function compararLinhas(a, linhas, { importado = false, tudoDuplicado = false } = {}) {
    const porN = new Map(linhas.map((l) => [l.line, l]));
    const dif = []; const semMotivo = [];
    const cont = { importaria: 0, recusada: 0, duplicada: 0 };
    for (const e of a.linhas) {
      const l = porN.get(e.n);
      if (!l) { dif.push(`linha ${e.n}: não está no lote (esperado ${e.esp})`); continue; }
      const res = l.result === 'importada' ? 'importaria' : l.result;
      cont[res] = (cont[res] || 0) + 1;
      const esp = tudoDuplicado && e.esp === 'importaria' ? 'duplicada' : e.esp;
      if (res !== esp) dif.push(`linha ${e.n}: esperado ${esp}${e.caso ? ` (${e.caso})` : ''}, veio ${res}${l.reason ? ` — ${l.reason}` : ''}`);
      else if (e.motivo && !tudoDuplicado && !e.motivo.test(l.reason || '')) dif.push(`linha ${e.n}: ${res} pelo motivo errado — esperado ${e.motivo}, veio "${l.reason}"`);
      if (res !== 'importaria' && !(l.reason && l.reason.length >= 8)) semMotivo.push(e.n);
    }
    if (porN.size !== a.linhas.length) dif.push(`o lote tem ${porN.size} linhas e a origem ${a.linhas.length}`);
    return { dif, semMotivo, cont, importado };
  }
  async function importar(lote) {
    const t0 = performance.now();
    const r = await adm.tenta('POST', `/api/migracao/lotes/${lote.id}/importar`, { confirmacao: 'IMPORTAR' });
    if (r.status >= 400) throw new Error(`importar lote ${lote.id}: ${r.status} ${JSON.stringify(r.body)}`);
    return { r: r.body, t: ms(t0) };
  }

  log('\n== 2. Migração pela API (a mesma da tela 📥 Migração)');
  const arq = Object.fromEntries(G.arquivos.map((a) => [a.nome.slice(0, 2), a]));
  const resumo = [];
  /** O caminho normal de um arquivo: prévia → conferir a prévia → importar → conferir de novo. */
  async function migrar(a, { depoisDaPrevia = null } = {}) {
    log(`\n-- ${a.nome} (${a.entidade})`);
    const p = await previa(a);
    const linhasSim = await linhasDoLote(p.lote.id);
    const cmp = compararLinhas(a, linhasSim);
    const esp = { importaria: a.linhas.filter((l) => l.esp === 'importaria').length, recusada: a.linhas.filter((l) => l.esp === 'recusada').length, duplicada: a.linhas.filter((l) => l.esp === 'duplicada').length };
    tempo(`carregar ${a.nome}`, p.tCarregar, `${(a.buf.length / 1024).toFixed(0)} KB`);
    tempo(`simular ${a.nome}`, p.tSimular, `${a.linhas.length} linhas`);
    C.confere(`${a.nome}: nº de registros na origem = importaria + recusadas + duplicadas (prévia)`, `${a.linhas.length} = ${cmp.cont.importaria} + ${cmp.cont.recusada} + ${cmp.cont.duplicada}`, a.linhas.length === cmp.cont.importaria + cmp.cont.recusada + cmp.cont.duplicada && p.sim.summary.linhas === a.linhas.length);
    C.confere(`${a.nome}: cada linha teve o destino esperado pelo gerador`, `esperado ${esp.importaria}/${esp.recusada}/${esp.duplicada}, sistema ${cmp.cont.importaria}/${cmp.cont.recusada}/${cmp.cont.duplicada}; ${cmp.dif.length} linha(s) diferente(s)`, cmp.dif.length === 0, cmp.dif.slice(0, 4).join(' · '));
    C.confere(`${a.nome}: toda linha recusada/duplicada tem motivo legível`, `${cmp.cont.recusada + cmp.cont.duplicada} linha(s) fora, ${cmp.semMotivo.length} sem motivo`, cmp.semMotivo.length === 0);
    if (p.corrigir.length) log(`   mapeamento: ${p.corrigir.length} coluna(s) que a sugestão automática não acertou — ${p.corrigir.join(' | ')}`);
    if (depoisDaPrevia) await depoisDaPrevia(p);
    const imp = await importar(p.lote);
    tempo(`importar ${a.nome}`, imp.t, `${imp.r.summary.importaria} registro(s)`);
    const linhasImp = await linhasDoLote(p.lote.id);
    const cmp2 = compararLinhas(a, linhasImp, { importado: true });
    C.confere(`${a.nome}: importação = prévia`, `importadas ${cmp2.cont.importaria} = prévia ${cmp.cont.importaria}; recusadas ${cmp2.cont.recusada} = ${cmp.cont.recusada}`, cmp2.cont.importaria === cmp.cont.importaria && cmp2.cont.recusada === cmp.cont.recusada && cmp2.dif.length === 0);
    const motivos = {}; for (const l of linhasImp) if (l.result !== 'importada') { const k = `${l.result}: ${String(l.reason).replace(/\(.*?\)|"[^"]*"|\d{2,}[\d./-]*/g, '…').slice(0, 90)}`; motivos[k] = (motivos[k] || 0) + 1; }
    const r = { arquivo: a.nome, entidade: a.entidade, formato: a.formato, lote: p.lote.id, linhas: a.linhas.length, ...cmp2.cont, esperado: esp, tCarregar: p.tCarregar, tSimular: p.tSimular, tImportar: imp.t, corrigir: p.corrigir, motivos, dif: cmp.dif, soma_cents: imp.r.summary.soma_cents, avisos: imp.r.summary.avisos };
    resumo.push(r); T.lotes[a.nome] = r;
    return { p, imp, r };
  }

  // ---- 2.1 clientes, parte 1: prévia → importar → conferir → DESFAZER → conferir que voltou → REIMPORTAR
  const antesDeTudo = retrato();
  const m1 = await migrar(arq['01']);
  const depoisDoLote1 = retrato();
  const tocadas = diferencas(antesDeTudo, depoisDoLote1);
  log(`   tabelas tocadas pela importação de clientes: ${tocadas.join(', ')}`);
  const tU = performance.now();
  const prevUndo = await adm.get(`/api/migracao/lotes/${m1.p.lote.id}/desfazer`);
  const undo = await adm.tenta('POST', `/api/migracao/lotes/${m1.p.lote.id}/desfazer`, { motivo: 'Ensaio 209: conferir que desfazer devolve o banco' });
  tempo('desfazer o lote de clientes (parte 1)', ms(tU), `${undo.body.removed ?? '?'} registro(s) removidos`);
  const depoisDeDesfazer = retrato();
  const sobrou = diferencas(antesDeTudo, depoisDeDesfazer);
  const sobrouDados = sobrou.filter((t) => !FORA_DO_DESFAZER.test(t));
  C.confere('desfazer o lote devolve o banco ao estado anterior (contagem e soma de TODAS as tabelas)', `${tocadas.length} tabela(s) tocada(s) pela importação; depois de desfazer diferem só: ${sobrou.join(', ') || 'nenhuma'}`, undo.status === 200 && prevUndo.can_undo && sobrouDados.length === 0, sobrouDados.length ? `ficou diferente: ${sobrouDados.join(', ')}` : 'ficam só o registro do lote (para auditoria) e a trilha de auditoria');
  T.desfazer = { tocadas, sobrou, sobrouDados };
  // reimporta o MESMO arquivo (lote novo): tem de entrar igual
  const a1 = arq['01'];
  resumo.pop();
  const m1b = await migrar(a1);
  const retratoReimport = retrato();
  C.confere('reimportar depois de desfazer chega ao mesmo resultado da 1ª importação', `clientes: ${depoisDoLote1.customers} = ${retratoReimport.customers}; identidades: ${depoisDoLote1.customer_identities} = ${retratoReimport.customer_identities}`, depoisDoLote1.customers.split('|')[0] === retratoReimport.customers.split('|')[0] && depoisDoLote1.customer_identities.split('|')[0] === retratoReimport.customer_identities.split('|')[0]);

  // ---- 2.2 clientes, parte 2: importação INTERROMPIDA (o servidor cai no meio) → nada pela metade → importa de novo
  {
    const a = arq['02'];
    log(`\n-- ${a.nome}: derrubando o servidor NO MEIO da importação`);
    const p = await previa(a, { salvar: false });
    const antes = retrato();
    const pid = E.S.child.pid;
    const pedido = adm.tenta('POST', `/api/migracao/lotes/${p.lote.id}/importar`, { confirmacao: 'IMPORTAR' }).catch((e) => ({ status: 0, erro: e.message }));
    await new Promise((r) => setTimeout(r, Math.max(60, Math.min(400, Math.round(m1b.r.tImportar * 0.35)))));
    process.kill(pid, 'SIGKILL');
    const resp = await pedido;
    await E.irPara(`${HOJE}T08:30:00-04:00`); // sobe de novo no mesmo banco
    const depois = retrato();
    const lote = await adm.get(`/api/migracao/lotes/${p.lote.id}`);
    const pelaMetade = E.um('SELECT COUNT(*) AS n FROM customers WHERE migr_batch_id = ?', p.lote.id).n;
    const dif = diferencas(antes, depois).filter((t) => !FORA_DO_DESFAZER.test(t));
    C.confere('importação interrompida (servidor derrubado no meio) não deixa lote pela metade', `resposta ao navegador: ${resp.status || 'conexão caiu'}; lote ficou "${lote.status}"; clientes gravados pelo lote: ${pelaMetade}; tabelas de dados diferentes: ${dif.length}`, (resp.status === 0 || resp.status >= 500) && lote.status === 'simulado' && pelaMetade === 0 && dif.length === 0, dif.join(', '));
    T.interrompida = { resposta: resp.status || 0, lote: lote.status, pelaMetade, dif };
    if (resp.status === 200) C.achado('roteiro', 'a importação terminou antes de o servidor ser derrubado: o caso "interrompida" não foi exercitado nesta rodada');
    // segue a vida: importa o mesmo lote (a prévia continua valendo) — ou refaz, se o sistema pedir
    const imp = await adm.tenta('POST', `/api/migracao/lotes/${p.lote.id}/importar`, { confirmacao: 'IMPORTAR' });
    C.confere('depois da queda, o mesmo lote importa normalmente', `status ${imp.status}; importadas ${imp.body?.summary?.importaria}`, imp.status === 200);
    const linhasImp = await linhasDoLote(p.lote.id);
    const cmp = compararLinhas(a, linhasImp, { importado: true });
    C.confere(`${a.nome}: nº de registros na origem = importadas + recusadas + duplicadas`, `${a.linhas.length} = ${cmp.cont.importaria} + ${cmp.cont.recusada} + ${cmp.cont.duplicada}`, a.linhas.length === cmp.cont.importaria + cmp.cont.recusada + cmp.cont.duplicada);
    C.confere(`${a.nome}: cada linha teve o destino esperado pelo gerador`, `${cmp.dif.length} linha(s) diferente(s)`, cmp.dif.length === 0, cmp.dif.slice(0, 4).join(' · '));
    C.confere(`${a.nome}: toda linha recusada/duplicada tem motivo legível`, `${cmp.cont.recusada + cmp.cont.duplicada} fora, ${cmp.semMotivo.length} sem motivo`, cmp.semMotivo.length === 0);
    const motivos = {}; for (const l of linhasImp) if (l.result !== 'importada') { const k = `${l.result}: ${String(l.reason).replace(/\(.*?\)|"[^"]*"|\d{2,}[\d./-]*/g, '…').slice(0, 90)}`; motivos[k] = (motivos[k] || 0) + 1; }
    const r = { arquivo: a.nome, entidade: a.entidade, formato: a.formato, lote: p.lote.id, linhas: a.linhas.length, ...cmp.cont, tCarregar: p.tCarregar, tSimular: p.tSimular, tImportar: null, corrigir: p.corrigir, motivos, dif: cmp.dif, avisos: imp.body?.summary?.avisos };
    resumo.push(r); T.lotes[a.nome] = r;
    tempo(`carregar ${a.nome}`, p.tCarregar); tempo(`simular ${a.nome}`, p.tSimular, `${a.linhas.length} linhas`);
  }

  // ---- 2.3 os demais arquivos, na ordem recomendada
  for (const k of ['03', '04', '05', '06', '07', '08', '09', '10', '11', '12']) await migrar(arq[k]);
  const depoisDaMigracao = retrato();

  // ================================================================================================ 3. invariantes
  log('\n== 3. Invariantes da migração');
  const um = (sql, ...a) => E.um(sql, ...a);
  // 3.1 total geral
  const tot = resumo.reduce((s, r) => ({ linhas: s.linhas + r.linhas, imp: s.imp + r.importaria, rec: s.rec + r.recusada, dup: s.dup + r.duplicada }), { linhas: 0, imp: 0, rec: 0, dup: 0 });
  C.confere('TOTAL: nº de registros na origem = importados + recusados + duplicados', `${tot.linhas} = ${tot.imp} + ${tot.rec} + ${tot.dup}`, tot.linhas === tot.imp + tot.rec + tot.dup);
  T.total = tot;

  // 3.2 clientes: quantidade, nenhum CPF/CNPJ repetido, acentos, telefone e documento
  const nCli = um("SELECT COUNT(*) AS n FROM customers WHERE source = 'migracao'").n;
  const repetidos = E.ler('SELECT doc, COUNT(*) AS n FROM customers WHERE doc IS NOT NULL GROUP BY company_id, doc HAVING n > 1');
  C.confere('clientes: um cadastro por CPF/CNPJ da origem', `${B.clientes.length} CPF/CNPJ distintos e válidos na origem = ${nCli} cadastros criados; CPF/CNPJ repetidos no banco: ${repetidos.length}`, nCli === B.clientes.length && repetidos.length === 0);
  const noBanco = new Map(E.ler("SELECT doc, name, phone, email, type, situation, city, state, cep, street, birth_date, credit_limit_cents FROM customers WHERE source = 'migracao'").map((c) => [c.doc, c]));
  let nomeDif = 0; let foneDif = 0; let tipoDif = 0; let limDif = 0; let nascDif = 0; const exNome = [];
  for (const c of B.clientes) {
    const x = noBanco.get(c.doc); if (!x) continue;
    if (x.name !== c.nomeLimpo) { nomeDif++; if (exNome.length < 3) exNome.push(`${c.nomeLimpo} ≠ ${x.name}`); }
    if ((x.phone || '') !== (c.foneEscrito ? foneEsperado(c.ddd, c.fone) : '')) foneDif++;
    if (x.type !== (c.pj ? 'pj' : 'pf')) tipoDif++;
    if ((x.credit_limit_cents ?? null) !== (c.limite ?? null)) limDif++;
    if (c.i <= Math.round(B.clientes.length * 0.53) && (x.birth_date || '') !== (c.nasc || '')) nascDif++;
  }
  const comAcento = B.clientes.filter((c) => /[^\x00-\x7f]/.test(c.nomeLimpo)).length;
  C.confere('acentos e maiúsculas preservados no nome (Latin-1 e UTF-8 com BOM)', `${B.clientes.length} nomes comparados letra a letra (${comAcento} com acento); diferentes: ${nomeDif}`, nomeDif === 0, exNome.join(' · '));
  C.confere('telefone guardado no padrão (55 + DDD + número), vindo de 7 formatos', `${B.clientes.filter((c) => c.foneEscrito).length} telefones comparados; diferentes: ${foneDif}`, foneDif === 0);
  C.confere('tipo PF/PJ, limite de crédito (5 formatos de valor) e nascimento (6 formatos de data)', `tipo diferente: ${tipoDif}; limite diferente: ${limDif}; nascimento diferente: ${nascDif}`, tipoDif + limDif + nascDif === 0);
  const docRuim = um("SELECT COUNT(*) AS n FROM customers WHERE source = 'migracao' AND (doc GLOB '*[^0-9]*' OR length(doc) NOT IN (11, 14))").n;
  C.confere('documento guardado só com dígitos (11 ou 14), com e sem máscara na origem e com zero à esquerda perdido', `cadastros com documento fora do padrão: ${docRuim}`, docRuim === 0);

  // 3.3 veículos: km e situação
  const carrosBanco = new Map(E.ler('SELECT plate, km, status, brand, model, year, purchase_cents, sale_cents, sale_date, category FROM fleet_vehicles WHERE migr_batch_id IS NOT NULL').map((v) => [v.plate, v]));
  let kmDif = 0; let stDif = 0; let vlDif = 0; const exCar = [];
  for (const c of B.carros) { const x = carrosBanco.get(c.placa); if (!x) { stDif++; continue; } if (x.km !== c.km) { kmDif++; exCar.push(`${c.placa}: km ${c.km} ≠ ${x.km}`); } if (x.status !== c.esperaStatus) { stDif++; exCar.push(`${c.placa}: ${c.status} → ${x.status} (esperado ${c.esperaStatus})`); } if (x.purchase_cents !== c.compra || (c.valorVenda || null) !== (x.sale_cents || null) || x.year !== c.ano) vlDif++; }
  C.confere('veículos: km e situação corretos (placas antigas e Mercosul, vendidos, em manutenção)', `${B.carros.length} carros na origem = ${carrosBanco.size} na Frota; km diferente: ${kmDif}; situação diferente: ${stDif}; valor de compra/venda/ano diferente: ${vlDif}`, carrosBanco.size === B.carros.length && kmDif + stDif + vlDif === 0, exCar.slice(0, 3).join(' · '));

  // 3.4 saldos em aberto: origem × contas a receber
  const linhasOk = (nome) => G.arquivos.find((a) => a.nome === nome).linhas.filter((l) => l.esp === 'importaria');
  const linhasFora = (nome) => G.arquivos.find((a) => a.nome === nome).linhas.filter((l) => l.esp !== 'importaria');
  const parcOk = linhasOk('05-faturas-em-aberto.csv'); const recOk = linhasOk('06-contas-a-receber.csv').filter((l) => !l.paga);
  const origemAberto = parcOk.reduce((s, l) => s + l.valor - (l.recebido || 0), 0) + recOk.reduce((s, l) => s + l.valor, 0);
  const foraAberto = linhasFora('05-faturas-em-aberto.csv').filter((l) => !/repetida|recebida por inteiro/.test(String(l.motivo))).reduce((s, l) => s + (l.valor || 0) - (l.recebido || 0), 0) + linhasFora('06-contas-a-receber.csv').filter((l) => !l.paga && !/repetida|inválido|ambíguo/.test(String(l.motivo))).reduce((s, l) => s + l.valor, 0);
  const salAberto = um("SELECT COALESCE(SUM(amount_cents - COALESCE(received_cents, 0)), 0) AS s, COUNT(*) AS n FROM fin_entries WHERE audience = 'cliente' AND status = 'aberto'");
  C.confere('soma dos saldos em aberto na origem = contas a receber em aberto na plataforma', `origem (linhas aceitas): ${parcOk.length} parcelas + ${recOk.length} títulos = ${reais(origemAberto)}; plataforma: ${salAberto.n} títulos em aberto = ${reais(salAberto.s)}; ficou de fora (linhas recusadas, com motivo): ${reais(foraAberto)}`, origemAberto === salAberto.s && parcOk.length + recOk.length === salAberto.n);
  const confL = await adm.get('/api/migracao/conferencia-locavia');
  const devedoresBanco = um("SELECT COUNT(DISTINCT doc) AS n FROM fin_entries WHERE audience = 'cliente' AND status = 'aberto'").n;
  C.confere('tela Conferência LOCAVIA: total "em aberto por cliente" = soma real', `tela ${reais(confL.abertos_total_cents)} (${confL.abertos_por_cliente.length} clientes listados) = banco ${reais(salAberto.s)} (${devedoresBanco} clientes com saldo)`, confL.abertos_total_cents === salAberto.s);
  const pagarOk = linhasOk('07-contas-a-pagar.csv').filter((l) => !l.paga);
  const salPagar = um("SELECT COALESCE(SUM(amount_cents), 0) AS s, COUNT(*) AS n FROM fin_entries WHERE audience = 'fornecedor' AND status = 'aberto'");
  C.confere('contas a pagar em aberto: origem = plataforma', `origem ${pagarOk.length} títulos ${reais(pagarOk.reduce((s, l) => s + l.valor, 0))} = plataforma ${salPagar.n} títulos ${reais(salPagar.s)}`, pagarOk.reduce((s, l) => s + l.valor, 0) === salPagar.s && pagarOk.length === salPagar.n);
  const conf = await adm.get('/api/migracao/conferencia');
  const naoConfere = conf.por_entidade.filter((e) => !e.confere);
  C.confere('tela Conferência (arquivo × SAL): todas as entidades conferem', `${conf.por_entidade.length} entidades; não conferem: ${naoConfere.map((e) => `${e.chave} (${e.diferenca_registros} reg., ${reais(e.diferenca_cents)})`).join(', ') || 'nenhuma'}`, naoConfere.length === 0);
  // régua pausada e fora do portal
  const reguaLigada = um("SELECT COUNT(*) AS n FROM fin_entries WHERE audience = 'cliente' AND migr_batch_id IS NOT NULL AND (COALESCE(dunning_paused, 0) = 0 OR visible = 1)").n;
  C.confere('título importado entra com a cobrança automática pausada e fora do portal do cliente', `títulos importados com régua ligada ou visíveis: ${reguaLigada}`, reguaLigada === 0);

  // 3.5 idempotência: os 12 arquivos de novo → nada entra
  log('\n-- reimportando os 12 arquivos (idempotência)');
  const antesReimport = retrato();
  let entrariam = 0; const idem = [];
  for (const a of G.arquivos) {
    const p = await previa(a, { salvar: false });
    entrariam += p.sim.summary.importaria;
    idem.push(`${a.nome.slice(0, 2)}: ${p.sim.summary.importaria}/${p.sim.summary.duplicada}/${p.sim.summary.recusada}`);
    tempo(`simular de novo ${a.nome}`, p.tSimular, `aviso ao carregar: ${p.aviso ? 'sim' : 'NÃO'}`);
    if (!p.aviso) C.achado('idempotência', `${a.nome}: ao carregar o mesmo arquivo de novo, a tela não avisou que ele já foi importado`);
    const imp = await adm.tenta('POST', `/api/migracao/lotes/${p.lote.id}/importar`, { confirmacao: 'IMPORTAR' });
    if (p.sim.summary.importaria === 0 && imp.status === 200) C.achado('idempotência', `${a.nome}: lote sem nada a importar foi aceito`);
  }
  const depoisReimport = retrato();
  const difIdem = diferencas(antesReimport, depoisReimport).filter((t) => !FORA_DO_DESFAZER.test(t));
  C.confere('reimportar os mesmos arquivos não duplica nada (idempotência)', `12 arquivos carregados de novo: ${entrariam} linha(s) entrariam (importaria/duplicada/recusada por arquivo: ${idem.join(' · ')}); tabelas de dados alteradas: ${difIdem.length}`, entrariam === 0 && difIdem.length === 0, difIdem.join(', '));

  // 3.6 inadimplentes e bloqueados (decisão do dono: inadimplente bloqueado, só administrador desbloqueia)
  log('\n-- inadimplentes e bloqueados');
  const sit0 = Object.fromEntries(E.ler("SELECT COALESCE(situation, '(vazio)') AS s, COUNT(*) AS n FROM customers WHERE source = 'migracao' GROUP BY 1").map((r) => [r.s, r.n]));
  const espDeb = B.clientes.filter((c) => c.esperaSit === 'em_debito'); const espBlq = B.clientes.filter((c) => c.esperaSit === 'bloqueado');
  const chegouDeb = espDeb.filter((c) => noBanco.get(c.doc)?.situation === 'em_debito').length; const chegouBlq = espBlq.filter((c) => noBanco.get(c.doc)?.situation === 'bloqueado').length;
  C.confere('cliente "Em débito" / "Bloqueado" na origem chega com a mesma situação', `em débito: ${espDeb.length} na origem = ${chegouDeb} na plataforma; bloqueado: ${espBlq.length} = ${chegouBlq}`, chegouDeb === espDeb.length && chegouBlq === espBlq.length, `situações logo após a importação: ${JSON.stringify(sit0)}`);
  const tS = performance.now();
  const sweep = await adm.post('/api/crm/pessoas/debitos/verificar', {});
  tempo('conferência automática de inadimplentes (roda de hora em hora)', ms(tS), `${sweep.changed} cliente(s) passaram a "em débito"`);
  // conta independente: quem tem título em aberto vencido há mais de 3 dias (tolerância decidida pelo dono)
  const limite = diaMais(HOJE, -3);
  const vencidos = new Set([...parcOk, ...recOk].filter((l) => l.venc < limite && l.valor - (l.recebido || 0) > 0).map((l) => l.doc));
  const devemEstar = B.clientes.filter((c) => c.esperaSit === 'em_debito' || c.esperaSit === 'bloqueado' || vencidos.has(c.doc));
  const sitAgora = new Map(E.ler("SELECT doc, situation FROM customers WHERE source = 'migracao'").map((c) => [c.doc, c.situation]));
  const livres = devemEstar.filter((c) => !['em_debito', 'bloqueado'].includes(sitAgora.get(c.doc)));
  const bloqueadosAMais = B.clientes.filter((c) => ['em_debito', 'bloqueado'].includes(sitAgora.get(c.doc)) && !devemEstar.includes(c));
  C.confere('inadimplente chega BLOQUEADO: "em débito"/"bloqueado" na origem OU título vencido há mais de 3 dias', `devem estar bloqueados ${devemEstar.length} (${espDeb.length} em débito + ${espBlq.length} bloqueados na origem + ${devemEstar.length - espDeb.length - espBlq.length} só pelo título vencido); bloqueados na plataforma ${devemEstar.length - livres.length}; livres indevidamente ${livres.length}; bloqueados sem motivo ${bloqueadosAMais.length}`, livres.length === 0 && bloqueadosAMais.length === 0, livres.slice(0, 3).map((c) => `${c.cod} ${c.situacao}`).join(' · '));
  const soTol = B.tolerancia.filter((d) => !vencidos.has(d)); // tira quem TAMBÉM tem outro título vencido há mais tempo
  const tol = soTol.filter((d) => ['em_debito', 'bloqueado'].includes(sitAgora.get(d)));
  C.confere('título vencido há 1 ou 2 dias (dentro da tolerância de 3 dias) NÃO bloqueia', `${soTol.length} clientes só com título vencido há 1 ou 2 dias; bloqueados: ${tol.length}`, tol.length === 0);
  const inad = B.clientes.filter((c) => c.situacao === 'Inadimplente');
  const inadLivres = inad.filter((c) => !['em_debito', 'bloqueado'].includes(sitAgora.get(c.doc)));
  T.inadimplentePalavra = { total: inad.length, livres: inadLivres.length };
  if (inadLivres.length) C.achado('depende do layout', `${inadLivres.length} de ${inad.length} clientes com a situação escrita "Inadimplente" (palavra que o importador não conhece) entraram LIVRES, só com um aviso na prévia — ficam bloqueados apenas os que têm título vencido importado`);
  // quem está bloqueado não tem reserva aprovada; só o administrador desbloqueia
  const devedor = espDeb.find((c) => !c.pj); const idDev = um('SELECT id FROM customers WHERE doc = ?', devedor.doc).id;
  const inicio = ts(diaMais(HOJE, 3), '09:00');
  const pedidoDev = await adm.post('/api/lion/reservations', { model_id: MOD.popular.id, start_at: inicio, end_at: inicio + 3 * DIA, km_package: '300', protection: 'prata', fees: [], customer_id: idDev, customer_name: devedor.nomeLimpo, customer_doc: devedor.doc, customer_phone: foneEsperado(devedor.ddd, devedor.fone), pickup_mode: 'loja', pickup_unit_id: unidade.id, return_mode: 'loja', return_unit_id: unidade.id });
  const aprova = await adm.tenta('POST', `/api/lion/reservations/${pedidoDev.id}/decision`, { decision: 'aprovar', justification: 'Ensaio 209: cliente em débito migrado' });
  const ana = E.de('ana.atendente');
  const anaDesbloqueia = await ana.tenta('PUT', `/api/crm/pessoas/clientes/${idDev}/situacao`, { situation: 'aprovado', reason: 'tentativa de desbloqueio por atendente' });
  C.confere('cliente migrado em débito: reserva não é aprovada (nem pelo administrador) e atendente não desbloqueia', `aprovar a reserva → ${aprova.status} ${aprova.body?.code || ''}; atendente mudar a situação → ${anaDesbloqueia.status}`, aprova.status === 409 && [403, 404].includes(anaDesbloqueia.status), String(aprova.body?.error || '').slice(0, 110));
  await adm.tenta('POST', `/api/lion/reservations/${pedidoDev.id}/decision`, { decision: 'recusar', justification: 'Ensaio 209: cliente em débito' });

  // 3.7 carro com locação aberta chega indisponível
  const usosAbertos = E.ler("SELECT u.id, u.vehicle_id, v.plate, v.status, u.contract_ref, u.km_out FROM fleet_uses u JOIN fleet_vehicles v ON v.id = u.vehicle_id WHERE u.returned_at IS NULL AND u.kind = 'locacao'");
  const naRua = B.abertos;
  const livresNaRua = usosAbertos.filter((u) => u.status === 'disponivel');
  const incoerentes = naRua.filter((x) => x.carro.incoerente); // o arquivo de veículos diz "Disponível" e o de contratos diz que está na rua
  const coerentesLivres = livresNaRua.filter((u) => !incoerentes.some((x) => x.placa === u.plate));
  C.confere('carro com locação aberta chega INDISPONÍVEL (arquivos coerentes)', `${naRua.length} contratos abertos na origem = ${usosAbertos.length} usos abertos na Frota; ${naRua.length - incoerentes.length} carros que o arquivo de veículos traz como "Locado": ${coerentesLivres.length} chegaram "disponível"`, usosAbertos.length === naRua.length && coerentesLivres.length === 0);
  const linhas04 = await linhasDoLote(T.lotes['04-contratos-abertos.csv'].lote);
  const avisadas = linhas04.filter((l) => /contrato ABERTO/.test(l.reason || '')).length;
  C.confere('carro "Disponível" no arquivo de veículos MAS com contrato aberto: a prévia AVISA (a situação não é mudada sozinha)', `${incoerentes.length} carros nessa contradição na origem = ${avisadas} linha(s) com aviso; continuam "disponível" na Frota: ${livresNaRua.length} (${livresNaRua.map((u) => u.plate).join(', ')})`, avisadas === incoerentes.length && livresNaRua.length === incoerentes.length);
  if (livresNaRua.length) C.achado('decisão do dono', `${livresNaRua.length} carro(s) com contrato aberto chegam "Disponível" porque o arquivo de veículos diz isso (${livresNaRua.map((u) => u.plate).join(', ')}): a prévia avisa, mas a situação só muda se alguém corrigir`);
  T.livresNaRua = livresNaRua.map((u) => u.plate);
  const kmSaidaDif = usosAbertos.filter((u) => naRua.find((x) => x.numero === u.contract_ref)?.kmSaida !== u.km_out).length;
  C.confere('km de saída dos contratos abertos', `${usosAbertos.length} usos comparados; diferentes: ${kmSaidaDif}`, kmSaidaDif === 0);
  // o que a operação deixa fazer com o carro "disponível" que está na rua
  if (livresNaRua.length) {
    const u = livresNaRua[0];
    const dupla = await adm.tenta('POST', `/api/frota/veiculos/${u.vehicle_id}/saida`, { kind: 'locacao', km_out: u.km_out + 10, start_date: HOJE, customer_name: 'Teste de dupla saída (ensaio 209)' });
    T.duplaSaida = { status: dupla.status, erro: dupla.body?.error };
    log(`   segunda saída do carro ${u.plate} (já na rua): ${dupla.status} ${dupla.body?.error || ''}`);
  }

  // 3.8 histórico e numeração
  const hist = Object.fromEntries(E.ler("SELECT kind || ':' || COALESCE(status, '') AS k, COUNT(*) AS n, COALESCE(SUM(amount_cents), 0) AS s FROM migr_legacy_docs GROUP BY 1").map((r) => [r.k, r]));
  const num = await adm.get('/api/migracao/numeracao');
  const maiorContrato = Math.max(...B.historico.map((h) => Number(h.numero.split('/')[0])), ...B.abertos.map((h) => Number(h.numero.split('/')[0])));
  C.confere('numeração: o histórico importado trava a continuação (contrato e fatura por CNPJ)', `maior contrato da origem ${maiorContrato} = último no histórico ${num.contrato.ultimo_legado}; próxima fatura por CNPJ: ${num.cnpjs.map((c) => `${c.fantasia || c.razao}: última importada ${c.ultima_fatura_legado}, próxima ${c.next_invoice}`).join(' · ')}`, num.contrato.ultimo_legado === maiorContrato && num.cnpjs.filter((c) => c.ultima_fatura_legado).every((c) => c.next_invoice > c.ultima_fatura_legado));
  T.historico = hist; T.numeracao = { contrato: num.contrato, cnpjs: num.cnpjs.map((c) => ({ nome: c.fantasia || c.razao, ultima: c.ultima_fatura_legado, proxima: c.next_invoice })) };
  const nc = await adm.tenta('PUT', '/api/migracao/numeracao/contrato', { ultimo: maiorContrato });
  T.numeracaoContrato = nc.status;

  // 3.9 desfazer fora de ordem: o lote de clientes já tem contratos e títulos em cima → recusa com motivo
  const undoTarde = await adm.tenta('POST', `/api/migracao/lotes/${m1b.p.lote.id}/desfazer`, { motivo: 'Ensaio 209: tentar desfazer clientes já usados' });
  C.confere('desfazer um lote que já tem registros em cima é RECUSADO, com o motivo', `status ${undoTarde.status}; motivos: ${(undoTarde.body?.blockers || []).slice(0, 3).join(' · ')}`, undoTarde.status === 409 && (undoTarde.body?.blockers || []).length > 0);
  T.undoTarde = undoTarde.body?.blockers || [];

  // 3.10 nada automático: nenhuma fatura, recibo, mensagem, movimento de caixa ou lançamento contábil pela importação
  const auto = { faturas: um('SELECT COUNT(*) AS n FROM invoices').n, recibos: um('SELECT COUNT(*) AS n FROM receipts').n, caixa: um('SELECT COUNT(*) AS n FROM fin_movements').n };
  C.confere('a importação não emite fatura, recibo nem movimenta o Caixa', `faturas da SAL: ${auto.faturas}; recibos: ${auto.recibos}; movimentos de caixa: ${auto.caixa}`, auto.faturas === 0 && auto.recibos === 0 && auto.caixa === 0);

  if (!arg('so-migrar')) {
    // ============================================================================================== 4. operar em cima
    log('\n== 4. Operação em cima da base migrada (janeiro de 2027)');
    await E.irPara('2027-01-05T09:00:00-04:00');
    const DIA_OP = '2027-01-05';
    const q = (de, ate) => `from=${de}&to=${ate}`;
    const pega = async (url) => (await adm.tenta('GET', url)).body;
    const antesOp = { bi: await pega(`/api/bi/indicadores?${q('2027-01-01', '2027-01-31')}`), dre: await pega(`/api/contabil/dre?${q('2027-01-01', '2027-01-31')}`) };
    const itemBi = (bi, chave) => (bi.items || []).find((x) => x.key === chave)?.atual;
    T.biAntes = Object.fromEntries((antesOp.bi.items || []).map((x) => [x.key, x.atual]));

    // 4.1 locação NOVA para cliente migrado, em carro migrado
    const cliNovo = B.clientes.find((c) => !c.pj && sitAgora.get(c.doc) !== 'em_debito' && sitAgora.get(c.doc) !== 'bloqueado' && sitAgora.get(c.doc) !== 'em_curso' && !B.parcelas.some((p) => p.doc === c.doc) && !B.receber.some((p) => p.doc === c.doc));
    const cliRow = um('SELECT id, name, doc, phone, situation FROM customers WHERE doc = ?', cliNovo.doc);
    const carroNovo = B.carros.find((c) => c.esperaStatus === 'disponivel' && !c.naRua && c.modelo === 'Onix');
    const carRow = um('SELECT id, km FROM fleet_vehicles WHERE plate = ?', carroNovo.placa);
    const ini = ts(DIA_OP, '10:00'); const fim = ini + 3 * DIA;
    const corpo = { model_id: MOD.popular.id, start_at: ini, end_at: fim, km_package: '300', protection: 'prata', fees: [], customer_id: cliRow.id };
    const L = {};
    try {
      // o cadastro migrado não traz CNH: o contrato é recusado até alguém completar (é o que o balcão faz na 1ª locação)
      const semCnh = await adm.post('/api/lion/reservations', { ...corpo, customer_name: cliRow.name, customer_doc: cliRow.doc, customer_phone: cliRow.phone, pickup_mode: 'loja', pickup_unit_id: unidade.id, return_mode: 'loja', return_unit_id: unidade.id });
      await adm.post(`/api/lion/reservations/${semCnh.id}/decision`, { decision: 'aprovar', justification: 'Cadastro migrado conferido' });
      const recusa = await adm.tenta('POST', '/api/contracts', { reservation_id: semCnh.id });
      T.semCnh = { status: recusa.status, erro: recusa.body?.error };
      await adm.post(`/api/lion/reservations/${semCnh.id}/decision`, { decision: 'cancelar', justification: 'Ensaio 209: refazer com o cadastro completo' }).catch(() => {});
      await adm.put(`/api/crm/customers/${cliRow.id}`, { cnh_number: '01234567890', cnh_category: 'B', cnh_expires: '2031-05-20', birth_date: cliNovo.nasc || '1985-03-10' });
      L.cot = await adm.post('/api/lion/quote', corpo);
      L.resv = await adm.post('/api/lion/reservations', { ...corpo, customer_name: cliRow.name, customer_doc: cliRow.doc, customer_phone: cliRow.phone, pickup_mode: 'loja', pickup_unit_id: unidade.id, return_mode: 'loja', return_unit_id: unidade.id });
      await adm.post(`/api/lion/reservations/${L.resv.id}/decision`, { decision: 'aprovar', justification: 'Cadastro migrado conferido' });
      const pre = await adm.get(`/api/contracts/precheck/${L.resv.id}`);
      L.pendencias = pre.pending || [];
      L.contrato = await adm.post('/api/contracts', { reservation_id: L.resv.id, override_reason: pre.pending?.length ? 'Documentos conferidos no balcão' : undefined });
      const saida = await adm.post(`/api/frota/veiculos/${carRow.id}/saida`, { kind: 'locacao', reservation_id: L.resv.id, km_out: carRow.km, start_date: DIA_OP, end_date: diaDe(fim) });
      L.uso = (saida.uses || []).find((u) => !u.returned_at && u.kind !== 'reserva')?.id;
      const itens = Object.fromEntries(((await adm.get('/api/frota/vistoria/meta')).checklist || []).map((i) => [i.k, { s: 'ok' }]));
      await adm.post(`/api/frota/veiculos/${carRow.id}/vistorias`, { kind: 'saida', use_id: L.uso, km: carRow.km, fuel: 8, items: itens, customer_name: cliRow.name });
      await E.irPara('2027-01-08T10:00:00-04:00');
      await adm.post(`/api/frota/usos/${L.uso}/devolucao`, { km_in: carRow.km + 600, returned_at: '2027-01-08' });
      await adm.post(`/api/frota/veiculos/${carRow.id}/vistorias`, { kind: 'devolucao', use_id: L.uso, km: carRow.km + 600, fuel: 8, items: itens, customer_name: cliRow.name });
      const entrada = { returned_at: ts('2027-01-08', '10:00'), lavagem: '', extras: [] };
      await adm.post(`/api/rent/reservas/${L.resv.id}/fechamento`, { ...entrada, amounts: {} });
      const fat = await adm.post('/api/faturamento/lote', { origem: 'rac', ids: [L.resv.id], emitir: true, entity_id: entA.id, issue_date: '2027-01-08', due_date: '2027-01-13' });
      L.fatura = fat.emitted?.[0] ? await adm.get(`/api/faturamento/faturas/${fat.emitted[0].invoice_id}`) : null;
      L.erroFatura = fat.errors;
      const fe = L.fatura ? ((await adm.get('/api/financeiro/lancamentos?status=&audience=cliente')).list || []).find((x) => String(x.source_ref || '').startsWith(`fatura:${L.fatura.id}`)) : null;
      L.fe = fe || (L.fatura ? um("SELECT id, amount_cents FROM fin_entries WHERE source_ref LIKE ?", `fatura:${L.fatura.id}%`) : null);
      if (L.fe) await adm.post(`/api/caixa/baixar/${L.fe.id}`, { account_id: conta, paid: (L.fe.amount_cents / 100).toFixed(2).replace('.', ','), paid_at: '2027-01-08' });
    } catch (e) { L.erro = e.message; }
    const numContrato = L.contrato?.number ?? L.contrato?.contract?.number;
    C.confere('locação NOVA para cliente migrado em carro migrado: pedido → contrato → saída → devolução → fatura → recebimento', `contrato nº ${numContrato} (vem depois do ${maiorContrato} da origem); fatura nº ${L.fatura?.number} de ${reais(L.fatura?.total_cents)}; recebida: ${L.fe ? 'sim' : 'não'}${L.erro ? `; parou em: ${L.erro.slice(0, 200)}` : ''}`, !L.erro && !!L.fatura && !!L.fe && String(numContrato).startsWith(String(maiorContrato + 1)));
    T.locacaoNova = { contrato: numContrato, fatura: L.fatura?.number, total: L.fatura?.total_cents, pendencias: L.pendencias, erro: L.erro, erroFatura: L.erroFatura };
    const numFatA = num.cnpjs.find((c) => c.entity_id === entA.id);
    if (L.fatura) C.confere('fatura nova continua a numeração do histórico do CNPJ', `última fatura importada do CNPJ: ${numFatA.ultima_fatura_legado}; fatura nova: ${L.fatura.number}`, L.fatura.number > numFatA.ultima_fatura_legado);

    // 4.2 fechar uma locação que VEIO ABERTA
    const ab = B.abertos.find((x) => !x.carro.incoerente);
    const usoAb = um('SELECT u.*, v.km AS km_carro FROM fleet_uses u JOIN fleet_vehicles v ON v.id = u.vehicle_id WHERE u.contract_ref = ?', ab.numero);
    const F2 = {};
    try {
      await adm.post(`/api/frota/usos/${usoAb.id}/devolucao`, { km_in: ab.carro.km + 320, returned_at: '2027-01-08' });
      F2.carro = um('SELECT status, km FROM fleet_vehicles WHERE id = ?', usoAb.vehicle_id);
      const cliAb = um('SELECT name, doc FROM customers WHERE doc = ?', ab.doc);
      const d = await adm.post('/api/faturamento/rascunhos', { customer_doc: cliAb.doc, customer_name: cliAb.name, entity_id: entA.id, contract_number: ab.numero, plate: ab.placa, items: [{ category: 'locacao', description: `Locação ${ab.numero} (contrato vindo do sistema antigo)`, qty: 1, unit: (ab.valor / 100).toFixed(2).replace('.', ',') }] });
      F2.fatura = await adm.post(`/api/faturamento/rascunhos/${d.id}/emitir`, {});
    } catch (e) { F2.erro = e.message; }
    C.confere('fechar uma locação que veio ABERTA: devolução na Frota + fatura com o nº do contrato antigo', `carro ${ab.placa}: ${F2.carro?.status}, km ${ab.carro.km} → ${F2.carro?.km}; fatura nº ${F2.fatura?.number} de ${reais(F2.fatura?.total_cents)} (previsto ${reais(ab.valor)})${F2.erro ? `; parou em: ${F2.erro.slice(0, 200)}` : ''}`, !F2.erro && F2.carro?.status === 'disponivel' && F2.carro?.km === ab.carro.km + 320 && F2.fatura?.total_cents === ab.valor);
    T.fecharAberta = { erro: F2.erro, fatura: F2.fatura?.number };

    // 4.3 receber uma fatura que veio EM ABERTO (com recebimento parcial) e conferir o desbloqueio
    const parc = parcOk.find((p) => p.recebido > 0 && p.total === 1 && B.emDebito.some((c) => c.doc === p.doc) && [...parcOk, ...recOk].filter((x) => x.doc === p.doc).length === 1);
    const feParc = um("SELECT * FROM fin_entries WHERE doc = ? AND audience = 'cliente' AND status = 'aberto'", parc.doc);
    const saldo = parc.valor - parc.recebido;
    const R3 = {};
    try {
      R3.baixa = await adm.post(`/api/caixa/baixar/${feParc.id}`, { account_id: conta, paid: (saldo / 100).toFixed(2).replace('.', ','), paid_at: '2027-01-08' });
      R3.depois = um('SELECT status, paid_cents, received_cents, amount_cents, paid_at FROM fin_entries WHERE id = ?', feParc.id);
      R3.mov = um('SELECT COALESCE(SUM(amount_cents), 0) AS s, COUNT(*) AS n FROM fin_movements WHERE fin_entry_id = ?', feParc.id);
      R3.sit = um('SELECT situation FROM customers WHERE doc = ?', parc.doc).situation;
    } catch (e) { R3.erro = e.message; }
    C.confere('receber fatura que veio em aberto com recebimento parcial: entra no Caixa só o SALDO', `fatura ${parc.numero}: valor ${reais(parc.valor)} − já recebido no sistema antigo ${reais(parc.recebido)} = saldo ${reais(saldo)}; entrou no Caixa ${reais(R3.mov?.s)} em ${R3.mov?.n} movimento(s); título ficou "${R3.depois?.status}"${R3.erro ? `; parou em: ${R3.erro.slice(0, 200)}` : ''}`, !R3.erro && R3.depois?.status === 'pago' && R3.mov?.s === saldo);
    C.confere('quitou tudo: o cliente CONTINUA bloqueado até o administrador desbloquear (decisão do dono)', `situação depois de quitar: ${R3.sit}`, R3.sit === 'em_debito');
    const desbloq = await adm.tenta('PUT', `/api/crm/pessoas/clientes/${feParc.customer_id}/situacao`, { situation: 'aprovado', reason: 'Ensaio 209: quitou a fatura migrada' });
    C.confere('o administrador desbloqueia, com motivo', `status ${desbloq.status}; situação: ${um('SELECT situation FROM customers WHERE id = ?', feParc.customer_id).situation}`, desbloq.status === 200 && um('SELECT situation FROM customers WHERE id = ?', feParc.customer_id).situation === 'aprovado');
    T.receber = { saldo, mov: R3.mov, erro: R3.erro };

    // 4.4 multa nova em carro migrado que está com locação aberta vinda do sistema antigo
    const ab2 = B.abertos.filter((x) => !x.carro.incoerente)[1];
    const M4 = {};
    try {
      const mu = await adm.post('/api/frota/multas', { plate: ab2.placa, infraction_date: diaMais(ab2.retirada, 1), ait: 'AIT-ENSAIO-209', amount: '195,23', organ: 'DETRAN-MT', code: '745-50', description: 'Velocidade até 20% acima da máxima', notified_at: '2027-01-06', due_date: '2027-02-10' });
      M4.multa = await adm.get(`/api/frota/multas/${mu.id}`);
    } catch (e) { M4.erro = e.message; }
    const cliAb2 = B.clientes.find((c) => c.doc === ab2.doc);
    C.confere('multa nova em carro migrado: o sistema acha o cliente do contrato que veio aberto', `placa ${ab2.placa}, infração em ${diaMais(ab2.retirada, 1)} (contrato ${ab2.numero} aberto desde ${ab2.retirada}); cliente esperado ${cliAb2.nomeLimpo}; cliente achado: ${M4.multa?.customer_name || '(nenhum)'}${M4.erro ? `; parou em: ${M4.erro.slice(0, 200)}` : ''}`, !M4.erro && M4.multa?.customer_name === cliAb2.nomeLimpo);
    T.multa = { cliente: M4.multa?.customer_name, erro: M4.erro };

    // 4.5 relatórios: o mês novo não se mistura com o histórico importado
    log('\n-- relatórios de janeiro e de dezembro');
    await adm.tenta('POST', '/api/contabil/gerar', { from: '2027-01-01', to: '2027-01-31' });
    const rasc = ((await adm.get('/api/contabil/lancamentos?status=rascunho&limit=5000')).list || []).map((x) => x.id);
    if (rasc.length) await adm.tenta('POST', '/api/contabil/lancamentos/lancar-lote', { ids: rasc });
    const Rj = {}; const Rd = {};
    for (const [k, u] of Object.entries({ bi: '/api/bi/indicadores', dre: '/api/contabil/dre', rent: '/api/frota/rentabilidade', diretoria: '/api/diretoria/painel', balancete: '/api/contabil/balancete' })) {
      const t0 = performance.now(); Rj[k] = await adm.tenta('GET', `${u}?${q('2027-01-01', '2027-01-31')}`); tempo(`relatório ${k} (janeiro)`, ms(t0));
      Rd[k] = await adm.tenta('GET', `${u}?${q('2026-12-01', '2026-12-31')}`);
    }
    T.relatorios = { status: Object.fromEntries(Object.entries(Rj).map(([k, r]) => [k, r.status])), biJan: Object.fromEntries((Rj.bi.body.items || []).map((x) => [x.key, x.atual])), biDez: Object.fromEntries((Rd.bi.body.items || []).map((x) => [x.key, x.atual])), dreJan: { receita: Rj.dre.body.receita_cents ?? Rj.dre.body.receitas_cents, resultado: Rj.dre.body.resultado_cents }, dreDez: { receita: Rd.dre.body.receita_cents ?? Rd.dre.body.receitas_cents, resultado: Rd.dre.body.resultado_cents },
      rentJan: Rj.rent.body.totals || Rj.rent.body.total || null, rentDez: Rd.rent.body.totals || Rd.rent.body.total || null };
    // Rentabilidade (a tela usa de/ate): o que da base migrada entra na conta do carro, e se algo conta em dobro
    const rentDe = async (de, ate) => (await adm.get(`/api/frota/rentabilidade?de=${de}&ate=${ate}`));
    const rJan = await rentDe('2027-01-01', '2027-01-31'); const rDez = await rentDe('2026-12-01', '2026-12-31');
    const doCarro = (r, placa) => { const x = (r.list || []).find((v) => v.plate === placa); return x ? { receita: x.revenue_cents, pelos_usos: x.revenue_uses_cents, pelos_titulos: x.revenue_fin_cents, manutencao: x.maintenance_cents, dias_locado: x.rented_days } : null; };
    T.rentabilidade = { jan: rJan.totals, dez: rDez.totals, carroFechado: { placa: ab.placa, valor_contrato: ab.valor, retirada: ab.retirada, jan: doCarro(rJan, ab.placa), dez: doCarro(rDez, ab.placa) }, carroNovo: { placa: carroNovo.placa, fatura: L.fatura?.total_cents, jan: doCarro(rJan, carroNovo.placa) } };
    const manutDez = B.manut.filter((m) => m.data >= '2026-12-01' && m.data <= '2026-12-31' && true).reduce((t, m) => t + (m.custo || m.valor || 0), 0);
    T.rentabilidade.manutDezOrigem = manutDez;
    log(`   rentabilidade dez: receita ${reais(rDez.totals.revenue_cents)}, manutenção ${reais(rDez.totals.maintenance_cents)} · jan: receita ${reais(rJan.totals.revenue_cents)}, manutenção ${reais(rJan.totals.maintenance_cents)}`);
    log(`   carro ${ab.placa} (contrato migrado aberto de ${reais(ab.valor)}, fechado e faturado em jan): ${JSON.stringify(T.rentabilidade.carroFechado)}`);
    const cf = T.rentabilidade.carroFechado; const totalCarro = (cf.jan?.receita || 0) + (cf.dez?.receita || 0);
    C.confere('rentabilidade: a locação que veio aberta e foi faturada na SAL conta UMA vez na receita do carro', `carro ${ab.placa}: contrato de ${reais(ab.valor)} → receita em dez ${reais(cf.dez?.receita)} + jan ${reais(cf.jan?.receita)} = ${reais(totalCarro)} (pelos usos: ${reais((cf.dez?.pelos_usos || 0) + (cf.jan?.pelos_usos || 0))}; pelos títulos: ${reais((cf.dez?.pelos_titulos || 0) + (cf.jan?.pelos_titulos || 0))})`, Math.abs(totalCarro - ab.valor) <= 2);
    const faturadoJan = (L.fatura?.total_cents || 0) + (F2.fatura?.total_cents || 0);
    const fatSal = um("SELECT COALESCE(SUM(total_cents), 0) AS s, COUNT(*) AS n FROM invoices WHERE status <> 'cancelada'");
    C.confere('faturas emitidas pela SAL = só as do mês novo (o histórico importado não vira fatura da SAL)', `faturas da SAL: ${fatSal.n} = ${reais(fatSal.s)}; emitidas no ensaio: 2 = ${reais(faturadoJan)}; histórico importado: ${hist['fatura:paga']?.n || 0} pagas (${reais(hist['fatura:paga']?.s)}) continuam só no histórico`, fatSal.s === faturadoJan && fatSal.n === 2);
    T.faturadoJan = faturadoJan;
    const recebidoCaixa = um("SELECT COALESCE(SUM(amount_cents), 0) AS s, COUNT(*) AS n FROM fin_movements WHERE date >= '2027-01-01' AND amount_cents > 0").s;
    const espCaixa = (L.fe?.amount_cents || 0) + saldo;
    C.confere('Caixa de janeiro = só o que foi recebido em janeiro (títulos "pagos" importados não entram no Caixa)', `entradas no Caixa em janeiro ${reais(recebidoCaixa)} = locação nova ${reais(L.fe?.amount_cents)} + saldo da fatura migrada ${reais(saldo)}; títulos importados já pagos: ${um("SELECT COUNT(*) AS n FROM fin_entries WHERE migr_batch_id IS NOT NULL AND status = 'pago' AND audience = 'cliente' AND paid_at < '2027-01-01'").n} (sem movimento de caixa)`, recebidoCaixa === espCaixa);
    const abertoAgora = um("SELECT COALESCE(SUM(amount_cents - COALESCE(received_cents, 0)), 0) AS s FROM fin_entries WHERE audience = 'cliente' AND status = 'aberto'").s;
    const novoAberto = um("SELECT COALESCE(SUM(amount_cents - COALESCE(received_cents, 0)), 0) AS s FROM fin_entries WHERE audience = 'cliente' AND status = 'aberto' AND migr_batch_id IS NULL").s;
    C.confere('contas a receber em aberto = saldo de abertura (migrado) − o que foi recebido + o que nasceu em janeiro', `${reais(abertoAgora)} = abertura ${reais(origemAberto)} − recebido ${reais(saldo)} + novos ${reais(novoAberto)}`, abertoAgora === origemAberto - saldo + novoAberto);

    // ============================================================================================== 5. pesquisa e listas
    log('\n== 5. Pesquisa e listas com a base migrada');
    const medir = async (rotulo, url, confere) => { const t0 = performance.now(); const r = await adm.tenta('GET', url); const t = ms(t0); const n = (r.body.list || r.body.items || r.body.grupos || []).length; tempo(`busca ${rotulo}`, t, `${n} resultado(s)`); return { rotulo, url, t, n, ok: confere ? confere(r.body) : true, body: r.body }; };
    const cMai = B.clientes.find((c) => c.i % 9 === 0 && /[ÇÃÕÁÉÍÓÚÂÊÔÜ]/.test(c.nome) && !c.pj); // nome gravado em MAIÚSCULAS com acento
    const termoMin = cMai.nomeLimpo.toLowerCase(); // digitado em minúsculas; o cadastro veio em MAIÚSCULAS
    const cFone = B.clientes.find((c) => c.foneEscrito && c.i % 9 === 4);
    const P = [];
    P.push(await medir('CRM por nome (como está gravado)', `/api/crm/customers?q=${encodeURIComponent(B.clientes[1234].nomeLimpo)}`, (b) => b.list.some((x) => x.doc === B.clientes[1234].doc)));
    P.push(await medir('CRM por nome em minúsculas (gravado em MAIÚSCULAS, com acento)', `/api/crm/customers?q=${encodeURIComponent(termoMin)}`, (b) => b.list.some((x) => x.doc === cMai.doc)));
    P.push(await medir('CRM por nome sem acento', `/api/crm/customers?q=${encodeURIComponent(termoMin.normalize('NFD').replace(/[\u0300-\u036f]/g, ''))}`, (b) => b.list.some((x) => x.doc === cMai.doc)));
    P.push(await medir('CRM por CPF com máscara', `/api/crm/customers?q=${encodeURIComponent(mascDoc(B.clientes[77].doc))}`, (b) => b.list.length === 1 && b.list[0].doc === B.clientes[77].doc));
    P.push(await medir('CRM por CPF sem máscara', `/api/crm/customers?q=${B.clientes[2001].doc}`, (b) => b.list.length === 1));
    P.push(await medir('CRM por telefone com máscara', `/api/crm/customers?q=${encodeURIComponent(`(${cFone.ddd}) 9${cFone.fone.slice(0, 4)}-${cFone.fone.slice(4)}`)}`, (b) => b.list.some((x) => x.doc === cFone.doc)));
    P.push(await medir('CRM sem filtro (lista inicial)', '/api/crm/customers', () => true));
    P.push(await medir('Busca geral por nome sem acento', `/api/busca?q=${encodeURIComponent(termoMin.normalize('NFD').replace(/[\u0300-\u036f]/g, ''))}`, (b) => JSON.stringify(b).includes(cMai.doc) || JSON.stringify(b).includes(cMai.nomeLimpo)));
    P.push(await medir('Busca geral por placa', `/api/busca?q=${B.carros[20].placa}`, (b) => JSON.stringify(b).includes(B.carros[20].placa)));
    P.push(await medir('Frota por placa', `/api/frota/veiculos?q=${B.carros[20].placa.toLowerCase()}`, (b) => b.list.length === 1));
    P.push(await medir('Frota sem filtro', '/api/frota/veiculos', (b) => b.list.length === B.carros.length));
    P.push(await medir('Financeiro: a receber em aberto', '/api/financeiro/lancamentos?status=aberto&audience=cliente', () => true));
    P.push(await medir('Financeiro: todos os títulos de clientes', '/api/financeiro/lancamentos?status=&audience=cliente', () => true));
    P.push(await medir('Multas', '/api/frota/multas', () => true));
    P.push(await medir('Histórico importado por placa', `/api/migracao/historico?q=${B.carros[3].placa}&limite=500`, (b) => b.list.length > 0));
    P.push(await medir('Dados de origem por nome', `/api/migracao/origem/busca?q=${encodeURIComponent('Fictício 1234')}`, (b) => b.list.length > 0));
    T.buscas = P.map((p) => ({ rotulo: p.rotulo, ms: p.t, n: p.n, ok: p.ok }));
    const lentas = P.filter((p) => p.t > 1000);
    C.confere('pesquisas respondem rápido com a base migrada (limite: 1 s cada)', P.map((p) => `${p.rotulo}: ${p.t} ms`).join(' · '), lentas.length === 0, lentas.map((p) => p.rotulo).join(', '));
    const erradas = P.filter((p) => !p.ok);
    C.confere('pesquisas acham o registro certo (nome, CPF, telefone, placa)', `${P.length} pesquisas; não acharam: ${erradas.map((p) => p.rotulo).join(' · ') || 'nenhuma'}`, erradas.length === 0);
    // listas: mostram tudo ou avisam que há mais?
    const totalCli = um('SELECT COUNT(*) AS n FROM customers').n;
    const listaCrm = P.find((p) => p.rotulo.startsWith('CRM sem filtro'));
    T.listaCrm = { mostrados: listaCrm.n, total: totalCli, avisa: Object.keys(listaCrm.body).filter((k) => k !== 'list') };
    C.confere('lista de clientes do CRM: mostra todos ou diz quantos existem', `clientes no banco ${totalCli}; a lista devolve ${listaCrm.n}; campos além da lista: ${T.listaCrm.avisa.join(', ') || 'nenhum (a tela não sabe que há mais)'}`, listaCrm.n === totalCli || T.listaCrm.avisa.length > 0);
    const totFinCli = um("SELECT COUNT(*) AS n FROM fin_entries WHERE audience = 'cliente'").n;
    const listaFin = P.find((p) => p.rotulo.startsWith('Financeiro: todos'));
    T.listaFin = { mostrados: listaFin.n, total: totFinCli };
    C.confere('lista do Financeiro (títulos de clientes): mostra todos ou diz quantos existem', `títulos no banco ${totFinCli}; a lista devolve ${listaFin.n}`, listaFin.n === totFinCli || Object.keys(listaFin.body).some((k) => /total|mais|truncad/.test(k)));
    const totMul = um('SELECT COUNT(*) AS n FROM fleet_fines').n; const listaMul = P.find((p) => p.rotulo === 'Multas');
    C.confere('lista de multas completa', `multas no banco ${totMul}; a lista devolve ${listaMul.n}`, listaMul.n === totMul);
    // exportações completas
    const rel = await adm.cru(`/api/migracao/lotes/${m1b.p.lote.id}/relatorio.csv`);
    const linhasRel = rel.texto.split('\r\n').filter(Boolean).length - 1;
    C.confere('exportação: relatório por linha do lote (CSV) sai completo', `linhas do arquivo de origem ${arq['01'].linhas.length} = linhas do CSV ${linhasRel}`, linhasRel === arq['01'].linhas.length);
    const expFat = await adm.cru('/api/faturamento/exportar.csv?issue_from=2027-01-01&issue_to=2027-01-31');
    T.exportFat = { status: expFat.status, linhas: expFat.texto.split(/\r?\n/).filter(Boolean).length - 1 };
    C.confere('exportação: faturas de janeiro (CSV)', `status ${expFat.status}; ${T.exportFat.linhas} linha(s) para 2 faturas emitidas`, expFat.status === 200 && T.exportFat.linhas >= 2);
  }
} catch (e) {
  codigo = 1;
  log(`\n✘ O roteiro parou: ${e.stack || e.message}`);
  if (E.S.out) log(`--- fim do log do servidor ---\n${E.S.out.logs.slice(-1500)}`);
} finally {
  await E.parar();
  T.caderno = C.linhas;
  if (valor('relatorio')) C.salvar(valor('relatorio'));
  if (valor('json')) fs.writeFileSync(valor('json'), JSON.stringify(T, null, 1));
  const fecha = C.linhas.filter((l) => l.fecha).length;
  log(`\n== Fim: ${fecha} de ${C.linhas.length} conferências fecham; ${C.achados.length} achado(s).`);
  if (arg('manter')) log(`   banco mantido em ${dataDir}`); else fs.rmSync(dataDir, { recursive: true, force: true });
}
process.exit(codigo);
