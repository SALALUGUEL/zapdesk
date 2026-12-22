// Frente 176 — Sistema: regras de senha (padrão decidido em 22/12/2026: letras e números, sem expiração, não repetir as 5
// últimas; vale só na próxima troca), histórico por hash (nunca a senha), expiração opcional, regionais, itens por página
// e logo por empresa/CNPJ (a marca SAL não muda). Permissões (403), isolamento entre empresas (404) e Lion fora.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import bcrypt from 'bcryptjs';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-176-sis-'));

let db, S, seg, marca, pdf, server, base, entSal, entPan, unA, unB, unOutra;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const atendente = U(2);
const gestor = U(3, 'agent', 1, '["empresas.gerenciar"]');
const outra = U(5, 'admin', 2);
const lion = { type: 'lion' };
const now = () => Math.floor(Date.now() / 1000);
const hash = (p) => bcrypt.hashSync(p, 4);
const trocar = (id, senha) => db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash(senha), id);

// PNG de verdade (8 bits), gerado aqui: w×h, RGBA ou RGB
function png(w, h, alfa = true) {
  const crc = (b) => { let c; let x = 0xffffffff; for (const v of b) { c = (x ^ v) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; x = (x >>> 8) ^ c; } return (x ^ 0xffffffff) >>> 0; };
  const chunk = (tipo, dados) => { const len = Buffer.alloc(4); len.writeUInt32BE(dados.length); const corpo = Buffer.concat([Buffer.from(tipo), dados]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(corpo)); return Buffer.concat([len, corpo, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = alfa ? 6 : 2;
  const bpp = alfa ? 4 : 3; const raw = Buffer.alloc((w * bpp + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * (w * bpp + 1) + 1 + x * bpp; raw[i] = 20; raw[i + 1] = 90; raw[i + 2] = 160; if (alfa) raw[i + 3] = x < w / 2 ? 255 : 0; }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const PNG_OK = png(120, 40);

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  S = await import('../src/sistema-176.js');
  seg = await import('../src/seguranca.js');
  marca = await import('../src/core/marca.js');
  pdf = await import('../src/ged/pdf.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Licenciada Ficticia', 'lic', 0)").run();
  for (const [id, c, role, perms] of [[1, 1, 'admin', '[]'], [2, 1, 'agent', '[]'], [3, 1, 'agent', '["empresas.gerenciar"]'], [5, 2, 'admin', '[]']]) {
    db.prepare('INSERT OR REPLACE INTO users (id, name, username, password_hash, role, company_id, permissions) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, `U${id}`, `u${id}`, hash(`senha-antiga-${id}`), role, c, perms);
  }
  const t = now();
  const emp = await import('../src/empresas.js');
  entSal = (emp.defaultEntity(1) || { id: Number(db.prepare("INSERT INTO legal_entities (company_id, razao, fantasia, cnpj, active, is_default, created_at, updated_at) VALUES (1, 'SAL Matriz Ficticia', 'SAL', '11222333000181', 1, 1, ?, ?)").run(t, t).lastInsertRowid) }).id;
  entPan = Number(db.prepare("INSERT INTO legal_entities (company_id, razao, fantasia, cnpj, active, is_default, created_at, updated_at) VALUES (1, 'Pantanal Locadora Ficticia', 'Pantanal', '11444777000161', 1, 0, ?, ?)").run(t, t).lastInsertRowid);
  const un = (c, nome, cod) => Number(db.prepare('INSERT INTO units (company_id, entity_id, name, code, cidade, uf, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)').run(c, c === 1 ? entSal : null, nome, cod, 'Cuiabá', 'MT', t, t).lastInsertRowid);
  unA = un(1, 'Cuiabá Centro', 'C176A'); unB = un(1, 'Várzea Grande', 'C176B'); unOutra = un(2, 'Loja da Licenciada', 'L176');
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: atendente.user, 3: gestor.user, 5: outra.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/sistema-176', S.sistema176Router({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}/api/sistema-176`;
});
after(() => server?.close());
const call = async (user, url, opts = {}) => {
  const res = await fetch(base + url, { ...opts, headers: { 'x-user': String(user), ...(typeof opts.body === 'string' ? { 'content-type': 'application/json' } : {}) } });
  let body = {}; try { body = await res.clone().json(); } catch { body = {}; }
  return { status: res.status, body, res };
};
const json = (b) => JSON.stringify(b);

// ------------------------------------------------------------------ senha
test('padrão decidido: letras e números, sem expiração, não repetir as 5 últimas; mínimo continua 8', () => {
  assert.deepEqual(S.regrasSenha(1), { letra: true, maiuscula: false, minuscula: false, numero: true, especial: false, expira_dias: 0, aviso_dias: 7, historico: 5 });
  assert.equal(seg.policy(1).senha_min, 8);
  assert.throws(() => seg.validatePassword('somenteletras', { username: 'novo', companyId: 1 }), (e) => e.code === 'SENHA_COMPOSICAO' && /um número/.test(e.message));
  assert.throws(() => seg.validatePassword('8765432109', { username: 'novo', companyId: 1 }), (e) => e.code === 'SENHA_COMPOSICAO' && /uma letra/.test(e.message));
  assert.throws(() => seg.validatePassword('abc12', { username: 'novo', companyId: 1 }), { code: 'SENHA_CURTA' });
  assert.ok(seg.validatePassword('carro-azul-27', { username: 'novo', companyId: 1 }));
});

test('ninguém é forçado a trocar: senha antiga (só letras) continua valendo e nada bloqueia sem a expiração ligada', () => {
  db.prepare('UPDATE users SET password_hash = ? WHERE id = 2').run(hash('senhasoletras'));
  const u = db.prepare('SELECT password_hash FROM users WHERE id = 2').get();
  assert.ok(bcrypt.compareSync('senhasoletras', u.password_hash), 'a senha atual segue conferindo no login (a política não é aplicada no login)');
  const s = S.situacaoSenha(2);
  assert.equal(s.expirada, false); assert.equal(s.expira_em, null); assert.equal(s.avisar, false);
  assert.equal(S.senhaExpiradaBloqueia({ id: 2 }, 'GET', '/api/chats'), false);
});

test('histórico: guarda só o hash antigo (nunca a senha) e recusa as 5 últimas; a 6ª mais antiga volta a ser aceita', () => {
  const senhas = ['primeira-senha-1', 'segunda-senha-2', 'terceira-senha-3', 'quarta-senha-4', 'quinta-senha-5', 'sexta-senha-6'];
  for (const p of senhas) { assert.ok(seg.validatePassword(p, { username: 'u2', companyId: 1 })); trocar(2, p); }
  const hist = db.prepare('SELECT password_hash FROM password_history WHERE user_id = 2 ORDER BY id').all();
  assert.ok(hist.length >= 5);
  for (const h of hist) { assert.match(h.password_hash, /^\$2[aby]\$/); assert.ok(!senhas.some((p) => h.password_hash.includes(p)), 'nenhuma senha em claro'); }
  assert.ok(db.prepare('SELECT password_changed_at FROM users WHERE id = 2').get().password_changed_at > 0, 'data da última troca gravada');
  // atual (sexta) + 4 anteriores = 5 últimas recusadas
  for (const p of senhas.slice(1)) assert.throws(() => seg.validatePassword(p, { username: 'u2', companyId: 1 }), { code: 'SENHA_REPETIDA' }, p);
  assert.ok(seg.validatePassword(senhas[0], { username: 'u2', companyId: 1 }), 'a 6ª mais antiga já pode');
  assert.ok(seg.validatePassword('sexta-senha-6', { username: 'outra-pessoa', companyId: 1 }), 'o histórico é de cada pessoa');
  // no máximo 12 guardadas por pessoa
  for (let i = 0; i < 15; i++) trocar(2, `rodada-${i}-x`);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM password_history WHERE user_id = 2').get().n, 12);
});

test('regras de senha: só o administrador muda (403), o Lion nunca, valores fora da faixa recusados, auditado e por empresa', async () => {
  assert.equal((await call(2, '/senha')).status, 403);
  assert.equal((await call(3, '/senha', { method: 'PUT', body: json({ historico: 0 }) })).status, 403);
  assert.throws(() => S.salvarRegrasSenha(1, lion, { historico: 0 }), { status: 403 });
  assert.equal((await call(1, '/senha', { method: 'PUT', body: json({ historico: 99 }) })).body.code, 'VALOR_INVALIDO');
  assert.equal((await call(1, '/senha', { method: 'PUT', body: json({ expira_dias: -1 }) })).body.code, 'VALOR_INVALIDO');
  const r = await call(1, '/senha', { method: 'PUT', body: json({ maiuscula: true, especial: true, historico: 2 }) });
  assert.equal(r.status, 200); assert.equal(r.body.regras.maiuscula, true); assert.equal(r.body.regras.historico, 2);
  assert.throws(() => seg.validatePassword('carro-azul-27', { username: 'novo', companyId: 1 }), (e) => e.code === 'SENHA_COMPOSICAO' && /maiúscula/.test(e.message));
  assert.ok(seg.validatePassword('Carro-azul-27', { username: 'novo', companyId: 1 }));
  assert.ok(seg.validatePassword('carro-azul-27', { username: 'novo', companyId: 2 }), 'a outra empresa segue com o padrão dela');
  assert.equal(S.regrasSenha(2).maiuscula, false);
  const a = db.prepare("SELECT detail FROM audit_log WHERE company_id = 1 AND action = 'seguranca.regras_senha' ORDER BY id DESC").get();
  assert.ok(a && JSON.parse(a.detail).depois.maiuscula === true && JSON.parse(a.detail).antes.maiuscula === false);
  // desligar o histórico: pode repetir e o hash antigo deixa de ser guardado
  S.salvarRegrasSenha(1, admin, { historico: 0, maiuscula: false, especial: false });
  const antes = db.prepare('SELECT COUNT(*) AS n FROM password_history WHERE user_id = 3').get().n;
  trocar(3, 'gestor-senha-9'); trocar(3, 'gestor-senha-10');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM password_history WHERE user_id = 3').get().n, antes);
  assert.ok(seg.validatePassword('gestor-senha-10', { username: 'u3', companyId: 1 }));
  S.salvarRegrasSenha(1, admin, { historico: 5 });
});

test('expiração (opcional): ligar não expira ninguém na hora; vencido, só passa trocar a própria senha, ver a conta e sair', async () => {
  S.salvarRegrasSenha(1, admin, { expira_dias: 30, aviso_dias: 5 });
  let s = S.situacaoSenha(2);
  assert.equal(s.expirada, false); assert.equal(s.dias_restantes, 30); assert.equal(s.avisar, false);
  assert.equal(S.senhaExpiradaBloqueia({ id: 2 }, 'GET', '/api/chats'), false);
  // faltando 3 dias: avisa
  db.prepare("UPDATE company_settings SET value = ? WHERE company_id = 1 AND key = 'seg176_senha_expira_desde'").run(String(now() - 27 * 86400 - 3600));
  db.prepare('UPDATE users SET password_changed_at = ? WHERE id = 2').run(now() - 27 * 86400 - 3600);
  s = S.situacaoSenha(2);
  assert.equal(s.avisar, true); assert.equal(s.dias_restantes, 3);
  // vencida
  db.prepare("UPDATE company_settings SET value = ? WHERE company_id = 1 AND key = 'seg176_senha_expira_desde'").run(String(now() - 40 * 86400));
  db.prepare('UPDATE users SET password_changed_at = ? WHERE id = 2').run(now() - 31 * 86400);
  assert.equal(S.situacaoSenha(2).expirada, true);
  assert.equal(S.senhaExpiradaBloqueia({ id: 2 }, 'GET', '/api/chats'), true);
  assert.equal(S.senhaExpiradaBloqueia({ id: 2 }, 'POST', '/api/financeiro/lancamentos'), true);
  for (const [m, u] of [['GET', '/api/me'], ['POST', '/api/logout'], ['GET', '/api/sistema-176/minha-senha'], ['PATCH', '/api/users/2'], ['GET', '/api/accounts']]) assert.equal(S.senhaExpiradaBloqueia({ id: 2 }, m, u), false, `${m} ${u}`);
  assert.equal(S.senhaExpiradaBloqueia({ id: 2 }, 'PATCH', '/api/users/3'), true, 'só a PRÓPRIA senha');
  assert.equal(S.senhaExpiradaBloqueia({ id: 2 }, 'PATCH', '/api/users/22'), true);
  const m = await call(2, '/minha-senha');
  assert.equal(m.status, 200); assert.equal(m.body.expirada, true); assert.ok(m.body.exigencias.includes('um número'));
  // trocou: volta ao normal
  trocar(2, 'nova-depois-de-expirar-1');
  assert.equal(S.situacaoSenha(2).expirada, false);
  assert.equal(S.senhaExpiradaBloqueia({ id: 2 }, 'GET', '/api/chats'), false);
  // a outra empresa (sem expiração) nunca é afetada
  db.prepare('UPDATE users SET password_changed_at = ? WHERE id = 5').run(now() - 900 * 86400);
  assert.equal(S.senhaExpiradaBloqueia({ id: 5 }, 'GET', '/api/chats'), false);
  S.salvarRegrasSenha(1, admin, { expira_dias: 0 });
  assert.equal(S.situacaoSenha(2).expira_em, null);
});

// ------------------------------------------------------------------ regionais
test('regionais: criar com cidades e unidades; cidade e unidade em só uma regional ativa; editar, desativar e auditar', async () => {
  const r = await call(3, '/regionais', { method: 'POST', body: json({ nome: 'Baixada Cuiabana', descricao: 'Capital e entorno', cidades: [{ cidade: 'Cuiabá', uf: 'mt' }, { cidade: 'Várzea Grande', uf: 'MT' }, { cidade: 'CUIABA', uf: 'MT' }], unidade_ids: [unA] }) });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.cidades.length, 2, 'cidade repetida (sem acento/maiúscula) entra uma vez');
  assert.deepEqual(r.body.unidades.map((u) => u.id), [unA]);
  assert.equal((await call(3, '/regionais', { method: 'POST', body: json({ nome: 'baixada cuiabana' }) })).body.code, 'NOME_REPETIDO');
  assert.equal((await call(3, '/regionais', { method: 'POST', body: json({ nome: 'Norte', cidades: [{ cidade: 'Cuiaba', uf: 'MT' }] }) })).body.code, 'CIDADE_EM_OUTRA_REGIONAL');
  assert.equal((await call(3, '/regionais', { method: 'POST', body: json({ nome: 'Norte', unidade_ids: [unA] }) })).body.code, 'UNIDADE_EM_OUTRA_REGIONAL');
  assert.equal((await call(3, '/regionais', { method: 'POST', body: json({ nome: 'Norte', cidades: [{ cidade: 'Sinop', uf: 'XX' }] }) })).body.code, 'UF');
  assert.equal((await call(3, '/regionais', { method: 'POST', body: json({ nome: 'Norte', unidade_ids: [unOutra] }) })).status, 404, 'unidade de outra empresa');
  const norte = await call(3, '/regionais', { method: 'POST', body: json({ nome: 'Norte', cidades: [{ cidade: 'Sinop', uf: 'MT' }], unidade_ids: [unB] }) });
  assert.equal(norte.status, 200);
  assert.deepEqual(S.regionalDaUnidade(1, unA)?.nome, 'Baixada Cuiabana');
  assert.equal(S.regionalDaCidade(1, 'várzea grande', 'mt')?.nome, 'Baixada Cuiabana');
  assert.equal(S.regionalDaCidade(2, 'Cuiabá', 'MT'), null);
  // desativar libera a cidade e a unidade; reativar com conflito é recusado
  assert.equal((await call(3, `/regionais/${r.body.id}`, { method: 'PUT', body: json({ ativo: false }) })).body.ativo, false);
  assert.equal(S.regionalDaUnidade(1, unA), null);
  assert.equal((await call(3, `/regionais/${norte.body.id}`, { method: 'PUT', body: json({ unidade_ids: [unA, unB] }) })).status, 200);
  assert.equal((await call(3, `/regionais/${r.body.id}`, { method: 'PUT', body: json({ ativo: true }) })).body.code, 'UNIDADE_EM_OUTRA_REGIONAL');
  const l = await call(3, '/regionais');
  assert.equal(l.body.list.length, 2); assert.equal(l.body.unidades_sem_regional.length, 0);
  const acts = db.prepare("SELECT action FROM audit_log WHERE company_id = 1 AND action LIKE 'regional.%'").all().map((a) => a.action);
  assert.ok(acts.includes('regional.criada') && acts.includes('regional.alterada'));
});

test('regionais: quem não gerencia empresas recebe 403, o Lion nunca, e outra empresa não vê nem altera (404)', async () => {
  assert.equal((await call(2, '/regionais')).status, 403);
  assert.equal((await call(2, '/regionais', { method: 'POST', body: json({ nome: 'X1' }) })).status, 403);
  assert.throws(() => S.criarRegional(1, lion, { nome: 'Do Lion' }), { status: 403 });
  assert.throws(() => S.listarRegionais(1, lion), { status: 403 });
  const id = db.prepare('SELECT id FROM regionais WHERE company_id = 1 LIMIT 1').get().id;
  assert.equal((await call(5, `/regionais/${id}`, { method: 'PUT', body: json({ nome: 'Invadida' }) })).status, 404);
  assert.equal((await call(5, '/regionais')).body.list.length, 0);
});

// ------------------------------------------------------------------ itens por página
test('itens por página: preferência só da própria pessoa; padrão = o de cada lista; valor fora da lista recusado', async () => {
  assert.equal((await call(2, '/preferencias')).body.itens_por_pagina, null);
  assert.equal((await call(2, '/preferencias', { method: 'PUT', body: json({ itens_por_pagina: 37 }) })).body.code, 'VALOR_INVALIDO');
  assert.equal((await call(2, '/preferencias', { method: 'PUT', body: json({ itens_por_pagina: 25 }) })).body.itens_por_pagina, 25);
  assert.equal((await call(2, '/preferencias')).body.itens_por_pagina, 25);
  assert.equal((await call(3, '/preferencias')).body.itens_por_pagina, null, 'a de outra pessoa não muda');
  assert.equal((await call(2, '/preferencias', { method: 'PUT', body: json({ itens_por_pagina: null }) })).body.itens_por_pagina, null);
  assert.throws(() => S.salvarPreferencias(lion, { itens_por_pagina: 10 }), { status: 403 });
  // a lista que já pagina (Auditoria) respeita o tamanho pedido
  const a = seg.auditList(1, admin, { limit: 10 });
  assert.equal(a.limit, 10); assert.ok(a.list.length <= 10);
});

// ------------------------------------------------------------------ logo por empresa / CNPJ
const enviar = (user, buf, entityId, nome = 'logo.png') => { const fd = new FormData(); fd.append('file', new Blob([buf]), nome); if (entityId) fd.append('entity_id', String(entityId)); return call(user, '/logos', { method: 'POST', body: fd }); };

test('logo: a marca SAL oficial não pode ser trocada; CNPJ de outra marca (Pantanal) aceita logo próprio', async () => {
  const sal = await enviar(3, PNG_OK, entSal);
  assert.equal(sal.status, 409); assert.equal(sal.body.code, 'MARCA_SAL');
  assert.equal((await enviar(3, PNG_OK, null)).body.code, 'MARCA_SAL', 'logo da empresa 1 inteira também não');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM company_logos').get().n, 0);
  const pan = await enviar(3, PNG_OK, entPan);
  assert.equal(pan.status, 200, JSON.stringify(pan.body));
  assert.equal(pan.body.width, 120); assert.equal(pan.body.mime, 'image/png');
  const l = await call(3, '/logos');
  assert.equal(l.body.cnpjs.find((c) => c.id === entSal).marca_sal, true);
  assert.equal(l.body.cnpjs.find((c) => c.id === entPan).logo.width, 120);
  const arq = await call(3, `/logos/arquivo?entity_id=${entPan}`);
  assert.equal(arq.res.headers.get('content-type'), 'image/png');
  assert.ok(Buffer.from(await arq.res.arrayBuffer()).equals(PNG_OK));
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'empresa.logo_enviado' AND company_id = 1").get());
});

test('logo: formato e tamanho conferidos pelo conteúdo (SVG, arquivo falso, grande e PNG pequeno recusados)', async () => {
  assert.equal((await enviar(3, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'.padEnd(60)), entPan, 'logo.png')).body.code, 'FORMATO_INVALIDO');
  assert.equal((await enviar(3, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('nao e png de verdade, so o comeco')]), entPan)).body.code, 'FORMATO_INVALIDO');
  assert.equal((await enviar(3, png(40, 10), entPan)).body.code, 'TAMANHO_IMAGEM');
  assert.equal((await enviar(3, Buffer.concat([PNG_OK, Buffer.alloc(S.LOGO_MAX_BYTES)]), entPan)).body.code, 'ARQUIVO_GRANDE');
  assert.equal((await enviar(2, PNG_OK, entPan)).status, 403);
  assert.throws(() => S.salvarLogo(1, lion, { entityId: entPan, buffer: PNG_OK }), { status: 403 });
  assert.equal((await enviar(5, PNG_OK, entPan)).status, 404, 'CNPJ de outra empresa');
});

test('logo nos documentos: SAL = logo oficial; Pantanal = logo próprio (HTML e PDF); sem logo = nada; retirar volta ao que era', async () => {
  const LOGO_SAL = marca.marcaHtml({ faixa: true });
  assert.equal(marca.marcaOuLogo(1, ['SAL Matriz Ficticia', 'SAL'], { faixa: true }), LOGO_SAL, 'documento da SAL não muda');
  assert.deepEqual(marca.marcaPdf(1, ['SAL Matriz Ficticia']), { marca: true });
  const pan = marca.marcaOuLogo(1, ['Pantanal Locadora Ficticia', 'Pantanal'], { faixa: true });
  assert.match(pan, /^<div class="sal-marca marca-propria"><img alt="" src="data:image\/png;base64,/);
  assert.ok(!pan.includes('<svg') && !pan.includes('sal-marca-faixa'), 'nem o logo nem a faixa vermelha da SAL');
  const mp = marca.marcaPdf(1, ['Pantanal Locadora Ficticia']);
  assert.ok(mp.logo && mp.logo.alfa, 'PNG com transparência vira imagem + máscara');
  const doc = pdf.buildPdf([{ kind: 'title', text: 'Documento ficticio' }], { title: 'T', ...mp }).toString('latin1');
  assert.ok(doc.startsWith('%PDF-') && doc.includes('/Subtype /Image') && doc.includes('/SMask') && doc.includes('/Im1 Do'));
  assert.ok(!/ rg\n/.test(doc), 'sem o vetor do logo SAL');
  const semLogo = pdf.buildPdf([{ kind: 'title', text: 'Documento ficticio' }], { title: 'T' }).toString('latin1');
  assert.ok(!semLogo.includes('/Subtype /Image'));
  // licenciada (empresa 2): logo da empresa inteira vale para qualquer emissor dela
  assert.equal(marca.marcaOuLogo(2, ['Qualquer Razao'], {}), '');
  assert.equal((await enviar(5, png(200, 80, false), null)).status, 200);
  assert.match(marca.marcaOuLogo(2, ['Qualquer Razao'], {}), /marca-propria/);
  assert.ok(marca.marcaPdf(2).logo && !marca.marcaPdf(2).logo.alfa);
  assert.equal(marca.marcaOuLogo(1, ['Outra Marca Sem Logo Pantanal'], {}), '', 'o logo da licenciada não vaza para a empresa 1');
  // retirar
  assert.equal((await call(2, `/logos?entity_id=${entPan}`, { method: 'DELETE' })).status, 403);
  assert.equal((await call(3, `/logos?entity_id=${entPan}`, { method: 'DELETE' })).status, 200);
  assert.equal(marca.marcaOuLogo(1, ['Pantanal Locadora Ficticia'], {}), '');
  assert.equal((await call(3, `/logos?entity_id=${entPan}`, { method: 'DELETE' })).status, 404);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'empresa.logo_removido'").get());
});
