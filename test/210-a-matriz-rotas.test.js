// Frente 210 — AUDITORIA DEFENSIVA DE ACESSO, parte A: MATRIZ AUTOMÁTICA DE TODAS AS ROTAS (servidor de verdade).
// A lista de rotas sai do próprio app Express em tempo de execução (ZAPDESK_ROTAS_ARQUIVO → src/core/rotas.js).
//   1) toda rota tem classificação revisada: PUBLICAS (lista abaixo, com o motivo) ou test/210-rotas-classificadas.json
//      ("permissao" = o atendente padrão recebe 403; "padrao" = exige uma das permissões que todo atendente tem —
//      quem não tem nenhuma recebe 403; "login" = qualquer pessoa logada alcança). ROTA NOVA SEM CLASSIFICAÇÃO FAZ ESTE
//      TESTE FALHAR: rode `ZAPDESK_210_GRAVAR=1 node --test test/210-a-matriz-rotas.test.js`, revise a diferença do
//      arquivo (git diff) e só então confirme. Rota classificada "permissao" que deixar de responder 403 também falha;
//   2) sem login → 401 em toda rota que não está em PUBLICAS;
//   3) entrada vazia/inesperada (id inexistente, id de texto, sem corpo, JSON malformado, campos gigantes, tipos
//      trocados, aspas) como visitante, atendente e administrador: nenhum 500, nenhuma mensagem com caminho de arquivo,
//      SQL ou erro de programação, nenhuma página de erro em inglês.
// Sem rede (test/210-servidor-sem-rede.js recusa qualquer conexão para fora da máquina). Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { subir } from './e2e-servidor.js';
import { pastaTemp, limpar, preencher, pedir, semearEmpresa } from './210-apoio.js';
import { varrer, MAQUINA } from './210-fuzz.js';

const TMP = pastaTemp('a');
const ARQ = path.resolve('test/210-rotas-classificadas.json');
const GRAVAR = process.env.ZAPDESK_210_GRAVAR === '1';

// Rotas que respondem sem login — cada uma com a conferência própria que a protege.
const PUBLICAS = {
  'POST /api/login': 'entrada (usuário + senha, limite de tentativas, 2 etapas)',
  'POST /api/logout': 'encerra a própria sessão; sem sessão não faz nada',
  'GET /healthz': 'saúde do serviço para o Docker: só "ok", sem dado',
  'GET /': 'página da aplicação (HTML estático; os dados vêm de /api, com login)',
  'GET /index.html': 'idem',
  'GET /ds-guia.html': 'guia visual estático (sem dado)',
  'GET /webhooks/whatsapp': 'verificação do webhook da Meta: exige o token de verificação',
  'POST /webhooks/whatsapp': 'webhook da Meta: assinatura HMAC do corpo; desligado sem canal oficial',
  'GET /webhooks/whatsapp/arquivo/:exp/:sig/:name': 'arquivo para a Meta baixar: link assinado (HMAC) com validade',
  'GET /webhooks/meta-social': 'verificação do webhook Instagram/Messenger: token de verificação; desligado sem credencial',
  'POST /webhooks/meta-social': 'webhook Instagram/Messenger: assinatura HMAC; desligado sem credencial',
  'GET /webhooks/meta-social/arquivo/:exp/:sig/:name': 'arquivo para a Meta baixar: link assinado com validade',
  'POST /webhooks/pagamentos/:provider/:empresa': 'webhook do gateway: token do gateway guardado no cofre da empresa',
  'POST /api/payments/webhook/:provider': 'webhook de pagamento (antigo): assinatura do gateway',
  'POST /mcp': 'servidor MCP: chave ZAPDESK_MCP_*_TOKEN; sem chave responde 404',
  'GET /mcp': 'idem',
  'GET /contrato/:token': 'página pública do contrato: token aleatório do link enviado ao cliente',
  'GET /aditivo/:token': 'página pública do aditivo: token aleatório do link',
  'POST /api/public/contracts/:token/accept': 'aceite do contrato: token do link',
  'POST /api/public/aditivos/:token/accept': 'aceite do aditivo: token do link',
  'GET /api/faturamento/publica/:token': 'fatura pública: token aleatório do link de pagamento',
  'GET /webchat': 'página do chat do site (estática)',
  'GET /webchat.js': 'script do chat do site (estático)',
  'GET /webchat/api/config': 'aparência do chat do site (sem dado de cliente)',
  'POST /webchat/api/start': 'visitante abre conversa no chat do site (limite por IP; desligado por padrão)',
  'POST /webchat/api/send': 'visitante envia mensagem: exige a chave da própria conversa',
  'GET /portal/api/types': 'tipos de solicitação do portal (lista fixa, sem dado)',
  'POST /portal/api/requests': 'cliente abre solicitação no portal (limite por IP)',
  'POST /portal/api/track': 'acompanhar solicitação: protocolo + chave da solicitação',
  'POST /portal/api/reply': 'responder solicitação: protocolo + chave',
  'GET /portal/api/file/:id': 'arquivo da solicitação: protocolo + chave',
  'POST /portal/api/login/start': 'entrada do portal: pede código (limite por IP e por documento)',
  'POST /portal/api/login/code': 'entrada do portal: reenvio do código (limite)',
  'POST /portal/api/login/verify': 'entrada do portal: confere o código (limite de tentativas)',
  'POST /portal/api/login/password': 'entrada do portal por senha (limite de tentativas)',
  'POST /portal/api/logout': 'encerra a própria sessão do portal',
  'POST /portal/api/access/start': 'pedido de acesso ao portal (limite por IP)',
  'POST /portal/api/access/verify': 'pedido de acesso: confere o código',
  'POST /portal/api/signup/start': 'cadastro no portal (limite por IP)',
  'POST /portal/api/signup/verify': 'cadastro no portal: confere o código',
};
// Mexem na sessão do próprio teste ou em outro processo: classificadas à mão, não chamadas na varredura logada.
const NAO_TOCAR = /^\/api\/(logout|login|accounts\/(add|switch|remove)|empresa-ativa$|whatsapp\/(logout|pair))/;
const PADRAO = ['reservas.ver', 'reservas.criar', 'crm.ver', 'crm.editar', 'docs.ver', 'contratos.ver', 'solicitacoes.ver', 'solicitacoes.atender', 'frota.ver'];

let L, S, rotas = [];
const chave = (r) => `${r.method} ${r.path}`;

before(async () => {
  process.env.TMPDIR = TMP; // os bancos temporários dos dois servidores ficam dentro da pasta deste teste (apagada no fim)
  const arq = path.join(TMP, 'rotas.json');
  process.env.ZAPDESK_ROTAS_ARQUIVO = arq;
  [L, S] = await Promise.all([subir('210a-limpo', { script: 'test/210-servidor-sem-rede.js' }), subir('210a-semeado', { script: 'test/210-servidor-sem-rede.js' })]);
  delete process.env.ZAPDESK_ROTAS_ARQUIVO;
  rotas = JSON.parse(fs.readFileSync(arq, 'utf8'));
  for (const X of [L, S]) { X.user('agente210'); X.user('zero210', { perms: PADRAO.map((p) => `-${p}`) }); X.user('adm210', { role: 'admin' }); }
  const d = S.dbx();
  try { semearEmpresa(d, 1, 'CLS210'); } finally { d.close(); }
});
after(() => { L?.stop(); S?.stop(); limpar(TMP); });

test('inventário: a lista de rotas sai do app em execução e cobre a aplicação inteira', () => {
  assert.ok(rotas.length > 2000, `esperava mais de 2000 rotas, veio ${rotas.length}`);
  for (const p of ['/api/docs-email/:kind/:id', '/api/crm-196/carteira/restricao', '/api/faturamento/faturas/:id', '/portal/api/me', '/webhooks/pagamentos/:provider/:empresa'])
    assert.ok(rotas.some((r) => r.path === p), `rota ${p} deveria estar na lista`);
});

test('1) sem login: toda rota responde 401 — exceto as públicas revisadas (que não podem dar 500)', async () => {
  const falhas = [];
  for (const r of rotas) {
    const res = await pedir(L.base, r.method, preencher(r.path));
    if (PUBLICAS[chave(r)]) { if (res.status === 500) falhas.push(`${chave(r)} (pública) → 500`); continue; }
    if (res.status !== 401) falhas.push(`${chave(r)} → ${res.status}`);
  }
  assert.deepEqual(falhas, [], `Rota sem proteção. Proteja com auth ou, se é pública de propósito, inclua em PUBLICAS com o motivo:\n${falhas.join('\n')}`);
  for (const k of Object.keys(PUBLICAS)) assert.ok(rotas.some((r) => chave(r) === k), `PUBLICAS cita uma rota que não existe mais: ${k}`);
});

test('2) classificação: toda rota classificada; "permissao" → 403 ao atendente padrão; "padrao" → 403 a quem não tem nenhuma permissão', async () => {
  let ckA = await S.login('agente210'); let ckZ = await S.login('zero210');
  const visto = {};
  for (const r of rotas) {
    const k = chave(r);
    if (PUBLICAS[k]) continue;
    if (NAO_TOCAR.test(r.path)) { visto[k] = { classe: 'login' }; continue; }
    const url = preencher(r.path);
    let a = await pedir(S.base, r.method, url, { cookie: ckA });
    if (a.status === 401 && r.path.startsWith('/api/')) { ckA = await S.login('agente210'); a = await pedir(S.base, r.method, url, { cookie: ckA }); }
    let z = { status: a.status };
    if (a.status !== 403) {
      z = await pedir(S.base, r.method, url, { cookie: ckZ });
      if (z.status === 401 && r.path.startsWith('/api/')) { ckZ = await S.login('zero210'); z = await pedir(S.base, r.method, url, { cookie: ckZ }); }
    }
    visto[k] = { classe: a.status === 403 ? 'permissao' : z.status === 403 ? 'padrao' : 'login', a: a.status, z: z.status };
  }
  if (GRAVAR) {
    const out = {}; for (const k of Object.keys(visto).sort()) out[k] = visto[k].classe;
    fs.writeFileSync(ARQ, `${JSON.stringify(out, null, 0).replace(/","/g, '",\n"').replace(/^\{/, '{\n').replace(/\}$/, '\n}')}\n`);
    return;
  }
  const cls = JSON.parse(fs.readFileSync(ARQ, 'utf8'));
  const semClasse = Object.keys(visto).filter((k) => !cls[k]);
  assert.deepEqual(semClasse, [], `Rota nova sem classificação de acesso (veja o cabeçalho deste arquivo):\n${semClasse.map((k) => `${k} → atendente ${visto[k].a}, sem permissões ${visto[k].z}`).join('\n')}`);
  const abriu = [];
  for (const [k, v] of Object.entries(visto)) {
    if (cls[k] === 'permissao' && v.classe !== 'permissao') abriu.push(`${k}: era 403 para o atendente padrão, agora ${v.a}`);
    if (cls[k] === 'padrao' && v.classe === 'login') abriu.push(`${k}: era 403 para quem não tem permissão nenhuma, agora ${v.z}`);
  }
  assert.deepEqual(abriu, [], `Rota que exigia permissão deixou de exigir:\n${abriu.join('\n')}`);
  const n = { permissao: 0, padrao: 0, login: 0 };
  for (const k of Object.keys(visto)) n[cls[k]]++;
  assert.ok(n.permissao > 1400 && n.login < 400, `distribuição inesperada: ${JSON.stringify(n)}`);
});

const pular = (r) => NAO_TOCAR.test(r.path);
const resumo = (a) => `${a.length} problema(s):\n${a.slice(0, 60).join('\n')}`;

test('3a) entrada inesperada SEM login: nenhum 500, nenhum detalhe interno', async () => {
  const { achados } = await varrer(L.base, rotas, null, { pular });
  assert.deepEqual(achados, [], resumo(achados));
});

test('3b) entrada inesperada como ATENDENTE padrão: nenhum 500, nenhum detalhe interno', async () => {
  const { achados, contagem } = await varrer(L.base, rotas, await L.login('agente210'), { pular, relogin: () => L.login('agente210') });
  assert.deepEqual(achados, [], resumo(achados));
  assert.ok((contagem[403] || 0) > 5000, `o atendente deveria ser recusado (403) na maior parte: ${JSON.stringify(contagem)}`);
});

test('3c) entrada inesperada como ADMINISTRADOR: nenhum 500, nenhum detalhe interno, mensagem em português', async () => {
  const { achados, contagem } = await varrer(L.base, rotas, await L.login('adm210'), { pular, relogin: () => L.login('adm210') });
  assert.deepEqual(achados, [], resumo(achados));
  assert.ok((contagem[400] || 0) + (contagem[404] || 0) > 5000, `esperava recusas 400/404: ${JSON.stringify(contagem)}`);
  assert.ok(MAQUINA.test('/webhooks/whatsapp') && !MAQUINA.test('/api/webhooks-saida'));
});
