// Frente 214 — P-211c (telefone, marca e site do cadastro da empresa) e P-211e (o "1" no menu do robô).
// Sem rede: banco temporário, robô pelo chat do site (como test/robot.test.js).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ate } from './apoio-espera.js';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-214a-'));
delete process.env.ZAPDESK_DEMO;

let db, getSetting, setSetting, wc, E, engine, portal, mkt, integ;
let seq = 0;

before(async () => {
  ({ db, getSetting, setSetting } = await import('../src/db.js'));
  wc = await import('../src/webchat.js');
  await import('../src/chats.js');
  await import('../src/bot.js');
  await import('../src/lion/index.js');
  E = await import('../src/core/dados-empresa-214.js');
  engine = await import('../src/flow/engine.js');
  portal = await import('../src/portal/store.js');
  mkt = await import('../src/marketing.js');
  integ = await import('../src/integracoes.js');
  db.prepare('DELETE FROM departments').run();
  db.prepare("INSERT INTO departments (id, name, position) VALUES (1, 'Comercial', 1), (2, 'Financeiro', 2)").run();
  setSetting('hours_enabled', '0'); setSetting('lunch_enabled', '0'); setSetting('welcome_enabled', '0');
  db.prepare("INSERT INTO settings (key, value) VALUES ('webchat_enabled', '1') ON CONFLICT(key) DO UPDATE SET value = '1'").run();
});
after(() => { try { fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); } catch { /* em uso */ } });

function visitor(name) {
  wc._resetLimits(); seq += 1;
  const full = `${name} ${seq}`;
  const { token } = wc.startSession({ name: full, consent: true, ip: `10.14.0.${seq}` });
  return { token, seen: 0 };
}
async function conversa(v, texto) {
  wc.visitorSend(v.token, texto);
  let novas = [];
  await ate(() => { novas = wc.visitorMessages(v.token, v.seen).messages.filter((m) => !m.mine); return novas.length > 0; }, `resposta do robô a "${texto}"`);
  await new Promise((r) => setTimeout(r, 150)); // as respostas seguintes da mesma rodada
  const todas = wc.visitorMessages(v.token, v.seen).messages;
  v.seen = todas.at(-1)?.cursor ?? v.seen;
  return todas.filter((m) => !m.mine).map((m) => m.body);
}
const empresa = (k, v) => db.prepare('INSERT INTO company_settings (company_id, key, value) VALUES (1, ?, ?) ON CONFLICT(company_id, key) DO UPDATE SET value = excluded.value').run(k, v);

test('P-211c: para a empresa atual (dados da SAL) nada muda — telefone, nome, site e textos de sempre', () => {
  assert.equal(E.telefoneDaEmpresa(1), '+55 (65) 3626-1030');
  assert.equal(E.nomeMarca(1), 'SAL Aluguel de Carros');
  assert.equal(E.siteDaEmpresa(1), 'www.aluguenasal.com.br');
  assert.equal(E.fraseLigue(1), 'Se não encontrar o que precisa no menu, ligue para *+55 (65) 3626-1030*.');
  assert.equal(E.origensDePartida(1), 'https://aluguenasal.com.br\nhttps://www.aluguenasal.com.br');
  assert.equal(E.enderecoDoSite(1, '/acompanhar'), 'https://www.aluguenasal.com.br/acompanhar');
  // o texto de partida do código é o mesmo com que o banco nasce (se um mudar, este teste avisa)
  assert.equal(getSetting('menu_text'), E.PARTIDA.menu_text);
  assert.equal(getSetting('msg_closing'), E.PARTIDA.msg_closing);
  assert.equal(E.ajusteComEmpresa('menu_text'), E.PARTIDA.menu_text);
  // mesmo que a SAL cadastre um nome fantasia no CNPJ, o nome nos textos continua o de sempre
  const antes = db.prepare('SELECT id, fantasia FROM legal_entities WHERE company_id = 1 ORDER BY is_default DESC, id LIMIT 1').get();
  if (antes) {
    db.prepare('UPDATE legal_entities SET fantasia = ? WHERE id = ?').run('SAL', antes.id);
    assert.equal(E.nomeMarca(1), 'SAL Aluguel de Carros');
    assert.equal(E.ajusteComEmpresa('menu_text'), E.PARTIDA.menu_text);
    db.prepare('UPDATE legal_entities SET fantasia = ? WHERE id = ?').run(antes.fantasia, antes.id);
  }
  assert.equal(portal.settings().track_url, 'https://www.aluguenasal.com.br/acompanhar');
  assert.equal(mkt.defaultLanding(1), 'https://www.aluguenasal.com.br/');
  assert.deepEqual(wc.allowedOrigins(), ['https://aluguenasal.com.br', 'https://www.aluguenasal.com.br']);
});

test('P-211e: responder "1" ao menu clássico escolhe o setor; sem opções dentro dele o robô avisa o telefone e volta ao menu (regra de 11/12/2026, não é defeito)', async () => {
  const v = visitor('Visitante Um');
  const [menu] = await conversa(v, 'Olá');
  assert.match(menu, /\*1\* - Comercial/);
  const r = await conversa(v, '1');
  assert.match(r[0], /Você escolheu o setor \*Comercial\*/, 'o "1" foi entendido: o setor escolhido aparece');
  assert.match(r[1], /^Opção inválida\. Se não encontrar o que precisa no menu, ligue para \*\+55 \(65\) 3626-1030\*\.$/);
  assert.match(r[2], /\*1\* - Comercial/, 'volta ao menu');
  // o "1" NÃO foi recusado como escolha: a recusa de escolha usa o texto "Não entendi…" do menu
  assert.ok(!r.some((t) => /Não entendi/.test(t)));
  const ruim = await conversa(v, '9');
  assert.match(ruim[0], /^Não entendi\. Por favor, responda só com o número do setor\./, 'escolha que não existe: outro texto');
});

test('P-211c: motor do robô sem contexto usa a frase de partida; com contexto usa a frase recebida', () => {
  const flow = { start: 'm', nodes: { m: { type: 'menu', text: 'Menu', options: [{ key: '1', label: 'A', goto: 'f' }] }, f: { type: 'queue', text: '', department_id: null } } };
  const s = engine.startFlow(flow);
  assert.match(engine.stepFlow(flow, s.state, '1').replies[0], /\+55 \(65\) 3626-1030/);
  const ctx = { ligue: 'Se não encontrar o que precisa no menu, ligue para *+55 (11) 4000-0000*.' };
  assert.equal(engine.stepFlow(flow, s.state, '1', ctx).replies[0], `Opção inválida. ${ctx.ligue}`);
  assert.match(engine.stepFlow(flow, s.state, 'x', ctx).replies[0], /\+55 \(11\) 4000-0000/);
});

test('P-211c: empresa com telefone, site e nome fantasia próprios — robô, chat do site, portal, campanha e integrações usam os dados dela', async () => {
  empresa('contract_telefone', '(11) 4000-0000');
  empresa('contract_site', 'https://www.locadora-exemplo.example/');
  empresa('contract_razao', 'LOCADORA EXEMPLO LTDA');
  db.prepare('UPDATE legal_entities SET fantasia = ?, razao = ? WHERE company_id = 1').run('Locadora Exemplo', 'LOCADORA EXEMPLO LTDA');
  if (!db.prepare('SELECT 1 FROM legal_entities WHERE company_id = 1').get()) {
    db.prepare("INSERT INTO legal_entities (company_id, razao, fantasia, cnpj, is_default, active, created_at, updated_at) VALUES (1, 'LOCADORA EXEMPLO LTDA', 'Locadora Exemplo', '11222333000181', 1, 1, 1, 1)").run();
  }
  assert.equal(E.telefoneDaEmpresa(1), '+55 (11) 4000-0000');
  assert.equal(E.siteDaEmpresa(1), 'www.locadora-exemplo.example');
  assert.equal(E.nomeMarca(1), 'Locadora Exemplo');
  assert.deepEqual(E.dadosDeTela(1), { nome: 'Locadora Exemplo', telefone: '+55 (11) 4000-0000', site: 'www.locadora-exemplo.example', dominio_email: 'locadora-exemplo.example' });
  // texto de nascença sai com o nome da empresa; o guardado no banco não é alterado
  assert.equal(E.ajusteComEmpresa('menu_text'), 'Olá! Bem-vindo(a) à Locadora Exemplo. Para agilizar seu atendimento, digite o número do setor:');
  assert.equal(getSetting('menu_text'), E.PARTIDA.menu_text);
  assert.match(E.ajusteComEmpresa('msg_closing'), /Obrigado por falar com a Locadora Exemplo!/);
  assert.equal(E.comNomeDaEmpresa('Se precisar de algo, a SAL atende 24 horas.'), 'Se precisar de algo, a Locadora Exemplo atende 24 horas.');
  // padrões que não foram gravados passam a seguir o site da empresa
  assert.equal(portal.settings().track_url, 'https://www.locadora-exemplo.example/acompanhar');
  assert.equal(mkt.defaultLanding(1), 'https://www.locadora-exemplo.example/');
  assert.deepEqual(wc.allowedOrigins(), ['https://locadora-exemplo.example', 'https://www.locadora-exemplo.example']);
  assert.ok(!wc.allowedOrigins().some((o) => /aluguenasal/.test(o)), 'o site de partida deixa de ser autorizado quando a empresa tem o dela');
  const cat = integ.CATALOG?.find?.((e) => e.key === 'webchat');
  if (cat) assert.equal(cat.name, 'Chat do site (locadora-exemplo.example)');
  // robô de verdade
  const v = visitor('Visitante Dois');
  const [menu] = await conversa(v, 'Olá');
  assert.match(menu, /Bem-vindo\(a\) à Locadora Exemplo\./);
  const r = await conversa(v, '2');
  assert.match(r[1], /ligue para \*\+55 \(11\) 4000-0000\*/);
  assert.ok(!r.join('\n').includes('3626-1030'));
});

test('P-211c: texto do menu editado na tela sai exatamente como foi escrito; ajuste gravado vence o padrão', () => {
  setSetting('menu_text', 'Olá, aqui é a SAL Aluguel de Carros (texto meu).');
  assert.equal(E.ajusteComEmpresa('menu_text'), 'Olá, aqui é a SAL Aluguel de Carros (texto meu).');
  wc.saveWebchatSettings({ origins: 'https://outro.example', enabled: true });
  assert.deepEqual(wc.allowedOrigins(), ['https://outro.example']);
});

test('P-211c: dado ruim no cadastro cai no valor de partida (nunca frase quebrada)', () => {
  empresa('contract_telefone', 'ramal 12');
  empresa('contract_site', 'não temos');
  db.prepare('UPDATE legal_entities SET telefone = NULL WHERE company_id = 1').run();
  assert.equal(E.telefoneDaEmpresa(1), '+55 (65) 3626-1030');
  assert.equal(E.siteDaEmpresa(1), 'www.aluguenasal.com.br');
  empresa('contract_telefone', '+55 65 3000-0000');
  assert.equal(E.telefoneDaEmpresa(1), '+55 65 3000-0000');
  empresa('contract_telefone', '0800 123 4567');
  assert.equal(E.telefoneDaEmpresa(1), '0800 123 4567');
});

test('P-211c: nenhum outro telefone, e-mail, CNPJ ou site da SAL fixo no código além dos conhecidos (lista fechada)', () => {
  const raiz = path.resolve('.');
  const conhecidos = new Set([
    'src/core/dados-empresa-214.js',  // os valores de partida
    'src/flow/engine.js',             // frase de partida do motor (sem banco)
    'src/db.js',                      // textos com que o banco nasce
    'src/contracts/store.js',         // migração 010: os dados da própria SAL gravados no cadastro
    'src/decisoes-178.js',            // e-mail de compras informado pelo dono, só na empresa SAL
    'src/pagamentos/index.js',        // endereço público da instalação (PUBLIC_URL configura)
    'src/marketing.js',               // valor de partida da página de destino
    'src/portal/importar.js',         // domínios da própria SAL ignorados na importação de contatos
    'src/core/mailer-marca.js',       // identificador interno do logo no e-mail
    'src/wa/telnyx.js', 'src/email.js', 'src/portal/routes.js', // só comentário
    'public/frente-214.js',           // valores de partida da tela
    'public/email.js',                // exemplo de partida, trocado por exemploDaEmpresa214
    'public/index.html',              // exemplos de partida (frente-214.js troca) e ajuda de configuração
    'public/privacidade.html', 'public/ajuda.html', // páginas públicas da SAL (ver docs/EMPRESA-DADOS-214.md)
  ]);
  const re = /3626-?1030|aluguenasal|19\.?226\.?325/;
  const achados = [];
  const varrer = (dir) => {
    for (const d of fs.readdirSync(path.join(raiz, dir), { withFileTypes: true })) {
      const rel = `${dir}/${d.name}`;
      if (d.isDirectory()) { if (!/^(public\/(manual|site|vendor|marca|icons|img))$/.test(rel) && d.name !== 'node_modules') varrer(rel); continue; }
      if (!/\.(js|html)$/.test(d.name)) continue;
      if (re.test(fs.readFileSync(path.join(raiz, rel), 'utf8')) && !conhecidos.has(rel)) achados.push(rel);
    }
  };
  varrer('src'); varrer('public');
  assert.deepEqual(achados, [], 'arquivo novo com dado da SAL fixo: leia de src/core/dados-empresa-214.js');
});
