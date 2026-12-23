// Frente 209 — defeitos achados no ENSAIO DA MIGRAÇÃO com base grande (scripts/ensaio-migracao.mjs,
// docs/ENSAIO-MIGRACAO-209.md). Cada teste abaixo falhava antes da correção. Tudo pelas ROTAS de verdade
// (/api/migracao e /api/crm), em pasta de dados temporária, sem rede. Dados 100% fictícios. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fixarRelogio } from './apoio-relogio.js';

fixarRelogio('2026-12-28T09:00:00-04:00');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-209-'));
delete process.env.SMTP_HOST; delete process.env.SMTP_URL;

let db, server, base;
const admin = { id: 1, name: 'Admin', role: 'admin', company_id: 1, permissions: '[]' };

// CPF fictício nº n (só o dígito verificador confere)
function cpf(n) {
  const b = String(310000000 + n * 7919).padStart(9, '0').slice(0, 9).split('').map(Number);
  const dv = (a) => { const s = a.reduce((t, d, i) => t + d * (a.length + 1 - i), 0); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  const d1 = dv(b); const d2 = dv([...b, d1]);
  return [...b, d1, d2].join('');
}
const api = async (method, url, body, form = null) => {
  const r = await fetch(`${base}${url}`, { method, headers: { 'x-user': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: form || (body ? JSON.stringify(body) : undefined) });
  const ct = r.headers.get('content-type') || '';
  return { status: r.status, data: ct.includes('json') ? await r.json() : await r.text() };
};
/** Carrega um CSV pela rota (como a tela), liga as colunas pelos títulos e simula. `mapa` = { título: campo }. */
async function previa(entidade, nome, texto, mapa, codificacao = 'utf8') {
  const fd = new FormData(); fd.append('entity', entidade); fd.append('file', new Blob([Buffer.from(texto, codificacao)]), nome);
  const up = await api('POST', '/api/migracao/lotes', null, fd);
  assert.equal(up.status, 200, `${nome}: ${JSON.stringify(up.data)}`);
  const mp = await api('PUT', `/api/migracao/lotes/${up.data.id}/mapeamento`, { mapping: up.data.headers.map((h) => mapa[h] || '') });
  assert.equal(mp.status, 200, `${nome}: ${JSON.stringify(mp.data)}`);
  const sim = await api('POST', `/api/migracao/lotes/${up.data.id}/simular`);
  assert.equal(sim.status, 200, `${nome}: ${JSON.stringify(sim.data)}`);
  return { id: up.data.id, titulos: up.data.headers, sim: sim.data };
}
async function importar(entidade, nome, texto, mapa, codificacao) {
  const p = await previa(entidade, nome, texto, mapa, codificacao);
  const imp = await api('POST', `/api/migracao/lotes/${p.id}/importar`, { confirmacao: 'IMPORTAR' });
  assert.equal(imp.status, 200, `${nome}: ${JSON.stringify(imp.data)}`);
  return { ...p, imp: imp.data };
}
const linhas = async (id) => (await api('GET', `/api/migracao/lotes/${id}/linhas?limite=1000`)).data.list;
const MAPA_CLI = { Nome: 'nome', 'CPF/CNPJ': 'cpf_cnpj', Celular: 'telefone' };
const MAPA_CAR = { Placa: 'placa', Modelo: 'modelo', Status: 'situacao', KM: 'km' };
const MAPA_RAC = { Contrato: 'numero', 'CPF/CNPJ': 'cpf_cnpj_cliente', Placa: 'placa', Retirada: 'retirada' };
const MAPA_REC = { 'CPF/CNPJ': 'cpf_cnpj_cliente', Histórico: 'descricao', Valor: 'valor', Vencimento: 'vencimento', Documento: 'referencia' };

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  const m = await import('../src/migracao.js');
  await import('../src/migracao-locavia.js');
  const { crmRouter } = await import('../src/crm/routes.js');
  db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (1, 'Admin', 'u209', 'x', 'admin', 1)").run();
  db.prepare("UPDATE users SET role = 'admin', company_id = 1 WHERE id = 1").run();
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const auth = (req, res, next) => { if (req.get('x-user') !== '1') return res.status(401).json({ error: 'login' }); req.user = admin; return next(); };
  app.use('/api/migracao', m.migracaoRouter({ auth }));
  app.use('/api/crm', crmRouter({ auth, sendText: async () => {}, recordOutgoing: () => {} }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server?.close(); fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); });

test('209-01 (P-179c): registro alterado NO MESMO SEGUNDO da importação impede desfazer o lote', async () => {
  // começa longe da virada do segundo: sem a correção, a importação e a edição caem no mesmo segundo do relógio
  while (Date.now() % 1000 > 250) await new Promise((r) => setTimeout(r, 20));
  const lote = await importar('clientes', 'clientes-01.csv', `Nome;CPF/CNPJ;Celular\r\nFictício Um da Silva;${cpf(1)};(65) 99911-0001\r\nFictícia Dois de Souza;${cpf(2)};(65) 99911-0002\r\n`, MAPA_CLI);
  const c = db.prepare('SELECT id, updated_at FROM customers WHERE doc = ?').get(cpf(1));
  // alguém completa o cadastro logo em seguida (pela ficha do CRM)
  const ed = await api('PUT', `/api/crm/customers/${c.id}`, { city: 'Cuiabá', state: 'MT' });
  assert.equal(ed.status, 200, JSON.stringify(ed.data));
  const depois = db.prepare('SELECT city, updated_at FROM customers WHERE id = ?').get(c.id);
  assert.equal(depois.city, 'Cuiabá');
  // antes da correção a edição caía no mesmo segundo do carimbo da importação e a trava não via
  const antes = await api('GET', `/api/migracao/lotes/${lote.id}/desfazer`);
  assert.equal(antes.data.can_undo, false, 'a tela já avisa que não dá para desfazer');
  assert.match(antes.data.blockers.join(' '), /foi alterado depois da importação/);
  const undo = await api('POST', `/api/migracao/lotes/${lote.id}/desfazer`, { motivo: 'teste 209: desfazer depois de editar' });
  assert.equal(undo.status, 409, 'desfazer é recusado: o cadastro foi alterado depois da importação');
  assert.ok(db.prepare('SELECT 1 FROM customers WHERE id = ?').get(c.id), 'o cadastro editado continua no banco');
  // lote em que ninguém mexeu continua podendo ser desfeito, e o banco volta ao que era
  const n0 = db.prepare('SELECT COUNT(*) FROM customers').pluck().get();
  const outro = await importar('clientes', 'clientes-02.csv', `Nome;CPF/CNPJ;Celular\r\nFictício Três;${cpf(3)};(65) 99911-0003\r\n`, MAPA_CLI);
  const undo2 = await api('POST', `/api/migracao/lotes/${outro.id}/desfazer`, { motivo: 'teste 209: lote intacto' });
  assert.equal(undo2.status, 200, JSON.stringify(undo2.data));
  assert.equal(db.prepare('SELECT COUNT(*) FROM customers').pluck().get(), n0);
});

test('209-02: Conferência LOCAVIA soma TODOS os clientes com saldo em aberto (não só os 500 primeiros da lista)', async () => {
  const N = 520;
  const cli = ['Nome;CPF/CNPJ;Celular']; const rec = ['CPF/CNPJ;Histórico;Valor;Vencimento;Documento'];
  let soma = 0;
  for (let i = 0; i < N; i++) { cli.push(`Devedor Fictício ${i};${cpf(1000 + i)};`); const v = 10000 + i * 7; soma += v; rec.push(`${cpf(1000 + i)};Diária extra;${(v / 100).toFixed(2).replace('.', ',')};10/01/2027;TIT-${i}`); }
  await importar('clientes', 'devedores.csv', `${cli.join('\r\n')}\r\n`, MAPA_CLI);
  const lote = await importar('contas_receber', 'titulos.csv', `${rec.join('\r\n')}\r\n`, MAPA_REC);
  assert.equal(lote.imp.summary.importaria, N);
  const conf = (await api('GET', '/api/migracao/conferencia-locavia')).data;
  assert.equal(conf.abertos_total_cents, soma, 'o total em aberto é o de todos os clientes');
  assert.equal(conf.abertos_clientes, N, 'a tela sabe quantos clientes têm saldo');
  assert.ok(conf.abertos_por_cliente.length <= 500, 'a lista continua limitada (os maiores saldos)');
  assert.equal(conf.abertos_listados, conf.abertos_por_cliente.length);
});

test('209-03: contrato ABERTO de carro que o cadastro mostra "Disponível" sai com AVISO na prévia (antes entrava calado)', async () => {
  await importar('clientes', 'cli-rac.csv', `Nome;CPF/CNPJ;Celular\r\nLocatário Fictício;${cpf(5000)};(65) 99922-0001\r\n`, MAPA_CLI);
  await importar('veiculos', 'carros.csv', 'Placa;Modelo;Status;KM\r\nFIC1A01;Onix;Disponível;12000\r\nFIC1A02;Onix;Locado;22000\r\nFIC1A03;Onix;Em manutenção;33000\r\n', MAPA_CAR);
  const st = (placa) => db.prepare('SELECT status FROM fleet_vehicles WHERE plate = ?').pluck().get(placa);
  const csv = `Contrato;CPF/CNPJ;Placa;Retirada\r\n9001/1;${cpf(5000)};FIC1A01;20/12/2026\r\n9002/1;${cpf(5000)};FIC1A02;21/12/2026\r\n9003/1;${cpf(5000)};FIC1A03;22/12/2026\r\n`;
  const p = await previa('rac_abertos', 'abertos.csv', csv, MAPA_RAC);
  assert.equal(p.sim.summary.importaria, 3);
  assert.equal(p.sim.summary.avisos, 2, 'duas linhas com aviso (carro disponível e carro em manutenção)');
  const ls = await linhas(p.id);
  assert.match(ls[0].reason || '', /FIC1A01 está "Disponível" no cadastro, mas tem contrato ABERTO/);
  assert.ok(!/contrato ABERTO/.test(ls[1].reason || ''), 'carro que já veio locado não gera aviso');
  assert.match(ls[2].reason || '', /FIC1A03 está "Em manutenção" no cadastro, mas tem contrato ABERTO/);
  const imp = await api('POST', `/api/migracao/lotes/${p.id}/importar`, { confirmacao: 'IMPORTAR' });
  assert.equal(imp.status, 200, JSON.stringify(imp.data));
  // a regra documentada continua: a situação do carro vem só do arquivo de veículos (a importação não muda)
  assert.deepEqual([st('FIC1A01'), st('FIC1A02'), st('FIC1A03')], ['disponivel', 'locado', 'manutencao']);
  const depois = await linhas(p.id);
  assert.match(depois[0].reason || '', /contrato ABERTO/, 'o aviso fica no relatório por linha do lote importado');
});

test('209-04: arquivo com separador ";" e uma linha de cabeçalho de relatório com VÍRGULA antes dos títulos é lido certo', async () => {
  const csv = `Relatório de clientes, emitido em 28/12/2026 às 10:00\r\n\r\nNome;CPF/CNPJ;Celular;Limite;Cidade;UF\r\nSeparador Fictício Um;${cpf(7001)};(65) 99933-0001;1.500,00;Cuiabá;MT\r\nSeparador Fictício Dois;${cpf(7002)};(65) 99933-0002;2.000,50;Várzea Grande;MT\r\n`;
  const p = await previa('clientes', 'relatorio.csv', csv, { ...MAPA_CLI, Limite: 'limite_credito', Cidade: 'cidade', UF: 'uf' }, 'latin1');
  assert.deepEqual(p.titulos, ['Nome', 'CPF/CNPJ', 'Celular', 'Limite', 'Cidade', 'UF']);
  assert.equal(p.sim.summary.importaria, 2, JSON.stringify(p.sim.summary.relatorio?.divergencias));
  // e o arquivo separado por vírgula, com valores entre aspas, continua sendo lido
  const csv2 = `"Nome","CPF/CNPJ","Celular","Limite"\r\n"Vírgula Fictícia; Um","${cpf(7003)}","(65) 99933-0003","1.500,00"\r\n"Vírgula Fictícia Dois","${cpf(7004)}","(65) 99933-0004","R$ 2.000,50"\r\n`;
  const p2 = await previa('clientes', 'virgula.csv', csv2, { ...MAPA_CLI, Limite: 'limite_credito' });
  assert.deepEqual(p2.titulos, ['Nome', 'CPF/CNPJ', 'Celular', 'Limite']);
  assert.equal(p2.sim.summary.importaria, 2);
});

test('209-05: lista de clientes do CRM diz quantos existem e acha nome em MAIÚSCULAS/com acento digitado em minúsculas ou sem acento', async () => {
  const nomes = ['JOSÉ DA CONCEIÇÃO ARAÚJO FICTÍCIO', 'Transportes 3 Irmãos Fictícia Ltda'];
  const cli = ['Nome;CPF/CNPJ;Celular', `${nomes[0]};${cpf(8001)};(65) 99944-0001`];
  for (let i = 0; i < 230; i++) cli.push(`Volume Fictício ${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + Math.floor(i / 26))};${cpf(8100 + i)};`);
  await importar('clientes', 'crm.csv', `${cli.join('\r\n')}\r\n`, MAPA_CLI);
  const total = db.prepare('SELECT COUNT(*) FROM customers WHERE company_id = 1').pluck().get();
  const tudo = (await api('GET', '/api/crm/customers')).data;
  assert.ok(tudo.list.length < total, 'a lista é limitada');
  assert.equal(tudo.total, total, 'mas a resposta diz quantos clientes existem (a tela mostra "200 de N")');
  for (const q of ['josé da conceição', 'jose da conceicao', 'CONCEIÇÃO ARAÚJO', 'conceição araújo fictício']) {
    const r = (await api('GET', `/api/crm/customers?q=${encodeURIComponent(q)}`)).data;
    assert.deepEqual(r.list.map((c) => c.name), [nomes[0]], `busca por "${q}"`);
    assert.equal(r.total, 1);
  }
  // CPF com máscara e telefone com máscara continuam achando
  const porCpf = (await api('GET', `/api/crm/customers?q=${encodeURIComponent(cpf(8001).replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4'))}`)).data;
  assert.deepEqual(porCpf.list.map((c) => c.name), [nomes[0]]);
  const porFone = (await api('GET', `/api/crm/customers?q=${encodeURIComponent('(65) 99944-0001')}`)).data;
  assert.deepEqual(porFone.list.map((c) => c.name), [nomes[0]]);
  // nome com número ("3 Irmãos"): o dígito solto não pode trazer todo mundo que tem "3" no CPF ou no telefone
  await api('POST', '/api/crm/customers', { name: nomes[1], doc: cpf(8002), phone: '65999440002', type: 'pf' });
  const tres = (await api('GET', `/api/crm/customers?q=${encodeURIComponent('3 irmãos')}`)).data;
  assert.deepEqual(tres.list.map((c) => c.name), [nomes[1]], 'só o cliente cujo nome combina');
});

test('209-06: a tela da Migração mostra andamento ao carregar, importar e desfazer (botão travado e texto de espera)', () => {
  const js = fs.readFileSync(new URL('../public/migracao.js', import.meta.url), 'utf8');
  for (const texto of ['Carregando…', 'Importando…', 'Desfazendo…']) assert.ok(js.includes(texto), `a tela tem o estado "${texto}"`);
});
