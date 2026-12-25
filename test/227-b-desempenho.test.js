// Frente 227 — DESEMPENHO COM RESPOSTA IDÊNTICA (P-225b). O que passava de 0,5 s na base grande e foi corrigido na causa:
//  1) Relatório de medições (tela e arquivo): deixou de abrir a ficha completa de cada medição (6 leituras por linha);
//     os rascunhos, os itens e as faturas vêm em blocos. Aqui o caminho novo é comparado com a ficha (draftDetail),
//     rascunho a rascunho, e o relatório inteiro é comparado com o laço antigo — administrador e pessoa restrita.
//  2) Lista de lotes contábeis: deixou de ler o arquivo (zip) de cada lote. A resposta com o índice é comparada, texto
//     a texto, com a resposta sem o índice (que lê tudo da tabela, como antes).
//  3) Valores em reais das planilhas da 187: um formatador só, mesmo texto.
// Os tempos estão em docs/DESEMPENHO-216.md, seção "Frente 227". Sem servidor e sem rede.
// Rodar: node --test test/227-b-desempenho.test.js
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-f227b-'));

let db, fc, docs, lotes, l187, idx, localDate;
let UA, UB, ENT;
const U = (id, permissions = [], role = 'agent') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id: 1, permissions: JSON.stringify(permissions) } });
const admin = U(1, [], 'admin');
const restrita = U(2, ['faturamento.ver', 'contabil.ver']);
const T = 1798462800; // 28/12/2026 09:00 em Cuiabá
/** Insere preenchendo as colunas obrigatórias sem padrão (o teste não depende do esquema inteiro da tabela). */
function inserir(tabela, obj) {
  const cols = db.prepare(`PRAGMA table_info(${tabela})`).all();
  const linha = { ...obj };
  for (const c of cols) if (c.notnull && c.dflt_value == null && !c.pk && !(c.name in linha)) linha[c.name] = /INT|REAL/i.test(c.type) ? (/_at$/.test(c.name) ? T : 0) : 'x';
  const k = Object.keys(linha);
  return Number(db.prepare(`INSERT INTO ${tabela} (${k.join(',')}) VALUES (${k.map(() => '?').join(',')})`).run(...k.map((c) => linha[c])).lastInsertRowid);
}

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  fc = await import('../src/faturamento-completo.js');
  docs = await import('../src/locavia-187-docs.js');
  lotes = await import('../src/contabil-lotes.js');
  l187 = await import('../src/locavia-187.js');
  idx = await import('../src/core/indices-227.js');
  ({ localDate } = await import('../src/core/horas-uteis.js'));
  (await import('../src/core/migrate.js')).runMigrations();
  for (const id of [1, 2]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', 1)").run(id, `U${id}`, `f227b${id}`);
  db.prepare("UPDATE users SET role = 'admin' WHERE id = 1").run();
  UA = inserir('units', { company_id: 1, name: 'Unidade A 227', active: 1 });
  UB = inserir('units', { company_id: 1, name: 'Unidade B 227', active: 1 });
  db.prepare('INSERT OR REPLACE INTO user_units (user_id, unit_id) VALUES (2, ?)').run(UB);
  db.prepare('INSERT OR REPLACE INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (2, 1, 1, ?)').run(T);
  for (let i = 0; i < 12; i++) inserir('fleet_vehicles', { company_id: 1, plate: `FIC${String(2270 + i)}`, unit_id: i % 3 === 0 ? UB : UA });

  // 1.300 medições fictícias (mais de dois blocos de 500): situações, placas das duas unidades, sem placa, placa que não é
  // da frota, com e sem fatura, itens de cobrança, desconto, dedução e a linha informativa "substitui"; e uma de outra empresa
  ENT = db.prepare('SELECT id FROM legal_entities WHERE company_id = 1 ORDER BY is_default DESC, id LIMIT 1').pluck().get() || inserir('legal_entities', { company_id: 1, razao: 'Empresa Fictícia 227 Ltda', cnpj: '11222333000181', is_default: 1 });
  const fat = [];
  for (let i = 0; i < 5; i++) fat.push(inserir('invoices', { company_id: 1, entity_id: ENT, number: 9000 + i, status: i % 2 ? 'paga' : 'emitida', customer_doc: '11144477735', customer_name: 'Cliente Fictício', total_cents: 1000, issue_date: '2026-12-20', due_date: '2026-12-30' }));
  db.transaction(() => {
    for (let i = 1; i <= 1300; i++) {
      const sit = [null, 'gerada', 'aprovada', 'reprovada', ''][i % 5];
      const placa = i % 11 === 0 ? null : i % 13 === 0 ? 'ZZZ9Z99' : `FIC${String(2270 + (i % 12))}`;
      const id = inserir('invoice_drafts', { company_id: i === 1300 ? 2 : 1, status: ['rascunho', 'emitida', 'cancelada', 'descartada'][i % 4], origin: 'rac', customer_doc: i % 7 ? '11144477735' : '11222333000181',
        customer_name: `Cliente Fictício ${i % 7}`, competence: '2026-12', plate: placa, contract_number: i % 4 ? `CT${i}` : null, contract_master_number: i % 4 ? null : `CM${i}`,
        measurement_number: i % 17 === 0 ? null : 5000 + i, measurement_status: sit, measurement_at: i % 19 === 0 ? null : T - (i % 40) * 86400 - (i % 24) * 3600, measurement_reason: sit === 'reprovada' ? 'Valor divergente' : null,
        invoice_id: i % 6 === 0 ? fat[i % 5] : i % 31 === 0 ? 999999 : null });
      const itens = i % 23 === 0 ? [] : [['cobranca', 10000 + i], ['cobranca', 2500], ...(i % 3 === 0 ? [['desconto', 700 + i]] : []), ...(i % 5 === 0 ? [['deducao', 300]] : []), ...(i % 8 === 0 ? [['substitui', 99999]] : [])];
      itens.forEach(([kind, v], p) => inserir('invoice_draft_items', { company_id: 1, draft_id: id, position: kind === 'substitui' ? 0 : p + 1, kind, category: 'locacao', description: `Item ${p}`, unit_cents: v, total_cents: v }));
    }
  })();
});

const CAMPOS = ['id', 'measurement_number', 'measurement_at', 'measurement_status', 'customer_name', 'customer_doc', 'plate', 'contract_number', 'contract_master_number', 'competence', 'total_cents', 'measurement_reason', 'status_label'];
const corte = (d) => ({ ...Object.fromEntries(CAMPOS.map((k) => [k, d[k]])), invoice_number: d.invoice?.number ?? null, invoice_status: d.invoice?.status ?? null });
/** O caminho antigo: a ficha completa de cada rascunho; o que der erro (fora da unidade, não encontrado) fica de fora. */
const pelaFicha = (ids, ator) => ids.flatMap((id) => { try { return [corte(fc.draftDetail(1, id, ator))]; } catch { return []; } });

test('medições: o caminho em blocos devolve, rascunho a rascunho, o mesmo que a ficha completa — administrador e pessoa restrita', () => {
  const ids = db.prepare('SELECT id FROM invoice_drafts ORDER BY measurement_number DESC, id').pluck().all();
  assert.ok(ids.length >= 1300);
  for (const [quem, ator] of [['administrador', admin], ['restrita', restrita]]) {
    const novo = fc.draftsParaMedicoes(1, ids, ator).map(corte);
    const antigo = pelaFicha(ids, ator);
    assert.deepEqual(novo, antigo, `${quem}: mesmos rascunhos, na mesma ordem, com os mesmos valores`);
    assert.ok(novo.length > 100, `${quem}: ${novo.length} rascunhos`);
  }
  const a = fc.draftsParaMedicoes(1, ids, admin); const r = fc.draftsParaMedicoes(1, ids, restrita);
  assert.equal(a.length, ids.length - 1, 'o administrador recebe todos, menos o da outra empresa');
  assert.ok(r.length < a.length, 'a pessoa restrita não recebe os de placa de outra unidade');
  assert.ok(r.some((d) => d.plate === null), 'rascunho sem placa continua visível para a pessoa restrita, como na ficha');
  assert.ok(a.some((d) => d.invoice && d.invoice.number >= 9000) && a.some((d) => d.invoice_id === 999999 && d.invoice === null), 'com fatura, e com fatura que não existe');
  assert.ok(a.some((d) => d.total_cents === 0) && a.some((d) => d.total_cents > 0));
  // ordem pedida = ordem devolvida; id repetido ou inexistente não quebra
  assert.deepEqual(fc.draftsParaMedicoes(1, [ids[5], 987654321, ids[2]], admin).map((d) => d.id), [ids[5], ids[2]]);
  assert.deepEqual(fc.draftsParaMedicoes(1, [], admin), []);
});

test('medições: quem não é pessoa com a permissão de ver o faturamento é recusado por dentro (como a ficha) e o relatório sai vazio', () => {
  const ids = db.prepare('SELECT id FROM invoice_drafts LIMIT 20').pluck().all();
  for (const ator of [{ type: 'lion' }, { type: 'system' }, {}, null, U(9, ['-reservas.ver'])]) {
    assert.throws(() => fc.draftsParaMedicoes(1, ids, ator), (e) => e.status === 403, 'a leitura em blocos recusa por dentro, como a ficha');
    assert.deepEqual(pelaFicha(ids, ator || {}), []);
  }
});

/** O relatório como era antes desta frente: o mesmo filtro, com a ficha completa de cada medição. */
function relatorioAntigo(ator, f, teto) {
  const a = f.from; const b = f.to; const st = docs.MEASUREMENT_STATUS[f.status] ? f.status : ''; const doc = String(f.doc ?? '').replace(/\D/g, '');
  const where = ['company_id = ?', 'measurement_number IS NOT NULL', 'measurement_at BETWEEN ? AND ?']; const args = [1, Date.parse(`${a}T00:00:00Z`) / 1000 - 86400, Date.parse(`${b}T00:00:00Z`) / 1000 + 2 * 86400];
  if (st === 'sem_validade') where.push("(measurement_status IS NULL OR measurement_status = '')"); else if (st) { where.push('measurement_status = ?'); args.push(st); }
  if (doc) { where.push('customer_doc = ?'); args.push(doc); }
  const ids = db.prepare(`SELECT id FROM invoice_drafts WHERE ${where.join(' AND ')} ORDER BY measurement_number DESC${teto ? ` LIMIT ${teto}` : ''}`).pluck().all(...args);
  const rows = [];
  for (const id of ids) {
    let d; try { d = fc.draftDetail(1, id, ator); } catch { continue; }
    const day = d.measurement_at ? localDate(d.measurement_at) : null; const status = d.measurement_status || 'sem_validade';
    if (!day || day < a || day > b || (st && status !== st) || (doc && d.customer_doc !== doc)) continue;
    rows.push({ draft_id: d.id, number: d.measurement_number, date: day, status, status_label: docs.MEASUREMENT_STATUS[status], customer_name: d.customer_name, customer_doc: d.customer_doc, plate: d.plate, contract_number: d.contract_number || d.contract_master_number,
      competence: d.competence, total_cents: d.total_cents, reason: d.measurement_reason, draft_status: d.status_label, invoice_number: d.invoice?.number ?? null, invoice_status: d.invoice?.status ?? null });
  }
  return rows;
}

test('medições: o relatório (tela com teto e arquivo com todas) sai igual ao de antes, em cada filtro', () => {
  const filtros = [{ from: '2026-11-01', to: '2026-12-28' }, { from: '2026-12-10', to: '2026-12-20' }, { from: '2026-11-01', to: '2026-12-28', status: 'aprovada' }, { from: '2026-11-01', to: '2026-12-28', status: 'sem_validade' },
    { from: '2026-11-01', to: '2026-12-28', status: 'reprovada', doc: '111.444.777-35' }, { from: '2026-11-01', to: '2026-12-28', doc: '11.222.333/0001-81' }];
  let comLinhas = 0;
  for (const [quem, ator] of [['administrador', admin], ['restrita', restrita]]) for (const f of filtros) {
    for (const teto of [2000, 100, 0]) {
      const novo = docs.measurements(1, ator, f, teto);
      assert.equal(JSON.stringify(novo.rows), JSON.stringify(relatorioAntigo(ator, f, teto)), `${quem} ${JSON.stringify(f)} teto ${teto}`);
      if (novo.rows.length) comLinhas++;
    }
    // o arquivo: as mesmas linhas, com o valor em reais e a data por extenso de sempre
    const arq = docs.measurementsFile(1, ator, f).content.replace(/^\uFEFF/, '').trimEnd().split('\r\n');
    const esperado = relatorioAntigo(ator, f, 0);
    assert.equal(arq.length - 1, esperado.length, `${quem}: linhas do arquivo`);
    if (esperado.length) {
      const x = esperado[0];
      const reais = (x.total_cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      assert.ok(arq[1].startsWith(`${x.number};${x.date.split('-').reverse().join('/')};`) && arq[1].includes(`;${reais};`), `${quem}: primeira linha do arquivo (${arq[1]})`);
    }
  }
  assert.ok(comLinhas >= 20, `filtros com linhas: ${comLinhas}`);
  const fonte = fs.readFileSync(path.join(RAIZ, 'src', 'locavia-187-docs.js'), 'utf8');
  assert.ok(!/draftDetail\(/.test(fonte), 'o relatório de medições não abre mais a ficha completa de cada medição');
});

test('valores em reais das planilhas da 187: um formatador só, com o mesmo texto de antes', () => {
  for (const c of [0, 1, -1, 5, 99, 100, 101, 999, 1000, 12345, 99999, 100000, 123456789, -123456789, 1e12 + 7, 0.4, 149.5, 150.5, -0.5, 33.333, Number.MAX_SAFE_INTEGER]) {
    assert.equal(l187.brl(c), (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), `brl(${c})`);
  }
  assert.equal(l187.brl(null), ''); assert.equal(l187.brl(undefined), '');
  assert.equal(l187.brl(123456789), '1.234.567,89');
});

test('lotes contábeis: a lista não lê o arquivo de cada lote e responde o mesmo, com e sem o índice', () => {
  const ent = ENT;
  const zip = Buffer.alloc(300000, 7); // maior que uma página do banco: o arquivo fica fora da linha, como os de verdade
  db.transaction(() => {
    for (let i = 1; i <= 230; i++) {
      const periodo = `20${24 + (i % 3)}-${String(1 + (i % 12)).padStart(2, '0')}`;
      inserir('acc_export_batches', { company_id: 1, entity_id: ent, period: periodo, version: i, status: ['gerado', 'enviado', 'substituido'][i % 3], provisional: i % 2, office: i % 4 ? 'Escritório Fictício' : null,
        readiness_json: JSON.stringify({ rascunhos: i % 5, fechado: !!(i % 2), avisos: i % 2 ? ['Aviso fictício'] : [] }), files_json: JSON.stringify([{ name: 'lancamentos.csv', sha256: `s${i}`, bytes: 100 + i, rows: i }]),
        content_sha256: `c${i}`, zip_sha256: `z${i}`, zip, entries: i, lines: i * 2, debit_cents: i * 1000, credit_cents: i * 1000, reason: i % 6 ? null : 'Motivo fictício', created_by: 1 + (i % 2), created_at: T - i * 60,
        sent_at: i % 3 === 1 ? T : null, sent_by: i % 3 === 1 ? 2 : null, sent_date: i % 3 === 1 ? '2026-12-20' : null, sent_via: i % 3 === 1 ? 'email' : null, sent_note: i % 9 === 1 ? 'Nota fictícia' : null,
        replaced_by_id: i % 3 === 2 ? i + 1 : null, replaced_at: i % 3 === 2 ? T : null });
    }
    inserir('acc_export_batches', { company_id: 2, entity_id: ent, period: '2026-01', version: 1, readiness_json: '{}', files_json: '[]', content_sha256: 'x', zip_sha256: 'x', zip, entries: 1, lines: 1, debit_cents: 1, credit_cents: 1, created_by: 1, created_at: T });
  })();
  assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = ?").get(idx.IDX_LOTES_RESTO), 'a migração 227_indices criou o índice numa base nova (ela roda depois da que cria a tabela)');
  const fonteLotes = fs.readFileSync(path.join(RAIZ, 'src', 'contabil-lotes.js'), 'utf8');
  assert.ok(fonteLotes.includes(`const IDX_LOTES_RESTO = '${idx.IDX_LOTES_RESTO}';`), 'a lista usa o índice pelo mesmo nome');
  assert.ok(!/from '\.\/core\/indices-227\.js'/.test(fonteLotes), 'contabil-lotes.js não importa indices-227.js (registraria o índice antes da tabela)');
  const cols = db.prepare("SELECT name FROM pragma_table_info('acc_export_batches')").pluck().all();
  assert.deepEqual(cols.slice(cols.indexOf('zip') + 1), idx.COLUNAS_DEPOIS_DO_ZIP, 'o índice tem todas as colunas que vêm depois do arquivo (coluna nova depois do zip: acrescente ao índice)');
  const plano = db.prepare(`EXPLAIN QUERY PLAN SELECT "id", ${idx.COLUNAS_DEPOIS_DO_ZIP.join(', ')} FROM acc_export_batches INDEXED BY ${idx.IDX_LOTES_RESTO} WHERE id IN (SELECT value FROM json_each(?))`).all('[1]').map((x) => x.detail).join(' | ');
  assert.match(plano, new RegExp(`USING COVERING INDEX ${idx.IDX_LOTES_RESTO}`), `as colunas de depois do arquivo vêm só do índice: ${plano}`);

  const filtros = [{}, { year: '2025' }, { period: '2026-03' }, { entity_id: String(ent) }, { entity_id: '987654' }, { year: '2025', entity_id: String(ent) }];
  const foto = (ator) => filtros.map((f) => { const l = lotes.listBatches(1, ator, f); return JSON.stringify({ l, total: l.length }); });
  const com = [foto(admin), foto(restrita)];
  const lista = lotes.listBatches(1, admin, {});
  assert.equal(lista.length, 200, 'a lista tem teto de 200');
  assert.ok(lista.every((x) => !('zip' in x) && x.company_id === 1), 'sem o arquivo e sem lote de outra empresa');
  assert.deepEqual(Object.keys(lista[0]).filter((k) => cols.includes(k)), cols.filter((c) => c !== 'zip'), 'os campos na ordem da tabela');
  assert.deepEqual(lista.slice(0, 3).map((x) => [x.period, x.version]), db.prepare('SELECT period, version FROM acc_export_batches WHERE company_id = 1 ORDER BY period DESC, version DESC LIMIT 3').all().map((x) => [x.period, x.version]));
  const umLote = db.prepare('SELECT * FROM acc_export_batches WHERE id = ?').get(lista[7].id);
  for (const c of idx.COLUNAS_DEPOIS_DO_ZIP) assert.equal(lista[7][c], umLote[c], `coluna ${c} igual à da tabela`);
  // sem o índice a lista lê tudo da tabela (o caminho de antes, menos o arquivo): a resposta tem de ser o mesmo texto
  db.exec(`DROP INDEX ${idx.IDX_LOTES_RESTO}`);
  try {
    assert.deepEqual([foto(admin), foto(restrita)], com, 'com e sem o índice: mesma resposta, texto a texto');
  } finally {
    const [nome, tabela, colunas] = idx.INDICES_227[0];
    db.exec(`CREATE INDEX IF NOT EXISTS ${nome} ON ${tabela}${colunas}`);
  }
  assert.deepEqual([foto(admin), foto(restrita)], com);
  // quem baixa continua recebendo o arquivo inteiro
  assert.equal(Buffer.compare(lotes.batchFile(1, admin, lista[0].id).body, zip), 0);
});

test('a migração 227_indices só cria índice (nada é apagado nem alterado)', () => {
  const fonte = fs.readFileSync(path.join(RAIZ, 'src', 'core', 'indices-227.js'), 'utf8').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
  assert.match(fonte, /CREATE INDEX IF NOT EXISTS/);
  assert.ok(!/\b(DROP|DELETE|UPDATE|ALTER|INSERT)\b/.test(fonte), 'só CREATE INDEX IF NOT EXISTS');
  for (const [nome] of idx.INDICES_227) assert.match(nome, /^idx227_/);
});
