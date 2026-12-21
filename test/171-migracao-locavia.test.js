// Frente 171 — migração do LOCAVIA sem perda (src/migracao-locavia.js + src/migracao.js): todas as entidades das
// frentes 167–170 em CSV FICTÍCIO no layout provável, simulação obrigatória com relatório de conferência, linha
// inteira guardada (migr_raw) e consultável na ficha, idempotência pela chave de origem, numeração que continua,
// nada de cobrança/mensagem/lançamento automático (régua pausada), desfazer, anexos por ZIP, permissões (403),
// isolamento entre empresas (404) e Lion bloqueado. Todos os dados são FICTÍCIOS. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-171-migr-'));

let db, m, L, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const leitor = U(2, 'agent', 1, '["migracao.ver"]');
const semNada = U(3);
const outra = U(4, 'admin', 2);
const frota = U(5, 'agent', 1, '["frota.ver"]');
const lion = { type: 'lion' };
const ALL = [admin, leitor, semNada, outra, frota];

function cpf(n) {
  const d = String(n).padStart(9, '0').split('').map(Number);
  for (const len of [9, 10]) { let s = 0; for (let i = 0; i < len; i++) s += d[i] * (len + 1 - i); const r = (s * 10) % 11; d.push(r === 10 ? 0 : r); }
  return d.join('');
}
const CNPJ_BANCO = '11444777000161';
const CNPJ_OFICINA = '11222333000181';
const csv = (rows) => Buffer.from(rows.map((r) => r.join(';')).join('\r\n'), 'utf8');
/** Carrega um CSV cujo cabeçalho já é a chave do campo (coluna com "?" no começo fica sem par). */
function lote(actor, entity, rows) {
  const cid = actor.user.company_id;
  const b = m.createBatch(cid, actor, { entity, buf: csv(rows), fileName: `${entity}.csv` });
  m.setMapping(cid, actor, b.id, { mapping: rows[0].map((h) => (h.startsWith('?') ? '' : h)) });
  return b;
}
const simular = (b, actor = admin) => m.simulate(actor.user.company_id, actor, b.id);
const importar = (b, actor = admin) => { const s = simular(b, actor); const r = s.summary?.importaria ? m.importBatch(actor.user.company_id, actor, b.id, { confirmacao: 'IMPORTAR' }) : s; return r; };
const linhas = (b) => m.batchLines(1, admin, b.id).list.map((x) => [x.line, x.result, x.reason]);
const ok = (b) => { const r = importar(b); const bad = linhas(b).filter((x) => !['importada', 'importaria'].includes(x[1])); assert.deepEqual(bad, [], JSON.stringify(bad)); return r; };

const call = async (method, url, user, body) => {
  const r = await fetch(`${base}${url}`, { method, headers: { 'x-user': String(user), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const ct = r.headers.get('content-type') || '';
  return { status: r.status, data: ct.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) };
};
/** ZIP "stored" mínimo (sem compressão) para os testes de anexos. */
function zip(files) {
  const locals = []; const centrals = []; let off = 0;
  for (const [name, content] of files) {
    const data = Buffer.from(content); const n = Buffer.from(name);
    const crc = zlib.crc32 ? zlib.crc32(data) : 0;
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt32LE(crc >>> 0, 14); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(n.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt32LE(crc >>> 0, 16); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(n.length, 28); ch.writeUInt32LE(off, 42);
    locals.push(lh, n, data); centrals.push(ch, n); off += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(files.length, 8); e.writeUInt16LE(files.length, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, e]);
}

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  m = await import('../src/migracao.js');
  L = await import('../src/migracao-locavia.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const a of ALL) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(a.user.id, a.user.name, `u171m${a.user.id}`, a.user.role, a.user.company_id);
    db.prepare('UPDATE users SET role = ?, company_id = ?, permissions = ? WHERE id = ?').run(a.user.role, a.user.company_id, a.user.permissions, a.user.id);
  }
  const t = Math.floor(Date.now() / 1000);
  db.prepare("INSERT INTO fleet_tax_types (company_id, name, kind, active, created_at, updated_at) VALUES (1, 'IPVA', 'ipva', 1, ?, ?)").run(t, t);
  db.prepare("INSERT INTO p170_alien_types (company_id, name, nature_principal, nature_interest, active, created_at, updated_at) VALUES (1, 'Financiamento CDC', 'Principal', 'Juros', 1, ?, ?)").run(t, t);
  db.prepare("INSERT INTO p170_claim_types (company_id, name, is_theft, is_total_loss, active, created_at, updated_at) VALUES (1, 'Colisão leve', 0, 0, 1, ?, ?)").run(t, t);
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = Object.fromEntries(ALL.map((a) => [a.user.id, a.user]));
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/migracao', m.migracaoRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}/api/migracao`;
});
after(() => server?.close());

const st = {};

test('171: todas as entidades novas estão no importador, com chave de origem', () => {
  for (const k of ['condutores', 'enderecos', 'contatos', 'analises_credito', 'tarifas_acordo', 'tarifas_rac', 'tarifas_caas', 'taxas_veiculo', 'contratos_master', 'contratinhos', 'rac_abertos',
    'faturas_abertas', 'alienacoes', 'alienacao_parcelas', 'os_abertas', 'os_itens', 'sinistros', 'desmobilizacoes', 'compras_nf']) {
    assert.ok(m.ENTITIES[k], k);
    assert.ok(m.ENTITIES[k].fields.some((f) => f.key === 'chave_origem'), `${k}: chave de origem`);
  }
  const veic = m.ENTITIES.veiculos.fields.map((f) => f.key);
  for (const k of ['mva', 'combustivel', 'restricao', 'situacao_proprietario', 'credor', 'patrimonio', 'tanque', 'valor_mercado']) assert.ok(veic.includes(k), `veículo: ${k}`);
  const cli = m.ENTITIES.clientes.fields.map((f) => f.key);
  for (const k of ['rg', 'situacao', 'limite_credito', 'grupo_economico', 'dias_tolerancia', 'taxa_adm']) assert.ok(cli.includes(k), `cliente: ${k}`);
  assert.ok(m.ENTITIES.contratos_master.fields.some((f) => f.key === 'm_customer_doc'), 'master: campos de todas as abas do 167');
});

test('171: cliente e veículo completos — dry-run com relatório, nenhum campo perdido (migr_raw) e idempotência', () => {
  const b = lote(admin, 'clientes', [
    ['nome', 'cpf_cnpj', 'situacao', 'limite_credito', 'rg', 'taxa_adm', '?Campo Que Não Existe Na SAL'],
    ['Cliente Ficticio Um', cpf(171001), 'Em débito', '5.000,00', '12345 SSP', '15', 'valor guardado 1'],
    ['Cliente Ficticio Dois', cpf(171002), 'Aprovado', '', '', '', ''],
    ['Cliente Ficticio Tres', cpf(171003), '', '', '', '', 'x'],
  ]);
  const sim = simular(b);
  const rel = sim.summary.relatorio;
  assert.equal(rel.contagens.importaria, 3);
  assert.deepEqual(rel.colunas_sem_par, [{ coluna: '?Campo Que Não Existe Na SAL', preenchidas: 2 }]);
  assert.equal(db.prepare('SELECT COUNT(*) FROM customers WHERE doc = ?').pluck().get(cpf(171001)), 0, 'simulação não grava nada');
  assert.equal(db.prepare('SELECT COUNT(*) FROM migr_raw').pluck().get(), 0, 'nem a linha bruta');
  m.importBatch(1, admin, b.id, { confirmacao: 'IMPORTAR' });
  const c = db.prepare('SELECT * FROM customers WHERE doc = ?').get(cpf(171001));
  assert.equal(c.situation, 'em_debito'); assert.equal(c.credit_limit_cents, 500000); assert.equal(c.rg, '12345 SSP'); assert.equal(c.admin_fee_pct, 15);
  const raw = db.prepare("SELECT * FROM migr_raw WHERE target_table = 'customers' AND target_id = ?").get(c.id);
  assert.equal(raw.source_key, cpf(171001));
  assert.equal(JSON.parse(raw.data_json)['?Campo Que Não Existe Na SAL'], 'valor guardado 1', 'linha inteira guardada');
  assert.deepEqual(JSON.parse(raw.unmapped_json), ['?Campo Que Não Existe Na SAL']);
  // mesma planilha de novo: tudo duplicado pela chave de origem
  const b2 = lote(admin, 'clientes', [['nome', 'cpf_cnpj'], ['Cliente Ficticio Um', cpf(171001)], ['Cliente Ficticio Nove', cpf(171009)], ['Cliente Ficticio Nove', cpf(171009)]]);
  simular(b2);
  assert.deepEqual(linhas(b2).map((x) => x[1]), ['duplicada', 'importaria', 'recusada']);
  assert.match(linhas(b2)[0][2], /já importado no lote/);
  assert.match(linhas(b2)[2][2], /repetida no arquivo/);
  st.cli1 = c.id;

  const v = lote(admin, 'veiculos', [
    ['placa', 'marca', 'modelo', 'situacao', 'combustivel', 'tanque', 'cnpj_proprietario', 'credor', 'valor_mercado', '?Opcionais LOCAVIA'],
    ['TST1A71', 'Fiat', 'Strada', 'Disponível', 'Diesel', '55', '', 'Banco Ficticio', '80.000,00', 'ar, direção'],
    ['TST2B71', 'Fiat', 'Mobi', 'À venda', 'Flex', '', '', '', '', ''],
    ['TST3C71', 'Fiat', 'Mobi', 'Disponível', 'Querosene', '', CNPJ_BANCO, '', '', ''],
    ['TST4D71', 'Fiat', 'Mobi', 'Locado', '', '', '', '', '', ''],
  ]);
  ok(v);
  const v1 = db.prepare("SELECT * FROM fleet_vehicles WHERE plate = 'TST1A71'").get();
  assert.equal(v1.fuel_type, 'diesel'); assert.equal(v1.tank_liters, 55); assert.equal(v1.lien_holder, 'Banco Ficticio'); assert.equal(v1.market_cents, 8000000);
  assert.equal(db.prepare("SELECT status FROM fleet_vehicles WHERE plate = 'TST2B71'").pluck().get(), 'a_venda', 'status novo da 169 reconhecido');
  const l3 = linhas(v).find((x) => x[0] === 4);
  assert.match(l3[2], /Combustível: "Querosene" não reconhecido/);
  assert.match(l3[2], /CNPJ do proprietário/, 'CNPJ não cadastrado vira aviso (dado guardado nos dados de origem)');
  st.v1 = v1.id;
});

test('171: condutores, endereços, contatos e análises de crédito', () => {
  ok(lote(admin, 'condutores', [['nome', 'cpf', 'cpf_cnpj_cliente', 'cnh', 'cnh_validade', 'telefone'], ['Condutor Ficticio', cpf(171101), cpf(171001), '12345678900', '01/01/2030', '65 99999-0001']]));
  const cd = db.prepare('SELECT * FROM crm_condutores WHERE cpf = ?').get(cpf(171101));
  assert.equal(cd.customer_id, st.cli1); assert.equal(cd.cnh_number, '12345678900'); assert.equal(cd.cnh_expires, '2030-01-01');
  ok(lote(admin, 'enderecos', [['cpf_cnpj_cliente', 'cpf_condutor', 'tipo', 'cep', 'logradouro', 'numero', 'cidade', 'uf'],
    [cpf(171001), '', 'Cobrança', '78000-000', 'Rua Ficticia', '10', 'Cuiabá', 'MT'], ['', cpf(171101), 'Residencial', '78000-001', 'Av Ficticia', '20', 'Cuiabá', 'MT']]));
  assert.equal(db.prepare("SELECT kind FROM crm_addresses WHERE customer_id = ? AND street = 'Rua Ficticia'").pluck().get(st.cli1), 'cobranca');
  assert.equal(db.prepare('SELECT COUNT(*) FROM crm_addresses WHERE condutor_id = ?').pluck().get(cd.id), 1);
  ok(lote(admin, 'contatos', [['cpf_cnpj_cliente', 'nome', 'cargo', 'email'], [cpf(171001), 'Contato Ficticio', 'Financeiro', 'contato171@example.com']]));
  assert.ok(db.prepare("SELECT 1 FROM crm_contacts WHERE customer_id = ? AND email = 'contato171@example.com'").get(st.cli1));
  const a = lote(admin, 'analises_credito', [['cpf_cnpj_cliente', 'data', 'resultado', 'limite'], [cpf(171001), '10/10/2026', 'Aprovado com restrição', '3.000,00'], [cpf(171002), '10/10/2026', 'Talvez', '']]);
  importar(a);
  assert.deepEqual(linhas(a).map((x) => x[1]), ['importada', 'recusada']);
  assert.equal(db.prepare('SELECT result FROM crm_credit_analyses WHERE customer_id = ?').pluck().get(st.cli1), 'aprovado_restricao');
});

test('171: tarifas (RAC por modelo, Acordo, CaaS) e taxas do veículo sem gerar contas a pagar', () => {
  ok(lote(admin, 'tarifas_rac', [['categoria', 'marca', 'modelo', 'diaria', 'mensal'], ['Popular', 'Marca Ficticia', 'Modelo 171', '99,90', '2.500,00']]));
  assert.equal(db.prepare("SELECT daily_cents FROM vehicle_models WHERE model = 'Modelo 171'").pluck().get(), 9990);
  const dup = lote(admin, 'tarifas_rac', [['categoria', 'marca', 'modelo', 'diaria', '?x'], ['popular', 'marca ficticia', 'MODELO 171', '50,00', '1']]);
  simular(dup);
  assert.equal(linhas(dup)[0][1], 'duplicada', 'modelo existente: o importador não muda preço');
  ok(lote(admin, 'tarifas_acordo', [['cpf_cnpj_cliente', 'identificador', 'tipo', 'percentual', 'diaria', 'inicio', 'modelo'],
    [cpf(171001), 'ACORDO-1', '% de desconto', '12', '', '01/01/2027', ''], [cpf(171002), 'ACORDO-2', 'Diária fixa', '', '80,00', '01/01/2027', 'Marca Ficticia Modelo 171']]));
  assert.equal(db.prepare("SELECT discount_pct FROM rac_tariff_agreements WHERE identifier = 'ACORDO-1'").pluck().get(), 12);
  assert.equal(db.prepare("SELECT daily_cents FROM rac_tariff_agreements WHERE identifier = 'ACORDO-2'").pluck().get(), 8000);
  ok(lote(admin, 'tarifas_caas', [['modelo', 'prazo_meses', 'descricao', 'valor_periodo', 'franquia_km', 'valor_km'], ['Fiat Strada', '24', 'Strada 24m', '3.200,00', '2000', '0,90']]));
  assert.equal(db.prepare("SELECT period_cents FROM fm_tariffs WHERE description = 'Strada 24m'").pluck().get(), 320000);
  const tx = lote(admin, 'taxas_veiculo', [['placa', 'exercicio', 'tipo_taxa', 'valor', 'vencimento', 'situacao'],
    ['TST1A71', '2027', 'IPVA', '1.200,00', '10/03/2027', 'Pendente'], ['TST1A71', '2027', 'IPVA', '1.200,00', '10/04/2027', 'Paga'], ['TST1A71', '2027', 'Taxa Inexistente', '1,00', '10/04/2027', '']]);
  importar(tx);
  assert.deepEqual(linhas(tx).map((x) => x[1]), ['importada', 'importada', 'recusada']);
  assert.equal(db.prepare('SELECT COUNT(*) FROM fleet_taxes WHERE vehicle_id = ?').pluck().get(st.v1), 1, 'um cabeçalho por exercício');
  assert.deepEqual(db.prepare('SELECT status FROM fleet_tax_values ORDER BY due_date').pluck().all(), ['pendente', 'gerado'], 'paga entra como "gerado" (sem conta nova)');
  assert.equal(db.prepare("SELECT COUNT(*) FROM fin_entries WHERE audience = 'fornecedor'").pluck().get(), 0, 'nenhuma conta a pagar gerada');
  st.taxBatch = tx.id;
});

test('171: contrato master + contratinho ABERTO operacional (ciclo atual, uso na Frota) e numeração que continua', async () => {
  const mb = lote(admin, 'contratos_master', [['numero', 'm_customer_doc', 'm_customer_name', 'm_kind', 'm_auto_billing', 'm_discount_pct_e2', 'm_renewal_type', '?Vendedor antigo'],
    ['7100', cpf(171001), 'Cliente Ficticio Um', 'Carro por assinatura (CaaS)', 'sim', '5', '', 'Fulano']]);
  ok(mb);
  const master = db.prepare('SELECT * FROM fm_masters WHERE number = 7100').get();
  assert.equal(master.auto_billing, 0, 'faturamento automático entra DESLIGADO');
  assert.match(master.notes, /faturamento automático estava ligado/);
  assert.equal(master.kind, 'caas'); assert.equal(master.discount_pct_e2, 500); assert.equal(master.customer_id, st.cli1);
  const cb = lote(admin, 'contratinhos', [['numero_master', 'seq', 'placa', 'inicio', 'fim', 'situacao', 'valor_periodo', 'km_saida'],
    ['7100', '3', 'TST1A71', '01/12/2026 10:00', '01/01/2027 10:00', 'Aberto', '3.200,00', '15000'],
    ['7100', '4', 'TST1A71', '01/12/2026 10:00', '01/01/2027 10:00', 'Aberto', '3.200,00', '']]);
  importar(cb);
  assert.deepEqual(linhas(cb).map((x) => x[1]), ['importada', 'recusada'], 'dois abertos da mesma placa no master: recusa');
  const c = db.prepare('SELECT * FROM fm_contracts WHERE master_id = ?').get(master.id);
  assert.equal(c.status, 'aberto'); assert.equal(c.start_at, '2026-12-01T10:00'); assert.equal(c.end_at, '2027-01-01T10:00'); assert.equal(c.period_cents, 320000); assert.equal(c.seq, 3);
  const use = db.prepare('SELECT * FROM fleet_uses WHERE id = ?').get(c.fleet_use_id);
  assert.equal(use.returned_at, null); assert.equal(use.contract_ref, '7100/3'); assert.equal(use.km_out, 15000);
  // numeração: o próximo master é 7101 (continua do LOCAVIA)
  const S = await import('../src/fleet-master/store.js');
  const ent = db.prepare('SELECT id FROM legal_entities WHERE company_id = 1 LIMIT 1').pluck().get()
    || Number(db.prepare("INSERT INTO legal_entities (company_id, razao, cnpj, is_default, active, created_at, updated_at) VALUES (1, 'Empresa Ficticia', '11444777000161', 1, 1, 0, 0)").run().lastInsertRowid);
  const nm = S.createMaster(1, admin, { entity_id: ent, customer_name: 'Outro Ficticio', customer_doc: cpf(171002), renewal_type: 'mes_cheio' });
  assert.equal(nm.number, 7101, 'número continua do último importado');
  st.master = master.id;
});

test('171: contrato RAC aberto, faturas em aberto com parcelas (régua pausada) e relatório por cliente', () => {
  ok(lote(admin, 'rac_abertos', [['numero', 'cpf_cnpj_cliente', 'placa', 'retirada', 'hora_retirada', 'devolucao_prevista', 'km_saida', 'valor_previsto'],
    ['RAC-88001', cpf(171002), 'TST4D71', '15/12/2026', '09:00', '22/12/2026', '30000', '700,00']]));
  const u = db.prepare("SELECT * FROM fleet_uses WHERE contract_ref = 'RAC-88001'").get();
  assert.equal(u.returned_at, null); assert.equal(u.km_out, 30000);
  assert.equal(db.prepare("SELECT status FROM migr_legacy_docs WHERE kind = 'contrato' AND number = 'RAC-88001'").pluck().get(), 'aberto', 'histórico p/ numeração');
  const fb = lote(admin, 'faturas_abertas', [['numero', 'cpf_cnpj_cliente', 'parcela', 'total_parcelas', 'vencimento', 'valor', 'valor_recebido', '?Banco cobrador'],
    ['F-500', cpf(171001), '1', '3', '10/01/2027', '1.000,00', '200,00', 'Banco X'],
    ['F-500', cpf(171001), '2', '3', '10/02/2027', '1.000,00', '', ''],
    ['F-501', cpf(171002), '1', '1', '10/01/2027', '300,00', '', ''],
    ['F-502', cpf(171002), '1', '1', '10/01/2027', '300,00', '300,00', '']]);
  const sim = simular(fb);
  const rel = sim.summary.relatorio;
  assert.equal(rel.contagens.importaria, 3); assert.equal(rel.contagens.recusada, 1);
  assert.deepEqual(rel.abertos_por_cliente.map((x) => [x.doc, x.abertos, x.soma_cents]), [[cpf(171001), 2, 180000], [cpf(171002), 1, 30000]]);
  assert.equal(rel.abertos_total_cents, 210000);
  assert.ok(rel.divergencias.some((d) => /recebida por inteiro/.test(d.motivo)));
  m.importBatch(1, admin, fb.id, { confirmacao: 'IMPORTAR' });
  const fins = db.prepare("SELECT * FROM fin_entries WHERE source = 'migracao_fatura' ORDER BY id").all();
  assert.equal(fins.length, 3);
  for (const f of fins) { assert.equal(f.dunning_paused, 1, 'régua pausada: nada de cobrança automática'); assert.equal(f.visible, 0); assert.equal(f.status, 'aberto'); }
  assert.equal(fins[0].received_cents, 20000); assert.match(fins[0].ref, /parc\. 1\/3/);
  assert.equal(db.prepare("SELECT COUNT(*) FROM migr_legacy_docs WHERE kind = 'fatura' AND number = 'F-500'").pluck().get(), 1, 'histórico uma vez por fatura');
  assert.equal(db.prepare('SELECT COUNT(*) FROM invoices WHERE company_id = 1').pluck().get(), 0, 'nenhuma fatura emitida');
  st.fatBatch = fb.id;
});

test('171: alienação + parcelas restantes (sem gerar pagamentos de novo)', () => {
  ok(lote(admin, 'alienacoes', [['numero', 'tipo', 'situacao', 'instituicao_doc', 'instituicao', 'n_parcelas', 'valor_parcela', 'taxa_mensal', 'placas'],
    ['ALI-71', 'Financiamento CDC', 'Aberto', CNPJ_BANCO, 'Banco Ficticio', '48', '2.000,00', '1,5', 'TST1A71, TST2B71']]));
  const a = db.prepare("SELECT * FROM p170_alien_contracts WHERE number = 'ALI-71'").get();
  assert.equal(a.status, 'pagamento_gerado', '"aberto" não permite gerar de novo: as parcelas vêm do LOCAVIA');
  assert.equal(a.rate_ppm, 15000);
  assert.equal(db.prepare('SELECT COUNT(*) FROM p170_alien_vehicles WHERE contract_id = ?').pluck().get(a.id), 2, JSON.stringify(db.prepare('SELECT * FROM p170_alien_vehicles').all()));
  ok(lote(admin, 'alienacao_parcelas', [['numero_contrato', 'parcela', 'vencimento', 'valor'], ['ALI-71', '47', '10/01/2027', '2.000,00'], ['ALI-71', '48', '10/02/2027', '2.000,00']]));
  const fin = db.prepare("SELECT * FROM fin_entries WHERE source = 'migracao_alienacao' ORDER BY due_date").all();
  assert.equal(fin.length, 2); assert.equal(fin[0].audience, 'fornecedor'); assert.equal(fin[0].doc, CNPJ_BANCO);
  assert.deepEqual(db.prepare("SELECT status FROM p170_fin_drafts WHERE origin = 'alienacao' AND origin_id = ?").pluck().all(a.id), ['aprovado', 'aprovado']);
});

test('171: OS abertas + itens reembolsáveis, sinistros, desmobilização e NF de entrada; numeração de OS e sinistro continua', () => {
  ok(lote(admin, 'os_abertas', [['numero', 'placa', 'tipo', 'situacao', 'problema', 'abertura', 'oficina', 'oficina_doc', 'total'],
    ['9100', 'TST1A71', 'Corretiva', 'Em execução', 'Troca de embreagem', '01/12/2026', 'Oficina Ficticia', CNPJ_OFICINA, '1.500,00']]));
  const os1 = db.prepare('SELECT * FROM fleet_work_orders WHERE number = 9100').get();
  assert.equal(os1.status, 'em_execucao'); assert.equal(os1.kind, 'corretiva');
  ok(lote(admin, 'os_itens', [['numero_os', 'item', 'tipo', 'descricao', 'quantidade', 'unitario', 'reembolsavel', 'valor_reembolso'], ['9100', '1', 'Material', 'Kit embreagem', '1', '1.200,00', 'sim', '1.200,00'], ['9100', '2', 'Serviço', 'Mão de obra', '2,5', '120,00', 'não', '']]));
  const its = db.prepare('SELECT * FROM fleet_work_order_items WHERE work_order_id = ? ORDER BY position').all(os1.id);
  assert.equal(its[0].reimbursable, 1); assert.equal(its[0].reimburse_cents, 120000); assert.equal(its[1].total_cents, 30000); assert.equal(its[1].qty_milli, 2500);
  ok(lote(admin, 'sinistros', [['numero', 'placa', 'tipo', 'tipo_locavia', 'data', 'descricao', 'estimado'], ['300', 'TST1A71', 'Colisão', 'Colisão leve', '05/12/2026', 'Batida leve no estacionamento', '2.000,00']]));
  const s = db.prepare('SELECT * FROM fleet_claims WHERE number = 300').get();
  assert.equal(s.kind, 'colisao'); assert.ok(s.claim_type_id);
  assert.equal(db.prepare('SELECT status FROM fleet_vehicles WHERE id = ?').pluck().get(st.v1), 'disponivel', 'importação não muda o status do carro');
  ok(lote(admin, 'desmobilizacoes', [['placa', 'motivo', 'situacao', 'preco_pedido'], ['TST2B71', 'Venda', 'Anunciada', '45.000,00']]));
  assert.equal(db.prepare("SELECT status FROM fleet_disposals WHERE plate = 'TST2B71'").pluck().get(), 'anunciada');
  ok(lote(admin, 'compras_nf', [['numero', 'serie', 'fornecedor_doc', 'fornecedor', 'emissao', 'valor', 'modelo'], ['1234', '1', CNPJ_OFICINA, 'Oficina Ficticia', '01/12/2026', '1.500,00', '55']]));
  const nf = db.prepare("SELECT * FROM p170_nf_entries WHERE number = '1234'").get();
  assert.equal(nf.status, 'lancada'); assert.equal(nf.doc_cents, 150000);
  assert.equal(db.prepare("SELECT COUNT(*) FROM p170_fin_drafts WHERE origin <> 'alienacao'").pluck().get(), 0, 'NF importada não gera rascunho de conta a pagar');
  // numeração continua: próxima OS 9101 e próximo sinistro 301 (geradores usam MAX+1)
  assert.equal((db.prepare('SELECT MAX(number) FROM fleet_work_orders WHERE company_id = 1').pluck().get() || 0) + 1, 9101);
  assert.equal((db.prepare('SELECT MAX(number) FROM fleet_claims WHERE company_id = 1').pluck().get() || 0) + 1, 301);
});

test('171: conferência geral do LOCAVIA, dados de origem na ficha, permissões e isolamento (rotas)', async () => {
  let r = await call('GET', '/conferencia-locavia', 1);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const ent = Object.fromEntries(r.data.por_entidade.map((e) => [e.entidade, e]));
  assert.equal(ent.faturas_abertas.importadas, 3);
  assert.ok(r.data.abertos_por_cliente.some((x) => x.doc === cpf(171001) && x.soma_cents === 180000));
  assert.ok(r.data.numeracao.some((n) => /master/.test(n.sequencia) && n.ultimo_importado === 7100));
  assert.ok(ent.clientes.colunas_sem_par.some((c) => /Campo Que Não Existe/.test(c.coluna)));
  assert.equal((await call('GET', '/conferencia-locavia', 3)).status, 403);
  assert.throws(() => L.locaviaConference(1, lion), /Lion|pessoa/);
  r = await call('GET', `/origem?tabela=fleet_vehicles&id=${st.v1}`, 5);
  assert.equal(r.status, 200, 'quem vê a frota vê os dados de origem do carro');
  assert.equal(r.data.list[0].dados['?Opcionais LOCAVIA'], 'ar, direção');
  const finId = db.prepare("SELECT id FROM fin_entries WHERE source = 'migracao_fatura' LIMIT 1").pluck().get();
  assert.equal((await call('GET', `/origem?tabela=fin_entries&id=${finId}`, 5)).status, 404, 'sem financeiro.ver: não vê o título');
  assert.equal((await call('GET', `/origem?tabela=fin_entries&id=${finId}`, 2)).status, 200, 'migracao.ver vê tudo da migração');
  assert.equal((await call('GET', `/origem?tabela=customers&id=${st.cli1}`, 4)).status, 404, 'outra empresa: 404');
  r = await call('GET', `/origem/busca?q=${cpf(171001)}`, 2);
  assert.equal(r.status, 200); assert.ok(r.data.list.length >= 1);
  r = await call('GET', `/lotes/${st.fatBatch}/conferencia`, 2);
  assert.equal(r.status, 200); assert.equal(r.data.relatorio.abertos_total_cents, 210000);
  assert.equal((await call('GET', `/lotes/${st.fatBatch}/conferencia`, 4)).status, 404);
});

test('171: anexos por ZIP ligados pela chave de origem (simular, importar com IMPORTAR, baixar, permissão)', async () => {
  const pkg = zip([[`${cpf(171001)}__cnh.pdf`, '%PDF-1.4 ficticio'], [`${cpf(171002)}/contrato.txt`, 'contrato ficticio'], ['SEMCHAVE.pdf', 'x'], [`${cpf(999999)}__x.pdf`, 'y']]);
  const files = L.readZipFiles(pkg);
  assert.equal(files.length, 4);
  let r = L.attachments(1, admin, { entity: 'clientes', files });
  assert.deepEqual(r.resumo, { arquivos: 4, ligaria: 2, sem_registro: 1, duplicado: 0, recusado: 1 });
  assert.equal(db.prepare('SELECT COUNT(*) FROM migr_attachments').pluck().get(), 0, 'simulação não grava');
  assert.throws(() => L.attachments(1, admin, { entity: 'clientes', files, commit: true }), { code: 'CONFIRMACAO' });
  assert.throws(() => L.attachments(1, leitor, { entity: 'clientes', files, commit: true, confirmacao: 'IMPORTAR' }), (e) => e.status === 403 || /permiss/i.test(e.message));
  assert.throws(() => L.attachments(1, lion, { entity: 'clientes', files }), /Lion|pessoa/);
  r = L.attachments(1, admin, { entity: 'clientes', files, commit: true, confirmacao: 'IMPORTAR' });
  assert.equal(r.resumo.gravados, 2);
  const att = db.prepare('SELECT * FROM migr_attachments WHERE target_id = ? AND target_table = ?').get(st.cli1, 'customers');
  assert.equal(att.file_name, `${cpf(171001)}__cnh.pdf`);
  assert.ok(!fs.readFileSync(path.join(process.env.DATA_DIR, 'migracao-anexos', att.file)).toString().includes('ficticio'), 'cifrado no disco');
  assert.equal(L.attachments(1, admin, { entity: 'clientes', files }).resumo.duplicado, 2, 'idempotente pelo conteúdo');
  const dl = await call('GET', `/anexos/${att.id}`, 2);
  assert.equal(dl.status, 200); assert.equal(dl.data.toString(), '%PDF-1.4 ficticio');
  assert.equal((await call('GET', `/anexos/${att.id}`, 4)).status, 404, 'outra empresa');
  const finAtt = L.attachments(1, admin, { entity: 'faturas_abertas', files: L.readZipFiles(zip([[':F-500:1__boleto.pdf', '%PDF boleto ficticio']])), commit: true, confirmacao: 'IMPORTAR' });
  assert.equal(finAtt.resumo.gravados, 1, 'chave com ":" (CNPJ vazio:fatura:parcela)');
  const fa = db.prepare("SELECT id FROM migr_attachments WHERE target_table = 'fin_entries'").pluck().get();
  assert.equal((await call('GET', `/anexos/${fa}`, 3)).status, 404, 'sem financeiro.ver: não baixa o anexo do título');
  assert.equal(L.originOf(1, admin, 'customers', st.cli1).anexos.length, 1, 'aparece nos dados de origem da ficha');
});

test('171: desfazer lote com tabelas filhas (taxas) e permissões do importador', () => {
  const pv = m.undoPreview(1, admin, st.taxBatch);
  assert.ok(pv);
  m.undoBatch(1, admin, st.taxBatch, { confirmacao: 'DESFAZER', motivo: 'teste de desfazer 171' });
  assert.equal(db.prepare('SELECT COUNT(*) FROM fleet_tax_values').pluck().get(), 0);
  assert.equal(db.prepare('SELECT COUNT(*) FROM fleet_taxes').pluck().get(), 0, 'filha apagada junto');
  assert.equal(db.prepare('SELECT COUNT(*) FROM migr_raw WHERE batch_id = ?').pluck().get(st.taxBatch), 0);
  // depois de desfeito, a mesma chave pode entrar de novo
  const again = lote(admin, 'taxas_veiculo', [['placa', 'exercicio', 'tipo_taxa', 'valor', 'vencimento'], ['TST1A71', '2027', 'IPVA', '1.200,00', '10/03/2027']]);
  simular(again);
  assert.equal(linhas(again)[0][1], 'importaria');
  assert.throws(() => m.createBatch(1, leitor, { entity: 'sinistros', buf: csv([['numero'], ['1']]), fileName: 'x.csv' }), (e) => e.status === 403 || /permiss/i.test(e.message));
  assert.throws(() => m.createBatch(1, lion, { entity: 'sinistros', buf: csv([['numero'], ['1']]), fileName: 'x.csv' }), /Lion/);
});
