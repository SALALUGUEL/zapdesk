// 189 — instabilidade da suíte: a subida do servidor de teste (test/apoio-servidor.js) não pode depender de a porta
// "livre" continuar livre até o servidor abrir. Aqui a porta sorteada é tomada DE PROPÓSITO por outro servidor, que
// ainda por cima responde 401 em /api/me (o sinal que os testes usavam para dizer "no ar"): o apoio tem de perceber,
// trocar de porta e entregar o servidor CERTO. Sem rede. Rodar: npm test
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import http from 'node:http';
import path from 'node:path';
import { subirServidor, portaLivre, rodarComPorta } from './apoio-servidor.js';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-189-apoio-'));
const env = { ...process.env, DATA_DIR: dataDir, DOCS_ENCRYPTION_KEY: '', ZAPDESK_2FA_EMERGENCIA_OFF: '1' };
for (const k of ['ANTHROPIC_API_KEY', 'DROPBOX_TOKEN', 'DROPBOX_REFRESH_TOKEN', 'SMTP_HOST', 'WA_TOKEN']) delete env[k];
const abertos = [];
after(() => { for (const x of abertos) x(); });

/** Outro "teste" que ganhou a porta: responde 401 a tudo, como um servidor da plataforma sem sessão. */
async function intruso() {
  const pedidos = [];
  const s = http.createServer((req, res) => { pedidos.push(req.url); res.writeHead(401, { 'content-type': 'application/json' }); res.end('{"error":"intruso"}'); });
  await new Promise((r) => s.listen(0, r));
  abertos.push(() => s.close());
  return { port: s.address().port, pedidos };
}

test('porta tomada por outro servidor (que responde 401): o apoio troca de porta e entrega o servidor certo', async () => {
  const outro = await intruso();
  const fila = [outro.port];
  const srv = await subirServidor({ env, portas: async () => fila.shift() ?? portaLivre() });
  abertos.push(() => { if (srv.child.exitCode == null) srv.child.kill('SIGTERM'); });
  assert.deepEqual(srv.portasTomadas, [outro.port], 'a primeira porta estava tomada e foi trocada');
  assert.notEqual(srv.port, outro.port);
  assert.equal(srv.base, `http://127.0.0.1:${srv.port}`);
  assert.equal(srv.child.exitCode, null, 'o servidor entregue está vivo');
  // é o servidor de verdade (a tela de login existe), não o intruso
  const me = await fetch(`${srv.base}/api/me`);
  assert.equal(me.status, 401);
  assert.notEqual((await me.json()).error, 'intruso');
  const login = await fetch(`${srv.base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: srv.base }, body: JSON.stringify({ username: 'admin', password: 'senha-errada-189' }) });
  assert.notEqual((await login.json()).error, 'intruso');
  assert.deepEqual(outro.pedidos, [], 'o apoio nem chegou a perguntar ao intruso: só confia depois de o PRÓPRIO processo avisar que abriu a porta');
});

test('todas as portas tomadas: desiste com erro claro (não fica esperando nem aceita o intruso)', async () => {
  const outro = await intruso();
  await assert.rejects(subirServidor({ env, tentativas: 2, portas: async () => outro.port }), /servidor não subiu \(porta \d+, tentativa 2\)[\s\S]*EADDRINUSE/);
  assert.deepEqual(outro.pedidos, []);
});

test('script que sobe o servidor nele mesmo: porta tomada → roda de novo em outra; outro erro não é repetido', async () => {
  const outro = await intruso();
  const script = path.join(dataDir, 'escuta.mjs');
  fs.writeFileSync(script, "import http from 'node:http';\nconst s = http.createServer();\ns.listen(Number(process.argv.at(-1)), () => { console.log('abriu ' + s.address().port); s.close(); });\n");
  const fila = [outro.port];
  let pedidas = 0;
  const r = await rodarComPorta([script], { encoding: 'utf8' }, { portas: async () => { pedidas += 1; return fila.shift() ?? portaLivre(); } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(pedidas, 2, 'uma porta tomada + uma boa');
  assert.match(r.stdout, /^abriu \d+/);
  assert.doesNotMatch(r.stdout, new RegExp(`abriu ${outro.port}\\b`));
  // erro que não é de porta: devolve na primeira, sem repetir
  const ruim = path.join(dataDir, 'quebra.mjs');
  fs.writeFileSync(ruim, "throw new Error('defeito de verdade');\n");
  pedidas = 0;
  const q = await rodarComPorta([ruim], { encoding: 'utf8' }, { portas: async () => { pedidas += 1; return portaLivre(); } });
  assert.notEqual(q.status, 0);
  assert.equal(pedidas, 1, 'defeito de verdade não é repetido');
});
