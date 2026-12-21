// Frente 173 — e-mails do SMTP com a marca SAL: multipart/alternative (texto igual + HTML com o logo oficial por cid),
// Pantanal/empresa ≠ 1 sem a marca, opção para desligar e a mensagem MIME montada de verdade (nodemailer, sem rede).
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-f173m-'));

let mailer, marcaMail, nodemailer;
const sent = [];
const TEXTO = 'Olá, Maria!\n\nSua fatura nº 12 está em https://exemplo.com.br/f/abc.\nValor: R$ 100,00 <confira>\n\nSAL Aluguel de Carros';

before(async () => {
  await import('../src/db.js');
  const { runMigrations } = await import('../src/core/migrate.js');
  mailer = await import('../src/core/mailer.js');
  marcaMail = await import('../src/core/mailer-marca.js');
  nodemailer = (await import('nodemailer')).default;
  runMigrations();
  mailer.saveMailSettings({ host: 'email-ssl.com.br', port: 465, from: 'site@aluguenasal.com.br', from_name: 'SAL Aluguel de Carros' });
  mailer._setMailer(async (m, message) => { sent.push({ ...m, message }); return { sent: true }; });
});
after(() => mailer._setMailer(null));

/** Monta a mensagem MIME real (nodemailer streamTransport, sem rede). */
async function mime(message) {
  const t = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'unix' });
  const info = await t.sendMail(message);
  return info.message.toString('utf8');
}

test('padrão: marca ligada; e-mail da SAL sai com texto IGUAL + HTML com o logo por cid e rodapé', async () => {
  assert.equal(mailer.mailSettings().html_marca, true);
  await mailer.sendMail({ to: 'maria@example.com', subject: 'Fatura nº 12', text: TEXTO });
  const m = sent.at(-1);
  assert.equal(m.text, TEXTO, 'o que os módulos recebem continua igual');
  const msg = m.message;
  assert.equal(msg.text, TEXTO, 'texto idêntico');
  assert.match(msg.html, /<img src="cid:sal-logo@aluguenasal"/);
  assert.match(msg.html, /width="176"/); assert.match(msg.html, /height:auto/);
  assert.match(msg.html, /padding:24px/, 'área de segurança 3x (176/22 = 8 → 24 px)');
  assert.match(msg.html, /#B62025/); assert.doesNotMatch(msg.html, /#ff0000|#e30613/i);
  assert.match(msg.html, /<strong[^>]*>SAL Aluguel de Carros<\/strong>/, 'rodapé com o nome da empresa');
  assert.match(msg.html, /R\$ 100,00 &lt;confira&gt;/, 'texto escapado no HTML');
  assert.match(msg.html, /<a href="https:\/\/exemplo\.com\.br\/f\/abc"[^>]*>https:\/\/exemplo\.com\.br\/f\/abc<\/a>\./, 'link sem o ponto final');
  const logo = msg.attachments.find((a) => a.cid === 'sal-logo@aluguenasal');
  assert.ok(logo); assert.equal(logo.contentType, 'image/png'); assert.equal(logo.contentDisposition, 'inline');
  assert.ok(logo.content.equals(fs.readFileSync(path.resolve('public/marca/sal-logo-email.png'))));
  // a mensagem MIME de verdade: multipart/alternative com text/plain + (related: text/html + png inline)
  const raw = await mime(msg);
  assert.match(raw, /Content-Type: multipart\/alternative/);
  assert.match(raw, /Content-Type: text\/plain/);
  assert.match(raw, /Content-Type: multipart\/related/);
  assert.match(raw, /Content-Type: text\/html/);
  assert.match(raw, /Content-Type: image\/png/);
  assert.match(raw, /Content-Id: <sal-logo@aluguenasal>/i);
  assert.match(raw, /From: SAL Aluguel de Carros <site@aluguenasal\.com\.br>/);
});

test('o PNG do logo é o SVG oficial rasterizado: proporção do vetor preservada, PNG válido, fundo branco', () => {
  const png = fs.readFileSync(path.resolve('public/marca/sal-logo-email.png'));
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  const w = png.readUInt32BE(16); const h = png.readUInt32BE(20);
  assert.equal(w, 352); // 2x a largura de exibição (176 px), nítido em tela retina
  const svg = fs.readFileSync(path.resolve('public/marca/sal-logo.svg'), 'utf8');
  const [, , vw, vh] = svg.match(/viewBox="([^"]+)"/)[1].split(/\s+/).map(Number);
  assert.ok(Math.abs(w / h - vw / vh) < 0.01, `proporção ${w / h} × ${vw / vh}`);
});

test('anexos do módulo continuam junto com o logo; quem lê sem HTML recebe o texto de sempre', async () => {
  await mailer.sendMail({ to: 'a@example.com', subject: 'Medição', text: 'Segue a medição.', attachments: [{ filename: 'medicao.pdf', content: Buffer.from('%PDF-1.4'), contentType: 'application/pdf' }] });
  const m = sent.at(-1);
  assert.equal(m.attachments.length, 1, 'o fake ainda recebe só os anexos do módulo');
  assert.deepEqual(m.message.attachments.map((a) => a.filename), ['medicao.pdf', 'sal-logo-email.png']);
  const raw = await mime(m.message);
  assert.match(raw, /multipart\/mixed/); assert.match(raw, /application\/pdf/); assert.match(raw, /multipart\/alternative/);
});

test('Pantanal (emissor, nome ou e-mail do remetente) e empresa ≠ 1 saem sem a marca SAL: só o texto', async () => {
  await mailer.sendMail({ to: 'b@example.com', subject: 'Fatura', text: TEXTO, companyId: 1, emissor: ['PANTANAL LOCADORA LTDA'] });
  assert.equal(sent.at(-1).message.html, undefined); assert.equal(sent.at(-1).message.attachments, undefined);
  await mailer.sendMail({ to: 'b@example.com', subject: 'Fatura', text: TEXTO, companyId: 2 });
  assert.equal(sent.at(-1).message.html, undefined);
  mailer.saveMailSettings({ from_name: 'Pantanal Locadora' });
  await mailer.sendMail({ to: 'b@example.com', subject: 'Teste', text: TEXTO });
  assert.equal(sent.at(-1).message.html, undefined);
  mailer.saveMailSettings({ from_name: 'Atendimento', from: 'contato@pantanallocadora.com.br' });
  await mailer.sendMail({ to: 'b@example.com', subject: 'Teste', text: TEXTO });
  assert.equal(sent.at(-1).message.html, undefined);
  const raw = await mime(sent.at(-1).message);
  assert.doesNotMatch(raw, /multipart|text\/html|sal-logo/);
  mailer.saveMailSettings({ from_name: 'SAL Aluguel de Carros', from: 'site@aluguenasal.com.br' });
  // nome do remetente sem "SAL": o rodapé usa o nome oficial
  mailer.saveMailSettings({ from_name: 'Atendimento' });
  await mailer.sendMail({ to: 'b@example.com', subject: 'Teste', text: 'oi' });
  assert.match(sent.at(-1).message.html, /<strong[^>]*>SAL Aluguel de Carros<\/strong>/);
  mailer.saveMailSettings({ from_name: 'SAL Aluguel de Carros' });
});

test('opção nos ajustes do e-mail desliga a versão HTML (volta ao texto simples) e liga de novo', async () => {
  assert.equal(mailer.saveMailSettings({ html_marca: false }).html_marca, false);
  await mailer.sendMail({ to: 'c@example.com', subject: 'X', text: TEXTO });
  assert.equal(sent.at(-1).message.html, undefined);
  assert.equal(sent.at(-1).message.text, TEXTO);
  assert.equal(mailer.saveMailSettings({ html_marca: true }).html_marca, true);
  await mailer.sendMail({ to: 'c@example.com', subject: 'X', text: TEXTO });
  assert.ok(sent.at(-1).message.html);
});

test('montarEmail isolado e a tela de ajustes tem a opção', () => {
  const m = marcaMail.montarEmail({ text: 'a\nb', companyId: 1, emissor: ['SAL ALUGUEL DE CARROS LTDA'] });
  assert.equal(m.text, 'a\nb'); assert.match(m.html, /a<br>\nb/); assert.equal(m.inline.length, 1);
  assert.equal(marcaMail.montarEmail({ text: 'x', ligado: false }).html, null);
  const html = fs.readFileSync(path.resolve('public/index.html'), 'utf8');
  assert.match(html, /name="smtp_html_marca"/);
  const app = fs.readFileSync(path.resolve('public/app.js'), 'utf8');
  assert.match(app, /html_marca: f\.elements\.smtp_html_marca\.checked/);
});

test('quem chama passa a empresa/emissor (Pantanal não leva a marca nos e-mails de fatura, medição, contrato e notificação)', () => {
  const src = (p) => fs.readFileSync(path.resolve(p), 'utf8');
  assert.match(src('src/faturamento.js'), /sendMail\(\{ companyId: cid, emissor: \[x\.entity_razao, x\.entity_fantasia\]/);
  assert.match(src('src/juridico-gestao.js'), /sendMail\(\{ companyId: cid, emissor: \[ent\.razao, ent\.fantasia\]/);
  assert.equal((src('src/fleet-master/store.js').match(/sendMail\(\{ companyId: cid, emissor: \[em\?\.razao, em\?\.fantasia\]/g) || []).length, 2);
});
