// Frente 179 (P-176a) — logo próprio da empresa (frente 176) nos lugares que faltavam: e-mails (src/core/mailer-marca.js),
// página pública de assinatura do contrato e do aditivo, página simples do link (src/contracts/routes.js) e relatório
// da contabilidade (src/contabilidade.js). Regras conferidas em cada lugar:
//   - documento da SAL: logo OFICIAL, igual a antes (nada muda);
//   - empresa/CNPJ de outra marca COM logo próprio: sai o logo dela — e nada da marca SAL (nem logo, nem vermelho);
//   - outra marca SEM logo próprio: nada (como antes);
//   - o logo de uma empresa nunca aparece em documento de outra.
// Dados 100% fictícios. Sem rede (o e-mail é só montado; a página pública roda num servidor local do teste).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-179-logo-'));
delete process.env.SMTP_HOST; delete process.env.SMTP_URL;

let db, S, mailer, mm, ct, server, base, entSal, entPan;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const admin2 = U(5, 'admin', 2);
const semPerm = U(2, 'agent', 1, '[]');
const lion = { type: 'lion' };
const now = () => Math.floor(Date.now() / 1000);
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

// PNG de verdade (8 bits RGB), gerado aqui: cada empresa com uma cor, para dar para distinguir os arquivos
function png(w, h, cor) {
  const crc = (b) => { let c; let x = 0xffffffff; for (const v of b) { c = (x ^ v) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; x = (x >>> 8) ^ c; } return (x ^ 0xffffffff) >>> 0; };
  const chunk = (tipo, dados) => { const len = Buffer.alloc(4); len.writeUInt32BE(dados.length); const corpo = Buffer.concat([Buffer.from(tipo), dados]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(corpo)); return Buffer.concat([len, corpo, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * (w * 3 + 1) + 1 + x * 3; raw[i] = cor[0]; raw[i + 1] = cor[1]; raw[i + 2] = cor[2]; }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const PNG_PAN = png(240, 80, [20, 110, 60]);   // logo fictício da "Pantanal" (CNPJ de outra marca dentro da empresa 1)
const PNG_LIC = png(200, 300, [30, 60, 150]);  // logo fictício da licenciada (empresa 2), bem mais alto que largo
const URI = (b) => `data:image/png;base64,${b.toString('base64')}`;
const SAL_SVG = '<div class="sal-marca"><svg';
const VERMELHO = /#B62025/i;

const TOKENS = {};
function contrato(numero, { company = 1, razao, status = 'aceito', vence = 3600 }) {
  const token = crypto.randomBytes(24).toString('base64url');
  const html = `<h1>CONTRATO FICTÍCIO ${numero}</h1><p>Cláusula de teste.</p>`;
  const t = now();
  const id = Number(db.prepare(`INSERT INTO contracts (company_id, number, reservation_id, reservation_version, reservation_hash, template_version, status, data_json, html, sha256, total_cents, link_hash, link_expires_at, accepted_at, created_by, created_at, updated_at)
    VALUES (?, ?, ?, 1, 'hash-ficticio', 1, ?, ?, ?, ?, 10000, ?, ?, ?, 1, ?, ?)`)
    .run(company, numero, TOKENS.reserva, status, JSON.stringify({ empresa: { razao }, cliente: { doc: '52998224725' } }), html, sha(html), sha(token), t + vence, status === 'aceito' ? t : null, t, t).lastInsertRowid);
  return { id, token, html };
}
const pagina = async (url) => { const r = await fetch(`${base}${url}`); return { status: r.status, html: await r.text() }; };

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  S = await import('../src/sistema-176.js');
  mailer = await import('../src/core/mailer.js');
  mm = await import('../src/core/mailer-marca.js');
  ct = await import('../src/contabilidade.js');
  for (const [id, nome] of [[2, 'Licenciada Ficticia'], [3, 'Outra Sem Logo']]) db.prepare('INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (?, ?, ?, 0)').run(id, nome, `c179-${id}`);
  for (const a of [admin, semPerm, admin2, U(6, 'admin', 3)]) db.prepare("INSERT OR REPLACE INTO users (id, name, username, password_hash, role, company_id, permissions) VALUES (?, ?, ?, 'x', ?, ?, ?)").run(a.user.id, a.user.name, `u179l${a.user.id}`, a.user.role, a.user.company_id, a.user.permissions);
  const t = now();
  db.prepare('UPDATE legal_entities SET is_default = 0 WHERE company_id = 1').run();
  entSal = Number(db.prepare("INSERT INTO legal_entities (company_id, razao, fantasia, cnpj, active, is_default, created_at, updated_at) VALUES (1, 'SAL Matriz Ficticia Ltda', 'SAL Matriz', '11222333000181', 1, 1, ?, ?)").run(t, t).lastInsertRowid);
  entPan = Number(db.prepare("INSERT INTO legal_entities (company_id, razao, fantasia, cnpj, active, is_default, created_at, updated_at) VALUES (1, 'Pantanal Locadora Ficticia', 'Pantanal', '11444777000161', 1, 0, ?, ?)").run(t, t).lastInsertRowid);
  db.prepare("INSERT INTO legal_entities (company_id, razao, fantasia, cnpj, active, is_default, created_at, updated_at) VALUES (2, 'Licenciada Ficticia Ltda', 'Licenciada', '19131243000197', 1, 1, ?, ?)").run(t, t);
  // uma reserva fictícia só para as chaves estrangeiras dos contratos de teste
  TOKENS.reserva = Number(db.prepare("INSERT INTO reservation_requests (company_id, code, customer_name, input_json, quote_json, quote_hash, total_cents, created_by_type, created_at, updated_at) VALUES (1, 'R179', 'Cliente Fictício', '{}', '{}', 'hash-ficticio', 10000, 'user', ?, ?)").run(t, t).lastInsertRowid);
  // logos próprios: CNPJ Pantanal (empresa 1) e a licenciada inteira (empresa 2). A empresa 3 fica sem logo.
  S.salvarLogo(1, admin, { entityId: entPan, buffer: PNG_PAN });
  S.salvarLogo(2, admin2, { buffer: PNG_LIC });

  const express = (await import('express')).default;
  const { mountPublicContracts } = await import('../src/contracts/routes.js');
  const app = express();
  app.use(express.json());
  mountPublicContracts(app, { note: () => {} });
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());

test('179 logo: a marca SAL oficial continua sem poder ser trocada; só quem gerencia empresas cadastra logo', () => {
  assert.throws(() => S.salvarLogo(1, admin, { entityId: entSal, buffer: PNG_PAN }), (e) => e.code === 'MARCA_SAL');
  assert.throws(() => S.salvarLogo(1, admin, { buffer: PNG_PAN }), (e) => e.code === 'MARCA_SAL');
  assert.throws(() => S.salvarLogo(1, semPerm, { entityId: entPan, buffer: PNG_PAN }), (e) => e.status === 403);
  assert.throws(() => S.salvarLogo(1, lion, { entityId: entPan, buffer: PNG_PAN }), (e) => e.status === 403);
  assert.throws(() => S.salvarLogo(2, admin2, { entityId: entPan, buffer: PNG_LIC }), (e) => e.status === 404, 'CNPJ de outra empresa não é enxergado');
});

test('179 e-mail: SAL sai com a marca oficial; outra marca com logo próprio sai com o logo DELA; sem logo, só texto', () => {
  const texto = 'Olá!\n\nSegue o documento: https://exemplo.test/doc/1\n\nObrigado.';
  const msg = (extra) => mailer.buildMessage({ to: 'cliente@exemplo.test', subject: 'Teste', text: texto, ...extra });
  // SAL: como antes (logo oficial por cid, vermelho oficial)
  const sal = msg({ companyId: 1, emissor: ['SAL Matriz Ficticia Ltda'] });
  assert.ok(sal.html.includes(`cid:${mm.LOGO_CID}`) && VERMELHO.test(sal.html));
  assert.ok(!sal.html.includes(mm.LOGO_PROPRIO_CID));
  assert.deepEqual(sal.attachments.map((a) => a.cid), [mm.LOGO_CID]);
  assert.deepEqual(sal.attachments[0].content, fs.readFileSync('public/marca/sal-logo-email.png'), 'o PNG oficial, sem alteração');
  // Pantanal (CNPJ de outra marca na empresa 1) com logo próprio
  const pan = msg({ companyId: 1, emissor: ['Pantanal Locadora Ficticia'] });
  assert.equal(pan.text, texto, 'o texto é o mesmo de sempre');
  assert.ok(pan.html.includes(`cid:${mm.LOGO_PROPRIO_CID}`), 'logo próprio no topo');
  assert.ok(!pan.html.includes(mm.LOGO_CID) && !VERMELHO.test(pan.html) && !/SAL Aluguel/i.test(pan.html), 'nada da marca SAL no e-mail de outra empresa');
  assert.match(pan.html, /width="176" height="59"/, 'mesma largura do logo SAL (176 px), altura proporcional');
  assert.ok(pan.html.includes('<a href="https://exemplo.test/doc/1"'), 'links continuam clicáveis');
  assert.ok(pan.html.includes('<strong style="color:#1a1a1a">Pantanal Locadora Ficticia</strong>'), 'rodapé com o nome de quem emite');
  assert.equal(pan.attachments.length, 1);
  assert.deepEqual([pan.attachments[0].cid, pan.attachments[0].contentType, pan.attachments[0].contentDisposition, pan.attachments[0].filename], [mm.LOGO_PROPRIO_CID, 'image/png', 'inline', 'logo.png']);
  assert.deepEqual(pan.attachments[0].content, PNG_PAN, 'o arquivo do logo cadastrado, inteiro');
  // anexo do usuário continua indo junto, antes do logo
  const comAnexo = msg({ companyId: 1, emissor: ['Pantanal Locadora Ficticia'], attachments: [{ filename: 'fatura.pdf', content: Buffer.from('%PDF-1.4 ficticio'), contentType: 'application/pdf' }] });
  assert.deepEqual(comAnexo.attachments.map((a) => a.filename), ['fatura.pdf', 'logo.png']);
  // licenciada (empresa 2): o logo da empresa vale para qualquer emissor dela; logo alto é limitado na altura
  const lic = msg({ companyId: 2 });
  assert.ok(lic.html.includes(`cid:${mm.LOGO_PROPRIO_CID}`) && !lic.html.includes(mm.LOGO_CID) && !VERMELHO.test(lic.html));
  assert.match(lic.html, /width="88" height="132"/, 'logo alto: no máximo 132 px de altura, proporção mantida');
  assert.deepEqual(lic.attachments[0].content, PNG_LIC);
  assert.ok(!/<strong/.test(lic.html), 'sem nome do emissor informado, sem rodapé (o nome "SAL" do remetente não entra)');
  // empresa 3 (sem logo): só texto, como antes
  const sem = msg({ companyId: 3, emissor: ['Outra Sem Logo'] });
  assert.equal(sem.html, undefined);
  assert.equal(sem.attachments, undefined);
  assert.equal(sem.text, texto);
  // o logo de uma empresa não vaza para a outra
  assert.notDeepEqual(pan.attachments[0].content, lic.attachments[0].content);
  // opção "e-mails com a marca" desligada: ninguém leva HTML
  const setSetting = (k, v) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, v);
  setSetting('smtp_html_marca', '0');
  assert.equal(msg({ companyId: 1, emissor: ['Pantanal Locadora Ficticia'] }).html, undefined);
  assert.equal(msg({ companyId: 1 }).html, undefined);
  setSetting('smtp_html_marca', '1');
  assert.ok(msg({ companyId: 1, emissor: ['Pantanal Locadora Ficticia'] }).html);
});

test('179 página pública do contrato: SAL = logo oficial; outra marca = logo próprio (assinatura, aceito e link vencido); texto intacto', async () => {
  const kSal = contrato('CT-SAL-1', { razao: 'SAL Matriz Ficticia Ltda' });
  const kPan = contrato('CT-PAN-1', { razao: 'Pantanal Locadora Ficticia' });
  const kPanPend = contrato('CT-PAN-2', { razao: 'Pantanal Locadora Ficticia', status: 'emitido' });
  const kPanVenc = contrato('CT-PAN-3', { razao: 'Pantanal Locadora Ficticia', vence: -10 });
  const kSalVenc = contrato('CT-SAL-2', { razao: 'SAL Matriz Ficticia Ltda', vence: -10 });
  const kLic = contrato('CT-LIC-1', { company: 2, razao: 'Licenciada Ficticia Ltda', status: 'emitido' });
  const kSem = contrato('CT-SEM-1', { company: 3, razao: 'Outra Sem Logo' });
  const kSemVenc = contrato('CT-SEM-2', { company: 3, razao: 'Outra Sem Logo', vence: -10 });
  // SAL: como antes
  const sal = await pagina(`/contrato/${kSal.token}`);
  assert.equal(sal.status, 200);
  assert.ok(sal.html.includes(`<main class="ct-page">${SAL_SVG}`) && sal.html.includes('sal-marca-faixa'));
  assert.ok(!sal.html.includes('marca-propria'));
  // Pantanal aceito: logo próprio no topo, texto do contrato intacto, nada da SAL
  const pan = await pagina(`/contrato/${kPan.token}`);
  assert.equal(pan.status, 200);
  assert.ok(pan.html.includes(`<main class="ct-page"><div class="sal-marca marca-propria"><img alt="" src="${URI(PNG_PAN)}"></div>`), 'logo próprio acima do texto');
  assert.ok(pan.html.includes(kPan.html), 'texto do contrato (com SHA-256) não muda');
  assert.ok(!pan.html.includes('<svg') && !pan.html.includes('<div class="sal-marca-faixa"'), 'sem o logo nem a faixa da SAL');
  // Pantanal para assinar: logo próprio + formulário de aceite com o botão neutro (não o vermelho da SAL)
  const pend = await pagina(`/contrato/${kPanPend.token}`);
  assert.equal(pend.status, 200);
  assert.ok(pend.html.includes('marca-propria') && pend.html.includes(URI(PNG_PAN)) && !pend.html.includes('<svg'));
  assert.match(pend.html, /<form id="acc"/);
  assert.match(pend.html, /background:#111;color:#fff;cursor:pointer">Aceitar contrato/);
  // licenciada: o logo dela (e não o da Pantanal nem o da SAL)
  const lic = await pagina(`/contrato/${kLic.token}`);
  assert.ok(lic.html.includes(URI(PNG_LIC)) && !lic.html.includes(URI(PNG_PAN)) && !lic.html.includes('<svg'));
  // empresa sem logo: nenhum logo, como antes
  const sem = await pagina(`/contrato/${kSem.token}`);
  assert.equal(sem.status, 200);
  assert.ok(!sem.html.includes('<svg') && !sem.html.includes('<div class="sal-marca'));
  // página simples (link vencido): a marca é a do documento
  const panV = await pagina(`/contrato/${kPanVenc.token}`);
  assert.equal(panV.status, 410);
  assert.ok(panV.html.includes(`<div class="box"><div class="sal-marca marca-propria"><img alt="" src="${URI(PNG_PAN)}"></div><h2>Link vencido</h2>`));
  assert.ok(!panV.html.includes('<svg') && !panV.html.includes('border-top:4px solid') && !panV.html.includes('<div class="sal-marca-faixa"'), 'documento de outra marca: sem o logo, sem o fio e sem a borda vermelha da SAL');
  const salV = await pagina(`/contrato/${kSalVenc.token}`);
  assert.equal(salV.status, 410);
  assert.ok(salV.html.includes(`<div class="box">${SAL_SVG}`) && VERMELHO.test(salV.html), 'documento da SAL: marca oficial, como antes');
  const semV = await pagina(`/contrato/${kSemVenc.token}`);
  assert.equal(semV.status, 410);
  assert.ok(!semV.html.includes('<svg') && !semV.html.includes('<div class="sal-marca') && !VERMELHO.test(semV.html), 'outra marca sem logo: página sem marca nenhuma');
  // link inválido (não há documento): continua a página da plataforma, como antes
  const inv = await pagina('/contrato/token-que-nao-existe-com-mais-de-trinta-letras');
  assert.equal(inv.status, 404);
  assert.ok(inv.html.includes(`<div class="box">${SAL_SVG}`));
  // o aceite público continua funcionando igual (documento errado é recusado)
  const r = await fetch(`${base}/api/public/contracts/${kPanPend.token}/accept`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ doc: '11144477735', agree: true }) });
  assert.equal(r.status, 400);
  // retirar o logo da Pantanal: a página volta a não ter logo (e nunca cai na marca SAL)
  S.removerLogo(1, admin, { entityId: entPan });
  const depois = await pagina(`/contrato/${kPan.token}`);
  assert.ok(!depois.html.includes('marca-propria') && !depois.html.includes('<svg'));
  assert.equal(mailer.buildMessage({ to: 'c@exemplo.test', subject: 'x', text: 't', companyId: 1, emissor: ['Pantanal Locadora Ficticia'] }).html, undefined, 'e-mail volta a ser só texto');
  S.salvarLogo(1, admin, { entityId: entPan, buffer: PNG_PAN });
});

test('179 página pública do aditivo: mesma regra do contrato', async () => {
  const k = db.prepare("SELECT id FROM contracts WHERE number = 'CT-PAN-1'").get();
  const token = crypto.randomBytes(24).toString('base64url');
  const html = '<h1>ADITIVO FICTÍCIO</h1>';
  const t = now();
  db.prepare(`INSERT INTO contract_amendments (company_id, contract_id, seq, number, type, description, effective_date, data_json, html, sha256, status, link_hash, link_expires_at, accepted_at, created_by, created_at, updated_at)
    VALUES (1, ?, 1, 'CT-PAN-1 — Aditivo 1', 'outro', 'teste', '2026-12-22', ?, ?, ?, 'aceito', ?, ?, ?, 1, ?, ?)`).run(k.id, JSON.stringify({ empresa: { razao: 'Pantanal Locadora Ficticia' }, cliente: { doc: '52998224725' } }), html, sha(html), sha(token), t + 3600, t, t, t);
  const p = await pagina(`/aditivo/${token}`);
  assert.equal(p.status, 200);
  assert.ok(p.html.includes(`<main class="ct-page"><div class="sal-marca marca-propria"><img alt="" src="${URI(PNG_PAN)}"></div>`));
  assert.ok(p.html.includes(html) && !p.html.includes('<svg'));
});

test('179 relatório da contabilidade (imprimir): SAL = logo oficial; CNPJ de outra marca e licenciada = logo próprio', () => {
  const rel = (cid, actor, b) => ct.reportFile(cid, actor, 'balancete', 'html', { from: '2026-12-01', to: '2026-12-31', ...b }).body;
  const sal = rel(1, admin, { entity_id: entSal });
  assert.ok(sal.includes(SAL_SVG) && sal.includes('<div class="sal-marca-faixa"') && !sal.includes('marca-propria'));
  const consolidado = rel(1, admin, {});
  assert.ok(consolidado.includes(SAL_SVG), 'consolidado da empresa 1 (SAL): marca oficial, como antes');
  const pan = rel(1, admin, { entity_id: entPan });
  assert.ok(pan.includes(`<div class="sal-marca marca-propria"><img alt="" src="${URI(PNG_PAN)}"></div>`), 'relatório do CNPJ Pantanal: logo próprio');
  assert.ok(!pan.includes('<svg') && !pan.includes('<div class="sal-marca-faixa"'), 'sem logo nem faixa da SAL');
  assert.match(pan, /<h1>Balancete/);
  const lic = rel(2, admin2, {});
  assert.ok(lic.includes(URI(PNG_LIC)) && !lic.includes(URI(PNG_PAN)) && !lic.includes('<svg'));
  const sem = rel(3, U(6, 'admin', 3), {});
  assert.ok(!sem.includes('<svg') && !sem.includes('<div class="sal-marca'), 'empresa sem logo: relatório sem marca, como antes');
  // permissão e Lion: o relatório continua só para quem pode
  assert.throws(() => rel(1, semPerm, {}));
  assert.throws(() => rel(1, lion, {}));
  assert.throws(() => rel(2, admin2, { entity_id: entPan }), 'CNPJ de outra empresa não entra no relatório');
});
