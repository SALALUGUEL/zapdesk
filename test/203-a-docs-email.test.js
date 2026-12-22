// Frente 203 (P-186h + P-187a) — enviar por e-mail, direto do sistema, a ordem de serviço, o fechamento da locação, o
// contrato, a carta de multa e a requisição de compra; e (P-179b) e-mail do portal com a empresa conhecida pelo contexto.
// Dados FICTÍCIOS, sem rede: servidor de verdade (express + roteador do módulo), pedidos por HTTP e TRANSPORTE SIMULADO
// (src/core/mailer.js › _setMailer) — nenhum e-mail real sai.
//  1. Janela: destinatário do cadastro, assunto e mensagem padrão, sem enviar nada.
//  2. Envio dos cinco documentos: PDF anexado, marca da empresa, registro em doc_emails, auditoria e histórico do registro.
//  3. Quem não pode ver o documento não envia (permissão, unidade, outra empresa); o Lion nunca envia.
//  4. Destinatário inválido, contrato cancelado, sem SMTP (explica o que falta), anexo grande, duplo clique e reenvio.
//  5. P-179b: e-mail do portal de outra empresa sai com o nome dela; a SAL e o "sem contexto" continuam iguais.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-203-email-'));

let db, D, mailer, server, base;
const U = (id, name, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name, role, company_id, permissions } });
const SEM = ['-reservas.ver', '-reservas.criar', '-contratos.ver', '-frota.ver', '-crm.ver', '-crm.editar'];
const admin = U(1, 'Ana Administradora', 'admin');
const balcao = U(2, 'Beto Balcao', 'agent', 1, JSON.stringify(['manutencao.ver', 'compras.solicitar'])); // padrão do atendente + ver OS e requisição
const semNada = U(3, 'Caio Sem Acesso', 'agent', 1, JSON.stringify(SEM));
const restrito = U(4, 'Dora Restrita', 'agent', 1, JSON.stringify(['manutencao.ver', 'compras.solicitar'])); // só a unidade A
const adminB = U(5, 'Eva Admin B', 'admin', 2);
const users = Object.fromEntries([admin, balcao, semNada, restrito, adminB].map((a) => [a.user.id, a.user]));
const lion = { type: 'lion' };
const now = () => Math.floor(Date.now() / 1000);
const x = {}; // ids dos registros fictícios
const enviados = []; // o que o transporte simulado recebeu
let atraso = 0; let falhar = null;

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  D = await import('../src/docs-email-203.js');
  mailer = await import('../src/core/mailer.js');
  const ORD = await import('../src/frota/ordens.js');
  const CP = await import('../src/compras.js');
  const t = now();
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Locadora Bandeirante Ficticia', 'bandeirante-203', 0)").run();
  for (const a of Object.values(users)) db.prepare("INSERT OR REPLACE INTO users (id, name, username, password_hash, role, company_id, permissions) VALUES (?, ?, ?, 'x', ?, ?, ?)").run(a.id, a.name, `u203-${a.id}`, a.role, a.company_id, a.permissions);
  const un = (nome, cod) => Number(db.prepare('INSERT INTO units (company_id, name, code, active, created_at, updated_at) VALUES (1, ?, ?, 1, ?, ?)').run(nome, cod, t, t).lastInsertRowid);
  x.unA = un('Matriz 203', 'A203'); x.unB = un('Filial 203', 'B203');
  db.prepare('INSERT OR IGNORE INTO user_units (user_id, unit_id) VALUES (4, ?)').run(x.unA);
  db.prepare('INSERT OR REPLACE INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (4, 1, 1, 0)').run();
  const car = (plate, unit, company = 1) => Number(db.prepare("INSERT INTO fleet_vehicles (company_id, plate, brand, model, km, status, unit_id, created_at, updated_at) VALUES (?, ?, 'Marca', 'Modelo Ficticio', 1000, 'disponivel', ?, ?, ?)").run(company, plate, unit, t, t).lastInsertRowid);
  x.carA = car('EML1A11', x.unA); x.carB = car('EML2B22', x.unB); x.carX = car('EML9X99', null, 2);
  x.forn = Number(db.prepare("INSERT INTO suppliers (company_id, cnpj, name, email, status, created_at, updated_at) VALUES (1, '11222333000181', 'Oficina Ficticia Ltda', 'oficina@exemplo.test', 'aprovado', ?, ?)").run(t, t).lastInsertRowid);
  x.cli = Number(db.prepare("INSERT INTO customers (company_id, type, name, doc, email, stage, consent_marketing, created_at, updated_at) VALUES (1, 'pf', 'Zelia Cliente Ficticia', '52998224725', 'zelia@exemplo.test', 'cliente', 0, ?, ?)").run(t, t).lastInsertRowid);
  const resv = (code, unit, company = 1, email = 'zelia.reserva@exemplo.test') => Number(db.prepare(`INSERT INTO reservation_requests (company_id, code, status, customer_name, customer_doc, customer_phone, customer_email, customer_id, input_json, quote_json, quote_hash, total_cents, created_by_type, created_at, updated_at, unit_id)
    VALUES (?, ?, 'aprovada', 'Zelia Cliente Ficticia', '52998224725', '65999990000', ?, ?, '{}', '{}', 'h', 51000, 'user', ?, ?, ?)`).run(company, code, email, company === 1 ? x.cli : null, t, t, unit).lastInsertRowid);
  x.resA = resv('RES-203-A', x.unA); x.resB = resv('RES-203-B', x.unB); x.resX = resv('RES-203-X', null, 2); x.resSemEmail = resv('RES-203-S', x.unA, 1, null);
  // ordem de serviço (com oficina do cadastro) e outra, de carro de outra unidade, sem oficina
  x.osA = ORD.createOrder(1, admin, { vehicle_id: x.carA, kind: 'corretiva', km: '1200', problem: 'Troca de pastilhas (ficticio)', supplier_id: x.forn }).id;
  x.osB = ORD.createOrder(1, admin, { vehicle_id: x.carB, kind: 'corretiva', km: '1200', problem: 'Alinhamento (ficticio)' }).id;
  // fechamento da locação
  const lines = JSON.stringify([{ key: 'km', kind: 'cobranca', label: 'Km excedente', amount_cents: 5000 }]);
  const fech = (r, company = 1) => Number(db.prepare(`INSERT INTO rent_closings (company_id, reservation_id, status, returned_at, days_contracted, days_charged, lines_json, charges_cents, credits_cents, net_cents, sha256, closed_by, closed_at)
    VALUES (?, ?, 'fechado', ?, 2, 2, ?, 5000, 0, 5000, ?, 1, ?)`).run(company, r, t, lines, crypto.createHash('sha256').update(lines).digest('hex'), t).lastInsertRowid);
  x.fechA = fech(x.resA); x.fechB = fech(x.resB); x.fechX = fech(x.resX, 2); x.fechS = fech(x.resSemEmail);
  // contrato (texto congelado)
  const html = '<h1>CONTRATO DE LOCAÇÃO DE VEÍCULO Nº CT-203-1</h1>\n<h2>1. Partes</h2><p>LOCADORA: Locadora Ficticia Ltda<br>LOCATÁRIO: Zelia Cliente Ficticia</p>\n<p>Cláusula de teste com <strong>negrito</strong> &amp; acentuação.</p>';
  const ct = (number, r, status = 'emitido', company = 1) => Number(db.prepare(`INSERT INTO contracts (company_id, number, reservation_id, reservation_version, reservation_hash, customer_id, template_version, status, data_json, html, sha256, total_cents, created_by, created_at, updated_at)
    VALUES (?, ?, ?, 1, 'h', ?, 1, ?, ?, ?, ?, 51000, 1, ?, ?)`).run(company, number, r, company === 1 ? x.cli : null, status, JSON.stringify({ empresa: { razao: 'Locadora Ficticia Ltda', fantasia: 'Ficticia' } }), html, crypto.createHash('sha256').update(html).digest('hex'), t, t).lastInsertRowid);
  x.ctA = ct('CT-203-1', x.resA); x.ctB = ct('CT-203-2', x.resB); x.ctCanc = ct('CT-203-3', x.resA, 'cancelado'); x.ctX = ct('CT-203-9', x.resX, 'emitido', 2);
  // multa
  const fine = (plate, vid, cli) => Number(db.prepare("INSERT INTO fleet_fines (company_id, plate, vehicle_id, ait, organ, infraction_date, code, status, charge, customer_id, customer_name, created_at, updated_at) VALUES (1, ?, ?, 'AIT203', 'SEMOB', '2027-01-05', '745-50', 'aberta', 'definir', ?, 'Zelia Cliente Ficticia', ?, ?)").run(plate, vid, cli, t, t).lastInsertRowid);
  x.multaA = fine('EML1A11', x.carA, x.cli); x.multaB = fine('EML2B22', x.carB, null);
  // requisição de compra
  x.reqA = CP.createPurchase(1, admin, { title: 'Pneus para a frota (ficticio)', unit_id: x.unA, items: [{ description: 'Pneu 175/65 R14', qty: 4, unit: '350,00' }] }).id;
  db.prepare("UPDATE purchases SET supplier_id = ?, supplier_name = 'Oficina Ficticia Ltda' WHERE id = ?").run(x.forn, x.reqA);
  x.reqB = CP.createPurchase(1, admin, { title: 'Oleo (ficticio)', unit_id: x.unB, items: [{ description: 'Oleo 5W30', qty: 2, unit: '40,00' }] }).id;

  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/docs-email', D.docsEmail203Router({ auth }));
  await new Promise((ok) => { server = app.listen(0, '127.0.0.1', ok); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { mailer._setMailer(null); server?.close(); fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); });

const simulado = () => mailer._setMailer(async (m, montada) => { if (atraso) await new Promise((r) => setTimeout(r, atraso)); if (falhar) throw new Error(falhar); enviados.push({ ...m, montada }); return { sent: true }; });
const call = async (actor, method, url, body) => {
  const res = await fetch(base + url, { method, headers: { 'x-user': String(actor.user.id), 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { /* texto */ }
  return { status: res.status, body: json, text };
};
const ok = (r, rotulo) => { assert.ok(r.status >= 200 && r.status < 300, `${rotulo}: ${r.status} ${r.text.slice(0, 300)}`); return r.body; };
const audits = (action) => db.prepare('SELECT * FROM audit_log WHERE action = ? ORDER BY id').all(action).map((a) => ({ ...a, detail: JSON.parse(a.detail || '{}') }));
const DOCS = () => [
  ['os', x.osA, '', 'oficina@exemplo.test', /^os-.*\.pdf$/, /Ordem de serviço/],
  ['fechamento', x.fechA, '', 'zelia.reserva@exemplo.test', /^fechamento-RES-203-A\.pdf$/, /Fechamento da locação/],
  ['contrato', x.ctA, '', 'zelia.reserva@exemplo.test', /^contrato-CT-203-1\.pdf$/, /Contrato de locação CT-203-1/],
  ['multa', x.multaA, '?modelo=padrao-0', 'zelia@exemplo.test', /^multa-eml1a11-\d+\.pdf$/, /multa/i],
  ['requisicao', x.reqA, '', 'oficina@exemplo.test', /\.pdf$/, /Requisição de compra/],
];

test('203 janela: destinatário do cadastro, assunto e mensagem padrão — sem enviar e sem SMTP explica o que falta', async () => {
  mailer._setMailer(null); // sem transporte e sem ajustes: e-mail do sistema não configurado
  for (const [kind, id, q, to, , assunto] of DOCS()) {
    const p = ok(await call(admin, 'GET', `/api/docs-email/${kind}/${id}${q}`), kind);
    assert.equal(p.to, to, `${kind}: destinatário do cadastro`);
    assert.match(p.subject, assunto, kind);
    assert.ok(p.message.length > 40 && /Ana Administradora/.test(p.message) || kind === 'multa', `${kind}: mensagem padrão assinada`);
    assert.equal(p.email_configurado, false);
    assert.match(p.falta, /ainda não está configurado.*servidor de envio.*Ajustes › Portal do site/s, 'diz o que falta e onde configurar');
    assert.deepEqual(p.envios, []);
  }
  // sem SMTP o envio é recusado com a explicação, e nada é registrado como enviado
  const r = await call(admin, 'POST', `/api/docs-email/os/${x.osA}`, { to: 'oficina@exemplo.test' });
  assert.equal(r.status, 409); assert.equal(r.body.code, 'SMTP_NAO_CONFIGURADO'); assert.match(r.body.error, /Nada foi enviado/);
  assert.equal(db.prepare('SELECT COUNT(*) FROM doc_emails').pluck().get(), 0);
  assert.equal(enviados.length, 0);
  // fechamento de reserva sem e-mail: cai no e-mail do cadastro do cliente
  assert.equal(ok(await call(admin, 'GET', `/api/docs-email/fechamento/${x.fechS}`), 'sem e-mail na reserva').to, 'zelia@exemplo.test');
  // OS sem oficina do cadastro: destinatário em branco (a pessoa digita)
  assert.equal(ok(await call(admin, 'GET', `/api/docs-email/os/${x.osB}`), 'OS sem oficina').to, '');
});

test('203 envio dos cinco documentos: PDF anexado, marca, registro, auditoria e histórico do registro', async () => {
  simulado();
  for (const [kind, id, q, to, arquivo, assunto] of DOCS()) {
    const antes = enviados.length;
    const r = ok(await call(admin, 'POST', `/api/docs-email/${kind}/${id}`, { ...(q ? { modelo: 'padrao-0' } : {}) }), kind);
    assert.equal(r.ok, true); assert.equal(r.to, to); assert.match(r.arquivo, arquivo, kind);
    assert.equal(enviados.length, antes + 1, `${kind}: um e-mail`);
    const m = enviados.at(-1);
    assert.equal(m.to, to); assert.match(m.subject, assunto);
    assert.equal(m.attachments.length, 1); assert.equal(m.attachments[0].contentType, 'application/pdf');
    assert.equal(m.attachments[0].content.subarray(0, 5).toString(), '%PDF-', `${kind}: anexo é PDF`);
    assert.ok(m.montada.html && /cid:sal-logo@aluguenasal/.test(m.montada.html), `${kind}: versão HTML com a marca SAL`);
    assert.equal(m.montada.text, m.text, 'o texto é o mesmo nas duas versões');
    const reg = db.prepare('SELECT * FROM doc_emails WHERE kind = ? AND ref_id = ? ORDER BY id DESC').get(kind, id);
    assert.equal(reg.ok, 1); assert.equal(reg.to_email, to); assert.equal(reg.user_id, 1); assert.ok(reg.bytes > 500);
    const a = audits('documento.email_enviado').at(-1);
    assert.equal(a.actor_id, '1'); assert.equal(a.entity, `doc_${kind}`); assert.equal(a.entity_id, String(id));
    assert.equal(a.detail.para, to); assert.ok(a.detail.documento && a.detail.arquivo, 'auditoria: quem, para quem, qual documento');
    assert.equal(r.envios[0].to_email, to); assert.equal(r.envios[0].user_name, 'Ana Administradora');
  }
  // histórico do próprio registro
  assert.match(db.prepare('SELECT body FROM fleet_work_order_events WHERE work_order_id = ? ORDER BY id DESC').pluck().get(x.osA), /enviado\(a\) por e-mail para oficina@exemplo\.test/);
  assert.match(db.prepare("SELECT justification FROM reservation_events WHERE request_id = ? AND action = 'email_fechamento'").pluck().get(x.resA), /zelia\.reserva@exemplo\.test/);
  assert.match(db.prepare("SELECT detail FROM contract_events WHERE contract_id = ? AND action = 'email_enviado'").pluck().get(x.ctA), /zelia\.reserva@exemplo\.test/);
  assert.match(db.prepare('SELECT body FROM purchase_events WHERE purchase_id = ? ORDER BY id DESC').pluck().get(x.reqA), /por e-mail para oficina@exemplo\.test/);
  // o PDF do contrato traz o texto congelado, na ordem, sem reescrever
  const blocos = D.contratoBlocos(db.prepare('SELECT html FROM contracts WHERE id = ?').pluck().get(x.ctA));
  assert.deepEqual(blocos.map((b) => [b.kind, b.text]), [['title', 'CONTRATO DE LOCAÇÃO DE VEÍCULO Nº CT-203-1'], ['subtitle', '1. Partes'], ['p', 'LOCADORA: Locadora Ficticia Ltda'], ['p', 'LOCATÁRIO: Zelia Cliente Ficticia'], ['p', 'Cláusula de teste com negrito & acentuação.']]);
  // destinatário, assunto e mensagem editados pela pessoa valem
  const r = ok(await call(balcao, 'POST', `/api/docs-email/os/${x.osA}`, { to: ' Outra.Oficina@Exemplo.Test ', subject: 'Assunto editado', message: 'Mensagem editada pela pessoa, com mais de dez letras.' }), 'editado');
  assert.equal(r.to, 'outra.oficina@exemplo.test');
  assert.equal(enviados.at(-1).subject, 'Assunto editado'); assert.equal(enviados.at(-1).text, 'Mensagem editada pela pessoa, com mais de dez letras.');
});

test('203 quem não pode ver o documento não envia: permissão, unidade, outra empresa — e o Lion nunca', async () => {
  simulado();
  const n = enviados.length;
  for (const [kind, id, q] of DOCS()) {
    for (const metodo of ['GET', 'POST']) {
      const r = await call(semNada, metodo, `/api/docs-email/${kind}/${id}${metodo === 'GET' ? q : ''}`, metodo === 'POST' ? { to: 'x@exemplo.test', modelo: 'padrao-0' } : undefined);
      assert.equal(r.status, 403, `${kind} ${metodo} sem permissão: ${r.status} ${r.text.slice(0, 200)}`);
      const o = await call(adminB, metodo, `/api/docs-email/${kind}/${id}${metodo === 'GET' ? q : ''}`, metodo === 'POST' ? { to: 'x@exemplo.test', modelo: 'padrao-0' } : undefined);
      assert.equal(o.status, 404, `${kind} ${metodo} de outra empresa: ${o.status} ${o.text.slice(0, 200)}`);
    }
    await assert.rejects(D.sendDocEmail(1, lion, kind, id, { to: 'x@exemplo.test', modelo: 'padrao-0' }), (e) => e.status === 403 && /Lion/.test(e.message), `${kind}: o Lion não envia`);
    assert.throws(() => D.emailPreview(1, lion, kind, id, { modelo: 'padrao-0' }), (e) => e.status === 403);
  }
  // restrita à unidade A: envia o que é da A, e o que é da B responde 404 (como na tela)
  for (const [kind, a, b] of [['os', x.osA, x.osB], ['fechamento', x.fechA, x.fechB], ['contrato', x.ctA, x.ctB], ['multa', x.multaA, x.multaB], ['requisicao', x.reqA, x.reqB]]) {
    const q = kind === 'multa' ? '?modelo=padrao-0' : '';
    ok(await call(restrito, 'GET', `/api/docs-email/${kind}/${a}${q}`), `${kind} da própria unidade`);
    const r = await call(restrito, 'POST', `/api/docs-email/${kind}/${b}`, { to: 'x@exemplo.test', modelo: 'padrao-0' });
    assert.ok([403, 404].includes(r.status), `${kind} de outra unidade: ${r.status} ${r.text.slice(0, 200)}`);
  }
  // tipo ou número que não existe
  assert.equal((await call(admin, 'GET', '/api/docs-email/fatura/1')).status, 404);
  assert.equal((await call(admin, 'GET', '/api/docs-email/os/999999')).status, 404);
  assert.equal((await call(admin, 'POST', '/api/docs-email/os/abc', { to: 'x@exemplo.test' })).status, 404);
  assert.equal(enviados.length, n, 'nenhum e-mail saiu nas recusas');
  assert.equal((await fetch(`${base}/api/docs-email/os/${x.osA}`)).status, 401, 'sem login');
});

test('203 validações: destinatário, contrato cancelado, anexo grande, falha do servidor de e-mail', async () => {
  simulado();
  const n = enviados.length;
  let r = await call(admin, 'POST', `/api/docs-email/os/${x.osB}`, {});
  assert.equal(r.body.code, 'EMAIL_OBRIGATORIO', 'OS sem oficina no cadastro: pede o e-mail');
  r = await call(admin, 'POST', `/api/docs-email/os/${x.osB}`, { to: 'nao-e-email' });
  assert.equal(r.body.code, 'EMAIL_INVALIDO');
  r = await call(admin, 'POST', `/api/docs-email/os/${x.osB}`, { to: 'a@exemplo.test\r\nBcc: outro@exemplo.test' });
  assert.equal(r.status, 400, 'quebra de linha no destinatário não passa');
  r = await call(admin, 'POST', `/api/docs-email/contrato/${x.ctCanc}`, { to: 'x@exemplo.test' });
  assert.equal(r.status, 409); assert.equal(r.body.code, 'CONTRATO_CANCELADO');
  r = await call(admin, 'POST', `/api/docs-email/multa/${x.multaA}`, { to: 'x@exemplo.test' });
  assert.equal(r.body.code, 'MODELO_OBRIGATORIO');
  assert.equal(enviados.length, n);
  assert.equal(D.MAX_PDF_BYTES, mailer.MAX_ATTACHMENTS_BYTES, 'limite do anexo = limite do mailer (10 MB)');
  // falha do servidor de e-mail: 502, registrado como falha, auditoria própria, nada no histórico de enviados
  falhar = 'Servidor SMTP não encontrado. Confira o endereço.';
  r = await call(admin, 'POST', `/api/docs-email/os/${x.osB}`, { to: 'falha@exemplo.test' });
  falhar = null;
  assert.equal(r.status, 502); assert.match(r.body.error, /não foi enviado/);
  const reg = db.prepare("SELECT * FROM doc_emails WHERE to_email = 'falha@exemplo.test'").get();
  assert.equal(reg.ok, 0); assert.match(reg.error, /SMTP/);
  assert.equal(audits('documento.email_falhou').at(-1).detail.para, 'falha@exemplo.test');
});

test('203 duplo clique e reenvio: um só e-mail; reenviar exige confirmação', async () => {
  simulado();
  const n = enviados.length;
  atraso = 150;
  const [a, b] = await Promise.all([call(admin, 'POST', `/api/docs-email/requisicao/${x.reqB}`, { to: 'duplo@exemplo.test' }), call(admin, 'POST', `/api/docs-email/requisicao/${x.reqB}`, { to: 'duplo@exemplo.test' })]);
  atraso = 0;
  assert.deepEqual([a.status, b.status].sort(), [200, 409], `duplo clique: ${a.status} e ${b.status}`);
  assert.equal([a, b].find((r) => r.status === 409).body.code, 'ENVIO_EM_ANDAMENTO');
  assert.equal(enviados.length, n + 1, 'saiu um e-mail só');
  // logo depois, o mesmo documento para o mesmo destinatário: pede confirmação
  const de_novo = await call(admin, 'POST', `/api/docs-email/requisicao/${x.reqB}`, { to: 'DUPLO@exemplo.test' });
  assert.equal(de_novo.status, 409); assert.equal(de_novo.body.code, 'ENVIO_REPETIDO');
  assert.equal(enviados.length, n + 1);
  ok(await call(admin, 'POST', `/api/docs-email/requisicao/${x.reqB}`, { to: 'duplo@exemplo.test', confirmar_reenvio: true }), 'reenvio confirmado');
  assert.equal(enviados.length, n + 2);
  ok(await call(admin, 'POST', `/api/docs-email/requisicao/${x.reqB}`, { to: 'outro@exemplo.test' }), 'outro destinatário não é repetição');
  assert.equal(db.prepare("SELECT COUNT(*) FROM doc_emails WHERE kind = 'requisicao' AND ref_id = ? AND ok = 1").pluck().get(x.reqB), 3);
});

test('203 (P-179b) e-mail do portal: empresa conhecida pelo contexto leva o nome dela; SAL e sem contexto ficam iguais', async () => {
  const E = await import('../src/core/email-empresa-203.js');
  const msg = { to: 'x@exemplo.test', subject: '123456 é o seu código de acesso à SAL', text: 'Seu código de acesso à Área do cliente da SAL é: 123456\n\na SAL nunca pede o código.\n\nSAL Aluguel de Carros' };
  assert.equal(E.comEmpresa(1, msg), msg, 'empresa 1 (SAL): a mesma mensagem');
  assert.equal(E.comEmpresa(null, msg), msg, 'sem contexto: a mesma mensagem');
  assert.equal(E.comEmpresa(999, msg), msg, 'empresa que não existe: a mesma mensagem');
  const b = E.comEmpresa(2, msg);
  assert.equal(b.companyId, 2);
  assert.equal(b.subject, '123456 é o seu código de acesso à Locadora Bandeirante Ficticia');
  assert.doesNotMatch(b.text, /SAL/); assert.match(b.text, /Locadora Bandeirante Ficticia$/);
  assert.equal(E.textoDaEmpresa(2, 'SALDO e SALA não mudam; a SAL muda.'), 'SALDO e SALA não mudam; a Locadora Bandeirante Ficticia muda.');
  // pelo mailer: empresa 2 não leva o logo da SAL; empresa 1 leva
  simulado();
  await mailer.sendMail(E.comEmpresa(2, msg));
  assert.ok(!enviados.at(-1).montada.html || !/sal-logo/.test(enviados.at(-1).montada.html), 'sem a marca SAL em e-mail de outra empresa');
  assert.equal(enviados.at(-1).montada.from.name, 'Locadora Bandeirante Ficticia');
  await mailer.sendMail(E.comEmpresa(1, msg));
  assert.match(enviados.at(-1).montada.html, /sal-logo/);
  // os pontos do portal usam a empresa da conta / do pedido / de quem testa
  for (const [arq, re] of [['src/portal/accounts.js', /sendMail\(comEmpresa\(a\.company_id/g], ['src/portal/acesso.js', /sendMail\(comEmpresa\(company_id/g], ['src/portal/routes.js', /sendMail\(\{ companyId: cid\(req\)/g]]) {
    assert.ok((fs.readFileSync(arq, 'utf8').match(re) || []).length >= 1, `${arq} informa a empresa`);
  }
});
