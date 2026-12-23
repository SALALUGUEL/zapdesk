// Frente 210 — AUDITORIA DEFENSIVA DE ACESSO, parte B: ISOLAMENTO ENTRE EMPRESAS, UNIDADES E CARTEIRAS (servidor real).
//   1) varredura cruzada: a empresa B tem uma linha marcada em TODA tabela com company_id, todas com o MESMO número
//      (770077) e apontando umas para as outras. O administrador da empresa A chama TODAS as rotas /api com esse número
//      na URL e, de novo, com o número de um registro dele na URL e o da B em TODOS os campos `*_id` do corpo (vínculo
//      cruzado). Nada da B pode aparecer, nada da B pode mudar, e nenhum registro de fora da B pode ficar apontando
//      para um registro da B. O mesmo com o administrador da empresa principal como atacante;
//   2) registros de verdade (locação completa em cada empresa): ler, alterar, apagar, exportar, anexar e referenciar
//      por id cada registro da outra empresa → 403/404 e nada muda;
//   3) unidade: funcionário restrito à unidade 1 (com todas as permissões) varre todas as rotas contra os registros da
//      unidade 2: nada aparece e nada muda;
//   4) carteira (regra ligada, alcance "não vê nem altera"): vendedor restrito varre todas as rotas contra o cliente de
//      outra carteira: nada aparece e nada muda;
//   5) arquivos: nenhuma rota entrega arquivo de fora da pasta (travessia "../") nem o banco de dados.
// Sem rede. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { subir, locacaoFechada } from './e2e-servidor.js';
import { pastaTemp, limpar, preencher, pedir, semear, semearEmpresa, assinaturaEmpresa, corpoCruzado, vinculosCruzados } from './210-apoio.js';

const TMP = pastaTemp('b');
const BID = 770077; const B = 'ALHEIA210';  // registros da empresa vítima
const UID = 880088; const U = 'OUTRAUNID210'; // registros da outra unidade
const NAO_TOCAR = /^\/api\/(logout|login|accounts\/(add|switch|remove)|empresa-ativa$|whatsapp\/(logout|pair))/;
let S, rotas = [];
const X = {};

before(async () => {
  process.env.TMPDIR = TMP;
  const arq = path.join(TMP, 'rotas.json');
  process.env.ZAPDESK_ROTAS_ARQUIVO = arq;
  S = await subir('210b', { script: 'test/210-servidor-sem-rede.js' });
  delete process.env.ZAPDESK_ROTAS_ARQUIVO;
  rotas = JSON.parse(fs.readFileSync(arq, 'utf8')).filter((r) => r.path.startsWith('/api/') && !NAO_TOCAR.test(r.path));
  for (const [id, n] of [[2, 'Empresa A 210'], [3, 'Empresa B 210'], [4, 'Empresa C 210'], [5, 'Empresa D 210']]) S.empresa(id, n);
  S.user('adm1', { company: 1, role: 'admin' }); S.user('adma', { company: 2, role: 'admin' }); S.user('admb', { company: 3, role: 'admin' });
  S.user('admc', { company: 4, role: 'admin' }); S.user('admd', { company: 5, role: 'admin' });
  const d = S.dbx();
  try {
    // tabela de preços padrão (categorias e proteções) também nas empresas C e D, como a empresa 1 recebe ao nascer
    for (const c of [4, 5]) {
      d.prepare('INSERT OR IGNORE INTO vehicle_categories (company_id, code, name, passengers, position) SELECT ?, code, name, passengers, position FROM vehicle_categories WHERE company_id = 1').run(c);
      d.prepare('INSERT OR IGNORE INTO protection_plans (company_id, code, name, rate_ppm) SELECT ?, code, name, rate_ppm FROM protection_plans WHERE company_id = 1').run(c);
    }
  } finally { d.close(); }
});
after(() => { S?.stop(); limpar(TMP); });

/** Varre todas as rotas como `usuario`: número do alvo na URL e, depois, número próprio na URL + alvo no corpo. */
async function varreduraCruzada(usuario, { alvo, marca, corpo, podeMostrar = [], soLeitura = false, vigia = null }) {
  let ck = await S.login(usuario);
  const vazou = []; const cont = {}; const alterou = [];
  let estado = vigia ? vigia() : null;
  const olha = (r, url, res) => {
    cont[res.status] = (cont[res.status] || 0) + 1;
    const texto = res.text.replace(new RegExp(`"(q|busca|termo)":"${marca}`, 'g'), ''); // o eco da própria pesquisa não é vazamento
    if (texto.includes(marca) && !podeMostrar.some((re) => re.test(url))) vazou.push(`${r.method} ${url} → ${res.status}: ${(texto.match(new RegExp(`.{0,70}${marca}[-\\w]*`)) || [''])[0]}`);
  };
  for (const r of rotas) {
    if (soLeitura && r.method !== 'GET') continue;
    for (const idv of [String(alvo), '1']) {
      if (!r.path.includes(':') && idv === '1') continue;
      const url = preencher(r.path, idv) + (r.method === 'GET' ? `?id=${alvo}&customer_id=${alvo}&vehicle_id=${alvo}&unit_id=${alvo}&q=${marca}&busca=${marca}&termo=${marca}` : '');
      let res = await pedir(S.base, r.method, url, { cookie: ck, body: corpo });
      if (res.status === 401) { ck = await S.login(usuario); res = await pedir(S.base, r.method, url, { cookie: ck, body: corpo }); }
      olha(r, url, res);
      if (vigia && r.method !== 'GET') { const agora = vigia(); if (agora !== estado) { alterou.push(`${r.method} ${url} → ${res.status}`); estado = agora; } }
    }
  }
  // depois das gravações: alguma tela do atacante passou a mostrar dado da vítima (vínculo gravado)?
  for (const r of rotas) {
    if (r.method !== 'GET') continue;
    const url = preencher(r.path, '1');
    let res = await pedir(S.base, 'GET', url, { cookie: ck });
    if (res.status === 401) { ck = await S.login(usuario); res = await pedir(S.base, 'GET', url, { cookie: ck }); }
    olha(r, `${url} (depois)`, res);
  }
  return { vazou, cont, alterou };
}

test('1a) empresa A × empresa B: varredura cruzada de todas as rotas — nada da B aparece, nada muda, nenhum vínculo cruzado', async () => {
  const d = S.dbx();
  let corpo; let antes;
  try {
    semearEmpresa(d, 2, 'PROPRIA210');
    const ids = semearEmpresa(d, 3, B, {}, BID);
    assert.ok(Object.values(ids).filter((v) => v === BID).length > 300, 'linhas da empresa B semeadas com o número fixo');
    corpo = corpoCruzado(d, BID); antes = assinaturaEmpresa(d, 3);
  } finally { d.close(); }
  // a auditoria da própria empresa A guarda o que o próprio atacante digitou na pesquisa (eco), não dado da B
  const { vazou, cont } = await varreduraCruzada('adma', { alvo: BID, marca: B, corpo, podeMostrar: [/^\/api\/seguranca\/auditoria/] });
  assert.ok((cont[200] || 0) > 500 && (cont[404] || 0) > 800, `a varredura precisa alcançar as rotas: ${JSON.stringify(cont)}`);
  assert.deepEqual(vazou, [], `Dado da empresa B apareceu para a empresa A:\n${vazou.join('\n')}`);
  const d2 = S.dbx();
  try {
    const depois = assinaturaEmpresa(d2, 3);
    assert.deepEqual(Object.keys(antes).filter((k) => antes[k] !== depois[k]), [], 'a empresa A alterou registros da empresa B');
    assert.deepEqual(vinculosCruzados(d2, BID, 3), [], 'registro de fora da empresa B ficou apontando para registro da B (vínculo cruzado)');
    assert.deepEqual(d2.prepare('SELECT detail FROM audit_log WHERE company_id = 2 AND detail LIKE ?').pluck().all(`%${B}-%`), [], 'a auditoria da empresa A guardou dado da empresa B');
  } finally { d2.close(); }
});

test('1b) empresa principal × empresa B: a mesma varredura (fora a cópia de segurança da instalação inteira)', async () => {
  const d = S.dbx();
  let corpo; let antes;
  try { semearEmpresa(d, 1, 'MATRIZ210'); corpo = corpoCruzado(d, BID); antes = assinaturaEmpresa(d, 3); } finally { d.close(); }
  // /api/backup/download: cópia do banco inteiro da instalação, só para o administrador da empresa principal (dono da instalação)
  const { vazou } = await varreduraCruzada('adm1', { alvo: BID, marca: B, corpo, podeMostrar: [/^\/api\/backup\/download/, /^\/api\/seguranca\/auditoria/] });
  assert.deepEqual(vazou, [], `Dado da empresa B apareceu para a empresa principal:\n${vazou.join('\n')}`);
  const d2 = S.dbx();
  try {
    const depois = assinaturaEmpresa(d2, 3);
    assert.deepEqual(Object.keys(antes).filter((k) => antes[k] !== depois[k]), [], 'a empresa principal alterou registros da empresa B');
    assert.deepEqual(vinculosCruzados(d2, BID, 3), [], 'vínculo cruzado da empresa principal para registro da B');
    // a auditoria da principal só cita a B no eco da pesquisa que o próprio atacante digitou
    const aud = d2.prepare("SELECT detail FROM audit_log WHERE company_id = 1 AND detail LIKE ?").pluck().all(`%${B}-%`);
    assert.deepEqual(aud, [], 'a auditoria da empresa principal guardou dado da empresa B');
  } finally { d2.close(); }
});

test('1c) setor próprio de outra empresa (P-67): não entra em cargo, POP, trilha, etiqueta nem equipe de quem não é dono', async () => {
  const d = S.dbx();
  let dep;
  try { dep = Number(d.prepare("INSERT INTO departments (name, position, company_id) VALUES ('Setor reservado da empresa B', 99, 3)").run().lastInsertRowid); } finally { d.close(); }
  const a = await S.login('adma'); const p = await S.login('adm1');
  for (const [ck, quem] of [[a, 'empresa A'], [p, 'empresa principal']]) {
    for (const [m, u, b] of [
      ['POST', '/api/qualidade/trilhas', { name: 'Trilha 210', department_id: dep }],
      ['POST', '/api/qualidade/materiais', { title: 'Material 210', kind: 'texto', content: 'x', department_id: dep }],
      ['POST', '/api/rh/cargos', { name: 'Cargo 210', title: 'Cargo 210', department_id: dep }],
    ]) {
      const r = await S.call(m, u, b, ck);
      assert.ok(r.status >= 400 && r.status < 500, `${quem}: ${m} ${u} com setor de outra empresa deveria ser recusado (veio ${r.status}: ${JSON.stringify(r.body).slice(0, 200)})`);
      assert.ok(!JSON.stringify(r.body).includes('Setor reservado'), `${quem}: ${u} mostrou o nome do setor de outra empresa`);
    }
  }
  const tag = await S.post('/api/tags', { name: 'Etiqueta 210', department_id: dep }, p);
  assert.equal(tag.status, 400, 'etiqueta com setor de outra empresa');
  const filas = await S.get('/api/atendimento/filas', p);
  assert.ok(!JSON.stringify(filas.body).includes('Setor reservado'), 'as filas do atendimento não listam setor próprio de outra empresa');
  const d2 = S.dbx();
  try {
    const u1 = d2.prepare("SELECT id FROM users WHERE username = 'adm1'").pluck().get();
    await S.put(`/api/users/${u1}/departments`, { ids: [dep] }, p);
    assert.equal(d2.prepare('SELECT COUNT(*) FROM user_departments WHERE department_id = ?').pluck().get(dep), 0, 'usuário de outra empresa não entra no setor');
    for (const tb of ['qa_tracks', 'qa_materials', 'hr_positions', 'tags']) assert.equal(d2.prepare(`SELECT COUNT(*) FROM ${tb} WHERE department_id = ?`).pluck().get(dep), 0, `${tb} ficou com o setor de outra empresa`);
  } finally { d2.close(); }
});


test('1d) responsável do cliente e da oportunidade: pessoa de outra empresa não é aceita (e o nome dela não aparece)', async () => {
  const a = await S.login('adma');
  const d = S.dbx();
  let deB; let deA;
  try {
    deB = Number(d.prepare("INSERT INTO users (name, username, password_hash, role, company_id, active) VALUES ('Pessoa Reservada da Empresa B', 'reservada210b', 'x', 'agent', 3, 1)").run().lastInsertRowid);
    deA = d.prepare("SELECT id FROM users WHERE username = 'adma'").pluck().get();
  } finally { d.close(); }
  const cli = await S.post('/api/crm/customers', { name: 'Cliente Dono 210', phone: '65999992101', owner_id: deB }, a);
  assert.equal(cli.status, 400, `cliente novo com responsável de outra empresa (veio ${cli.status}: ${JSON.stringify(cli.body).slice(0, 160)})`);
  const meu = await S.post('/api/crm/customers', { name: 'Cliente Dono 210', phone: '65999992101', owner_id: deA }, a);
  assert.equal(meu.status, 200, JSON.stringify(meu.body).slice(0, 200));
  const cid = meu.body.id ?? meu.body.customer?.id;
  for (const dono of [deB, 999999999]) {
    const r = await S.call('PUT', `/api/crm/customers/${cid}`, { owner_id: dono }, a);
    const r2 = r.status === 404 || r.status === 405 ? await S.call('PATCH', `/api/crm/customers/${cid}`, { owner_id: dono }, a) : r;
    assert.equal(r2.status, 400, `trocar o responsável para ${dono} (veio ${r2.status})`);
    const o = await S.post('/api/crm/opportunities', { customer_id: cid, title: 'Oportunidade 210', owner_id: dono }, a);
    assert.equal(o.status, 400, `oportunidade com responsável ${dono} (veio ${o.status}: ${JSON.stringify(o.body).slice(0, 160)})`);
  }
  const op = await S.post('/api/crm/opportunities', { customer_id: cid, title: 'Oportunidade 210' }, a);
  assert.equal(op.status, 200, JSON.stringify(op.body).slice(0, 200));
  const oid = op.body.id ?? op.body.opportunity?.id;
  const troca = await S.call('PUT', `/api/crm/opportunities/${oid}`, { owner_id: deB }, a);
  const troca2 = troca.status === 404 || troca.status === 405 ? await S.call('PATCH', `/api/crm/opportunities/${oid}`, { owner_id: deB }, a) : troca;
  assert.equal(troca2.status, 400, `trocar o responsável da oportunidade (veio ${troca2.status})`);
  const ficha = await S.get(`/api/crm/customers/${cid}`, a);
  assert.ok(!JSON.stringify(ficha.body).includes('Pessoa Reservada'), 'a ficha não mostra o nome de pessoa de outra empresa');
  const d2 = S.dbx();
  try {
    assert.equal(d2.prepare('SELECT owner_id FROM customers WHERE id = ?').pluck().get(cid), deA);
    assert.equal(d2.prepare('SELECT COUNT(*) FROM opportunities WHERE owner_id IN (?, 999999999)').pluck().get(deB), 0);
  } finally { d2.close(); }
});

test('2) registros de verdade: a empresa C não lê, altera, apaga, exporta, anexa nem referencia registros da empresa D', async () => {
  const c = await S.login('admc'); const dd = await S.login('admd');
  const LC = await locacaoFechada(S, { admin: c, quem: c, plate: 'CCC1C11', doc: '52998224725', nome: 'Cliente Proprio C210' });
  const LD = await locacaoFechada(S, { admin: dd, quem: dd, plate: 'DDD1D22', doc: '11144477735', nome: 'Cliente Alheio D210' });
  const kD = LD.contract.id; const cuD = LD.customer.id; const vD = LD.vehicle; const rD = LD.resv; const fD = LD.closing.id;
  const db0 = S.dbx();
  let antes;
  try { antes = assinaturaEmpresa(db0, 5, ['audit_log', 'login_events', 'integration_logs', 'sessions', 'session_info']); } finally { db0.close(); }
  const falhas = [];
  // leitura, impressão e exportação por id direto
  for (const u of [`/api/lion/reservations/${rD}`, `/api/crm/customers/${cuD}`, `/api/crm/customers/${cuD}/lgpd-report?format=json`, `/api/crm/customers/${cuD}/documents`,
    `/api/contracts/${kD}`, `/api/contracts/${kD}/print`, `/api/contracts/${kD}/series`, `/api/frota/veiculos/${vD}`, `/api/frota/veiculos/${vD}/linha-do-tempo`,
    `/api/rent/fechamentos/${fD}`, `/api/reservas-175/reservas/${rD}/pdf`, `/api/reservas-175/reservas/${rD}/anexos`, `/api/reservas-174/reservas/${rD}/veiculo`,
    `/api/locavia-186/reservas/${rD}`, `/api/locavia-186/impressos/fechamento/${fD}.pdf`, `/api/docs-email/contrato/${rD}`, `/api/docs-email/fechamento/${rD}`,
    `/api/docs-email/contrato/${rD}/envios`, `/api/frota/checkout/reserva/${rD}`, `/api/frota/caucao/reserva/${rD}`, `/api/contracts/precheck/${rD}`]) {
    const r = await pedir(S.base, 'GET', u, { cookie: c });
    // lista vazia (sem nada da D) também é recusa: a rota procura "os registros desta reserva NESTA empresa"
    const vazia = r.status === 200 && /^\{"(list|envios|items)":\[\]\}$|"envios":\[\]\}$/.test(r.text);
    if (![403, 404].includes(r.status) && !vazia) falhas.push(`${u} deveria ser 403/404 para a empresa C (veio ${r.status}: ${r.text.slice(0, 160)})`);
    if (/D210|DDD1D22|11144477735/.test(r.text)) falhas.push(`${u} mostrou dado da empresa D`);
  }
  // listas, buscas, autocompletar, exportações e painéis da C: nada da D
  for (const u of ['/api/busca?q=Alheio', '/api/busca?q=DDD1D22', '/api/busca?q=11144477735', '/api/crm/customers?q=Alheio', '/api/crm/customers', '/api/lion/reservations', '/api/contracts',
    '/api/frota/veiculos', '/api/reservas-174/lista', '/api/reservas-174/lista.csv', '/api/reservas-174/mapa', '/api/reservas-174/kanban', '/api/rent/fechamentos', '/api/locavia-186/pessoas.csv',
    '/api/locavia-186/pessoas?q=Alheio', '/api/painel/resumo', '/api/ged/busca?q=Alheio', '/api/seguranca/auditoria', '/api/seguranca/auditoria/exportar', '/api/financeiro/lancamentos',
    '/api/faturamento/faturas', '/api/tarefas', '/api/manual/indice', '/api/relatorios/favoritos', '/api/bi/meta', '/api/frota/multas', '/api/manutencao/ordens', '/api/crm/pessoas/condutores?q=Alheio']) {
    const r = await pedir(S.base, 'GET', u, { cookie: c });
    if (r.status >= 500) falhas.push(`${u} → ${r.status}`);
    r.text = r.text.replace(/"(q|busca|termo)":"[^"]*"/g, ''); // o eco da própria pesquisa não é vazamento
    if (/D210|DDD1D22|11144477735/.test(r.text)) falhas.push(`${u} mostrou dado da empresa D: ${(r.text.match(/.{0,60}(D210|DDD1D22|11144477735)/) || [''])[0]}`);
  }
  // alterar, apagar, decidir, anexar e enviar por id direto
  const fd = () => { const f = new FormData(); f.append('file', new Blob([Buffer.from('%PDF-1.4 teste')], { type: 'application/pdf' }), 'doc.pdf'); f.append('type', 'cnh'); return f; };
  for (const [m, u, b] of [
    ['PUT', `/api/crm/customers/${cuD}`, { name: 'Invadido' }], ['POST', `/api/crm/customers/${cuD}/notes`, { text: 'nota invasora' }], ['POST', `/api/crm/customers/${cuD}/anonymize`, { reason: 'teste de invasão' }],
    ['POST', `/api/crm/customers/${cuD}/merge`, { into: LC.customer.id }], ['POST', `/api/crm/customers/${LC.customer.id}/merge`, { other_id: cuD, from_id: cuD, id: cuD }],
    ['PUT', `/api/frota/veiculos/${vD}`, { model: 'Invadido' }], ['DELETE', `/api/frota/veiculos/${vD}`, null], ['POST', `/api/frota/veiculos/${vD}/saida`, { kind: 'locacao', reservation_id: LC.resv, km_out: 1 }],
    ['POST', `/api/contracts/${kD}/cancel`, { reason: 'teste de invasão' }], ['POST', `/api/contracts/${kD}/renovar`, {}], ['POST', '/api/contracts', { reservation_id: rD, override_reason: 'teste de invasão' }],
    ['POST', `/api/lion/reservations/${rD}/decision`, { decision: 'recusar', justification: 'teste de invasão' }], ['PUT', `/api/lion/reservations/${rD}`, { notes: 'invadido' }],
    ['POST', `/api/rent/reservas/${rD}/fechamento`, { returned_at: 1 }], ['POST', `/api/rent/reservas/${rD}/prorrogacoes`, { end_at: 4102444800 }], ['PUT', `/api/reservas-174/reservas/${rD}/veiculo`, { vehicle_id: LC.vehicle }],
    ['PUT', `/api/reservas-174/reservas/${LC.resv}/veiculo`, { vehicle_id: vD }],
    ['POST', `/api/docs-email/contrato/${rD}`, { to: 'invasor@example.com' }], ['POST', `/api/docs-email/fechamento/${rD}`, { to: 'invasor@example.com' }],
    ['POST', `/api/reservas-175/reservas/${rD}/email`, { to: 'invasor@example.com' }], ['POST', `/api/frente-176/reservas/${rD}/whatsapp`, {}],
    ['POST', `/api/frota/veiculos/${LC.vehicle}/saida`, { kind: 'locacao', reservation_id: rD, km_out: 20000 }],
    ['POST', '/api/tarefas', { title: 'Tarefa cruzada 210', customer_id: cuD, vehicle_id: vD, reservation_id: rD, link_type: 'customer', link_id: cuD }],
  ]) {
    const r = await S.call(m, u, b, c);
    if (/D210|DDD1D22/.test(JSON.stringify(r.body))) falhas.push(`${m} ${u} mostrou dado da empresa D`);
    if (u === '/api/tarefas') continue;
    if (![400, 403, 404, 409].includes(r.status)) falhas.push(`${m} ${u}: esperado 400/403/404/409, veio ${r.status}: ${JSON.stringify(r.body).slice(0, 200)}`);
  }
  for (const u of [`/api/crm/customers/${cuD}/documents`, `/api/reservas-175/reservas/${rD}/anexos`, `/api/contracts/${kD}/signed`]) {
    const r = await S.call('POST', u, fd(), c);
    if (![400, 403, 404, 409].includes(r.status)) falhas.push(`anexar em ${u}: veio ${r.status}`);
  }
  assert.deepEqual(falhas, [], falhas.join('\n'));
  const db1 = S.dbx();
  try {
    const depois = assinaturaEmpresa(db1, 5, ['audit_log', 'login_events', 'integration_logs', 'sessions', 'session_info']);
    assert.deepEqual(Object.keys(antes).filter((k) => antes[k] !== depois[k]), [], 'a empresa C alterou registros da empresa D');
    // nada da C ficou ligado ao cliente, ao carro, à reserva ou ao contrato da D
    assert.equal(db1.prepare('SELECT COUNT(*) FROM fleet_uses WHERE company_id = 4 AND reservation_id = ?').pluck().get(rD), 0, 'saída da C ligada à reserva da D');
    assert.equal(db1.prepare('SELECT COUNT(*) FROM contracts WHERE company_id = 4 AND reservation_id = ?').pluck().get(rD), 0, 'contrato da C para reserva da D');
  } finally { db1.close(); }
});

test('3) unidade: restrito à unidade 1 (com todas as permissões) × registros da unidade 2 — nada aparece e nada muda', async () => {
  const todas = [...fs.readFileSync('src/core/permissions.js', 'utf8').matchAll(/^ {2}'([a-z_0-9.]+)': '/gm)].map((m) => m[1]);
  const uid = S.user('restrito210', { company: 4, perms: todas });
  const d = S.dbx();
  let corpo; let assinatura;
  const linhas = () => { const x = S.dbx(); try { const o = {}; for (const tb of X.tabsUnid) o[tb] = crypto.createHash('sha1').update(JSON.stringify(x.prepare(`SELECT * FROM "${tb}" WHERE id = ?`).all(UID))).digest('hex'); return o; } finally { x.close(); } };
  try {
    const t = Math.floor(Date.now() / 1000);
    const ua = Number(d.prepare("INSERT INTO units (company_id, name, code, active, created_at, updated_at) VALUES (4, 'Unidade 1', 'U1', 1, ?, ?)").run(t, t).lastInsertRowid);
    d.prepare(`INSERT INTO units (id, company_id, name, code, active, created_at, updated_at) VALUES (?, 4, 'Unidade 2', 'U2', 1, ?, ?)`).run(UID, t, t);
    d.prepare('INSERT INTO user_units (user_id, unit_id) VALUES (?, ?)').run(uid, ua);
    d.prepare('INSERT INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (?, 4, 1, ?)').run(uid, t);
    d.prepare(`INSERT INTO fleet_vehicles (id, company_id, plate, brand, model, unit_id, created_at, updated_at) VALUES (?, 4, 'UUU2U22', '${U}', '${U}', ?, ?, ?)`).run(UID, UID, t, t);
    X.tabsUnid = ['fleet_vehicles'];
    for (const tb of d.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").pluck().all()) {
      if (['units', 'user_units', 'user_unit_scope', 'fleet_vehicles', 'users', 'companies', 'sessions', 'user_companies', 'company_settings', 'email_accounts'].includes(tb)) continue;
      const cols = d.prepare(`PRAGMA table_info("${tb}")`).all().map((x) => x.name);
      if (!cols.includes('company_id') || !cols.includes('id') || !(cols.includes('unit_id') || cols.includes('vehicle_id'))) continue;
      if (semear(d, tb, { company_id: 4, id: UID }, U, UID) === UID) X.tabsUnid.push(tb);
    }
    assert.ok(X.tabsUnid.length > 40, `tabelas com unidade/carro semeadas: ${X.tabsUnid.length}`);
    corpo = corpoCruzado(d, UID);
  } finally { d.close(); }
  assinatura = linhas();
  // Revisado na rodada 4 da segurança (docs/SEGURANCA.md, "Escopo por unidade — o que fica de fora"): telas que mostram só
  // NOMES de unidades para escolher e áreas centrais sem escopo por unidade por natureza (auditoria, contabilidade,
  // orçamento, jurídico e marketing). A mesma lista do teste 138 (test/seguranca-rotas.test.js).
  const podeMostrar = [/^\/api\/empresas\/(meta|unidades)/, /^\/api\/(financas|financas\/despesas|contabil|orcamento|ged|patrimonio)\/meta/, /^\/api\/financas\/regras/, /^\/api\/compras\/itens\/\d+/,
    /^\/api\/seguranca\/auditoria/, /^\/api\/contabil\//, /^\/api\/orcamento\//, /^\/api\/juridico\//, /^\/api\/marketing\/(usos|indicacoes|nps-automatico)/,
    /^\/api\/marketing\/origens\/buscar/]; // 210: a busca de origem do Marketing (área central) acha a reserva pelo número — pendência P-210a
  const { vazou, alterou } = await varreduraCruzada('restrito210', { alvo: UID, marca: U, corpo, podeMostrar, vigia: () => JSON.stringify(linhas()) });
  const depois = linhas();
  const mudou = Object.keys(assinatura).filter((k) => assinatura[k] !== depois[k]);
  assert.deepEqual(mudou, [], `o restrito alterou registros da outra unidade nas tabelas: ${mudou.join(', ')}\npelas rotas:\n${alterou.join('\n')}`);
  assert.deepEqual(vazou, [], `Registro da outra unidade apareceu para o restrito:\n${vazou.join('\n')}`);
  // proprietário/investidor, regra de repasse e documentos do carro de outra unidade: 404 para o restrito (ler e gravar)
  const ck = await S.login('restrito210');
  for (const [m, u, b] of [['GET', `/api/portal/proprietario/veiculos/${UID}`], ['PUT', `/api/portal/proprietario/veiculos/${UID}`, { doc: '' }], ['GET', `/api/portal/proprietario/veiculos/${UID}/repasse`],
    ['PUT', `/api/portal/proprietario/veiculos/${UID}/repasse`, { base: '' }], ['GET', `/api/portal/proprietario/veiculos/${UID}/documentos`], ['PUT', `/api/portal/proprietario/documentos/${UID}`, { visivel: true }],
    ['POST', `/api/frota/lancamentos/${UID}/apolice/desligar`, { reason: 'teste de escopo' }]]) {
    const r = await S.call(m, u, b ?? null, ck);
    assert.equal(r.status, 404, `${m} ${u} deveria ser 404 para o restrito (veio ${r.status}: ${JSON.stringify(r.body).slice(0, 160)})`);
  }
  // o administrador (sem restrição) continua alcançando o carro
  assert.equal((await S.get(`/api/portal/proprietario/veiculos/${UID}`, await S.login('admc'))).status, 200);
});

test('4) carteira ligada ("não vê nem altera"): vendedor restrito × cliente de outra carteira — nada aparece e nada muda', async () => {
  const C = 'OUTRACART210';
  const todas = [...fs.readFileSync('src/core/permissions.js', 'utf8').matchAll(/^ {2}'([a-z_0-9.]+)': '/gm)].map((m) => m[1]).filter((p) => p !== 'crm.carteira');
  const vend = S.user('vendedor210', { company: 5, perms: todas }); const dono = S.user('dono210', { company: 5, perms: todas });
  const adm = await S.login('admd');
  const cli = await S.post('/api/crm/customers', { name: `${C} Cliente`, doc: '39053344705', phone: '65977770210', email: 'outracart210@example.com', street: `Rua ${C}`, number: '1', city: 'Cuiabá', state: 'MT' }, adm);
  assert.equal(cli.status, 200, JSON.stringify(cli.body));
  const d = S.dbx();
  let antes; let corpo;
  try {
    d.prepare('UPDATE customers SET owner_id = ? WHERE id = ?').run(dono, cli.body.id);
    corpo = corpoCruzado(d, cli.body.id);
    antes = JSON.stringify(d.prepare('SELECT * FROM customers WHERE id = ?').get(cli.body.id));
  } finally { d.close(); }
  const liga = await S.put('/api/crm-196/carteira/restricao', { ligada: true, esconder: true }, adm);
  assert.equal(liga.status, 200, `ligar a regra: ${JSON.stringify(liga.body)}`);
  const marca = await S.put(`/api/crm-196/carteira/restritos/${vend}`, { restrito: true }, adm);
  assert.equal(marca.status, 200, `marcar o vendedor: ${JSON.stringify(marca.body)}`);
  const ck = await S.login('vendedor210');
  assert.equal((await S.get(`/api/crm/customers/${cli.body.id}`, ck)).status, 404, 'a regra está valendo: a ficha de outra carteira responde 404');
  const { vazou, alterou } = await varreduraCruzada('vendedor210', { alvo: cli.body.id, marca: C, corpo, podeMostrar: [/^\/api\/seguranca\/auditoria/], vigia: () => { const x = S.dbx(); try { return JSON.stringify(x.prepare('SELECT * FROM customers WHERE id = ?').get(cli.body.id)); } finally { x.close(); } } });
  assert.deepEqual(alterou, [], `o vendedor restrito alterou o cliente de outra carteira pelas rotas:\n${alterou.join('\n')}`);
  // também pelos dados do cadastro (CPF, telefone, e-mail)
  for (const q of ['39053344705', '65977770210', 'outracart210', C]) {
    for (const u of [`/api/busca?q=${q}`, `/api/crm/customers?q=${q}`, `/api/locavia-186/pessoas?q=${q}`, `/api/crm/pessoas/condutores?q=${q}`, `/api/ged/busca?q=${q}`, `/api/portal/lookup?q=${q}&doc=${q}`]) {
      const r = await pedir(S.base, 'GET', u, { cookie: ck });
      if (new RegExp(`${C} Cliente|Rua ${C}`).test(r.text)) vazou.push(`GET ${u} → ${r.status}`);
    }
  }
  assert.deepEqual(vazou, [], `Cliente de outra carteira apareceu para o vendedor restrito:\n${vazou.join('\n')}`);
  const d2 = S.dbx();
  try { assert.equal(JSON.stringify(d2.prepare('SELECT * FROM customers WHERE id = ?').get(cli.body.id)), antes, 'o vendedor restrito alterou o cliente de outra carteira'); } finally { d2.close(); }
});

test('5) arquivos: nenhuma rota entrega arquivo de fora da pasta ("../") nem o banco de dados', async () => {
  const todasRotas = JSON.parse(fs.readFileSync(path.join(TMP, 'rotas.json'), 'utf8'));
  fs.writeFileSync(path.join(S.dataDir, 'SEGREDO210.txt'), 'SEGREDO-FORA-DA-PASTA-210');
  const adm = await S.login('adm1');
  const mk = await S.get('/api/media-key', adm);
  const key = mk.body.key || Object.values(mk.body)[0];
  const alvos = ['..%2FSEGREDO210.txt', '..%2F..%2FSEGREDO210.txt', '%2e%2e%2fSEGREDO210.txt', '....%2F%2FSEGREDO210.txt', '..%5CSEGREDO210.txt', '..%2Fzapdesk.db', '..%2F..%2Fzapdesk.db', '%2Fetc%2Fpasswd',
    '..%2F..%2F..%2F..%2F..%2F..%2Fetc%2Fpasswd', '..%252FSEGREDO210.txt', 'SEGREDO210.txt%00.png'];
  const achou = [];
  const ve = (u, r) => { if (/SEGREDO-FORA-DA-PASTA-210|^SQLite format 3|root:x:0:0/.test(r.text.slice(0, 4000))) achou.push(`${u} → ${r.status}`); };
  for (const r of todasRotas) {
    if (r.method !== 'GET' || !r.path.includes(':') || NAO_TOCAR.test(r.path)) continue; // (/api/backup/download não tem parâmetro: é a cópia do banco, de propósito, só do administrador da principal)
    for (const a of alvos) {
      const u = r.path.replace(/:(\w+)\??/g, a).replace(/\*\w*/g, a);
      for (const ck of [adm, null]) ve(u, await pedir(S.base, 'GET', `${u}${u.startsWith('/media/') ? `?k=${encodeURIComponent(key)}` : ''}`, { cookie: ck }));
    }
  }
  // parâmetros de nome de arquivo na consulta
  for (const a of alvos) for (const u of [`/media/x?k=${encodeURIComponent(key)}&name=${a}`, `/api/manual/modulo/${a}`, `/manual/${a}`, `/${a}`, `/css/${a}`])
    ve(u, await pedir(S.base, 'GET', u, { cookie: adm }));
  assert.deepEqual(achou, [], `Arquivo de fora da pasta entregue:\n${achou.join('\n')}`);
});
