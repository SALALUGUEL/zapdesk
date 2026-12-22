// Frente 204 — defeitos achados na homologação PELA TELA da frente 203 (envio de documentos por e-mail, com um
// receptor SMTP local) e o histórico de envios na ficha da multa (P-203b). Dados FICTÍCIOS, sem rede, transporte simulado.
//  1. O nome técnico "Empresa principal" não vai para o assunto, a assinatura nem a carta: vale o nome do CNPJ padrão.
//  2. O pedido de compra enviado ao fornecedor não leva as cotações dos concorrentes nem as assinaturas internas
//     (a via impressa continua com tudo).
//  3. O fechamento da locação (documento do cliente) não leva as instruções de quem fecha; os fatos ficam.
//  4. Sinais fora da codificação do PDF (seta, sinal de menos) saem escritos, não como "?".
//  5. Histórico do registro com concordância ("Ordem de serviço enviada", não "enviado(a)").
//  6. Ficha da multa: lista dos envios, só para quem vê a multa (unidade, permissão, empresa); o Lion não consulta.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-204-email-'));

let db, D, mailer, L186, L187, DOCS187, EMP, PDF;
const U = (id, name, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name, role, company_id, permissions } });
const admin = U(1, 'Ana Administradora', 'admin');
const restrito = U(4, 'Dora Restrita', 'agent', 1, JSON.stringify(['manutencao.ver', 'compras.solicitar'])); // só a unidade A
const semFrota = U(3, 'Caio Sem Frota', 'agent', 1, JSON.stringify(['-frota.ver']));
const adminB = U(5, 'Eva Admin B', 'admin', 2);
const now = () => Math.floor(Date.now() / 1000);
const x = {};
const enviados = [];
const texto = (buf) => buf.toString('latin1'); // o PDF do sistema é texto simples (sem compressão)

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  D = await import('../src/docs-email-203.js');
  mailer = await import('../src/core/mailer.js');
  L186 = await import('../src/locavia-186.js');
  L187 = await import('../src/locavia-187.js');
  DOCS187 = await import('../src/locavia-187-docs.js');
  EMP = await import('../src/core/email-empresa-203.js');
  PDF = await import('../src/ged/pdf.js');
  const ORD = await import('../src/frota/ordens.js');
  const CP = await import('../src/compras.js');
  const t = now();
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Locadora Bandeirante Ficticia', 'bandeirante-204', 0)").run();
  for (const a of [admin, restrito, semFrota, adminB]) db.prepare("INSERT OR REPLACE INTO users (id, name, username, password_hash, role, company_id, permissions) VALUES (?, ?, ?, 'x', ?, ?, ?)").run(a.user.id, a.user.name, `u204-${a.user.id}`, a.user.role, a.user.company_id, a.user.permissions);
  const un = (nome, cod) => Number(db.prepare('INSERT INTO units (company_id, name, code, active, created_at, updated_at) VALUES (1, ?, ?, 1, ?, ?)').run(nome, cod, t, t).lastInsertRowid);
  x.unA = un('Matriz 204', 'A204'); x.unB = un('Filial 204', 'B204');
  db.prepare('INSERT OR IGNORE INTO user_units (user_id, unit_id) VALUES (4, ?)').run(x.unA);
  db.prepare('INSERT OR REPLACE INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (4, 1, 1, 0)').run();
  const car = (plate, unit) => Number(db.prepare("INSERT INTO fleet_vehicles (company_id, plate, brand, model, km, status, unit_id, created_at, updated_at) VALUES (1, ?, 'Marca', 'Modelo Ficticio', 1000, 'disponivel', ?, ?, ?)").run(plate, unit, t, t).lastInsertRowid);
  x.carA = car('HML1A11', x.unA); x.carB = car('HML2B22', x.unB);
  x.forn = Number(db.prepare("INSERT INTO suppliers (company_id, cnpj, name, email, status, created_at, updated_at) VALUES (1, '11222333000181', 'Oficina Ficticia Ltda', 'oficina@exemplo.test', 'aprovado', ?, ?)").run(t, t).lastInsertRowid);
  x.cli = Number(db.prepare("INSERT INTO customers (company_id, type, name, doc, email, stage, consent_marketing, created_at, updated_at) VALUES (1, 'pf', 'Zelia Cliente Ficticia', '52998224725', 'zelia@exemplo.test', 'cliente', 0, ?, ?)").run(t, t).lastInsertRowid);
  x.res = Number(db.prepare(`INSERT INTO reservation_requests (company_id, code, status, customer_name, customer_doc, customer_phone, customer_email, customer_id, input_json, quote_json, quote_hash, total_cents, created_by_type, created_at, updated_at, unit_id)
    VALUES (1, 'RES-204-A', 'aprovada', 'Zelia Cliente Ficticia', '52998224725', '65999990000', 'zelia@exemplo.test', ?, '{}', '{}', 'h', 51000, 'user', ?, ?, ?)`).run(x.cli, t, t, x.unA).lastInsertRowid);
  x.os = ORD.createOrder(1, admin, { vehicle_id: x.carA, kind: 'corretiva', km: '1200', problem: 'Troca de pastilhas (ficticio)', supplier_id: x.forn }).id;
  // fechamento com as observações que o sistema grava (fato + instrução para quem fecha) e um crédito
  const lines = JSON.stringify([
    { key: 'avaria:1:lataria', kind: 'cobranca', label: 'Avaria: Lataria (OK → Avaria) — HML1A11', amount_cents: 35000, note: 'Vistoria: Risco na porta traseira direita. Informe o valor a cobrar (0 = não cobrar; franquia da proteção conforme o contrato).' },
    { key: 'km', kind: 'cobranca', label: 'Km excedente', amount_cents: 5000, note: 'Rodou 1500 km.' },
    { key: 'taxa', kind: 'cobranca', label: 'Taxa administrativa (20% sobre as cobranças do fechamento)', amount_cents: 8000, note: 'Regra da empresa/cliente (padrão 20%). Mudar o valor pede justificativa.' },
    { key: 'dev', kind: 'credito', label: 'Devolução antecipada', amount_cents: 1000, note: 'Usou 2 de 4 diárias. Quanto devolver depende do contrato/política da empresa: informe o valor (0 = não devolver).' },
  ]);
  x.fech = Number(db.prepare(`INSERT INTO rent_closings (company_id, reservation_id, status, returned_at, days_contracted, days_charged, lines_json, charges_cents, credits_cents, net_cents, sha256, closed_by, closed_at)
    VALUES (1, ?, 'fechado', ?, 4, 2, ?, 48000, 1000, 47000, ?, 1, ?)`).run(x.res, t, lines, crypto.createHash('sha256').update(lines).digest('hex'), t).lastInsertRowid);
  const fine = (plate, vid, cli) => Number(db.prepare("INSERT INTO fleet_fines (company_id, plate, vehicle_id, ait, organ, infraction_date, code, status, charge, customer_id, customer_name, created_at, updated_at) VALUES (1, ?, ?, 'AIT204', 'SEMOB', '2027-01-05', '745-50', 'aberta', 'definir', ?, 'Zelia Cliente Ficticia', ?, ?)").run(plate, vid, cli, t, t).lastInsertRowid);
  x.multaA = fine('HML1A11', x.carA, x.cli); x.multaB = fine('HML2B22', x.carB, null);
  // requisição com duas cotações (a do fornecedor que vai receber o e-mail e a de um concorrente)
  const req = CP.createPurchase(1, admin, { title: 'Pneus para a frota (ficticio)', unit_id: x.unA, items: [{ description: 'Pneu 175/65 R14', qty: 4, unit: '350,00' }] });
  x.req = req.id;
  const precos = (v) => Object.fromEntries(CP.purchaseDetail(1, admin, x.req).items.map((i) => [i.id, v]));
  CP.addQuote(1, admin, x.req, { supplier_name: 'Oficina Ficticia Ltda', supplier_doc: '11222333000181', prices: precos('340,00') });
  CP.addQuote(1, admin, x.req, { supplier_name: 'Concorrente Ficticio Pneus Ltda', supplier_doc: '45723174000110', prices: precos('333,33') });
  x.carX = Number(db.prepare("INSERT INTO fleet_vehicles (company_id, plate, brand, model, km, status, created_at, updated_at) VALUES (2, 'HML9X99', 'Marca', 'Modelo Ficticio', 1000, 'disponivel', ?, ?)").run(t, t).lastInsertRowid);
  x.osX = ORD.createOrder(2, adminB, { vehicle_id: x.carX, kind: 'corretiva', km: '1200', problem: 'Alinhamento (ficticio)', supplier_name: 'Oficina Ficticia Ltda' }).id;
  mailer._setMailer(async (m, montada) => { enviados.push({ ...m, montada }); return { sent: true }; });
});
after(() => { mailer._setMailer(null); fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); });

test('204 nome da empresa: "Empresa principal" (nome técnico do banco) não sai no assunto, na assinatura nem na carta', async () => {
  assert.equal(db.prepare('SELECT name FROM companies WHERE id = 1').pluck().get(), 'Empresa principal', 'o banco novo nasce com o nome técnico');
  const padrao = db.prepare('SELECT fantasia, razao FROM legal_entities WHERE company_id = 1 AND active = 1 ORDER BY is_default DESC, id LIMIT 1').get();
  const esperado = padrao?.fantasia || padrao?.razao || 'SAL Aluguel de Carros';
  assert.equal(EMP.nomeDaEmpresa(1), esperado);
  assert.doesNotMatch(EMP.nomeDaEmpresa(1), /Empresa principal/);
  assert.equal(EMP.nomeDaEmpresa(2), 'Locadora Bandeirante Ficticia', 'outra empresa sem CNPJ cadastrado: o nome dela');
  for (const [kind, id, extra] of [['os', x.os, {}], ['fechamento', x.fech, {}], ['requisicao', x.req, {}], ['multa', x.multaA, { modelo: 'padrao-0' }]]) {
    const p = D.emailPreview(1, admin, kind, id, extra);
    assert.doesNotMatch(`${p.subject}\n${p.message}`, /Empresa principal/, `${kind}: sem o nome técnico`);
    if (kind !== 'multa') assert.ok(`${p.subject}\n${p.message}`.includes(esperado), `${kind}: leva o nome da empresa`);
  }
  const carta = DOCS187.fineLetter(1, admin, x.multaA, 'padrao-0');
  assert.doesNotMatch(`${carta.subject}\n${carta.body}`, /Empresa principal/, 'carta de multa: {{empresa}} com o nome da empresa');
  assert.match(carta.note, /Enviar por e-mail/, 'a nota não diz mais que o envio não é feito por aqui');
});

test('204 pedido de compra por e-mail: o fornecedor não recebe as cotações dos concorrentes; a via impressa continua completa', async () => {
  const impressa = texto(L187.requisitionPdf(1, admin, x.req).content);
  assert.match(impressa, /Concorrente Ficticio Pneus/, 'via interna: mostra todas as cotações');
  assert.match(impressa, /Solicitante: _+/, 'via interna: assinaturas');
  enviados.length = 0;
  await D.sendDocEmail(1, admin, 'requisicao', x.req, { to: 'oficina@exemplo.test' });
  const pdf = texto(enviados[0].attachments[0].content);
  assert.match(pdf, /Pneu 175\/65 R14/, 'os itens vão');
  assert.doesNotMatch(pdf, /Concorrente Ficticio/, 'o nome do concorrente não vai');
  assert.doesNotMatch(pdf, /333,33/, 'o preço do concorrente não vai');
  assert.doesNotMatch(pdf, /Solicitante: _+/, 'as assinaturas internas não vão');
  const ev = db.prepare('SELECT body FROM purchase_events WHERE purchase_id = ? ORDER BY id DESC LIMIT 1').get(x.req);
  assert.match(ev.body, /Requisição de compra enviada por e-mail para oficina@exemplo\.test/, 'histórico com concordância');
});

test('204 fechamento da locação: o documento do cliente não leva as instruções de quem fecha; os fatos ficam', async () => {
  assert.equal(L186.notaParaCliente('Vistoria: Risco na porta. Informe o valor a cobrar (0 = não cobrar; franquia da proteção conforme o contrato).'), 'Vistoria: Risco na porta.');
  assert.equal(L186.notaParaCliente('Regra da empresa/cliente (padrão 20%). Mudar o valor pede justificativa.'), '');
  assert.equal(L186.notaParaCliente('Rodou 1500 km.'), 'Rodou 1500 km.');
  assert.equal(L186.notaParaCliente(null), '');
  enviados.length = 0;
  await D.sendDocEmail(1, admin, 'fechamento', x.fech, {});
  const pdf = texto(enviados[0].attachments[0].content);
  assert.match(pdf, /Risco na porta traseira direita/, 'o que a vistoria achou fica');
  assert.match(pdf, /Rodou 1500 km/, 'o fato fica');
  for (const proibido of [/Informe o valor/i, /pede justificativa/i, /informe o valor \\\(0 = n/i, /depende do contrato/i]) assert.doesNotMatch(pdf, proibido, `sem instrução interna: ${proibido}`);
  assert.match(pdf, /OK -> Avaria/, 'a seta sai escrita');
  assert.doesNotMatch(pdf, /OK \? Avaria/, 'a seta não vira "?"');
  assert.match(pdf, /\\\(-\\\) Devolu/, 'o sinal de menos do crédito sai escrito');
  const ev = db.prepare("SELECT justification FROM reservation_events WHERE request_id = ? AND action = 'email_fechamento' ORDER BY id DESC LIMIT 1").get(x.res);
  assert.match(ev.justification, /Fechamento da locação enviado por e-mail para zelia@exemplo\.test/);
});

test('204 PDF: sinais fora da codificação saem escritos (e o que já funcionava continua igual)', () => {
  const s = (t) => Buffer.from(PDF.toWinAnsi(t)).toString('latin1');
  assert.equal(s('OK → Avaria'), 'OK -> Avaria');
  assert.equal(s('(−) crédito'), '(-) crédito');
  assert.equal(s('Desconto (6%): −R$ 69,00'), 'Desconto (6%): -R$ 69,00', 'P-193e: o desconto no PDF da reserva saía "?R$ 69,00"');
  assert.deepEqual(PDF.toWinAnsi('R$\u00a01,00'), [0x52, 0x24, 0xa0, 0x31, 0x2c, 0x30, 0x30], 'o espaço fixo continua como era');
  assert.equal(s('≥ 5 e ≤ 9'), '>= 5 e <= 9');
  assert.deepEqual(PDF.toWinAnsi('ção — “x”'), [0xe7, 0xe3, 0x6f, 0x20, 0x97, 0x20, 0x93, 0x78, 0x94]);
  assert.equal(s('日'), '?', 'o que não tem equivalente continua "?"');
});

test('204 ordem de serviço: histórico com concordância', async () => {
  await D.sendDocEmail(1, admin, 'os', x.os, {});
  const ev = db.prepare('SELECT body FROM fleet_work_order_events WHERE work_order_id = ? ORDER BY id DESC LIMIT 1').get(x.os);
  assert.match(ev.body, /Ordem de serviço enviada por e-mail para oficina@exemplo\.test/);
  assert.doesNotMatch(ev.body, /enviado\(a\)/);
});

test('204 ficha da multa (P-203b): lista das cartas enviadas, só para quem vê a multa', async () => {
  assert.deepEqual(D.enviosDoDocumento(1, admin, 'multa', x.multaA).envios, [], 'antes de enviar: lista vazia');
  await D.sendDocEmail(1, admin, 'multa', x.multaA, { modelo: 'padrao-0' });
  const r = D.enviosDoDocumento(1, admin, 'multa', x.multaA);
  assert.equal(r.envios.length, 1);
  assert.equal(r.envios[0].to_email, 'zelia@exemplo.test');
  assert.equal(r.envios[0].ok, 1);
  assert.equal(r.envios[0].user_name, 'Ana Administradora');
  assert.ok(r.envios[0].subject, 'mostra o assunto (o modelo usado)');
  // consultar não gera carta nem auditoria de carta
  const antes = db.prepare("SELECT COUNT(*) FROM audit_log WHERE action = 'frota.multa_carta_gerada'").pluck().get();
  D.enviosDoDocumento(1, admin, 'multa', x.multaA);
  assert.equal(db.prepare("SELECT COUNT(*) FROM audit_log WHERE action = 'frota.multa_carta_gerada'").pluck().get(), antes);
  // unidade: a restrita vê a multa do carro da unidade dela, não a da outra
  const restritaFrota = U(4, 'Dora Restrita', 'agent', 1, JSON.stringify(['frota.ver']));
  assert.equal(D.enviosDoDocumento(1, restritaFrota, 'multa', x.multaA).envios.length, 1);
  assert.throws(() => D.enviosDoDocumento(1, restritaFrota, 'multa', x.multaB), (e) => e.code === 'NAO_ENCONTRADO' || e.status === 404);
  assert.throws(() => D.enviosDoDocumento(1, semFrota, 'multa', x.multaA), (e) => e.status === 403, 'sem ver a frota: recusado');
  assert.throws(() => D.enviosDoDocumento(2, adminB, 'multa', x.multaA), (e) => e.code === 'NAO_ENCONTRADO' || e.status === 404, 'outra empresa: não encontrado');
  assert.throws(() => D.enviosDoDocumento(1, { type: 'lion' }, 'multa', x.multaA), (e) => e.status === 403, 'o Lion não consulta');
  assert.throws(() => D.enviosDoDocumento(1, admin, 'nada', 1), (e) => e.status === 404);
  // os outros documentos seguem a mesma conferência de quem vê
  assert.ok(D.enviosDoDocumento(1, admin, 'os', x.os).envios.length >= 1);
});

test('204 a tela: a ficha da multa pede a lista de envios e o texto antigo ("o envio não é feito por aqui") saiu', () => {
  const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(app, /window\.fmFichaAfter\?\.\(x, \$\('#fmDetail'\)\)/);
  const f203 = fs.readFileSync(new URL('../public/frente-203.js', import.meta.url), 'utf8');
  assert.match(f203, /\/api\/docs-email\/multa\/\$\{x\.id\}\/envios/);
  const l187 = fs.readFileSync(new URL('../public/locavia-187.js', import.meta.url), 'utf8');
  assert.doesNotMatch(l187, /o envio não é feito por aqui/);
});

test('204 auditoria em leitura comum: o envio de documento aparece com nome de gente', async () => {
  const A = await import('../src/core/auditoria-leitura.js');
  assert.equal(A.acaoLegivel('documento.email_enviado'), 'Documento · E-mail enviado');
  assert.equal(A.entidadeLegivel('doc_os'), 'Ordem de serviço (e-mail)');
  assert.equal(A.entidadeLegivel('doc_multa'), 'Carta de multa (e-mail)');
  assert.equal(A.entidadeLegivel('ass_call'), 'Chamado da Assistência 24h', 'aparecia "Ass call" na Auditoria');
  for (const k of ['doc_fechamento', 'doc_contrato', 'doc_requisicao']) assert.doesNotMatch(A.entidadeLegivel(k), /^Doc /, k);
  assert.equal(A.moduloLegivel('usuario'), 'Usuários', 'os nomes dos módulos continuam iguais');
});

test('204 documento de empresa que não é a principal: remetente com o nome dela, sem a marca SAL', async () => {
  enviados.length = 0;
  await D.sendDocEmail(2, adminB, 'os', x.osX, { to: 'oficina@exemplo.test' });
  const m = enviados[0];
  assert.equal(m.montada.from.name, 'Locadora Bandeirante Ficticia', 'o nome do remetente é o da empresa do documento');
  assert.match(m.subject, /Locadora Bandeirante Ficticia/);
  assert.match(m.text, /Locadora Bandeirante Ficticia$/);
  assert.ok(!m.montada.html, 'sem logo próprio cadastrado: só texto, nunca a marca SAL');
  assert.ok(!(m.montada.attachments || []).some((a) => /sal-logo/.test(a.filename || '')), 'o logo SAL não vai');
  // a empresa principal continua igual: remetente dos ajustes e a marca SAL
  enviados.length = 0;
  await D.sendDocEmail(1, admin, 'os', x.os, { to: 'outra.oficina@exemplo.test' });
  assert.equal(enviados[0].montada.from.name, mailer.mailSettings().from_name);
  assert.ok(enviados[0].montada.html, 'empresa principal: e-mail com a marca');
});
