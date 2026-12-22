// Frente 199 (P-195c, parte) — o registro das decisões (src/decisoes-172.js / 178) não leva código interno de pendência
// ("P-41") nem nome técnico de opção/permissão ("rent_tarifa_periodo", "compras.gerenciar") para a tela.
// O que chega à pessoa: as TAREFAS que a 172 grava em ✅ Tarefas (título, descrição e a linha "🔗 ligada a") e as
// mensagens de erro das rotas. A lista GET /api/decisoes-172 e /api/decisoes-178 é só de API (administrador), sem tela.
// Dados FICTÍCIOS, sem rede; servidor de verdade. Lê só public/ e src/. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-199-textos-'));

let db, D172, runMigrations, server, base;
const admin = { id: 1, name: 'Ana Administradora', role: 'admin', company_id: 1, permissions: '[]' };
const CODIGO = /\bP-\d{2,3}[a-z]?\b/;
const TECNICO = /\b[a-z]{2,}_[a-z_]+\b|\/api\/|\b[a-z]{3,}\.[a-z_]{3,}\b/; // chave de opção, rota ou permissão técnica
const ler = (f) => fs.readFileSync(f, 'utf8');

before(async () => {
  ({ db } = await import('../src/db.js'));
  ({ runMigrations } = await import('../src/core/migrate.js'));
  await import('../src/lion/index.js');
  runMigrations();
  D172 = await import('../src/decisoes-172.js');
  db.prepare("INSERT OR REPLACE INTO users (id, name, username, password_hash, role, company_id, permissions) VALUES (1, ?, 'u199t-1', 'x', 'admin', 1, '[]')").run(admin.name);
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const auth = (req, res, next) => { req.user = admin; next(); };
  app.use('/api/tarefas', (await import('../src/tarefas.js')).tarefasRouter({ auth }));
  app.use('/api/decisoes-172', D172.decisoesRouter({ auth }));
  await new Promise((ok) => { server = app.listen(0, '127.0.0.1', ok); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server?.close(); fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); });
const call = async (method, url, body) => { const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); return { status: res.status, body: await res.json() }; };

test('199 textos/1: as tarefas que o registro de decisões grava não têm código interno nem nome técnico (título e descrição)', async () => {
  assert.ok(D172.TAREFAS.length >= 6);
  for (const t of D172.TAREFAS) {
    for (const [campo, texto] of [['título', t.title], ['descrição', t.desc]]) {
      assert.doesNotMatch(texto, CODIGO, `${t.ref} (${campo}): ${texto}`);
      assert.doesNotMatch(texto, TECNICO, `${t.ref} (${campo}): ${texto}`);
    }
  }
  // aplicadas pela rota (administrador), chegam assim à lista de tarefas
  const ap = await call('POST', '/api/decisoes-172/aplicar', {});
  assert.equal(ap.status, 200, JSON.stringify(ap.body).slice(0, 300));
  const lista = (await call('GET', '/api/tarefas?scope=todas&status=todas')).body.list.filter((x) => x.link_type === 'decisao_172');
  assert.equal(lista.length, D172.TAREFAS.length, 'as tarefas das decisões estão em ✅ Tarefas');
  for (const x of lista) { assert.doesNotMatch(x.title, CODIGO); assert.doesNotMatch(String(x.description || ''), CODIGO); assert.doesNotMatch(String(x.description || ''), TECNICO, x.description); }
});

test('199 textos/2: a tela de Tarefas não mostra o código do vínculo interno ("decisao_172: P-41-tarifa") e salvar a tarefa não apaga o vínculo', async () => {
  const tela = ler('public/tarefas.js');
  // lista: vínculo que não está entre os tipos que a pessoa escolhe aparece como "Tarefa criada pelo sistema", sem a referência
  assert.match(tela, /tk\.meta\.links\[t\.link_type\] \? `\$\{esc\(tk\.meta\.links\[t\.link_type\]\)\}: \$\{esc\(t\.link_ref\)\}` : 'Tarefa criada pelo sistema'/);
  assert.ok(!tela.includes('tk.meta.links[t.link_type] || t.link_type'), 'a lista não cai mais no nome técnico do vínculo');
  // formulário: vínculo interno vira um campo só de leitura (não vai no envio)
  assert.match(tela, /t\?\.link_type && !m\.links\[t\.link_type\]/);
  assert.match(tela, /<input value="Tarefa criada pelo sistema" disabled>/);
  // os tipos que a tela oferece não incluem o interno
  const meta = (await call('GET', '/api/tarefas/meta')).body;
  assert.ok(!Object.keys(meta.links).some((k) => k.startsWith('decisao')));
  // salvar sem os campos de vínculo (como a tela faz agora) mantém o vínculo: "aplicar" de novo não duplica a tarefa
  const t = db.prepare("SELECT id, link_ref FROM tasks WHERE link_type = 'decisao_172' ORDER BY id LIMIT 1").get();
  const salvo = await call('PUT', `/api/tarefas/${t.id}`, { title: 'Ligar a tarifa por período (ajustado pela gerência)', priority: 'alta' });
  assert.equal(salvo.status, 200, JSON.stringify(salvo.body).slice(0, 300));
  assert.deepEqual(db.prepare('SELECT link_type, link_ref FROM tasks WHERE id = ?').get(t.id), { link_type: 'decisao_172', link_ref: t.link_ref });
  const n = db.prepare("SELECT COUNT(*) FROM tasks WHERE link_type = 'decisao_172'").pluck().get();
  await call('POST', '/api/decisoes-172/aplicar', {});
  assert.equal(db.prepare("SELECT COUNT(*) FROM tasks WHERE link_type = 'decisao_172'").pluck().get(), n);
});

test('199 textos/3: migração 199 troca só o texto antigo que ninguém editou e guarda o anterior na auditoria', () => {
  const antigo = D172.TAREFAS_TEXTO_ANTIGO;
  assert.match(antigo['P-46-temporada'], CODIGO, 'o texto gravado pela 172 tinha o código interno');
  const t = Math.floor(Date.now() / 1000);
  db.prepare("DELETE FROM tasks WHERE link_type = 'decisao_172'").run(); // base de teste
  const ins = (ref, desc) => Number(db.prepare("INSERT INTO tasks (company_id, title, description, priority, status, link_type, link_ref, created_by, created_at, updated_at) VALUES (1, 'Tarefa ficticia', ?, 'normal', 'aberta', 'decisao_172', ?, 1, ?, ?)").run(desc, ref, t, t).lastInsertRowid);
  const intacta = ins('P-46-temporada', antigo['P-46-temporada']);
  const editada = ins('P-41-tarifa', 'Texto que a gerência reescreveu');
  const outra = Number(db.prepare("INSERT INTO tasks (company_id, title, description, priority, status, link_type, link_ref, created_by, created_at, updated_at) VALUES (1, 'Outra', ?, 'normal', 'aberta', 'outro', 'x', 1, ?, ?)").run(antigo['P-46-temporada'], t, t).lastInsertRowid);
  db.prepare("DELETE FROM schema_migrations WHERE id = '199_tarefas_decisao_texto'").run();
  runMigrations();
  const desc = (id) => db.prepare('SELECT description FROM tasks WHERE id = ?').pluck().get(id);
  const novo = D172.TAREFAS.find((x) => x.ref === 'P-46-temporada').desc;
  assert.equal(desc(intacta), novo); assert.doesNotMatch(desc(intacta), CODIGO);
  assert.equal(desc(editada), 'Texto que a gerência reescreveu', 'o que alguém editou fica como está');
  assert.equal(desc(outra), antigo['P-46-temporada'], 'tarefa de outro tipo não é tocada');
  const aud = db.prepare("SELECT entity_id, detail FROM audit_log WHERE action = 'tarefas.texto_ajustado'").all();
  assert.equal(aud.length, 1); assert.equal(aud[0].entity_id, String(intacta));
  assert.equal(JSON.parse(aud[0].detail).descricao_anterior, antigo['P-46-temporada'], 'o texto anterior fica guardado');
  assert.equal(db.prepare("SELECT COUNT(*) FROM tasks WHERE link_type = 'decisao_172'").pluck().get(), 2, 'não apaga nem cria tarefa');
});

test('199 textos/4: mensagens de erro das rotas de decisões falam a permissão pelo nome de tela, sem código interno', () => {
  for (const f of ['src/decisoes-172.js', 'src/decisoes-178.js']) {
    const src = ler(f);
    const msgs = [...src.matchAll(/(?:new PermissionError|fail)\(\s*(?:'[A-Z_]+',\s*)?'((?:[^'\\]|\\.)+)'/g)].map((m) => m[1]);
    if (f.endsWith('172.js')) assert.ok(msgs.length >= 8, 'achei as mensagens da 172');
    for (const m of msgs) {
      assert.doesNotMatch(m, CODIGO, `${f}: ${m}`);
      assert.doesNotMatch(m, /\b[a-z]{3,}\.[a-z_]{3,}\b/, `${f}: nome técnico de permissão em "${m}"`);
    }
  }
  // nenhuma tela consome a lista técnica das decisões (p, chave, o_que): ela é só de API
  for (const f of fs.readdirSync('public').filter((x) => /\.(js|html)$/.test(x))) {
    assert.doesNotMatch(ler(path.join('public', f)), /api\/decisoes-17[28]['"`]?\s*[,)]|api\/decisoes-17[28]\/aplicar/, `public/${f} passou a mostrar o registro técnico das decisões: confira os textos`);
  }
});
