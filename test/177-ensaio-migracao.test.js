// Frente 177 — ENSAIO GERAL DA MIGRAÇÃO DO LOCAVIA, ponta a ponta, com o conjunto FICTÍCIO de test/fixtures/177
// (gerado por test/fixtures/177/_gerar.mjs; nenhum dado real). Num DATA_DIR temporário:
//   1. pré-cadastros que o importador exige (empresas/CNPJs, grupos da tabela de preços, tipos de taxa/alienação…);
//   2. cada planilha pelas ROTAS reais (/api/migracao): carregar → mapear → simular → conferir → importar;
//   3. conferência: quantidades e somas em centavos entre o arquivo e o banco, nenhum campo perdido (migr_raw),
//      nada de cobrança/mensagem/lançamento automático na importação;
//   4. reimportação (idempotência): nada entra duas vezes;
//   5. OPERAÇÃO sobre os dados importados: ciclo do master (calcular/fechar/faturar/renovar), encerrar contratinho,
//      encerrar RAC aberto com faturamento, inadimplente bloqueado, receber conta, abrir OS, substituir fatura;
//   6. como voltar atrás (desfazer), permissões, Lion e isolamento entre empresas.
// Documentação: docs/ENSAIO-MIGRACAO-177.md. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fixarRelogio } from './apoio-relogio.js';

// 189: RELÓGIO FIXO (test/apoio-relogio.js). O ensaio usa as planilhas de test/fixtures/177, com datas absolutas de
// dezembro de 2026 (ciclos de 01/12/2026 a 01/01/2027, títulos vencidos em outubro) misturadas com o "hoje": a régua
// só olha títulos vencidos há até 180 dias e o que hoje é "a vencer" vira "vencido" com o tempo. Sem fixar o dia, o
// arquivo passava a falhar em 2027 sem defeito no código.
fixarRelogio('2026-12-22T10:00:00-04:00');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-177-ensaio-'));
delete process.env.SMTP_HOST; delete process.env.SMTP_URL;

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', '177');
const MAPA = JSON.parse(fs.readFileSync(path.join(FIX, 'mapa.json'), 'utf8'));
const DOC = MAPA.docs;

let db, m, L, S, F, FC, fat, fin, frota, ordens, cob, xlsx, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const semPerm = U(2, 'agent', 1, '["migracao.ver"]');
const outra = U(4, 'admin', 2);
const lion = { type: 'lion' };
const ALL = [admin, semPerm, outra];

// ---------------------------------------------------------------- leitura INDEPENDENTE do conjunto (não usa o importador)
const hoje = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10); // Cuiabá
const maisDias = (n) => new Date(Date.parse(`${hoje()}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const tokens = (text) => text.replace(/\{\{D([+-]\d+)(:iso)?\}\}/g, (_, n, iso) => { const d = maisDias(Number(n)); return iso ? d : d.split('-').reverse().join('/'); });
function lerCsv(text) {
  const rows = []; let row = []; let cell = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; } else if (ch === '"') q = true;
    else if (ch === ';') { row.push(cell); cell = ''; } else if (ch === '\r') { /* pula */ } else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
/** "R$ 1.234,56" | "1234,5" | "1.500" (mil e quinhentos, padrão brasileiro) | 130.16 (número do XLSX) → centavos. */
function centavos(v, { numero = false } = {}) {
  let s = String(v ?? '').replace(/[R$\s]/g, '');
  if (!s) return 0;
  if (numero) return Math.round(Number(s) * 100);
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  return Math.round(Number(s) * 100);
}
/** Devolve { buf (com as datas relativas resolvidas), titulos, linhas: [{ n, cel, esperado }], somaCents, ok, recusar, duplicar }. */
function carregar(a) {
  const raw = fs.readFileSync(path.join(FIX, a.arquivo));
  let buf = raw; let rows;
  if (a.codificacao === 'xlsx') rows = xlsx.readXlsx(raw).map((r) => r.map((c) => String(c ?? '')));
  else { const enc = a.codificacao === 'latin1' ? 'latin1' : 'utf8'; const text = tokens(raw.toString(enc)); buf = Buffer.from(text, enc); rows = lerCsv(text); }
  const titulos = rows[0];
  const iCaso = titulos.indexOf('Caso de teste'); const iSoma = a.soma ? titulos.indexOf(a.soma) : -1;
  const linhas = rows.slice(1).filter((r) => r.some((c) => String(c).trim())).map((cel, i) => ({ n: i + 2, cel, esperado: /^RECUSAR/.test(cel[iCaso] || '') ? 'recusada' : /^DUPLICADA/.test(cel[iCaso] || '') ? 'duplicada' : 'importaria' }));
  const okRows = linhas.filter((l) => l.esperado === 'importaria');
  return { buf, titulos, linhas, ok: okRows.length, recusar: linhas.filter((l) => l.esperado === 'recusada').length, duplicar: linhas.filter((l) => l.esperado === 'duplicada').length, somaCents: iSoma < 0 ? null : okRows.reduce((s, l) => s + centavos(l.cel[iSoma], { numero: a.codificacao === 'xlsx' }), 0) };
}

// ---------------------------------------------------------------- HTTP (rotas reais da migração)
const api = async (method, url, user, body, form = null) => {
  const r = await fetch(`${base}${url}`, { method, headers: { 'x-user': String(user), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: form || (body ? JSON.stringify(body) : undefined) });
  const ct = r.headers.get('content-type') || '';
  return { status: r.status, data: ct.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) };
};
const lotes = {}; // arquivo → { id, f (conjunto lido), sim, imp }
/** Carrega o arquivo pela rota (multipart), aplica o mapa e simula. */
async function carregarESimular(a, user = 1) {
  const f = carregar(a);
  const fd = new FormData(); fd.append('entity', a.entidade); fd.append('file', new Blob([f.buf]), a.arquivo);
  const up = await api('POST', '/lotes', user, null, fd);
  assert.equal(up.status, 200, `${a.arquivo}: ${JSON.stringify(up.data)}`);
  assert.deepEqual(up.data.headers, f.titulos, `${a.arquivo}: títulos lidos (acentos e codificação)`);
  assert.equal(up.data.rows_total, f.linhas.length, `${a.arquivo}: linhas lidas`);
  const mapping = f.titulos.map((h) => a.mapa[h] || '');
  const mp = await api('PUT', `/lotes/${up.data.id}/mapeamento`, user, { mapping, save_as: `LOCAVIA 177 — ${a.entidade}` });
  assert.equal(mp.status, 200, `${a.arquivo}: ${JSON.stringify(mp.data)}`);
  const sim = await api('POST', `/lotes/${up.data.id}/simular`, user);
  assert.equal(sim.status, 200, `${a.arquivo}: ${JSON.stringify(sim.data)}`);
  return { id: up.data.id, f, sim: sim.data, sugestao: up.data.mapping };
}
const linhasDoLote = (id) => m.batchLines(1, admin, id, { limit: 1000 }).list;
const contagem = () => Object.fromEntries(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").pluck().all().map((t) => [t, db.prepare(`SELECT COUNT(*) FROM ${t}`).pluck().get()]));
const cust = (doc) => db.prepare('SELECT * FROM customers WHERE company_id = 1 AND doc = ?').get(doc);
const veh = (plate) => db.prepare('SELECT * FROM fleet_vehicles WHERE company_id = 1 AND plate = ?').get(plate);
const st = {};

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  m = await import('../src/migracao.js');
  L = await import('../src/migracao-locavia.js');
  S = await import('../src/fleet-master/store.js');
  F = await import('../src/faturamento-174.js');
  FC = await import('../src/faturamento-completo.js');
  fat = await import('../src/faturamento.js');
  fin = await import('../src/financeiro.js');
  frota = await import('../src/frota/store.js');
  ordens = await import('../src/frota/ordens.js');
  cob = await import('../src/cobranca.js');
  xlsx = await import('../src/core/xlsx.js');
  await S.loadFrota();
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const a of ALL) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(a.user.id, a.user.name, `u177e${a.user.id}`, a.user.role, a.user.company_id);
    db.prepare('UPDATE users SET role = ?, company_id = ?, permissions = ? WHERE id = ?').run(a.user.role, a.user.company_id, a.user.permissions, a.user.id);
  }
  // ---- PRÉ-CADASTROS (passo "antes do corte" do roteiro): o importador liga por nome/CNPJ e não cria estes cadastros
  const t = Math.floor(Date.now() / 1000);
  db.prepare('UPDATE legal_entities SET is_default = 0 WHERE company_id = 1').run();
  st.matriz = Number(db.prepare("INSERT INTO legal_entities (company_id, razao, fantasia, cnpj, is_default, active, created_at, updated_at) VALUES (1, 'SAL Ficticia Matriz Ltda', 'SAL Matriz', ?, 1, 1, ?, ?)").run(DOC.salMatriz, t, t).lastInsertRowid);
  st.filial = Number(db.prepare("INSERT INTO legal_entities (company_id, razao, fantasia, cnpj, is_default, active, created_at, updated_at) VALUES (1, 'SAL Ficticia Filial Ltda', 'SAL Filial', ?, 0, 1, ?, ?)").run(DOC.salFilial, t, t).lastInsertRowid);
  for (const n of ['Cuiabá Matriz', 'Várzea Grande']) db.prepare('INSERT INTO units (company_id, name, active, created_at, updated_at) VALUES (1, ?, 1, ?, ?)').run(n, t, t);
  db.prepare("INSERT INTO vehicle_categories (company_id, code, name, active, position, daily_cents) VALUES (1, 'B', 'Econômico', 1, 0, 12990)").run();
  db.prepare("INSERT INTO vehicle_categories (company_id, code, name, active, position, daily_cents) VALUES (1, 'P', 'Pickup', 1, 1, 21900)").run();
  // pacotes de km por grupo (Tabela de preços): sem eles a reserva futura importada é recusada ("cotação não montada")
  for (const cat of db.prepare('SELECT id FROM vehicle_categories WHERE company_id = 1').pluck().all()) for (const [pkg, c] of [['1', 0], ['100', 1500], ['300', 3000], ['1000', 6000]]) db.prepare('INSERT INTO km_prices (company_id, category_id, model_id, package, price_cents) VALUES (1, ?, 0, ?, ?)').run(cat, pkg, c);
  for (const [n, k] of [['IPVA', 'ipva'], ['Licenciamento', 'licenciamento']]) db.prepare('INSERT INTO fleet_tax_types (company_id, name, kind, active, created_at, updated_at) VALUES (1, ?, ?, 1, ?, ?)').run(n, k, t, t);
  db.prepare("INSERT INTO p170_alien_types (company_id, name, nature_principal, nature_interest, active, created_at, updated_at) VALUES (1, 'Financiamento CDC', 'Principal', 'Juros', 1, ?, ?)").run(t, t);
  db.prepare("INSERT INTO p170_claim_types (company_id, name, is_theft, is_total_loss, active, created_at, updated_at) VALUES (1, 'Colisão leve', 0, 0, 1, ?, ?)").run(t, t);
  const { saveAux } = await import('../src/crm/pessoas-locavia.js');
  saveAux(1, admin, null, { kind: 'grupo_economico', name: 'Grupo Teste' });

  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = Object.fromEntries(ALL.map((a) => [a.user.id, a.user]));
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/migracao', m.migracaoRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}/api/migracao`;
  st.antes = contagem();
});
after(() => server?.close());

test('177 ensaio: o conjunto fictício cobre todas as entidades do importador', () => {
  const noConjunto = new Set(MAPA.arquivos.map((a) => a.entidade));
  const faltam = Object.keys(m.ENTITIES).filter((k) => !noConjunto.has(k));
  assert.deepEqual(faltam, [], `entidades do importador sem arquivo no ensaio: ${faltam.join(', ')}`);
  for (const a of MAPA.arquivos) for (const campo of Object.values(a.mapa)) assert.ok(m.ENTITIES[a.entidade].fields.some((f) => f.key === campo), `${a.arquivo}: campo ${campo} não existe em ${a.entidade}`);
});

test('177 ensaio: simulação → conferência → importação de TODAS as planilhas, na ordem do roteiro (rotas reais)', async () => {
  for (const a of MAPA.arquivos) {
    const l = await carregarESimular(a);
    lotes[a.arquivo] = l;
    const got = linhasDoLote(l.id);
    // cada linha: o que o conjunto marcou como RECUSAR tem de ser recusado; o resto tem de entrar
    const erradas = l.f.linhas.map((x, i) => ({ linha: x.n, esperado: x.esperado, veio: got[i]?.result, motivo: got[i]?.reason, caso: x.cel[l.f.titulos.indexOf('Caso de teste')] }))
      .filter((x) => x.esperado !== x.veio);
    assert.deepEqual(erradas, [], `${a.arquivo}: linhas com resultado diferente do esperado\n${JSON.stringify(erradas, null, 1)}`);
    const rel = l.sim.summary.relatorio;
    assert.deepEqual(rel.contagens, { linhas: l.f.linhas.length, importaria: l.f.ok, recusada: l.f.recusar, duplicada: l.f.duplicar }, `${a.arquivo}: contagens do relatório`);
    if (l.f.somaCents != null) assert.equal(rel.soma_cents, l.f.somaCents, `${a.arquivo}: soma em centavos do arquivo × simulação`);
    // toda coluna fora do mapa aparece no relatório como "sem par" (se tiver algum valor)
    const semPar = l.f.titulos.filter((h, i) => !a.mapa[h] && l.f.linhas.some((x) => String(x.cel[i] || '').trim()));
    assert.deepEqual(rel.colunas_sem_par.map((c) => c.coluna).sort(), [...semPar].sort(), `${a.arquivo}: colunas sem par no relatório`);
    // a conferência do lote pela rota devolve o mesmo relatório
    const conf = await api('GET', `/lotes/${l.id}/conferencia`, 1);
    assert.equal(conf.data.relatorio.contagens.importaria, l.f.ok);
    // importar exige a confirmação
    assert.equal((await api('POST', `/lotes/${l.id}/importar`, 1, { confirmacao: 'sim' })).status, 400);
    const imp = await api('POST', `/lotes/${l.id}/importar`, 1, { confirmacao: 'IMPORTAR' });
    assert.equal(imp.status, 200, `${a.arquivo}: ${JSON.stringify(imp.data)}`);
    assert.equal(imp.data.status, 'importado');
    assert.equal(imp.data.summary.importaria, l.f.ok, `${a.arquivo}: importadas`);
    l.imp = imp.data;
  }
});

test('177 ensaio: nenhum campo se perdeu — a linha inteira de cada registro importado está em migr_raw', () => {
  for (const a of MAPA.arquivos) {
    const l = lotes[a.arquivo];
    const raws = new Map(db.prepare('SELECT * FROM migr_raw WHERE company_id = 1 AND batch_id = ?').all(l.id).map((r) => [r.line, r]));
    assert.equal(raws.size, l.f.ok, `${a.arquivo}: uma linha bruta por registro importado`);
    for (const x of l.f.linhas.filter((y) => y.esperado === 'importaria')) {
      const raw = raws.get(x.n);
      assert.ok(raw, `${a.arquivo} linha ${x.n}: sem linha bruta`);
      assert.ok(raw.target_table && raw.target_id, `${a.arquivo} linha ${x.n}: linha bruta sem o registro criado`);
      assert.ok(db.prepare(`SELECT 1 FROM ${raw.target_table} WHERE id = ?`).get(raw.target_id), `${a.arquivo} linha ${x.n}: registro ${raw.target_table}#${raw.target_id} não existe`);
      const esperado = {};
      l.f.titulos.forEach((h, i) => { const v = String(x.cel[i] ?? '').trim(); if (v) esperado[h] = v; });
      assert.deepEqual(JSON.parse(raw.data_json), esperado, `${a.arquivo} linha ${x.n}: todas as colunas preenchidas guardadas, com o valor original`);
      assert.deepEqual(JSON.parse(raw.unmapped_json).sort(), Object.keys(esperado).filter((h) => !a.mapa[h]).sort(), `${a.arquivo} linha ${x.n}: colunas sem par marcadas`);
    }
  }
  // consultável na ficha (rota) — inclusive a coluna que não tem campo na SAL
  const o = L.originOf(1, admin, 'fleet_vehicles', veh('TST1A77').id);
  assert.equal(o.list[0].dados.Opcionais, 'ar; direção; multimídia');
  assert.ok(o.list[0].sem_par.includes('Opcionais'));
});

test('177 ensaio: cadastros — acentos, datas em formatos diferentes, valores com vírgula/ponto, zero perdido do CPF', () => {
  assert.equal(db.prepare("SELECT COUNT(*) FROM customers WHERE company_id = 1 AND source = 'migracao'").pluck().get(), 8);
  const jose = cust(DOC.jose);
  assert.equal(jose.name, 'José da Conceição Araújo Fictício', 'acentos (arquivo em Latin-1)');
  assert.deepEqual([jose.type, jose.phone, jose.birth_date, jose.rg, jose.rg_issuer, jose.cnh_number, jose.cnh_category, jose.cnh_expires, jose.cep, jose.street, jose.number, jose.complement, jose.district, jose.city, jose.state, jose.situation, jose.credit_limit_cents],
    ['pf', '5565999990001', '1985-03-05', '1234567-8', 'SSP/MT', '01234567890', 'AB', '2029-05-10', '78000000', 'Av. Fictícia do Ipê', '1.250', 'Bloco B, apto 12', 'Jardim Teste', 'Cuiabá', 'MT', 'aprovado', 500000]);
  const maria = cust(DOC.maria);
  assert.ok(maria, 'CPF que perdeu o zero da frente na planilha é recomposto');
  assert.equal(maria.birth_date, '1990-07-21');
  const tr = cust(DOC.transportes);
  assert.deepEqual([tr.type, tr.trade_name, tr.state_registration, tr.credit_limit_cents, tr.situation], ['pj', 'TransFictícia', '13.000.000-1', 15000000, 'aprovado']);
  assert.ok(tr.economic_group_id, 'grupo econômico ligado pelo nome');
  const agro = cust(DOC.agro);
  assert.deepEqual([agro.type, agro.credit_limit_cents], ['pj', 8000000], 'PJ deduzida pelo CNPJ; "80000" = R$ 80.000,00');
  assert.equal(cust(DOC.devedor).situation, 'em_debito');
  const tonha = cust(DOC.aspas);
  assert.equal(tonha.name, 'Antônia "Tonha" Fictícia', 'aspas dentro do campo');
  assert.equal(tonha.birth_date, '1988-02-01', 'data com pontos');
  assert.equal(tonha.credit_limit_cents, 150000);
  assert.equal(cust(DOC.ambiguo), undefined, 'valor ambíguo "1.500" não entra calado como R$ 1,50: a linha é recusada com o motivo');
  assert.match(tonha.notes, /Linha 1 da observação; com ponto e vírgula/);
  assert.match(tonha.notes, /Linha 2 da observação/, 'quebra de linha dentro do campo não corta o registro');
  const r2 = cust(DOC.rac2);
  assert.deepEqual([r2.birth_date, r2.cnh_expires], ['1992-08-15', '2028-01-31'], 'ano com 2 dígitos e data ISO');
  // condutores, endereços, contatos, crédito
  const c1 = db.prepare('SELECT * FROM crm_condutores WHERE company_id = 1 AND cpf = ?').get(DOC.cond1);
  assert.deepEqual([c1.customer_id, c1.cnh_number, c1.cnh_category, c1.cnh_expires, c1.cnh_issuer_state, c1.cnh_first_license, c1.phone, c1.mother_name], [tr.id, '11122233344', 'D', '2027-05-10', 'MT', '2007-05-10', '5565999990021', 'Mãe Fictícia Um']);
  assert.equal(db.prepare('SELECT cnh_expires FROM crm_condutores WHERE cpf = ?').pluck().get(DOC.cond2), '2027-05-10', 'ano com 2 dígitos');
  assert.equal(db.prepare('SELECT COUNT(*) FROM crm_condutores WHERE company_id = 1').pluck().get(), 4);
  assert.equal(db.prepare('SELECT COUNT(*) FROM crm_addresses WHERE company_id = 1 AND customer_id = ?').pluck().get(tr.id), 2);
  assert.equal(db.prepare("SELECT cep FROM crm_addresses WHERE company_id = 1 AND kind = 'cobranca'").pluck().get(), '78110000');
  assert.equal(db.prepare('SELECT street FROM crm_addresses WHERE condutor_id = ?').pluck().get(c1.id), 'Travessa Ação e Reação');
  assert.equal(db.prepare('SELECT COUNT(*) FROM crm_contacts WHERE company_id = 1').pluck().get(), 3);
  assert.deepEqual(db.prepare('SELECT result, limit_cents, valid_until, source FROM crm_credit_analyses WHERE customer_id = ?').get(tr.id), { result: 'aprovado', limit_cents: 15000000, valid_until: '2027-08-03', source: 'Serasa' });

  // veículos
  const v1 = veh('TST1A77');
  assert.deepEqual([v1.brand, v1.model, v1.version, v1.year, v1.color, v1.renavam, v1.chassis, v1.category, v1.km, v1.status, v1.fuel_type, v1.purchase_cents, v1.purchase_date, v1.ipva_due, v1.tank_liters, v1.market_cents, v1.owner_entity_id, v1.lien_holder, v1.mva],
    ['Fiat', 'Strada', 'Freedom 1.3 CD', 2024, 'Branca', '00177000001', '9BD177000T0000001', 'P', 45300, 'locado', 'flex', 9850000, '2023-03-15', '2027-03-31', 55, 9200000, st.matriz, 'Banco Fictício S/A', '1001']);
  assert.ok(v1.unit_id, 'unidade ligada pelo nome');
  const v2 = veh('TST2B77');
  assert.deepEqual([v2.km, v2.purchase_cents, v2.purchase_date], [61200, 8990000, '2022-06-10'], 'placa com hífen, valor inteiro, data como número de série');
  const v3 = veh('TST3C77');
  assert.deepEqual([v3.km, v3.purchase_cents, v3.purchase_date, v3.status, v3.year], [12050, 7199050, '2024-02-01', 'locado', 2025]);
  const v7 = veh('TST7G77');
  assert.deepEqual([v7.status, v7.sale_date, v7.sale_cents, v7.km], ['vendido', '2026-11-10', 3800000, 142900], 'veículo vendido entra como vendido, com a venda');
  assert.equal(veh('TST8H77').status, 'manutencao');
  assert.equal(veh('TST9J77').status, 'sinistrado');
  assert.equal(veh('TST6F77').status, 'disponivel');
  assert.equal(db.prepare('SELECT COUNT(*) FROM fleet_vehicles WHERE company_id = 1').pluck().get(), 9);
});

test('177 ensaio: contratos em andamento, tarifas, taxas e frota — valores e ligações', () => {
  const tr = cust(DOC.transportes); const agro = cust(DOC.agro);
  // tarifas
  const mobi = db.prepare("SELECT * FROM vehicle_models WHERE company_id = 1 AND brand = 'Fiat' AND model = 'Mobi'").get();
  assert.deepEqual([mobi.daily_cents, mobi.weekly_cents, mobi.monthly_cents, mobi.passengers], [12990, 81900, 299000, 5]);
  assert.equal(db.prepare("SELECT daily_cents FROM vehicle_models WHERE company_id = 1 AND model = 'Onix'").pluck().get(), 14990, '"149,9" = R$ 149,90');
  assert.equal(db.prepare("SELECT daily_cents FROM vehicle_models WHERE company_id = 1 AND model = 'Strada'").pluck().get(), 21900);
  const ac = db.prepare("SELECT * FROM rac_tariff_agreements WHERE company_id = 1 AND identifier = 'ACORDO-2026'").get();
  assert.deepEqual([ac.customer_id, ac.mode, ac.daily_cents, ac.start_date, ac.end_date], [tr.id, 'diaria', 18900, '2026-01-01', '2027-12-31']);
  assert.ok(ac.category_id, 'acordo ligado ao grupo P');
  assert.equal(db.prepare("SELECT discount_pct FROM rac_tariff_agreements WHERE identifier = 'FIDELIDADE'").pluck().get(), 7.5);
  const caas = db.prepare("SELECT * FROM fm_tariffs WHERE company_id = 1 AND term_months = 12").get();
  assert.deepEqual([caas.model_name, caas.period_cents, caas.franchise_km, caas.km_cents, caas.extra_hour_cents, caas.model_id], ['Fiat Mobi', 219000, 1000, 65, 2500, mobi.id]);
  // taxas: pendente continua pendente; paga no LOCAVIA entra "gerado" (não gera conta a pagar de novo)
  const taxas = db.prepare(`SELECT v.amount_cents, v.due_date, v.status, t.exercise_year, ty.name, fv.plate FROM fleet_tax_values v JOIN fleet_taxes t ON t.id = v.tax_id JOIN fleet_tax_types ty ON ty.id = v.type_id JOIN fleet_vehicles fv ON fv.id = t.vehicle_id WHERE v.company_id = 1 ORDER BY v.id`).all();
  assert.deepEqual(taxas, [
    { amount_cents: 295500, due_date: '2027-03-31', status: 'pendente', exercise_year: 2027, name: 'IPVA', plate: 'TST1A77' },
    { amount_cents: 18732, due_date: '2027-04-30', status: 'pendente', exercise_year: 2027, name: 'Licenciamento', plate: 'TST1A77' },
    { amount_cents: 264000, due_date: '2026-03-31', status: 'gerado', exercise_year: 2026, name: 'IPVA', plate: 'TST6F77' },
  ]);
  assert.equal(db.prepare('SELECT COUNT(*) FROM fleet_taxes WHERE company_id = 1').pluck().get(), 2, 'um cabeçalho por carro/exercício');

  // masters: número do LOCAVIA, faturamento automático DESLIGADO (com a anotação), empresa certa
  const m501 = db.prepare('SELECT * FROM fm_masters WHERE company_id = 1 AND number = 501').get();
  assert.deepEqual([m501.customer_id, m501.customer_doc, m501.entity_id, m501.kind, m501.status, m501.start_date, m501.term_value, m501.renewal_type, m501.auto_billing, m501.charge_km_excess, m501.due_days, m501.invoice_type, m501.seller_name],
    [tr.id, DOC.transportes, st.matriz, 'fleet', 'em_vigencia', '2026-06-01', 24, 'mes_cheio', 0, 1, 10, 'fatura', 'Vendedor Fictício']);
  assert.match(m501.notes, /faturamento automático estava ligado/i);
  assert.match(m501.notes, /Reajuste anual pelo IPCA/);
  const m502 = db.prepare('SELECT * FROM fm_masters WHERE company_id = 1 AND number = 502').get();
  assert.deepEqual([m502.customer_id, m502.entity_id, m502.kind, m502.discount_pct_e2, m502.description, m502.auto_billing, m502.start_date], [agro.id, st.matriz, 'caas', 500, 'Agropecuária Teste S/A', 0, '2026-09-01']);
  // contratinhos: abertos operacionais (uso aberto na Frota) com o ciclo atual; o faturado é só histórico
  const cs = db.prepare('SELECT c.*, m.number AS mn FROM fm_contracts c JOIN fm_masters m ON m.id = c.master_id WHERE c.company_id = 1 ORDER BY m.number, c.seq').all();
  assert.deepEqual(cs.map((c) => [c.mn, c.seq, c.plate, c.status, c.start_at, c.end_at, c.period_cents, c.km_cents, c.franchise_km, c.extra_hour_cents, c.start_km]), [
    [501, 7, 'TST1A77', 'aberto', '2026-12-01T08:00', '2027-01-01T08:00', 320000, 85, 3000, 3500, 43100],
    [501, 8, 'TST2B77', 'aberto', '2026-12-01T08:00', '2027-01-01T08:00', 305000, 85, 3000, 0, 60000],
    [502, 3, 'TST3C77', 'faturado', '2026-11-01T00:00', '2026-12-01T00:00', 219000, 65, 1000, 2500, 10100],
    [502, 4, 'TST3C77', 'aberto', '2026-12-01T00:00', '2027-01-01T00:00', 219000, 65, 1000, 2500, 11200],
  ]);
  for (const c of cs.filter((x) => x.status === 'aberto')) {
    const u = db.prepare('SELECT * FROM fleet_uses WHERE id = ?').get(c.fleet_use_id);
    assert.ok(u && !u.returned_at, `${c.mn}/${c.seq}: uso aberto na Frota`);
    assert.equal(u.vehicle_id, c.vehicle_id);
  }
  assert.equal(cs.find((c) => c.seq === 3).fleet_use_id, null, 'ciclo já faturado não abre uso na Frota');
  assert.equal(cs.find((c) => c.seq === 7).driver_name, 'Motorista Um Fictício');
  assert.equal(cs.find((c) => c.seq === 7).fuel_out, '3/4');
  // RAC abertos: uso aberto + histórico (trava a numeração)
  const r1 = db.prepare("SELECT * FROM fleet_uses WHERE company_id = 1 AND contract_ref = '9001/1'").get();
  assert.deepEqual([r1.vehicle_id, r1.customer_id, r1.start_date, r1.end_date, r1.km_out, r1.amount_cents, r1.returned_at, r1.kind], [veh('TST4D77').id, cust(DOC.jose).id, '2026-12-15', maisDias(5), 8650, 90930, null, 'locacao']);
  const r2 = db.prepare("SELECT * FROM fleet_uses WHERE company_id = 1 AND contract_ref = '9002/3'").get();
  assert.deepEqual([r2.start_date, r2.km_out, r2.amount_cents], ['2026-12-10', 29800, 149900]);
  assert.deepEqual(db.prepare("SELECT number, base_number, status FROM migr_legacy_docs WHERE company_id = 1 AND kind = 'contrato' AND status = 'aberto' ORDER BY number").all(), [{ number: '9001/1', base_number: 9001, status: 'aberto' }, { number: '9002/3', base_number: 9002, status: 'aberto' }]);
  assert.equal(db.prepare('SELECT COUNT(*) FROM fleet_uses WHERE company_id = 1 AND returned_at IS NULL').pluck().get(), 5, '3 contratinhos + 2 RAC na rua');

  // alienação: contrato sem "gerar pagamentos" (as parcelas restantes vieram do LOCAVIA como contas a pagar)
  const al = db.prepare("SELECT * FROM p170_alien_contracts WHERE company_id = 1 AND number = 'CDC-177'").get();
  assert.deepEqual([al.status, al.amortization, al.n_installments, al.installment_cents, al.rate_ppm, al.down_cents, al.start_date, al.end_date, al.supplier_doc], ['pagamento_gerado', 'price', 48, 234567, 14900, 2000000, '2026-01-05', '2029-12-05', DOC.banco]);
  assert.deepEqual(db.prepare('SELECT plate FROM p170_alien_vehicles WHERE contract_id = ? ORDER BY plate').pluck().all(al.id), ['TST1A77', 'TST6F77']);
  const parc = db.prepare("SELECT description, amount_cents, due_date, status, audience, doc FROM fin_entries WHERE company_id = 1 AND source = 'migracao_alienacao' ORDER BY id").all();
  assert.deepEqual(parc.map((p) => [p.description, p.amount_cents, p.status, p.audience, p.doc]), [['Alienação CDC-177 — Parcela 12/48', 234567, 'aberto', 'fornecedor', DOC.banco], ['Alienação CDC-177 — Parcela 13/48', 234567, 'aberto', 'fornecedor', DOC.banco], ['Alienação CDC-177 — Parcela 48/48', 234567, 'aberto', 'fornecedor', DOC.banco]]);
  // OS, itens, sinistro, desmobilização, NF de entrada
  const os1 = db.prepare('SELECT * FROM fleet_work_orders WHERE company_id = 1 AND number = 3001').get();
  assert.deepEqual([os1.plate, os1.kind, os1.status, os1.km, os1.total_cents, os1.supplier_doc, os1.opened_date, os1.expected_return], ['TST8H77', 'corretiva', 'aberta', 77400, 125000, DOC.oficina, maisDias(-3), maisDias(4)]);
  assert.deepEqual(db.prepare('SELECT position, kind, description, qty_milli, unit_cents, total_cents, reimbursable FROM fleet_work_order_items WHERE work_order_id = ? ORDER BY position').all(os1.id), [
    { position: 1, kind: 'peca', description: 'Junta do cárter', qty_milli: 1000, unit_cents: 18000, total_cents: 18000, reimbursable: 0 },
    { position: 2, kind: 'peca', description: 'Óleo 5W30 (litro)', qty_milli: 4500, unit_cents: 5200, total_cents: 23400, reimbursable: 0 },
    { position: 3, kind: 'servico', description: 'Mão de obra', qty_milli: 1000, unit_cents: 83600, total_cents: 83600, reimbursable: 1 },
  ]);
  assert.deepEqual(db.prepare('SELECT status, finished_date, total_cents FROM fleet_work_orders WHERE number = 3002').get(), { status: 'concluida', finished_date: '2026-09-11', total_cents: 89000 });
  const sin = db.prepare('SELECT * FROM fleet_claims WHERE company_id = 1 AND number = 801').get();
  assert.deepEqual([sin.plate, sin.kind, sin.status, sin.occurred_date, sin.occurred_time, sin.police_report, sin.driver_doc, sin.customer_id, sin.franchise_cents, sin.estimated_cents, sin.vehicle_blocked], ['TST9J77', 'colisao', 'aberto', '2026-11-28', '17:45', 'BO-2026/000177', DOC.cond1, tr.id, 350000, 1280000, 0]);
  assert.ok(sin.claim_type_id, 'tipo de sinistro (cadastro 170) ligado pelo nome');
  const dm = db.prepare("SELECT * FROM fleet_disposals WHERE company_id = 1 AND plate = 'TST7G77'").get();
  assert.deepEqual([dm.status, dm.reason, dm.asking_cents, dm.buyer_doc, dm.done_date, dm.done_cents, dm.done_km], ['concluida', 'venda', 4000000, DOC.comprador, '2026-11-10', 3800000, 142900]);
  const nf = db.prepare("SELECT * FROM p170_nf_entries WHERE company_id = 1 AND number = '991'").get();
  assert.deepEqual([nf.series, nf.supplier_doc, nf.doc_cents, nf.freight_value_cents, nf.access_key, nf.status, nf.due_date], ['1', DOC.autopecas, 239680, 4500, '51261200000000000000550010000009911000000177', 'lancada', maisDias(30)]);
  // multas (XLSX), manutenções, reservas futuras, histórico
  const mu = db.prepare("SELECT * FROM fleet_fines WHERE company_id = 1 AND ait = 'AIT-177-0001'").get();
  assert.deepEqual([mu.plate, mu.infraction_date, mu.infraction_time, mu.amount_cents, mu.payment_due, mu.points, mu.status, mu.customer_id, mu.indication_due], ['TST5E77', '2026-10-02', '08:15', 13016, '2026-12-30', 4, 'recebida', cust(DOC.devedor).id, '2026-12-15']);
  assert.match(db.prepare("SELECT notes FROM fleet_fines WHERE company_id = 1 AND ait IS NULL").pluck().get(), /Em análise pelo jurídico/);
  assert.equal(db.prepare("SELECT status FROM fleet_services WHERE company_id = 1 AND date = ?").pluck().get(maisDias(7)), 'agendada');
  const res = db.prepare('SELECT * FROM reservation_requests WHERE company_id = 1 ORDER BY id').all();
  assert.deepEqual(res.map((r) => [r.status, r.customer_doc]), [['solicitada', DOC.jose], ['solicitada', DOC.rac2]], 'reservas futuras: pedidos aguardando análise (nunca aprovados sozinhos)');
  assert.match(res[0].notes, /R-5001/); assert.match(res[0].notes, /649,50/);
  assert.equal(db.prepare("SELECT COUNT(*) FROM migr_legacy_docs WHERE company_id = 1 AND kind = 'recibo'").pluck().get(), 2);
  assert.equal(db.prepare("SELECT status FROM migr_legacy_docs WHERE company_id = 1 AND kind = 'fatura' AND number = '6991'").pluck().get(), 'paga', '"Liquidada" = paga');
});

test('177 ensaio: financeiro em aberto — totais em centavos (arquivo × banco), por cliente e por CNPJ', () => {
  const linhasOk = (arq) => { const l = lotes[arq]; const t = l.f.titulos; return l.f.linhas.filter((x) => x.esperado === 'importaria').map((x) => Object.fromEntries(t.map((h, i) => [h, x.cel[i]]))); };
  const dig = (s) => String(s).replace(/\D/g, '');
  // a receber em aberto por cliente, calculado direto dos arquivos: parcelas das faturas (valor − recebido) + contas a receber não pagas
  const esperado = {};
  for (const r of linhasOk('14-faturas-abertas.csv')) esperado[dig(r['CPF/CNPJ'])] = (esperado[dig(r['CPF/CNPJ'])] || 0) + centavos(r['Valor Parcela']) - centavos(r['Valor Recebido']);
  for (const r of linhasOk('15-contas-receber.csv').filter((x) => !/pago/i.test(x['Situação']))) esperado[dig(r['CPF/CNPJ'])] = (esperado[dig(r['CPF/CNPJ'])] || 0) + centavos(r.Valor);
  const banco = Object.fromEntries(db.prepare("SELECT doc, SUM(amount_cents - COALESCE(received_cents, 0)) AS s FROM fin_entries WHERE company_id = 1 AND audience = 'cliente' AND status = 'aberto' GROUP BY doc").all().map((r) => [r.doc, r.s]));
  assert.deepEqual(banco, esperado, 'saldo em aberto por cliente: arquivo × banco');
  assert.equal(esperado[DOC.devedor], 123456 + 61728 + 29347, 'inadimplente: 3 títulos vencidos');
  assert.equal(esperado[DOC.transportes], 312500 - 100000 + 312500, 'recebimento parcial abatido do saldo');
  const conf = L.locaviaConference(1, admin);
  assert.equal(conf.abertos_total_cents, Object.values(esperado).reduce((s, x) => s + x, 0), 'Conferência LOCAVIA: total a receber em aberto');
  assert.deepEqual(Object.fromEntries(conf.abertos_por_cliente.map((x) => [x.doc, x.soma_cents])), esperado);
  // a pagar em aberto: contas a pagar + parcelas restantes da alienação (NF de entrada e taxas NÃO geram conta a pagar)
  const pagar = linhasOk('16-contas-pagar.csv').reduce((s, r) => s + centavos(r.Valor), 0) + linhasOk('18-alienacao-parcelas.csv').reduce((s, r) => s + centavos(r.Valor), 0);
  assert.deepEqual(conf.a_pagar_aberto, { titulos: 6, soma_cents: pagar });
  assert.equal(db.prepare("SELECT COALESCE(SUM(amount_cents), 0) FROM fin_entries WHERE company_id = 1 AND audience = 'fornecedor' AND status = 'aberto'").pluck().get(), pagar);
  // título já pago entra pago (histórico), com a data, e não vira saldo
  const pago = db.prepare("SELECT status, paid_at, paid_cents, amount_cents FROM fin_entries WHERE company_id = 1 AND ref = 'PD-11'").get();
  assert.deepEqual(pago, { status: 'pago', paid_at: '2026-11-06', paid_cents: 123450, amount_cents: 123450 });
  // faturas em aberto: por CNPJ emitente (mesmo número 7001 em dois CNPJs são duas faturas)
  const leg = db.prepare("SELECT number, entity_id, amount_cents, status FROM migr_legacy_docs WHERE company_id = 1 AND kind = 'fatura' AND status = 'aberta' ORDER BY number, entity_id").all();
  assert.deepEqual(leg, [
    { number: '7001', entity_id: st.matriz, amount_cents: 625000, status: 'aberta' }, { number: '7001', entity_id: st.filial, amount_cents: 208050, status: 'aberta' },
    { number: '7002', entity_id: st.matriz, amount_cents: 123456, status: 'aberta' }, { number: '7003', entity_id: st.filial, amount_cents: 123456, status: 'aberta' },
  ]);
  const p1 = db.prepare("SELECT * FROM fin_entries WHERE company_id = 1 AND ref = 'Fatura 7001 — parc. 1/2' AND doc = ?").get(DOC.transportes);
  assert.deepEqual([p1.amount_cents, p1.received_cents, p1.due_date, p1.status], [312500, 100000, maisDias(10), 'aberto']);

  // conferência lado a lado (aba Conferência): por entidade, quantidade e soma batem com o arquivo
  const rec = m.reconciliation(1, admin);
  for (const a of MAPA.arquivos) {
    const e = rec.por_entidade.find((x) => x.chave === a.entidade);
    const l = lotes[a.arquivo];
    assert.ok(e, a.entidade);
    assert.equal(e.arquivo_linhas, l.f.linhas.length, `${a.entidade}: linhas do arquivo`);
    assert.equal(e.arquivo_validas, l.f.ok, `${a.entidade}: válidas`);
    assert.equal(e.sal_registros, l.f.ok, `${a.entidade}: registros na SAL`);
    if (l.f.somaCents != null) assert.equal(e.arquivo_soma_cents, l.f.somaCents, `${a.entidade}: soma do arquivo`);
    assert.equal(e.confere, true, `${a.entidade}: a conferência tem de bater (arquivo ${e.arquivo_soma_cents} × SAL ${e.sal_soma_cents})`);
  }
  const porCnpj = Object.fromEntries(rec.por_cnpj.map((x) => [x.chave, x]));
  assert.equal(porCnpj[`faturas:${st.filial}`].sal_soma_cents, 208050);
  assert.ok(rec.por_cnpj.every((x) => x.confere), JSON.stringify(rec.por_cnpj.filter((x) => !x.confere)));
});

test('177 ensaio: a importação não cobrou, não avisou e não lançou nada sozinha', async () => {
  // 1) só mudaram as tabelas de cadastro/operação previstas — nenhuma fatura, recibo, boleto, mensagem, e-mail, conversa, lançamento contábil ou baixa
  const PREVISTAS = new Set(['audit_log', 'migr_batches', 'migr_rows', 'migr_mappings', 'migr_legacy_docs', 'migr_raw',
    'customers', 'customer_identities', 'crm_condutores', 'crm_addresses', 'crm_contacts', 'crm_credit_analyses',
    'fleet_vehicles', 'vehicle_models', 'rac_tariff_agreements', 'fm_tariffs', 'fleet_taxes', 'fleet_tax_values',
    'fm_masters', 'fm_items', 'fm_item_services', 'fm_item_vehicles', 'fm_contracts', 'fm_history', 'fleet_uses', 'fin_entries',
    'p170_alien_contracts', 'p170_alien_vehicles', 'p170_fin_drafts', 'fleet_work_orders', 'fleet_work_order_items', 'fleet_claims', 'fleet_disposals', 'p170_nf_entries',
    'fleet_fines', 'fleet_services', 'reservation_requests', 'reservation_versions', 'reservation_events']);
  const agora = contagem();
  const mudaram = Object.keys(agora).filter((t) => agora[t] !== (st.antes[t] || 0));
  assert.deepEqual(mudaram.filter((t) => !PREVISTAS.has(t)), [], 'tabela inesperada alterada pela importação');
  for (const t of ['invoices', 'receipts', 'messages', 'conversations', 'fin_dunning_log', 'fm_billing', 'fc_drafts']) if (t in agora) assert.equal(agora[t], st.antes[t] || 0, `${t}: a importação não cria`);
  // 2) auditoria: só ações da migração (e o registro técnico da criação da reserva importada)
  const acoes = db.prepare("SELECT DISTINCT action FROM audit_log WHERE company_id = 1 AND action NOT LIKE 'migracao.%'").pluck().all().filter((a) => !['reserva.criado', 'crm.tabela_criada', 'seguranca.2fa_regra', 'tarifa_calendario.padrao_dono'].includes(a)); // 183: padrão do dono gravado pela migração 183_b
  assert.deepEqual(acoes, []);
  // 3) títulos de cliente importados: régua de cobrança PAUSADA e fora do portal do cliente
  const imp = db.prepare("SELECT * FROM fin_entries WHERE company_id = 1 AND audience = 'cliente' AND migr_batch_id IS NOT NULL").all();
  assert.equal(imp.length, 8);
  for (const e of imp) { assert.equal(e.dunning_paused, 1, `${e.ref || e.description}: régua pausada`); assert.equal(e.visible, 0, `${e.ref || e.description}: fora do portal`); }
  // 4) prova prática: com a régua LIGADA e uma etapa para o dia de cada título importado em aberto, o robô não manda nada
  //    dos importados — e manda o de controle (lançado à mão na SAL, mesmo cliente, mesmo vencimento)
  const dias = (d) => Math.round((Date.parse(`${hoje()}T12:00:00Z`) - Date.parse(`${d}T12:00:00Z`)) / 86400000);
  const abertos = imp.filter((e) => e.status === 'aberto');
  const vencido = abertos.find((e) => e.doc === DOC.devedor);
  for (const off of [...new Set(abertos.map((e) => dias(e.due_date)))].filter((o) => o >= -30 && o <= 180)) cob.createStep(1, admin, { offset_days: off, channel: 'whatsapp', message: 'Olá {nome}, {descricao} venceu em {data}.' });
  db.prepare("UPDATE customers SET phone = '5565999990005' WHERE company_id = 1 AND doc = ?").run(DOC.devedor);
  const controle = fin.createEntry(1, admin, { audience: 'cliente', doc: DOC.devedor, name: 'Devedor', description: 'CONTROLE lançado na SAL', amount: '10,00', due_date: vencido.due_date });
  cob.saveDunningConfig(1, admin, { enabled: true, hour_start: 6, hour_end: 22 });
  const devidas = cob.dueSteps(1);
  assert.ok(devidas.some((p) => p.entry.id === controle.id), 'o título de controle entra na régua (a etapa existe e está ativa)');
  assert.deepEqual(devidas.filter((p) => p.entry.migr_batch_id).map((p) => p.entry.id), [], 'nenhum título importado entra na régua');
  const enviados = [];
  await cob.runRegua({ deps: { whatsapp: { connected: () => true, check: async (ph) => `${ph}@s.whatsapp.net`, optedOut: () => false, send: async (jid, text) => enviados.push(text) }, mail: { configured: () => false } }, force: true });
  assert.ok(enviados.length >= 1 && enviados.every((t) => /CONTROLE/.test(t)), `só o controle é cobrado: ${JSON.stringify(enviados)}`);
  cob.saveDunningConfig(1, admin, { enabled: false });
  db.prepare('UPDATE fin_entries SET status = ? WHERE id = ?').run('cancelado', controle.id); // tira o controle do caminho dos próximos testes
});

test('177 ensaio: reimportar os MESMOS arquivos não duplica nada (idempotência)', async () => {
  const antes = contagem();
  for (const a of MAPA.arquivos) {
    const l = await carregarESimular(a);
    assert.deepEqual(l.sugestao, l.f.titulos.map((h) => a.mapa[h] || ''), `${a.arquivo}: o mapeamento salvo volta sozinho na segunda carga`);
    const c = l.sim.summary.relatorio.contagens;
    assert.equal(c.importaria, 0, `${a.arquivo}: nada novo a importar (${JSON.stringify(linhasDoLote(l.id).filter((x) => x.result === 'importaria').map((x) => [x.line, x.reason]))})`);
    assert.equal(c.duplicada + c.recusada, l.f.linhas.length);
    const imp = await api('POST', `/lotes/${l.id}/importar`, 1, { confirmacao: 'IMPORTAR' });
    assert.ok([200, 400, 409].includes(imp.status), JSON.stringify(imp.data));
  }
  const depois = contagem();
  const mudaram = Object.keys(depois).filter((t) => depois[t] !== antes[t]);
  assert.deepEqual(mudaram.filter((t) => !['audit_log', 'migr_batches', 'migr_rows'].includes(t)).map((t) => `${t}: ${antes[t]} → ${depois[t]}`), [], 'a segunda carga só registra o lote; nenhum cadastro, contrato ou título novo');
});

test('177 ensaio: anexos em ZIP — ligados pela chave de origem, inclusive contrato com barra no número', async () => {
  for (const z of MAPA.anexos) {
    const buf = fs.readFileSync(path.join(FIX, z.arquivo));
    const enviar = async (rota, extra = {}) => { const fd = new FormData(); fd.append('entity', z.entidade); for (const [k, v] of Object.entries(extra)) fd.append(k, v); fd.append('files', new Blob([buf]), z.arquivo); return api('POST', `/anexos/${rota}`, 1, null, fd); };
    const sim = await enviar('simular');
    assert.equal(sim.status, 200, JSON.stringify(sim.data));
    const porNome = Object.fromEntries(sim.data.itens.map((i) => [i.arquivo, i]));
    for (const it of z.itens) assert.equal(porNome[it.nome]?.situacao, it.esperado, `${z.arquivo} › ${it.nome}: ${porNome[it.nome]?.motivo || ''}`);
    assert.equal((await enviar('importar', { confirmacao: 'x' })).status, 400);
    const imp = await enviar('importar', { confirmacao: 'IMPORTAR' });
    assert.equal(imp.status, 200, JSON.stringify(imp.data));
    assert.equal(imp.data.resumo.gravados, z.itens.filter((i) => i.esperado === 'ligaria').length);
    // de novo: nada duplica
    const de_novo = await enviar('importar', { confirmacao: 'IMPORTAR' });
    assert.equal(de_novo.data.resumo.gravados, 0);
    assert.equal(de_novo.data.resumo.duplicado, z.itens.filter((i) => i.esperado === 'ligaria').length);
  }
  // o arquivo volta inteiro (guardado cifrado) e aparece na "origem" do registro
  const o = L.originOf(1, admin, 'customers', cust(DOC.transportes).id);
  assert.deepEqual(o.anexos.map((a) => a.file_name).sort(), ['Contrato social.pdf', 'Procuração assinada.txt']);
  const esperado = MAPA.anexos[0].itens.find((i) => i.nome.endsWith('Procuração assinada.txt')).conteudo;
  const lido = L.readAttachment(1, admin, o.anexos.find((a) => a.file_name.startsWith('Procura')).id);
  assert.equal(lido.buffer.toString('utf8'), esperado);
  const usoRac = db.prepare("SELECT id FROM fleet_uses WHERE contract_ref = '9001/1'").get();
  const oc = L.originOf(1, admin, 'fleet_uses', usoRac.id);
  assert.equal(oc.anexos.length, 1, 'contrato "9001/1": o anexo "9001/1__contrato assinado.pdf" liga ao contrato certo');
  assert.equal(L.originOf(1, admin, 'fleet_uses', db.prepare("SELECT id FROM fleet_uses WHERE contract_ref = '9002/3'").get().id).anexos.length, 1, '"9002-3__vistoria.jpg" liga ao contrato 9002/3');
  // regressão das chaves candidatas
  assert.deepEqual(L.keysOfFile('9001/1__contrato assinado.pdf').slice(0, 1), ['9001/1']);
  assert.ok(L.keysOfFile('9002-3__vistoria.jpg').includes('9002/3'));
  assert.equal(L.keysOfFile('CLI-0001__CNH frente.pdf')[0], 'CLI-0001', 'chave com hífen de verdade continua valendo primeiro');
  assert.equal(L.keysOfFile('CLI-0003/Contrato social.pdf')[0], 'CLI-0003');
  assert.deepEqual(L.keysOfFile('sem-chave.pdf'), []);
});

// ============================================================================ OPERAÇÃO sobre os dados importados
const segunda = (diasMin) => { const d = new Date(Date.now() + diasMin * 86400000); while (d.getUTCDay() !== 1) d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };
const contratinho = (mn, seq) => db.prepare('SELECT c.* FROM fm_contracts c JOIN fm_masters m ON m.id = c.master_id WHERE c.company_id = 1 AND m.number = ? AND c.seq = ?').get(mn, seq);

test('177 operação: inadimplente importado nasce BLOQUEADO; quem está em dia, não', () => {
  const dev = S.blockStatus(1, DOC.devedor);
  assert.equal(dev.blocked, true, 'os títulos vencidos importados bloqueiam o inadimplente');
  const sit = FC.customerBlock(1, DOC.devedor);
  assert.ok(sit.motivos.includes('financeiro'), `motivo financeiro (títulos vencidos): ${JSON.stringify(sit.motivos)}`);
  assert.equal(sit.overdue_cents, 123456 + 61728 + 29347, 'valor vencido = o que veio do LOCAVIA');
  assert.throws(() => FC.assertCustomerCanRent(1, DOC.devedor), (e) => e.code === 'CLIENTE_INADIMPLENTE');
  for (const d of [DOC.transportes, DOC.agro, DOC.jose, DOC.rac2]) assert.equal(S.blockStatus(1, d).blocked, false, `${d}: títulos a vencer não bloqueiam`);
  // só o administrador desbloqueia; a Lion nunca
  assert.throws(() => FC.releaseCustomer(1, semPerm, { doc: DOC.devedor, reason: 'negociação em andamento com o cliente' }), /administrador/);
  assert.throws(() => FC.releaseCustomer(1, lion, { doc: DOC.devedor, reason: 'negociação em andamento com o cliente' }));
});

test('177 operação: ciclo do master importado — calcular, fechar, faturar e renovar (501/7)', async () => {
  const c = contratinho(501, 7);
  const usoAntes = c.fleet_use_id;
  // rodou 3.400 km (43.100 → 46.500): 400 km além da franquia de 3.000 × R$ 0,85 = R$ 340,00
  // 179 (P-177c): o contratinho importado está ligado ao item 1 do master → os serviços adicionais do item entram no
  // cálculo: Rastreamento R$ 45,00 + Gestão de multas 1,5% de R$ 3.200,00 = R$ 48,00; "Lavagem mensal" (incluída) não
  assert.ok(c.item_id && c.item_vehicle_id, 'contratinho importado ligado ao item do master');
  const calc = S.calculate(1, admin, { contracts: [c.id], km: { [c.id]: 46500 } }).calculated[0];
  assert.deepEqual(calc.lines.filter((l) => l.service_id).map((l) => [l.description, l.cents]), [['Rastreamento e telemetria', 4500], ['Gestão de multas', 4800]]);
  assert.ok(!calc.lines.some((l) => /Lavagem/.test(l.description)), 'serviço incluído na tarifa não é cobrado');
  assert.equal(calc.total_cents, 320000 + 34000 + 4500 + 4800, JSON.stringify(calc.lines));
  S.closeCycle(1, admin, { contracts: [c.id] });
  const dr = S.createDrafts(1, admin, { contracts: [c.id], issue_date: segunda(0) }).drafts[0];
  assert.equal(dr.total_cents, 363300);
  await S.approveDraft(1, admin, dr.id);
  const b = S.billingDetail(1, admin, dr.id);
  assert.equal(b.status, 'emitida');
  const inv = db.prepare('SELECT * FROM invoices WHERE id = ?').get(b.invoice_id);
  assert.deepEqual([inv.entity_id, inv.customer_doc, inv.total_cents, inv.status], [st.matriz, DOC.transportes, 363300, 'emitida']);
  // numeração: continua DEPOIS da última fatura do LOCAVIA neste CNPJ (7002 em aberto; nunca reusa)
  assert.ok(inv.number > 7002, `fatura nº ${inv.number} tem de vir depois da 7002 do LOCAVIA`);
  st.faturaMaster = inv.id;
  const fe = db.prepare('SELECT * FROM fin_entries WHERE id = ?').get(inv.fin_entry_id);
  assert.deepEqual([fe.amount_cents, fe.status, fe.doc, fe.audience], [363300, 'aberto', DOC.transportes, 'cliente']);
  // o ciclo faturado fecha e o próximo abre sozinho, no mesmo carro, mesma tarifa e o mesmo uso aberto na Frota
  const antigo = contratinho(501, 7);
  assert.equal(antigo.status, 'faturado');
  const novo = db.prepare('SELECT * FROM fm_contracts WHERE id = ?').get(antigo.renewed_to_id);
  assert.ok(novo, `renovou (${antigo.no_renew_reason || ''})`);
  assert.deepEqual([novo.seq, novo.plate, novo.status, novo.start_at, novo.end_at, novo.period_cents, novo.franchise_km, novo.km_cents, novo.start_km, novo.fleet_use_id],
    [9, 'TST1A77', 'aberto', '2027-01-01T08:00', '2027-02-01T08:00', 320000, 3000, 85, 46500, usoAntes], 'seq continua depois do maior do master (8)');
  assert.equal(db.prepare('SELECT returned_at FROM fleet_uses WHERE id = ?').pluck().get(usoAntes), null, 'o carro continua com o cliente');
  assert.equal(veh('TST1A77').status, 'locado');
  assert.deepEqual([novo.item_id, novo.item_vehicle_id], [antigo.item_id, antigo.item_vehicle_id], 'o ciclo renovado continua no mesmo item (serviço adicional segue sendo cobrado)');
});

// ============================================================================ 179 (P-177c): itens do master e serviços adicionais
test('179 itens do master: importados com os valores, serviços no item certo, contratinhos ligados (modelo ou nº do item) e nada cobrado', () => {
  const m501 = db.prepare('SELECT id FROM fm_masters WHERE company_id = 1 AND number = 501').get();
  const m502 = db.prepare('SELECT id FROM fm_masters WHERE company_id = 1 AND number = 502').get();
  const itens = db.prepare('SELECT i.*, m.number AS mn FROM fm_items i JOIN fm_masters m ON m.id = i.master_id WHERE i.company_id = 1 ORDER BY m.number, i.id').all();
  assert.deepEqual(itens.map((i) => [i.mn, i.migr_item_ref, i.model_name, i.qty, i.period_cents, i.km_cents, i.franchise_km, i.extra_hour_cents, i.color, i.pickup_location]), [
    [501, '1', 'Fiat Strada', 3, 320000, 85, 3000, 3500, 'Branca', 'Pátio Cuiabá Matriz'],
    [502, '1', 'Fiat Mobi', 1, 219000, 65, 1000, 2500, 'Branca', 'Várzea Grande'],
    [502, '2', 'Fiat Mobi', 1, 219000, 65, 1000, 2500, 'Vermelha', 'Várzea Grande'],
  ]);
  assert.deepEqual(JSON.parse(itens[0].equipment), ['Rastreador', 'Capota marítima']);
  assert.ok(itens[0].model_id, 'modelo ligado à Tabela de preços quando existe');
  assert.match(itens[0].notes, /Prazo Entrega: 30 dias/, 'coluna sem par vai para a observação do item (e fica inteira em migr_raw)');
  const sv = db.prepare('SELECT s.description, s.unit_cents, s.qty, s.pct_e2, s.included, s.item_id FROM fm_item_services s WHERE s.company_id = 1 ORDER BY s.id').all();
  assert.deepEqual(sv, [
    { description: 'Rastreamento e telemetria', unit_cents: 4500, qty: 1, pct_e2: 0, included: 0, item_id: itens[0].id },
    { description: 'Gestão de multas', unit_cents: 0, qty: 1, pct_e2: 150, included: 0, item_id: itens[0].id },
    { description: 'Lavagem mensal', unit_cents: 8000, qty: 1, pct_e2: 0, included: 1, item_id: itens[0].id },
    { description: 'Carro reserva', unit_cents: 0, qty: 1, pct_e2: 0, included: 1, item_id: itens[2].id },
  ]);
  // ligação: 501/7 e 501/8 pelo MODELO (um só item Strada), cada placa com o seu veículo do item; os valores do
  // contratinho continuam os da linha dele (501/8 = R$ 3.050,00, não os R$ 3.200,00 do item)
  const cs = db.prepare("SELECT c.seq, c.plate, c.item_id, c.item_vehicle_id, c.period_cents, c.franchise_km FROM fm_contracts c WHERE c.master_id = ? AND c.migr_batch_id IS NOT NULL ORDER BY c.seq").all(m501.id);
  assert.deepEqual(cs.map((c) => [c.seq, c.item_id, c.period_cents, c.franchise_km]), [[7, itens[0].id, 320000, 3000], [8, itens[0].id, 305000, 3000]]);
  assert.notEqual(cs[0].item_vehicle_id, cs[1].item_vehicle_id);
  assert.deepEqual(db.prepare('SELECT plate, vehicle_id, driver_name FROM fm_item_vehicles WHERE item_id = ? ORDER BY plate').all(itens[0].id), [
    { plate: 'TST1A77', vehicle_id: veh('TST1A77').id, driver_name: 'Motorista Um Fictício' }, { plate: 'TST2B77', vehicle_id: veh('TST2B77').id, driver_name: 'Motorista Dois Fictício' }]);
  // 502: dois itens com o MESMO modelo e valor — só o nº do item resolve; os dois ciclos da placa (3 faturado, 4) no mesmo veículo do item
  const c502 = db.prepare('SELECT seq, item_id, item_vehicle_id FROM fm_contracts WHERE master_id = ? ORDER BY seq').all(m502.id);
  assert.deepEqual(c502.map((c) => [c.seq, c.item_id]), [[3, itens[2].id], [4, itens[2].id]]);
  assert.equal(c502[0].item_vehicle_id, c502[1].item_vehicle_id, 'ciclos da mesma placa: uma só cadeia (km por placa da 177)');
  assert.equal(db.prepare('SELECT COUNT(*) FROM fm_item_vehicles WHERE item_id = ?').pluck().get(itens[1].id), 0);
  assert.equal(L.findMasterItem(m502.id, { modelo: 'Fiat Mobi', periodo: 219000 }).item, null, 'pelo modelo haveria dúvida: não liga no chute');
  // a ficha do master mostra os itens importados com serviços e placas; dados de origem do item consultáveis
  const det = S.masterDetail(1, admin, m501.id);
  assert.deepEqual([det.itens.length, det.itens[0].services.length, det.itens[0].vehicles.length], [1, 3, 2]);
  assert.equal(L.originOf(1, admin, 'fm_items', itens[0].id).list[0].dados['Prazo Entrega'], '30 dias');
  // nada foi cobrado pela importação dos itens/serviços (o cálculo acima foi feito por uma pessoa, no teste anterior)
  assert.equal(db.prepare("SELECT COUNT(*) FROM audit_log WHERE company_id = 1 AND action LIKE 'fleet.%' AND at < (SELECT MIN(calc_at) FROM fm_contracts WHERE calc_at IS NOT NULL)").pluck().get(), 0);
});

test('179 itens do master: gerar um contratinho NOVO a partir do item importado e cobrar o serviço adicional dele', () => {
  const m501 = db.prepare('SELECT id FROM fm_masters WHERE company_id = 1 AND number = 501').get();
  const item = db.prepare('SELECT * FROM fm_items WHERE master_id = ?').get(m501.id);
  // o item veio com quantidade 3 e tem 2 placas: cabe mais uma — sem cadastrar o item à mão
  const det = S.addChild(1, admin, 'veiculos', item.id, { plate: 'TST6F77', driver_name: 'Motorista Três Fictício' });
  const iv = det.itens[0].vehicles.find((v) => v.plate === 'TST6F77');
  assert.ok(iv);
  const r = S.generateContracts(1, admin, m501.id, { start_at: '2026-12-15T08:00', vehicles: [iv.id], start_km: 1500 });
  const novo = db.prepare('SELECT * FROM fm_contracts WHERE id = ?').get(r.created[0]);
  assert.deepEqual([novo.seq, novo.plate, novo.item_id, novo.item_vehicle_id, novo.status, novo.period_cents, novo.km_cents, novo.franchise_km, novo.extra_hour_cents, novo.model_name, novo.start_km],
    [10, 'TST6F77', item.id, iv.id, 'aberto', 320000, 85, 3000, 3500, 'Fiat Strada', 1500], 'valores do item importado; nº continua depois do maior do master');
  const calc = S.calculate(1, admin, { contracts: [novo.id], km: { [novo.id]: 2000 } }).calculated[0];
  assert.deepEqual(calc.lines.filter((l) => l.service_id).map((l) => [l.description, l.cents]), [['Rastreamento e telemetria', 4500], ['Gestão de multas', 4800]]);
  // a quantidade do item limita as placas (4ª placa é recusada) e a Lion não gera contrato
  assert.throws(() => S.addChild(1, admin, 'veiculos', item.id, { plate: 'TST9J77' }), (e) => e.code === 'QUANTIDADE');
  assert.throws(() => S.generateContracts(1, lion, m501.id, { start_at: '2026-12-15T08:00', vehicles: [iv.id] }));
  assert.throws(() => S.masterDetail(2, outra, m501.id), (e) => e.status === 404, 'outra empresa não enxerga o master nem os itens');
  // desfazer: itens com contratinhos de outro lote em cima e serviço já usado em cálculo/fatura são recusados com o motivo
  for (const arq of ['11a-master-itens.csv', '11b-master-servicos.csv', '11-contratos-master.csv']) {
    const p = m.undoPreview(1, admin, lotes[arq].id);
    assert.equal(p.can_undo, false, arq);
    assert.throws(() => m.undoBatch(1, admin, lotes[arq].id, { motivo: 'tentativa de desfazer lote já usado' }), (e) => e.status === 409, arq);
  }
  assert.ok(m.undoPreview(1, admin, lotes['11b-master-servicos.csv'].id).blockers.some((x) => /cálculo ou fatura/.test(x)));
  assert.ok(m.undoPreview(1, admin, lotes['11a-master-itens.csv'].id).blockers.some((x) => /serviço\(s\) adicional/.test(x)));
});

test('179 itens do master: itens importados DEPOIS dos contratinhos ligam os que já estavam na SAL; desfazer o lote solta a ligação', () => {
  const csv = (linhas) => Buffer.from(linhas.join('\n'), 'utf8');
  const lote = (entity, linhas, mapa, nome) => { const b = m.createBatch(1, admin, { entity, buf: csv(linhas), fileName: nome }); m.setMapping(1, admin, b.id, { mapping: mapa }); m.simulate(1, admin, b.id); return b; };
  const importar = (b) => m.importBatch(1, admin, b.id, { confirmacao: 'IMPORTAR' });
  const bm = lote('contratos_master', ['Numero;CNPJ;Cliente', `601;${DOC.agro};Agropecuária Teste S/A`], ['numero', 'm_customer_doc', 'cliente_nome'], '179-master.csv'); importar(bm);
  const m601 = db.prepare('SELECT * FROM fm_masters WHERE company_id = 1 AND number = 601').get();
  // contratinhos SEM item (o master ainda não tem itens): entram como sempre entraram na 177
  const bc = lote('contratinhos', ['Master;Seq;Placa;Modelo;Inicio;Fim;Situacao;Valor;Franquia;Valor KM;KM Saida',
    '601;1;TST8H77;Fiat Strada;01/11/2026;01/12/2026;Faturado;3.000,00;2.000;0,90;70.000',
    '601;2;TST8H77;Fiat Strada;01/12/2026;01/01/2027;Aberto;3.000,00;2.000;0,90;72.500',
    '601;3;TST9J77;Fiat Toro;01/12/2026;01/01/2027;Fechado;4.100,00;2.000;0,90;51.000'],
  ['numero_master', 'seq', 'placa', 'modelo', 'inicio', 'fim', 'situacao', 'valor_periodo', 'franquia_km', 'valor_km', 'km_saida'], '179-contratinhos.csv');
  assert.deepEqual(linhasDoLote(bc.id).map((x) => [x.result, x.reason]), [['importaria', null], ['importaria', null], ['importaria', null]]);
  importar(bc);
  const cs = () => db.prepare('SELECT seq, plate, item_id, item_vehicle_id, migr_item_batch_id, updated_at FROM fm_contracts WHERE master_id = ? ORDER BY seq').all(m601.id);
  const antes = cs();
  assert.ok(antes.every((c) => c.item_id == null && c.item_vehicle_id == null));
  // itens: dois itens do MESMO modelo com valores diferentes (o valor do período desempata) — e nenhum item "Fiat Toro"
  const linhasItens = ['Master;Item;Modelo;Qtde;Valor;Franquia;Valor KM', '601;;Fiat Strada;1;3.500,00;2.000;0,90', '601;;Fiat Strada;1;3.000,00;2.000;0,90'];
  const mapaItens = ['numero_master', 'item', 'modelo', 'quantidade', 'valor_periodo', 'franquia_km', 'valor_km'];
  const bi = lote('master_itens', linhasItens, mapaItens, '179-itens.csv');
  assert.equal(db.prepare('SELECT COUNT(*) FROM fm_items WHERE master_id = ?').pluck().get(m601.id), 0, 'a simulação não grava nada');
  assert.ok(cs().every((c) => c.item_id == null), 'a simulação não liga contratinho');
  importar(bi);
  const [caro, certo] = db.prepare('SELECT * FROM fm_items WHERE master_id = ? ORDER BY id').all(m601.id);
  const depois = cs();
  assert.deepEqual(depois.map((c) => [c.seq, c.item_id, c.migr_item_batch_id]), [[1, certo.id, bi.id], [2, certo.id, bi.id], [3, null, null]], 'os dois ciclos da TST8H77 vão para o item de R$ 3.000,00; o Toro fica sem item');
  assert.equal(depois[0].item_vehicle_id, depois[1].item_vehicle_id);
  assert.deepEqual(depois.map((c) => c.updated_at), antes.map((c) => c.updated_at), 'ligar ao item não conta como alteração do contratinho');
  assert.equal(db.prepare('SELECT COUNT(*) FROM fm_item_vehicles WHERE item_id = ?').pluck().get(caro.id), 0);
  // cadeia de km por placa (177) continua inteira com o item: km no encerramento do ciclo 2 soma os dois ciclos da MESMA placa
  db.prepare('UPDATE fm_masters SET km_on_close = 1, charge_km_excess = 1 WHERE id = ?').run(m601.id);
  const c2 = db.prepare('SELECT id FROM fm_contracts WHERE master_id = ? AND seq = 2').get(m601.id);
  const sim = S.simulateClose(1, admin, c2.id, { returned_at: `${hoje()}T10:00`, return_km: 74600, reason: 'teste da cadeia de km com item' });
  const km = sim.lines.filter((l) => /Km excedente no encerramento/.test(l.description));
  // rodou 4.600 km (70.000 → 74.600) nos dois ciclos; franquia 2 × 2.000 → 600 km × R$ 0,90
  assert.deepEqual(km.map((l) => l.cents), [600 * 90], JSON.stringify(sim.lines));
  db.prepare('UPDATE fm_masters SET km_on_close = 0, charge_km_excess = 0 WHERE id = ?').run(m601.id);
  // reimportar os mesmos itens: nada novo
  const bi2 = lote('master_itens', linhasItens, mapaItens, '179-itens.csv');
  assert.deepEqual(linhasDoLote(bi2.id).map((x) => x.result), ['duplicada', 'duplicada']);
  // sem permissão / Lion / outra empresa
  assert.throws(() => m.createBatch(1, semPerm, { entity: 'master_itens', buf: csv(linhasItens), fileName: 'x.csv' }));
  assert.throws(() => m.createBatch(1, lion, { entity: 'master_itens', buf: csv(linhasItens), fileName: 'x.csv' }));
  const bo = lote('master_itens', linhasItens, mapaItens, '179-itens-outra.csv');
  assert.throws(() => m.importBatch(2, outra, bo.id, { confirmacao: 'IMPORTAR' }), (e) => e.status === 404);
  // desfazer o lote dos itens: solta os contratinhos (voltam a ficar sem item) e remove itens e placas do item
  assert.equal(m.undoPreview(1, admin, bi.id).can_undo, true, JSON.stringify(m.undoPreview(1, admin, bi.id).blockers));
  m.undoBatch(1, admin, bi.id, { motivo: 'arquivo de itens veio errado' });
  assert.ok(cs().every((c) => c.item_id == null && c.item_vehicle_id == null && c.migr_item_batch_id == null));
  assert.equal(db.prepare('SELECT COUNT(*) FROM fm_items WHERE master_id = ?').pluck().get(m601.id), 0);
  assert.equal(db.prepare("SELECT COUNT(*) FROM fm_item_vehicles WHERE plate = 'TST8H77'").pluck().get(), 0);
  // e os lotes de baixo voltam a poder ser desfeitos, na ordem inversa
  m.undoBatch(1, admin, bc.id, { motivo: 'lote de teste da frente 179' });
  m.undoBatch(1, admin, bm.id, { motivo: 'lote de teste da frente 179' });
  assert.equal(db.prepare('SELECT COUNT(*) FROM fm_masters WHERE company_id = 1 AND number = 601').pluck().get(), 0);
  assert.equal(db.prepare("SELECT COUNT(*) FROM fleet_uses WHERE company_id = 1 AND contract_ref LIKE '601/%'").pluck().get(), 0);
});

test('177 operação: encerrar um contratinho importado (502/4) — devolve o carro, calcula pró-rata e fatura sem renovar', async () => {
  const c = contratinho(502, 4);
  // 189: a devolução tem data FIXA dentro do ciclo importado (01/12/2026 a 01/01/2027). Com "hoje", o pró-rata só ficava
  // abaixo do valor do mês enquanto o teste rodasse em dezembro de 2026: em 01/01/2027 passava a falhar para sempre.
  const DEVOLUCAO = '2026-12-15';
  const quando = `${DEVOLUCAO}T10:00`;
  const sim = S.simulateClose(1, admin, c.id, { returned_at: quando, return_km: 12600, reason: 'Devolução ao fim do uso' });
  assert.ok(sim.total_cents > 0 && sim.total_cents < 219000, `pró-rata do período usado: ${sim.total_cents}`);
  const fechado = S.closeContract(1, admin, c.id, { returned_at: quando, return_km: 12600, reason: 'Devolução ao fim do uso' });
  assert.equal(fechado.status, 'fechado');
  // locação pró-rata com os 5% de desconto do master; este master veio com "Cobrar km excedente = Não" → sem linha de km
  const loc = sim.lines.find((l) => l.kind === 'locacao' && /Locação/.test(l.description)).cents;
  assert.equal(sim.total_cents, loc - Math.round(loc * 0.05), JSON.stringify(sim.lines));
  assert.ok(!sim.lines.some((l) => /Km excedente/.test(l.description)));
  const uso = db.prepare('SELECT * FROM fleet_uses WHERE id = ?').get(c.fleet_use_id);
  assert.deepEqual([uso.returned_at, uso.km_in], [DEVOLUCAO, 12600], 'o uso importado é encerrado na Frota');
  const v = veh('TST3C77');
  assert.deepEqual([v.status, v.km], ['disponivel', 12600]);
  const dr = S.createDrafts(1, admin, { contracts: [c.id], issue_date: segunda(0) }).drafts[0];
  await S.approveDraft(1, admin, dr.id);
  const depois = contratinho(502, 4);
  assert.equal(depois.status, 'faturado');
  assert.equal(depois.renewed_to_id, null, 'contratinho encerrado não renova');
  assert.equal(db.prepare("SELECT COUNT(*) FROM fm_contracts WHERE master_id = ? AND status = 'aberto'").pluck().get(c.master_id), 0);
  const inv = db.prepare('SELECT * FROM invoices WHERE id = ?').get(S.billingDetail(1, admin, dr.id).invoice_id);
  assert.deepEqual([inv.customer_doc, inv.total_cents], [DOC.agro, sim.total_cents]);
});

test('177 regressão: km no encerramento de contratinho importado não mistura os carros do mesmo master', () => {
  // contratinhos importados SEM item (item_vehicle_id nulo): a cadeia de km era montada com TODOS os contratinhos
  // importados do master (501/7 do TST1A77 entrava na conta do 501/8 do TST2B77). 179: com os itens importados, cada
  // placa tem o seu veículo do item — a conta continua por carro (o caso SEM item está no teste da 179, master 601)
  const c8 = contratinho(501, 8);
  db.prepare('UPDATE fm_masters SET km_on_close = 1 WHERE id = ?').run(c8.master_id);
  try {
    // TST2B77: saiu com 60.000, devolve com 63.500 → rodou 3.500, franquia 3.000 → 500 km × R$ 0,85 = R$ 425,00
    const sim = S.simulateClose(1, admin, c8.id, { returned_at: `${hoje()}T10:00`, return_km: 63500, reason: 'teste de km no encerramento' });
    const km = sim.lines.filter((l) => /Km excedente no encerramento/.test(l.description));
    assert.equal(km.length, 1, JSON.stringify(sim.lines));
    assert.equal(km[0].cents, 500 * 85, km[0].description);
  } finally { db.prepare('UPDATE fm_masters SET km_on_close = 0 WHERE id = ?').run(c8.master_id); }
});

test('177 operação: encerrar um RAC aberto importado (9001/1) com faturamento; numeração de contrato continua', async () => {
  const uso = db.prepare("SELECT * FROM fleet_uses WHERE company_id = 1 AND contract_ref = '9001/1'").get();
  frota.endUse(1, admin, uso.id, { returned_at: hoje(), km_in: 9200 });
  const v = veh('TST4D77');
  assert.deepEqual([v.status, v.km], ['disponivel', 9200]);
  assert.equal(db.prepare('SELECT returned_at FROM fleet_uses WHERE id = ?').pluck().get(uso.id), hoje());
  // faturamento pelo Faturamento completo (rascunho → emissão), pela filial desta vez
  const d = FC.createDraft(1, admin, { customer_doc: DOC.jose, customer_name: 'José da Conceição Araújo Fictício', entity_id: st.filial, contract_number: '9001/1', plate: 'TST4D77', items: [{ category: 'locacao', description: 'Locação 9001/1 — 7 diárias', qty: 1, unit: '909,30' }] });
  const inv = await FC.emitDraft(1, admin, d.id);
  assert.deepEqual([inv.total_cents, inv.status, inv.customer_doc], [90930, 'emitida', DOC.jose]);
  assert.ok(inv.number > 7003, `filial: fatura nº ${inv.number} vem depois da 7003 do LOCAVIA neste CNPJ`);
  st.faturaRac = inv.id;
  // a numeração de contratos novos vem depois do maior contrato do LOCAVIA (9002)
  const num = m.numberingView(1, admin);
  assert.equal(num.contrato.ultimo_legado, 9002);
  for (const e of num.cnpjs.filter((x) => [st.matriz, st.filial].includes(x.entity_id))) assert.ok(e.next_invoice > e.ultima_fatura_legado, `${e.fantasia}: próxima fatura ${e.next_invoice} > última do LOCAVIA ${e.ultima_fatura_legado}`);
});

test('177 operação: receber uma conta importada — baixa o título, mantém o histórico e libera o inadimplente quando quita tudo', () => {
  // recebimento do saldo de um título que veio com recebimento parcial (R$ 3.125,00, já recebido R$ 1.000,00)
  const p1 = db.prepare("SELECT * FROM fin_entries WHERE company_id = 1 AND ref = 'Fatura 7001 — parc. 1/2' AND doc = ?").get(DOC.transportes);
  const r = fin.updateEntry(1, admin, p1.id, { status: 'pago', paid_at: hoje() });
  assert.equal(r.status, 'pago');
  const depois = db.prepare('SELECT * FROM fin_entries WHERE id = ?').get(p1.id);
  assert.deepEqual([depois.status, depois.paid_at, depois.amount_cents], ['pago', hoje(), 312500]);
  // o inadimplente quita os 3 títulos vencidos → deixa de ter pendência financeira
  for (const e of db.prepare("SELECT id FROM fin_entries WHERE company_id = 1 AND audience = 'cliente' AND status = 'aberto' AND doc = ?").all(DOC.devedor)) fin.updateEntry(1, admin, e.id, { status: 'pago', paid_at: hoje() });
  const sit = FC.customerBlock(1, DOC.devedor);
  assert.equal(sit.overdue_count, 0);
  assert.ok(!sit.motivos.includes('financeiro'));
  // pessoas sem permissão e a Lion não dão baixa
  const p2 = db.prepare("SELECT id FROM fin_entries WHERE company_id = 1 AND ref = 'Fatura 7001 — parc. 2/2' AND doc = ?").get(DOC.transportes);
  assert.throws(() => fin.updateEntry(2, outra, p2.id, { status: 'pago', paid_at: hoje() }), (e) => e.status === 404, 'outra empresa não enxerga o título');
  assert.equal(db.prepare('SELECT status FROM fin_entries WHERE id = ?').pluck().get(p2.id), 'aberto');
});

test('177 operação: abrir OS num carro importado — número continua do LOCAVIA; carro vendido recusa', () => {
  const o = ordens.createOrder(1, admin, { vehicle_id: veh('TST6F77').id, kind: 'preventiva', problem: 'Revisão dos 40 mil km', km: 38950, opened_date: hoje() });
  assert.equal(o.number, 3003, 'depois da OS 3002 importada');
  assert.throws(() => ordens.createOrder(1, admin, { vehicle_id: veh('TST7G77').id, kind: 'corretiva', problem: 'Não deveria abrir', opened_date: hoje() }), /vendid/i);
  assert.throws(() => ordens.createOrder(1, lion, { vehicle_id: veh('TST6F77').id, kind: 'corretiva', problem: 'Lion não abre OS', opened_date: hoje() }));
});

test('177 operação: substituir uma fatura emitida sobre contrato importado', () => {
  const r = F.replaceInvoice(1, admin, st.faturaRac, { motivo: 'Vencimento combinado com o cliente', due_date: maisDias(20) });
  assert.equal(db.prepare('SELECT status FROM invoices WHERE id = ?').pluck().get(st.faturaRac), 'cancelada');
  const nova = db.prepare('SELECT * FROM invoices WHERE id = ?').get(r.nova.id);
  assert.deepEqual([nova.status, nova.total_cents, nova.customer_doc, nova.due_date, nova.entity_id], ['emitida', 90930, DOC.jose, maisDias(20), st.filial]);
  assert.ok(nova.number > db.prepare('SELECT number FROM invoices WHERE id = ?').pluck().get(st.faturaRac));
  // um só título em aberto para a locação (o da fatura antiga foi cancelado)
  assert.deepEqual(db.prepare("SELECT amount_cents FROM fin_entries WHERE company_id = 1 AND doc = ? AND status = 'aberto' AND source LIKE 'fatur%'").pluck().all(DOC.jose), [90930]);
  assert.throws(() => F.replaceInvoice(1, semPerm, st.faturaMaster, { motivo: 'sem permissão não substitui' }));
  assert.throws(() => F.replaceInvoice(1, lion, st.faturaMaster, { motivo: 'Lion não substitui fatura' }));
  assert.throws(() => F.replaceInvoice(2, outra, st.faturaMaster, { motivo: 'outra empresa não enxerga' }), (e) => e.status === 404);
});

// ============================================================================ regressões dos defeitos achados no ensaio
test('177 regressão: "A pagar" / "A receber" / "Não pago" são títulos EM ABERTO (antes viravam pagos)', async () => {
  const csv = (linhas) => Buffer.from(['CNPJ Fornecedor;Fornecedor;Histórico;Valor;Vencimento;Situação;Pagamento', ...linhas].join('\n'), 'utf8');
  const mapa = ['cpf_cnpj', 'nome', 'descricao', 'valor', 'vencimento', 'situacao', 'data_pagamento'];
  const b = m.createBatch(1, admin, { entity: 'contas_pagar', buf: csv([
    `${DOC.oficina};Oficina;Regressão A pagar;10,00;${maisDias(9)};A pagar;`,
    `${DOC.oficina};Oficina;Regressão Não pago;11,00;${maisDias(9)};Não pago;`,
    `${DOC.oficina};Oficina;Regressão Em aberto;12,00;${maisDias(9)};Em aberto;`,
    `${DOC.oficina};Oficina;Regressão A vencer;13,00;${maisDias(9)};A vencer;`,
    `${DOC.oficina};Oficina;Regressão Pago;14,00;${maisDias(-9)};Pago;${maisDias(-8)}`,
    `${DOC.oficina};Oficina;Regressão Quitado sem data;15,00;${maisDias(-9)};Quitado;`,
  ]), fileName: 'regressao-a-pagar.csv' });
  m.setMapping(1, admin, b.id, { mapping: mapa });
  m.simulate(1, admin, b.id);
  assert.deepEqual(linhasDoLote(b.id).map((x) => x.result), ['importaria', 'importaria', 'importaria', 'importaria', 'importaria', 'recusada']);
  m.importBatch(1, admin, b.id, { confirmacao: 'IMPORTAR' });
  assert.deepEqual(db.prepare("SELECT description, status FROM fin_entries WHERE company_id = 1 AND migr_batch_id = ? ORDER BY id").all(b.id).map((x) => `${x.description}=${x.status}`),
    ['Regressão A pagar=aberto', 'Regressão Não pago=aberto', 'Regressão Em aberto=aberto', 'Regressão A vencer=aberto', 'Regressão Pago=pago']);
  // a receber: "A receber" com data de pagamento vazia continua aberto; e a taxa "A pagar" continua pendente
  const r = m.createBatch(1, admin, { entity: 'contas_receber', buf: Buffer.from(`CPF;Nome;Histórico;Valor;Vencimento;Situação\n${DOC.jose};José;Regressão A receber;20,00;${maisDias(9)};A receber\n`, 'utf8'), fileName: 'regressao-a-receber.csv' });
  m.setMapping(1, admin, r.id, { mapping: ['cpf_cnpj_cliente', '', 'descricao', 'valor', 'vencimento', 'situacao'] });
  m.simulate(1, admin, r.id); m.importBatch(1, admin, r.id, { confirmacao: 'IMPORTAR' });
  assert.equal(db.prepare('SELECT status FROM fin_entries WHERE migr_batch_id = ?').pluck().get(r.id), 'aberto');
  const tx = m.createBatch(1, admin, { entity: 'taxas_veiculo', buf: Buffer.from('Placa;Tipo;Exercício;Valor;Vencimento;Situação\nTST2B77;IPVA;2027;100,00;31/03/2027;A pagar\nTST3C77;IPVA;2027;100,00;31/03/2027;Não paga\n', 'utf8'), fileName: 'regressao-taxa.csv' });
  m.setMapping(1, admin, tx.id, { mapping: ['placa', 'tipo_taxa', 'exercicio', 'valor', 'vencimento', 'situacao'] });
  m.simulate(1, admin, tx.id);
  assert.deepEqual(linhasDoLote(tx.id).map((x) => x.result), ['importaria', 'importaria'], JSON.stringify(linhasDoLote(tx.id).map((x) => x.reason)));
  m.importBatch(1, admin, tx.id, { confirmacao: 'IMPORTAR' });
  assert.deepEqual(db.prepare('SELECT status FROM fleet_tax_values WHERE migr_batch_id = ?').pluck().all(tx.id), ['pendente', 'pendente'], 'taxa "A pagar" é pendente (antes entrava como já paga e sumia do contas a pagar)');
  for (const id of [tx.id, r.id, b.id]) m.undoBatch(1, admin, id, { motivo: 'lote de regressão do ensaio' });
});

test('177 regressão: valor ambíguo "1.500" é recusado; km "45300.0" não vira 453000; linhas de cabeçalho do relatório são puladas', () => {
  // cabeçalho do relatório (2 células) antes dos títulos
  const buf = Buffer.from([
    'Relatório de Veículos;Emitido em: 01/12/2026',
    'Empresa: SAL Fictícia;Usuário: teste',
    '',
    'Placa;Marca;Modelo;Ano;KM Atual;Valor Compra;Situação',
    'TSK1A01;Fiat;Mobi;2024;45300.0;65.000,00;Disponível',
    'TSK1A02;Fiat;Mobi;2024;45.300;65000;Disponível',
    'TSK1A03;Fiat;Mobi;2024;45300,7;1.500;Disponível',
    'TSK1A04;Fiat;Mobi;2024;45300;65.000;Disponível',
    'TSK1A05;Fiat;Mobi;2024;45300.55;65000.5;Disponível',
  ].join('\n'), 'utf8');
  const sheet = m.readSheet(buf, 'relatorio.csv');
  assert.equal(sheet.header_line, 4);
  assert.deepEqual(sheet.headers, ['Placa', 'Marca', 'Modelo', 'Ano', 'KM Atual', 'Valor Compra', 'Situação']);
  assert.deepEqual(sheet.rows.map((r) => r.line), [5, 6, 7, 8, 9]);
  // arquivo comum (títulos na 1ª linha) continua igual, inclusive com só 2 colunas
  assert.equal(m.readSheet(Buffer.from('Placa;KM\nABC1D23;10\n', 'utf8'), 'a.csv').header_line, 1);
  const b = m.createBatch(1, admin, { entity: 'veiculos', buf, fileName: 'relatorio.csv' });
  m.setMapping(1, admin, b.id, { mapping: ['placa', 'marca', 'modelo', 'ano', 'km', 'valor_compra', 'situacao'] });
  m.simulate(1, admin, b.id);
  const ls = linhasDoLote(b.id);
  assert.deepEqual(ls.map((x) => x.result), ['importaria', 'importaria', 'recusada', 'recusada', 'importaria'], JSON.stringify(ls.map((x) => x.reason)));
  assert.match(ls[2].reason, /ambíguo/); assert.match(ls[3].reason, /ambíguo/);
  m.importBatch(1, admin, b.id, { confirmacao: 'IMPORTAR' });
  assert.deepEqual(db.prepare('SELECT plate, km, purchase_cents FROM fleet_vehicles WHERE migr_batch_id = ? ORDER BY plate').all(b.id), [
    { plate: 'TSK1A01', km: 45300, purchase_cents: 6500000 }, // "45300.0" = 45.300 km (antes: 453.000)
    { plate: 'TSK1A02', km: 45300, purchase_cents: 6500000 }, // "45.300" = milhar brasileiro
    { plate: 'TSK1A05', km: 45300, purchase_cents: 6500050 }, // "45300.55" → 45.300 km; "65000.5" = R$ 65.000,50
  ]);
  m.undoBatch(1, admin, b.id, { motivo: 'lote de regressão do ensaio' });
  assert.equal(db.prepare("SELECT COUNT(*) FROM fleet_vehicles WHERE plate LIKE 'TSK1A%'").pluck().get(), 0);
});

test('177 regressão: sem passar pela aba Numeração, fatura e recibo nunca reusam número do histórico do LOCAVIA', () => {
  // recibos históricos importados (arquivo 29): o próximo recibo de cada CNPJ vem depois do maior importado
  const num = m.numberingView(1, admin);
  for (const e of num.cnpjs.filter((x) => x.ultimo_recibo_legado)) assert.ok(e.next_receipt > e.ultimo_recibo_legado, `${e.fantasia}: próximo recibo ${e.next_receipt} > ${e.ultimo_recibo_legado}`);
  assert.ok(num.cnpjs.some((x) => x.ultimo_recibo_legado), 'o conjunto tem recibo histórico');
  // informar um número MAIOR continua valendo; menor que o histórico é recusado
  const matriz = num.cnpjs.find((x) => x.entity_id === st.matriz);
  assert.throws(() => m.setEntityNumbering(1, admin, st.matriz, { ultima_fatura: 100 }), (e) => e.code === 'NUMERO_JA_USADO');
  const depois = m.setEntityNumbering(1, admin, st.matriz, { ultima_fatura: 8000 }).cnpjs.find((x) => x.entity_id === st.matriz);
  assert.equal(depois.next_invoice, 8001);
  assert.ok(matriz.next_invoice < 8001);
});

// ============================================================================ voltar atrás, permissões, Lion, outra empresa
test('177 voltar atrás: desfazer um lote remove só o que ele criou; lote com uso posterior é recusado com o motivo', async () => {
  const multas = lotes['24-multas.xlsx'];
  const antes = db.prepare('SELECT COUNT(*) FROM fleet_fines WHERE company_id = 1').pluck().get();
  assert.equal((await api('POST', `/lotes/${multas.id}/desfazer`, 1, { motivo: '' })).status, 400, 'exige o motivo');
  const r = await api('POST', `/lotes/${multas.id}/desfazer`, 1, { motivo: 'Arquivo de multas veio errado do LOCAVIA' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(db.prepare('SELECT COUNT(*) FROM fleet_fines WHERE company_id = 1').pluck().get(), antes - multas.f.ok);
  assert.equal(db.prepare('SELECT COUNT(*) FROM migr_raw WHERE batch_id = ?').pluck().get(multas.id), 0);
  // desfeito, o mesmo arquivo pode entrar de novo (corrigido)
  const de_novo = await carregarESimular(MAPA.arquivos.find((a) => a.arquivo === '24-multas.xlsx'));
  assert.equal(de_novo.sim.summary.relatorio.contagens.importaria, multas.f.ok);
  assert.equal((await api('POST', `/lotes/${de_novo.id}/importar`, 1, { confirmacao: 'IMPORTAR' })).status, 200);
  // clientes e veículos já têm contratos, títulos e faturas em cima: não desfaz, e diz por quê
  for (const arq of ['01-clientes.csv', '06-veiculos.csv', '12-contratinhos.csv', '14-faturas-abertas.csv']) {
    const x = await api('POST', `/lotes/${lotes[arq].id}/desfazer`, 1, { motivo: 'tentativa de desfazer lote já usado' });
    assert.equal(x.status, 409, `${arq}: ${JSON.stringify(x.data)}`);
    assert.match(x.data.error, /Não dá para desfazer/);
  }
  assert.equal(db.prepare("SELECT COUNT(*) FROM customers WHERE company_id = 1 AND source = 'migracao'").pluck().get(), 8);
});

test('177 permissões: sem "migracao.importar" não carrega nem importa; outra empresa não enxerga; Lion não migra', async () => {
  const a = MAPA.arquivos[0]; const f = carregar(a);
  const fd = () => { const x = new FormData(); x.append('entity', a.entidade); x.append('file', new Blob([f.buf]), a.arquivo); return x; };
  assert.equal((await api('POST', '/lotes', 2, null, fd())).status, 403);
  const id = lotes[a.arquivo].id;
  assert.equal((await api('POST', `/lotes/${id}/importar`, 2, { confirmacao: 'IMPORTAR' })).status, 403);
  assert.equal((await api('POST', `/lotes/${id}/desfazer`, 2, { motivo: 'sem permissão não desfaz' })).status, 403);
  assert.equal((await api('GET', `/lotes/${id}/conferencia`, 2)).status, 200, 'quem só vê, vê a conferência');
  // outra empresa: 404 no lote, conferência vazia, origem de registro alheio não aparece
  assert.equal((await api('GET', `/lotes/${id}/conferencia`, 4)).status, 404);
  assert.equal((await api('POST', `/lotes/${id}/importar`, 4, { confirmacao: 'IMPORTAR' })).status, 404);
  assert.equal((await api('GET', '/conferencia-locavia', 4)).data.abertos_total_cents, 0);
  assert.throws(() => L.originOf(2, outra, 'customers', cust(DOC.jose).id), (e) => e.status === 404);
  assert.equal(db.prepare("SELECT COUNT(*) FROM customers WHERE company_id = 2").pluck().get(), 0);
  // Lion: nenhuma etapa da migração
  assert.throws(() => m.createBatch(1, lion, { entity: 'clientes', buf: f.buf, fileName: a.arquivo }));
  assert.throws(() => m.importBatch(1, lion, id, { confirmacao: 'IMPORTAR' }));
  assert.throws(() => m.undoBatch(1, lion, id, { motivo: 'Lion não desfaz lote' }));
  assert.throws(() => L.attachments(1, lion, { entity: 'clientes', files: [], commit: true, confirmacao: 'IMPORTAR' }));
  assert.throws(() => S.calculate(1, lion, { contracts: [contratinho(501, 8).id] }));
  assert.throws(() => S.closeContract(1, lion, contratinho(501, 8).id, { returned_at: `${hoje()}T10:00`, return_km: 61000, reason: 'Lion não encerra' }));
});
