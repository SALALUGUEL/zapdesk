// Frente 184 — vistoria completa: assinatura do cliente na tela (ou recusa), vistoria travada depois da assinatura,
// laudo em PDF (com fotos e assinatura), envio do PDF pelo WhatsApp (só pessoa) e rascunho de cobrança de avaria
// (valor em branco, um por vistoria, confirma só quem tem faturamento.emitir, pelo caminho de cobrança que já existe).
// Dados fictícios. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-184-'));

let db, F, VI, V, EMP, CRM, server, base;
const U = (id, role = 'agent', permissions = [], company_id = 1) => ({ type: 'user', user: { id, name: `Pessoa ${id}`, role, company_id, permissions: JSON.stringify(permissions) } });
const admin = U(1, 'admin');
const frota = U(2, 'agent', ['frota.ver', 'frota.editar']);                       // faz vistoria, não é do financeiro
const financeiro = U(3, 'agent', ['frota.ver', 'faturamento.ver', 'faturamento.emitir']);
const soVe = U(4, 'agent', ['frota.ver']);
const restrito = U(5, 'agent', ['frota.ver', 'frota.editar', 'faturamento.ver', 'faturamento.emitir']);
const semFrota = U(6, 'agent', ['-frota.ver']);                                 // perfil sem acesso à frota (172: "-permissão" tira a padrão)
const outraEmpresa = U(7, 'admin', [], 2);
const LION = { type: 'lion' };

// PNG RGBA 8 bits (o que o <canvas> gera): fundo branco e, se traco, uma faixa preta na diagonal
function png(w = 300, h = 120, traco = true) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type, 'latin1'), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc((w * 4 + 1) * h, 255);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    if (traco) for (let d = 0; d < 4; d++) { const x = Math.min(w - 1, Math.floor((y / h) * (w - 8)) + d); const o = y * (w * 4 + 1) + 1 + x * 4; raw[o] = 0; raw[o + 1] = 0; raw[o + 2] = 0; }
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
// "JPEG" só com o cabeçalho (passa na conferência de tipo da foto; não é uma imagem de verdade)
const jpg = (n = 1) => ({ originalname: `f${n}.jpg`, buffer: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]), Buffer.alloc(200, n)]) });
const fotoPng = (n = 1) => ({ originalname: `f${n}.png`, buffer: png(160 + n, 120) });

let seq = 0;
function carro(extra = {}) { seq += 1; return F.createVehicle(1, admin, { plate: `VST${seq % 10}A${String(seq).padStart(2, '0')}`, brand: 'Fiat', model: 'Mobi', km: 1000, ...extra }); }
/** Carro com locação em aberto, vistoria de saída e de devolução (com 2 itens que pioraram). */
function locacaoComDevolucao(extra = {}, useExtra = {}) {
  const v = carro(extra);
  const useId = F.startUse(1, admin, v.id, { customer_name: 'Cliente Ficticio', phone: '65999990000', doc: '52998224725', contract_ref: 'CT-184', ...useExtra }).with.id;
  const saida = VI.createInspection(1, admin, v.id, { kind: 'saida', km: 1000, fuel: 8, items: JSON.stringify({ lataria: 'ok', pneus: 'ok', estepe: 'ok', tapetes: 'ok' }) });
  const dev = VI.createInspection(1, admin, v.id, { kind: 'devolucao', km: 1500, fuel: 4, customer_name: 'Cliente Ficticio',
    items: JSON.stringify({ lataria: { s: 'avaria', n: 'porta traseira amassada' }, pneus: 'ok', estepe: 'falta', tapetes: 'ok' }) }, [fotoPng(1), jpg(2)]);
  return { v, useId, saida, dev };
}
const is = (status, code) => (err) => { assert.equal(err.status || (err.name === 'PermissionError' ? 403 : 400), status, err.message); if (code) assert.equal(err.code, code); return true; };

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  F = await import('../src/frota/store.js');
  VI = await import('../src/frota/vistoria.js');
  V = await import('../src/frota/vistoria-184.js');
  EMP = await import('../src/empresas.js');
  CRM = await import('../src/crm/customers.js');
  for (const a of [admin, frota, financeiro, soVe, restrito, semFrota]) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id, permissions) VALUES (?, ?, ?, 'x', ?, 1, ?)").run(a.user.id, a.user.name, `u184_${a.user.id}`, a.user.role, a.user.permissions);
  }
  const R = await import('../src/frota/routes.js');
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: frota.user, 3: financeiro.user, 4: soVe.user, 5: restrito.user, 6: semFrota.user, 7: outraEmpresa.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/frota', R.frotaRouter({ auth, inspectionSender: null }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());
const http = async (user, method, url, body) => {
  const isForm = body instanceof FormData;
  const res = await fetch(base + url, { method, headers: { 'x-user': String(user), ...(body && !isForm ? { 'content-type': 'application/json' } : {}) }, body: body ? (isForm ? body : JSON.stringify(body)) : undefined });
  const ct = res.headers.get('content-type') || '';
  return { status: res.status, body: ct.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()), type: ct };
};
const formAssinatura = (buf, campos = {}) => { const fd = new FormData(); for (const [k, v] of Object.entries(campos)) fd.append(k, v); if (buf) fd.append('assinatura', new Blob([buf], { type: 'image/png' }), 'assinatura.png'); return fd; };

// ------------------------------------------------------------------ A) assinatura
test('184 A: assinatura do cliente fica guardada cifrada na pasta das fotos, com nome, documento, data e quem registrou', () => {
  const { dev } = locacaoComDevolucao();
  const antes = V.extras(1, frota, dev.id);
  assert.equal(antes.signature, null);
  assert.equal(antes.pode_assinar, true);
  assert.equal(antes.statement, V.STATEMENT_DEFAULT);
  const img = png();
  const x = V.signInspection(1, frota, dev.id, { signer_name: 'Cliente Ficticio', signer_doc: '529.982.247-25' }, { buffer: img });
  assert.equal(x.signature.status, 'assinada');
  assert.equal(x.signature.signer_name, 'Cliente Ficticio');
  assert.equal(x.signature.signer_doc, '529.982.247-25');
  assert.equal(x.signature.created_by_name, 'Pessoa 2');
  assert.ok(x.signature.created_at > 0);
  assert.equal(x.signature.statement, V.STATEMENT_DEFAULT, 'guarda o texto mostrado na hora');
  assert.equal(x.fechada, true);
  assert.equal(x.pode_assinar, false);
  const row = db.prepare('SELECT * FROM fleet_inspection_signatures WHERE inspection_id = ?').get(dev.id);
  const noDisco = fs.readFileSync(path.join(process.env.DATA_DIR, 'vistorias', row.file));
  assert.ok(!noDisco.includes(img.subarray(0, 8)), 'a imagem não fica legível no disco');
  assert.deepEqual(V.signatureImage(1, soVe, dev.id).buffer, img);
  assert.equal(VI.getInspection(1, dev.id).signature.status, 'assinada');
  assert.equal(VI.listInspections(1, dev.vehicle_id).find((i) => i.id === dev.id).signature, 'assinada');
  assert.throws(() => V.signInspection(1, frota, dev.id, { signer_name: 'Outra Pessoa' }, { buffer: img }), is(409, 'JA_ASSINADA'));
  assert.throws(() => V.refuseSignature(1, frota, dev.id, { reason: 'mudou de ideia' }), is(409, 'JA_ASSINADA'));
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'frota.vistoria_assinada' AND entity_id = ?").get(String(dev.id)));
});

test('184 A: assinatura inválida é recusada com mensagem em português (tipo, tamanho, em branco, sem nome, vistoria avulsa)', () => {
  const { v, saida } = locacaoComDevolucao();
  const nome = { signer_name: 'Cliente Ficticio' };
  assert.throws(() => V.signInspection(1, frota, saida.id, nome, { buffer: jpg(1).buffer }), is(400, 'ASSINATURA_INVALIDA'));
  assert.throws(() => V.signInspection(1, frota, saida.id, nome, { buffer: Buffer.concat([png(), Buffer.alloc(V.SIG_MAX_BYTES)]) }), is(400, 'ASSINATURA_GRANDE'));
  assert.throws(() => V.signInspection(1, frota, saida.id, nome, { buffer: png(300, 120, false) }), is(400, 'ASSINATURA_EM_BRANCO'));
  assert.throws(() => V.signInspection(1, frota, saida.id, nome, { buffer: png(50, 20) }), is(400, 'ASSINATURA_TAMANHO'));
  assert.throws(() => V.signInspection(1, frota, saida.id, nome, null), is(400, 'SEM_ASSINATURA'));
  assert.throws(() => V.signInspection(1, frota, saida.id, { signer_name: ' ' }, { buffer: png() }), is(400, 'NOME_OBRIGATORIO'));
  assert.throws(() => V.signInspection(1, frota, saida.id, { signer_name: 'Cliente', signer_doc: '12' }, { buffer: png() }), is(400, 'DOCUMENTO_INVALIDO'));
  const avulsa = VI.createInspection(1, admin, v.id, { kind: 'avulsa', items: JSON.stringify({ lataria: 'ok' }) });
  assert.throws(() => V.signInspection(1, frota, avulsa.id, nome, { buffer: png() }), is(400, 'TIPO_SEM_ASSINATURA'));
  assert.equal(db.prepare('SELECT COUNT(*) FROM fleet_inspection_signatures WHERE inspection_id IN (?, ?)').pluck().get(saida.id, avulsa.id), 0);
  assert.equal(V.signInspection(1, frota, saida.id, nome, { buffer: png() }).signature.signer_doc, null, 'documento é opcional');
});

test('184 A: cliente pode se recusar (com motivo); depois ainda pode assinar', () => {
  const { dev } = locacaoComDevolucao();
  assert.throws(() => V.refuseSignature(1, frota, dev.id, { reason: 'x' }), is(400, 'MOTIVO_OBRIGATORIO'));
  const r = V.refuseSignature(1, frota, dev.id, { reason: 'Cliente saiu com pressa', signer_name: 'Cliente Ficticio' });
  assert.equal(r.signature.status, 'recusada');
  assert.equal(r.signature.refusal_reason, 'Cliente saiu com pressa');
  assert.equal(r.signature.has_image, false);
  assert.equal(r.fechada, true);
  assert.equal(r.pode_assinar, true);
  assert.equal(r.pode_recusar, false);
  assert.throws(() => V.refuseSignature(1, frota, dev.id, { reason: 'de novo, outra vez' }), is(409, 'JA_REGISTRADA'));
  const s = V.signInspection(1, frota, dev.id, { signer_name: 'Cliente Ficticio' }, { buffer: png() });
  assert.equal(s.signature.status, 'assinada');
  assert.equal(db.prepare('SELECT COUNT(*) FROM fleet_inspection_signatures WHERE inspection_id = ?').pluck().get(dev.id), 1);
});

test('184 A: depois da assinatura a vistoria não muda — foto e observação novas entram marcadas "após a assinatura"', () => {
  const { dev } = locacaoComDevolucao();
  const antes = JSON.stringify(db.prepare('SELECT kind, km, fuel, items, notes, customer_name, use_id FROM fleet_inspections WHERE id = ?').get(dev.id));
  V.addAddendum(1, frota, dev.id, { text: 'Cliente avisou que volta amanhã' });
  V.signInspection(1, frota, dev.id, { signer_name: 'Cliente Ficticio' }, { buffer: png() });
  const x = VI.addPhotos(1, frota, dev.id, [fotoPng(3)], { positions: JSON.stringify(['avaria']) });
  assert.deepEqual(x.photos.map((p) => p.after_signature), [0, 0, 1]);
  const e = V.addAddendum(1, frota, dev.id, { text: 'Risco no teto visto depois da entrega' });
  assert.deepEqual(e.adendos.map((a) => a.after_signature), [0, 1]);
  assert.equal(e.adendos[1].user_name, 'Pessoa 2');
  assert.throws(() => V.addAddendum(1, frota, dev.id, { text: ' ' }), is(400, 'TEXTO_OBRIGATORIO'));
  assert.equal(JSON.stringify(db.prepare('SELECT kind, km, fuel, items, notes, customer_name, use_id FROM fleet_inspections WHERE id = ?').get(dev.id)), antes, 'os dados da vistoria continuam iguais');
});

test('184 A: texto da assinatura é editável só por quem configura o checklist; a assinatura guarda o texto da época', () => {
  assert.throws(() => V.saveStatement(1, frota, { statement: 'Texto novo da empresa para a assinatura' }), is(403));
  assert.throws(() => V.saveStatement(1, LION, { statement: 'Texto novo da empresa para a assinatura' }), is(403));
  assert.throws(() => V.saveStatement(1, admin, { statement: 'curto' }), is(400, 'TEXTO_CURTO'));
  const { saida, dev } = locacaoComDevolucao();
  V.signInspection(1, frota, saida.id, { signer_name: 'Cliente Ficticio' }, { buffer: png() });
  assert.equal(V.saveStatement(1, admin, { statement: 'Confirmo que vi o carro junto com a equipe.' }).statement, 'Confirmo que vi o carro junto com a equipe.');
  assert.equal(V.extras(1, frota, saida.id).statement, V.STATEMENT_DEFAULT, 'a já assinada não muda');
  assert.equal(V.extras(1, frota, dev.id).statement, 'Confirmo que vi o carro junto com a equipe.');
  assert.equal(V.statementOf(2), V.STATEMENT_DEFAULT, 'outra empresa continua com o padrão');
  assert.equal(V.saveStatement(1, admin, { statement: '' }).statement, V.STATEMENT_DEFAULT, 'vazio volta ao padrão');
});

test('184 A: permissões — o Lion e quem só vê a frota não assinam, não recusam e não anotam; outra empresa dá 404', () => {
  const { dev } = locacaoComDevolucao();
  const a = [{ signer_name: 'Cliente Ficticio' }, { buffer: png() }];
  assert.throws(() => V.signInspection(1, LION, dev.id, ...a), is(403));
  assert.throws(() => V.signInspection(1, soVe, dev.id, ...a), is(403));
  assert.throws(() => V.refuseSignature(1, LION, dev.id, { reason: 'não quis assinar' }), is(403));
  assert.throws(() => V.refuseSignature(1, soVe, dev.id, { reason: 'não quis assinar' }), is(403));
  assert.throws(() => V.addAddendum(1, LION, dev.id, { text: 'observação' }), is(403));
  assert.throws(() => V.signInspection(2, outraEmpresa, dev.id, ...a), is(404));
  assert.throws(() => V.extras(2, outraEmpresa, dev.id), is(404));
  assert.throws(() => V.extras(1, semFrota, dev.id), is(403));
  assert.equal(V.extras(1, soVe, dev.id).pode_assinar, false);
});

test('184 A: LGPD — anonimizar o cliente apaga a imagem da assinatura e tira o nome e o documento', () => {
  const c = CRM.createCustomer(1, admin, { type: 'pf', name: 'Titular Ficticio', doc: '11144477735', phone: '65999991111' });
  const { dev } = locacaoComDevolucao({}, { customer_id: c.id, customer_name: 'Titular Ficticio', doc: '11144477735' });
  V.signInspection(1, frota, dev.id, { signer_name: 'Titular Ficticio', signer_doc: '111.444.777-35' }, { buffer: png() });
  const d = V.createChargeDraft(1, frota, dev.id);
  assert.equal(d.customer_doc, '11144477735');
  const file = db.prepare('SELECT file FROM fleet_inspection_signatures WHERE inspection_id = ?').pluck().get(dev.id);
  assert.ok(fs.existsSync(path.join(process.env.DATA_DIR, 'vistorias', file)));
  CRM.anonymizeCustomer(1, admin, c.id, 'Pedido do titular (teste)');
  assert.ok(!fs.existsSync(path.join(process.env.DATA_DIR, 'vistorias', file)), 'arquivo apagado');
  const s = V.extras(1, frota, dev.id).signature;
  assert.equal(s.status, 'assinada');
  assert.equal(s.signer_name, 'Cliente anonimizado');
  assert.equal(s.signer_doc, null);
  assert.equal(s.has_image, false);
  assert.ok(s.anonymized_at > 0);
  assert.throws(() => V.signatureImage(1, frota, dev.id), is(404));
  const dr = db.prepare('SELECT customer_name, customer_doc FROM fleet_inspection_charge_drafts WHERE id = ?').get(d.id);
  assert.deepEqual(dr, { customer_name: 'Cliente anonimizado', customer_doc: null });
});

test('184 A: a assinatura mora na pasta "vistorias", que já está no backup de arquivos', async () => {
  const bk = await import('../src/backup-arquivos.js');
  assert.ok(bk.FOLDERS.some((f) => f.dir === 'vistorias' && f.cifrado));
  assert.ok(fs.readdirSync(path.join(process.env.DATA_DIR, 'vistorias')).some((n) => n.startsWith('ass-')));
});

// ------------------------------------------------------------------ B) laudo em PDF
test('184 B: laudo em PDF traz os dados, o checklist, a comparação, as fotos em miniatura e a assinatura', async () => {
  const { dev } = locacaoComDevolucao();
  V.signInspection(1, frota, dev.id, { signer_name: 'Cliente Ficticio', signer_doc: '52998224725' }, { buffer: png() });
  V.addAddendum(1, frota, dev.id, { text: 'Observação feita depois' });
  V._setThumbnailer(null); // sem redutor: a foto PNG entra como está; o "JPEG" falso fica de fora e é citado
  const f = await V.laudoPdf(1, soVe, dev.id);
  assert.match(f.filename, /^vistoria-\d+-VST\d[A-Z]\d\d\.pdf$/);
  assert.equal(f.content.subarray(0, 5).toString(), '%PDF-');
  assert.equal(f.fotos_incluidas, 1);
  assert.equal(f.fotos_fora, 1);
  const raw = f.content.toString('latin1');
  for (const trecho of ['Laudo de vistoria', 'Devolu', 'placa VST', 'Km: 1.500', 'Combust', 'AVARIA', 'FALTA', 'porta traseira amassada', 'O que piorou', 'Km rodados: 500', 'saiu com Cheio, voltou com 1/2',
    'Fotos \\(2\\)', 'Registros posteriores', 'Assinatura do cliente', 'Declaro que acompanhei a vistoria', 'Cliente Ficticio', 'documento 52998224725', 'assinado na tela em', 'registrado por Pessoa 2']) {
    assert.ok(raw.includes(trecho), `falta no PDF: ${trecho}`);
  }
  assert.equal((raw.match(/\/Subtype \/Image/g) || []).length >= 2, true, 'foto e assinatura entram como imagem');
  assert.ok(raw.includes('/G1 Do'), 'imagem desenhada na página');
  // com redutor de fotos (injetado): toda foto vira miniatura
  V._setThumbnailer(async () => png(200, 150));
  const g = await V.laudoPdf(1, soVe, dev.id);
  assert.equal(g.fotos_incluidas, 2);
  assert.equal(g.fotos_fora, 0);
  V._setThumbnailer(null);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'frota.vistoria_pdf' AND entity_id = ?").get(String(dev.id)));
});

test('184 B: laudo de quem não assinou diz "Cliente não assinou"; sem registro diz "Sem assinatura registrada"; saída não traz comparação', async () => {
  const { saida, dev } = locacaoComDevolucao();
  V.refuseSignature(1, frota, dev.id, { reason: 'Recusou-se a assinar' });
  const a = (await V.laudoPdf(1, soVe, dev.id)).content.toString('latin1');
  assert.ok(a.includes('Cliente n') && a.includes('Recusou-se a assinar'));
  const b = (await V.laudoPdf(1, soVe, saida.id)).content.toString('latin1');
  assert.ok(b.includes('Sem assinatura registrada'));
  assert.ok(!b.includes('O que piorou'));
  await assert.rejects(() => V.laudoPdf(2, outraEmpresa, dev.id), is(404));
  await assert.rejects(() => V.laudoPdf(1, semFrota, dev.id), is(403));
});

test('184 B: PDF pelo WhatsApp — só pessoa, com confirmação, pelo WhatsApp conectado; envio e falha ficam registrados', async () => {
  const { dev } = locacaoComDevolucao();
  const enviados = [];
  const sender = { connected: () => true, check: async (p) => (p.endsWith('0000') ? `${p}@s.whatsapp.net` : null), sendPdf: async (jid, buf, name, caption) => { enviados.push({ jid, name, caption, pdf: buf.subarray(0, 5).toString() }); return { id: 'MSG1' }; } };
  await assert.rejects(() => V.sendLaudoWhatsapp(1, LION, dev.id, sender, { confirmo: true }), is(403));
  await assert.rejects(() => V.sendLaudoWhatsapp(1, soVe, dev.id, sender, { confirmo: true }), is(403));
  await assert.rejects(() => V.sendLaudoWhatsapp(1, frota, dev.id, sender, {}), is(400, 'CONFIRMAR'));
  await assert.rejects(() => V.sendLaudoWhatsapp(1, frota, dev.id, { ...sender, connected: () => false }, { confirmo: true }), is(409, 'WHATSAPP_DESCONECTADO'));
  await assert.rejects(() => V.sendLaudoWhatsapp(1, frota, dev.id, null, { confirmo: true }), is(409, 'WHATSAPP_DESCONECTADO'));
  await assert.rejects(() => V.sendLaudoWhatsapp(1, frota, dev.id, sender, { confirmo: true, phone: '123' }), is(400, 'TELEFONE_INVALIDO'));
  await assert.rejects(() => V.sendLaudoWhatsapp(1, frota, dev.id, sender, { confirmo: true, phone: '65 98888-1234' }), is(400, 'SEM_WHATSAPP'));
  assert.equal(enviados.length, 0);
  const ok = await V.sendLaudoWhatsapp(1, frota, dev.id, sender, { confirmo: true });
  assert.equal(ok.ok, true);
  assert.equal(enviados.length, 1);
  assert.equal(enviados[0].pdf, '%PDF-');
  assert.match(enviados[0].name, /^vistoria-\d+-VST/);
  assert.ok(VI.getInspection(1, dev.id).sent_at > 0);
  await assert.rejects(() => V.sendLaudoWhatsapp(1, frota, dev.id, { ...sender, sendPdf: async () => { throw new Error('queda de conexão'); } }, { confirmo: true }), is(502, 'ENVIO_FALHOU'));
  const envios = V.extras(1, frota, dev.id, sender).pdf.envios;
  assert.deepEqual(envios.map((e) => e.ok), [0, 1, 0]);
  assert.ok(envios.every((e) => e.phone === '•••• 0000' || e.phone === '•••• 1234'), 'telefone mascarado na lista');
  // empresa que não é a dona do WhatsApp do sistema não envia por ele (P-49)
  const v2 = F.createVehicle(2, outraEmpresa, { plate: 'OUT1A84', brand: 'VW', model: 'Polo', km: 10 });
  F.startUse(2, outraEmpresa, v2.id, { customer_name: 'Cliente da Outra', phone: '65999990000' });
  const i2 = VI.createInspection(2, outraEmpresa, v2.id, { kind: 'saida', items: JSON.stringify({ lataria: 'ok' }) });
  await assert.rejects(() => V.sendLaudoWhatsapp(2, outraEmpresa, i2.id, sender, { confirmo: true }), is(409, 'CANAL_DE_OUTRA_EMPRESA'));
});

// ------------------------------------------------------------------ C) rascunho de cobrança de avaria
test('184 C: rascunho nasce das diferenças da devolução, uma linha por item, valor em branco, ligado à vistoria, ao carro e ao cliente', () => {
  const { v, useId, dev } = locacaoComDevolucao();
  const e = V.extras(1, frota, dev.id);
  assert.equal(e.cobranca.pode_gerar, true);
  assert.equal(e.cobranca.base.itens, 2);
  const antes = { charges: db.prepare('SELECT COUNT(*) FROM billing_charges').pluck().get(), fin: db.prepare('SELECT COUNT(*) FROM fin_entries').pluck().get(), inv: db.prepare('SELECT COUNT(*) FROM invoices').pluck().get() };
  const d = V.createChargeDraft(1, frota, dev.id);
  assert.equal(d.status, 'rascunho');
  assert.equal(d.inspection_id, dev.id);
  assert.equal(d.vehicle_id, v.id);
  assert.equal(d.use_id, useId);
  assert.equal(d.plate, v.plate);
  assert.equal(d.customer_name, 'Cliente Ficticio');
  assert.equal(d.customer_doc, '52998224725');
  assert.equal(d.contract_ref, 'CT-184');
  assert.deepEqual(d.lines.map((l) => [l.k, l.before_label, l.after_label, l.amount_cents, l.charge_id]), [['lataria', 'OK', 'Avaria', null, null], ['estepe', 'OK', 'Falta', null, null]]);
  assert.equal(d.lines[0].note, 'porta traseira amassada');
  // nada foi cobrado, faturado nem lançado
  assert.deepEqual({ charges: db.prepare('SELECT COUNT(*) FROM billing_charges').pluck().get(), fin: db.prepare('SELECT COUNT(*) FROM fin_entries').pluck().get(), inv: db.prepare('SELECT COUNT(*) FROM invoices').pluck().get() }, antes);
  // idempotente: a segunda vez é 409 claro
  assert.throws(() => V.createChargeDraft(1, frota, dev.id), (err) => is(409, 'JA_EXISTE')(err) && /já tem um rascunho/.test(err.message));
  assert.equal(db.prepare('SELECT COUNT(*) FROM fleet_inspection_charge_drafts WHERE inspection_id = ?').pluck().get(dev.id), 1);
  assert.equal(V.extras(1, frota, dev.id).cobranca.pode_gerar, false);
});

test('184 C: quem não é pessoa com permissão não gera nem confirma (Lion, só-leitura, frota sem financeiro)', () => {
  const { dev } = locacaoComDevolucao();
  assert.throws(() => V.createChargeDraft(1, LION, dev.id), is(403));
  assert.throws(() => V.createChargeDraft(1, { type: 'system', id: 'rotina' }, dev.id), is(403));
  assert.throws(() => V.createChargeDraft(1, soVe, dev.id), is(403));
  assert.throws(() => V.createChargeDraft(1, financeiro, dev.id), is(403), 'gerar é de quem faz a vistoria (frota.editar)');
  const d = V.createChargeDraft(1, frota, dev.id);
  const valores = { lines: d.lines.map((l) => ({ id: l.id, amount: '100,00' })) };
  assert.throws(() => V.confirmChargeDraft(1, frota, d.id, valores), is(403), 'frota sem faturamento.emitir não confirma');
  assert.throws(() => V.confirmChargeDraft(1, LION, d.id, valores), is(403));
  assert.throws(() => V.confirmChargeDraft(1, { type: 'system', id: 'rotina' }, d.id, valores), is(403));
  assert.throws(() => V.confirmChargeDraft(2, outraEmpresa, d.id, valores), is(404), 'outra empresa');
  assert.throws(() => V.discardChargeDraft(1, LION, d.id, { reason: 'não precisa mais' }), is(403));
  assert.equal(db.prepare('SELECT status FROM fleet_inspection_charge_drafts WHERE id = ?').pluck().get(d.id), 'rascunho');
  assert.equal(V.extras(1, frota, dev.id).cobranca.pode_confirmar, false);
  assert.equal(V.extras(1, financeiro, dev.id).cobranca.pode_confirmar, true);
});

test('184 C: confirmar exige valor em todas as linhas (não inventa valor) e cria as cobranças avulsas "avaria" do Faturamento — nada é faturado', () => {
  const { v, dev } = locacaoComDevolucao();
  const d = V.createChargeDraft(1, frota, dev.id);
  const [l1, l2] = d.lines;
  assert.throws(() => V.confirmChargeDraft(1, financeiro, d.id, { lines: [{ id: l1.id, amount: '350,00' }] }), is(400, 'VALOR_EM_BRANCO'));
  assert.throws(() => V.confirmChargeDraft(1, financeiro, d.id, { lines: [{ id: l1.id, amount: '350,00' }, { id: l2.id, amount: '' }] }), is(400, 'VALOR_EM_BRANCO'));
  assert.throws(() => V.confirmChargeDraft(1, financeiro, d.id, { lines: [{ id: l1.id, amount: 'abc' }, { id: l2.id, amount: '0' }] }), is(400, 'VALOR_INVALIDO'));
  assert.equal(db.prepare('SELECT COUNT(*) FROM billing_charges WHERE plate = ?').pluck().get(v.plate), 0);
  const fin = db.prepare('SELECT COUNT(*) FROM fin_entries').pluck().get(); const inv = db.prepare('SELECT COUNT(*) FROM invoices').pluck().get();
  const ok = V.confirmChargeDraft(1, financeiro, d.id, { lines: [{ id: l1.id, amount: '350,00' }, { id: l2.id, amount: '0' }] });
  assert.equal(ok.status, 'confirmado');
  assert.equal(ok.total_cents, 35000);
  assert.equal(ok.decided_by_name, 'Pessoa 3');
  const charges = db.prepare('SELECT * FROM billing_charges WHERE plate = ?').all(v.plate);
  assert.equal(charges.length, 1, 'linha com valor 0 não vira cobrança');
  assert.equal(charges[0].kind, 'avaria');
  assert.equal(charges[0].status, 'pendente');
  assert.equal(charges[0].amount_cents, 35000);
  assert.equal(charges[0].customer_doc, '52998224725');
  assert.equal(charges[0].contract_number, 'CT-184');
  assert.match(charges[0].description, new RegExp(`vistoria nº ${dev.id}`));
  assert.equal(ok.lines[0].charge_id, charges[0].id);
  assert.equal(ok.lines[1].charge_id, null);
  assert.equal(db.prepare('SELECT COUNT(*) FROM fin_entries').pluck().get(), fin, 'nada lançado no Financeiro');
  assert.equal(db.prepare('SELECT COUNT(*) FROM invoices').pluck().get(), inv, 'nenhuma fatura emitida');
  assert.throws(() => V.confirmChargeDraft(1, financeiro, d.id, { lines: [{ id: l1.id, amount: '1' }, { id: l2.id, amount: '1' }] }), is(409, 'SITUACAO'));
  assert.throws(() => V.createChargeDraft(1, frota, dev.id), is(409, 'JA_EXISTE'), 'confirmado também conta: um por vistoria');
  assert.throws(() => V.discardChargeDraft(1, financeiro, d.id, { reason: 'engano no valor' }), is(409, 'SITUACAO'));
  assert.equal(db.prepare('SELECT COUNT(*) FROM billing_charges WHERE plate = ?').pluck().get(v.plate), 1, 'sem cobrança em dobro');
});

test('184 C: sem documento de quem paga não confirma; descartar pede motivo e libera gerar de novo', () => {
  const { dev } = locacaoComDevolucao({}, { doc: '' });
  const d = V.createChargeDraft(1, frota, dev.id);
  assert.equal(d.customer_doc, null);
  const lines = d.lines.map((l) => ({ id: l.id, amount: 80 }));
  assert.throws(() => V.confirmChargeDraft(1, financeiro, d.id, { lines }), is(400, 'DOCUMENTO'));
  assert.throws(() => V.discardChargeDraft(1, frota, d.id, { reason: 'x' }), is(400, 'MOTIVO_OBRIGATORIO'));
  assert.equal(V.discardChargeDraft(1, frota, d.id, { reason: 'Cliente pagou o conserto por fora' }).status, 'descartado');
  const d2 = V.createChargeDraft(1, frota, dev.id);
  assert.notEqual(d2.id, d.id);
  const ok = V.confirmChargeDraft(1, financeiro, d2.id, { lines: d2.lines.map((l) => ({ id: l.id, amount: 80 })), customer_doc: '529.982.247-25', customer_name: 'Cliente Ficticio' });
  assert.equal(ok.total_cents, 16000);
  assert.equal(db.prepare('SELECT COUNT(*) FROM billing_charges WHERE id IN (?, ?)').pluck().get(ok.lines[0].charge_id, ok.lines[1].charge_id), 2);
});

test('184 C: não gera rascunho quando não há o que cobrar ou quando a locação tem outro caminho de cobrança', () => {
  // saída não gera
  const a = locacaoComDevolucao();
  assert.throws(() => V.createChargeDraft(1, frota, a.saida.id), is(400, 'SO_DEVOLUCAO'));
  assert.equal(V.extras(1, frota, a.saida.id).cobranca, null);
  // devolução sem diferença
  const v = carro();
  F.startUse(1, admin, v.id, { customer_name: 'Cliente Sem Avaria' });
  VI.createInspection(1, admin, v.id, { kind: 'saida', km: 1000, fuel: 8, items: JSON.stringify({ lataria: 'ok' }) });
  const igual = VI.createInspection(1, admin, v.id, { kind: 'devolucao', km: 1100, fuel: 8, items: JSON.stringify({ lataria: 'ok' }) });
  assert.throws(() => V.createChargeDraft(1, frota, igual.id), is(400, 'SEM_DIFERENCAS'));
  // devolução sem vistoria de saída da mesma locação (não compara com a de outro cliente)
  const v2 = carro();
  VI.createInspection(1, admin, v2.id, { kind: 'avulsa', items: JSON.stringify({ lataria: 'ok' }) });
  F.startUse(1, admin, v2.id, { customer_name: 'Cliente Sem Saida' });
  const semSaida = VI.createInspection(1, admin, v2.id, { kind: 'devolucao', items: JSON.stringify({ lataria: 'avaria' }) });
  assert.throws(() => V.createChargeDraft(1, frota, semSaida.id), is(400, 'SEM_SAIDA'));
  // locação com reserva (RAC): as avarias são do fechamento da locação — aqui é 409, sem segundo caminho
  const b = locacaoComDevolucao();
  db.prepare('UPDATE fleet_uses SET reservation_id = 987654 WHERE id = ?').run(b.useId);
  assert.throws(() => V.createChargeDraft(1, frota, b.dev.id), (err) => is(409, 'USE_O_FECHAMENTO')(err) && /fechamento da locação/.test(err.message));
  const e = V.extras(1, frota, b.dev.id).cobranca;
  assert.equal(e.pode_gerar, false);
  assert.equal(e.base.caminho, 'fechamento');
  assert.equal(db.prepare('SELECT COUNT(*) FROM fleet_inspection_charge_drafts WHERE inspection_id IN (?, ?, ?, ?)').pluck().get(a.saida.id, igual.id, semSaida.id, b.dev.id), 0);
});

// ------------------------------------------------------------------ rotas: permissão, empresa, unidade e upload
test('184 rotas: assinatura por upload, PDF para baixar, 400 em português no arquivo errado, 403 sem permissão, 404 em outra empresa', async () => {
  const { dev } = locacaoComDevolucao();
  const ex = await http(2, 'GET', `/api/frota/vistorias/${dev.id}/extras`);
  assert.equal(ex.status, 200);
  assert.equal(ex.body.pode_assinar, true);
  assert.equal(ex.body.pdf.conectado, false);
  let r = await http(2, 'POST', `/api/frota/vistorias/${dev.id}/assinatura`, formAssinatura(jpg(1).buffer, { signer_name: 'Cliente Ficticio' }));
  assert.equal(r.status, 400); assert.match(r.body.error, /PNG/);
  r = await http(2, 'POST', `/api/frota/vistorias/${dev.id}/assinatura`, formAssinatura(Buffer.concat([png(), Buffer.alloc(V.SIG_MAX_BYTES + 10)]), { signer_name: 'Cliente Ficticio' }));
  assert.equal(r.status, 400); assert.match(r.body.error, /300 KB/);
  r = await http(4, 'POST', `/api/frota/vistorias/${dev.id}/assinatura`, formAssinatura(png(), { signer_name: 'Cliente Ficticio' }));
  assert.equal(r.status, 403);
  r = await http(7, 'POST', `/api/frota/vistorias/${dev.id}/assinatura`, formAssinatura(png(), { signer_name: 'Cliente Ficticio' }));
  assert.equal(r.status, 404);
  r = await http(2, 'POST', `/api/frota/vistorias/${dev.id}/assinatura`, formAssinatura(png(), { signer_name: 'Cliente Ficticio', signer_doc: '52998224725' }));
  assert.equal(r.status, 200); assert.equal(r.body.signature.status, 'assinada');
  r = await http(2, 'POST', `/api/frota/vistorias/${dev.id}/assinatura`, formAssinatura(png(), { signer_name: 'Cliente Ficticio' }));
  assert.equal(r.status, 409);
  r = await http(4, 'GET', `/api/frota/vistorias/${dev.id}/assinatura.png`);
  assert.equal(r.status, 200); assert.match(r.type, /image\/png/);
  r = await http(7, 'GET', `/api/frota/vistorias/${dev.id}/assinatura.png`);
  assert.equal(r.status, 404);
  r = await http(4, 'GET', `/api/frota/vistorias/${dev.id}/laudo.pdf`);
  assert.equal(r.status, 200); assert.match(r.type, /application\/pdf/); assert.equal(r.body.subarray(0, 5).toString(), '%PDF-');
  for (const [u, st] of [[6, 403], [7, 404]]) assert.equal((await http(u, 'GET', `/api/frota/vistorias/${dev.id}/laudo.pdf`)).status, st);
  r = await http(2, 'POST', `/api/frota/vistorias/${dev.id}/laudo/whatsapp`, { confirmo: true });
  assert.equal(r.status, 409, 'WhatsApp desconectado');
  r = await http(4, 'POST', `/api/frota/vistorias/${dev.id}/adendos`, { text: 'tentativa' });
  assert.equal(r.status, 403);
  r = await http(2, 'PUT', '/api/frota/vistoria/declaracao', { statement: 'Texto que a frota tentou gravar aqui' });
  assert.equal(r.status, 403);
  r = await http(2, 'GET', '/api/frota/vistoria/declaracao');
  assert.equal(r.status, 200); assert.equal(r.body.can_edit, false);
});

test('184 rotas: rascunho de cobrança pela API — 409 na segunda vez, 403 para quem não é do financeiro, 404 em outra empresa', async () => {
  const { dev } = locacaoComDevolucao();
  let r = await http(4, 'POST', `/api/frota/vistorias/${dev.id}/cobranca`);
  assert.equal(r.status, 403);
  r = await http(7, 'POST', `/api/frota/vistorias/${dev.id}/cobranca`);
  assert.equal(r.status, 404);
  r = await http(2, 'POST', `/api/frota/vistorias/${dev.id}/cobranca`);
  assert.equal(r.status, 200);
  const d = r.body.cobranca.draft;
  assert.equal(d.lines.length, 2);
  r = await http(2, 'POST', `/api/frota/vistorias/${dev.id}/cobranca`);
  assert.equal(r.status, 409); assert.equal(r.body.code, 'JA_EXISTE');
  const body = { lines: d.lines.map((l) => ({ id: l.id, amount: '120,50' })) };
  assert.equal((await http(2, 'POST', `/api/frota/vistoria-cobrancas/${d.id}/confirmar`, body)).status, 403);
  assert.equal((await http(7, 'POST', `/api/frota/vistoria-cobrancas/${d.id}/confirmar`, body)).status, 404);
  assert.equal((await http(7, 'POST', `/api/frota/vistoria-cobrancas/${d.id}/descartar`, { reason: 'outra empresa tentando' })).status, 404);
  r = await http(3, 'GET', '/api/frota/vistoria-cobrancas');
  assert.equal(r.status, 200); assert.ok(r.body.list.some((x) => x.id === d.id)); assert.equal(r.body.pode_confirmar, true);
  assert.equal((await http(7, 'GET', '/api/frota/vistoria-cobrancas')).body.list.length, 0, 'outra empresa não vê');
  assert.equal((await http(6, 'GET', '/api/frota/vistoria-cobrancas')).status, 403);
  r = await http(3, 'POST', `/api/frota/vistoria-cobrancas/${d.id}/confirmar`, body);
  assert.equal(r.status, 200); assert.equal(r.body.total_cents, 24100);
});

test('184 rotas: funcionário restrito a uma unidade recebe 404 na vistoria, no PDF, na assinatura e no rascunho de carro de outra unidade', async () => {
  const UA = EMP.createUnit(1, admin, { name: 'Unidade A 184', code: 'UA184', user_ids: [5] });
  const UB = EMP.createUnit(1, admin, { name: 'Unidade B 184', code: 'UB184' });
  EMP.setUserRestricted(1, admin, 5, true);
  const fora = locacaoComDevolucao({ unit_id: UB.id });
  const dentro = locacaoComDevolucao({ unit_id: UA.id });
  const dFora = V.createChargeDraft(1, frota, fora.dev.id);
  for (const [m, url, body] of [
    ['GET', `/api/frota/vistorias/${fora.dev.id}/extras`], ['GET', `/api/frota/vistorias/${fora.dev.id}/laudo.pdf`], ['GET', `/api/frota/vistorias/${fora.dev.id}/assinatura.png`],
    ['POST', `/api/frota/vistorias/${fora.dev.id}/assinatura/recusa`, { reason: 'fora da unidade' }], ['POST', `/api/frota/vistorias/${fora.dev.id}/adendos`, { text: 'fora da unidade' }],
    ['POST', `/api/frota/vistorias/${fora.dev.id}/laudo/whatsapp`, { confirmo: true }], ['POST', `/api/frota/vistorias/${fora.saida.id}/cobranca`],
    ['POST', `/api/frota/vistoria-cobrancas/${dFora.id}/confirmar`, { lines: dFora.lines.map((l) => ({ id: l.id, amount: 10 })) }], ['POST', `/api/frota/vistoria-cobrancas/${dFora.id}/descartar`, { reason: 'fora da unidade' }],
  ]) {
    assert.equal((await http(5, m, url, body)).status, 404, `${m} ${url}`);
  }
  let r = await http(5, 'POST', `/api/frota/vistorias/${fora.dev.id}/assinatura`, formAssinatura(png(), { signer_name: 'Cliente Ficticio' }));
  assert.equal(r.status, 404);
  assert.equal(db.prepare('SELECT status FROM fleet_inspection_charge_drafts WHERE id = ?').pluck().get(dFora.id), 'rascunho');
  r = await http(5, 'GET', `/api/frota/vistorias/${dentro.dev.id}/extras`);
  assert.equal(r.status, 200);
  r = await http(5, 'POST', `/api/frota/vistorias/${dentro.dev.id}/cobranca`);
  assert.equal(r.status, 200);
  r = await http(5, 'GET', '/api/frota/vistoria-cobrancas');
  assert.ok(r.body.list.every((x) => x.vehicle_id === dentro.v.id), 'a lista do restrito só tem carros da unidade dele');
});

test('184: migração só acrescenta e o módulo entra antes do índice final (core/indices-137.js)', () => {
  const idx = fs.readFileSync(new URL('../src/lion/index.js', import.meta.url), 'utf8');
  assert.ok(idx.indexOf("'../frota/vistoria-184.js'") > 0 && idx.indexOf("'../frota/vistoria-184.js'") < idx.indexOf("'../core/indices-137.js'"));
  const src = fs.readFileSync(new URL('../src/frota/vistoria.js', import.meta.url), 'utf8');
  const mig = src.slice(src.indexOf("migration('184_vistoria_assinatura'"), src.indexOf('export const KINDS'));
  assert.ok(!/DROP |DELETE FROM/i.test(mig));
  assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'fleet_inspection_signatures'").get());
});
