// Frente 200 — homologação pela tela do que as frentes 195 a 199 fizeram, mais a tela do e-mail do setor de compras
// (P-199d) e a conferência do feriado estadual de Mato Grosso (P-196e). Cada teste falha sem a correção. Dados FICTÍCIOS.
//  1. Exportações que ainda saíam com data AAAA-MM-DD ou número interno: faturas (CSV), relatório de OS (CSV) e o
//     impresso do fechamento da locação (PDF: "Devolução: 1798563600").
//  2. Locações: a data que a pessoa digita (prorrogar, trocar de categoria) é dd/mm/aaaa hh:mm — o código REAL de
//     public/rent.js converte para o servidor e recusa texto que não é data.
//  3. Histórico do pedido: nenhum registro aparece como código interno ("troca_categoria_pedida").
//  4. Relatórios: o que é só da empresa toda mostra explicação (não "Não foi possível carregar" com "Tentar de novo").
//  5. E-mail do setor de compras: tela (Compras › Requisições › Opções), mesma permissão para ler e gravar, validação,
//     auditoria, e as tarefas de decisão apontam para a tela (migração 200 troca só o texto que ninguém editou).
//  6. Feriado estadual de MT: só o 20/11 (Lei Estadual 7.879/2002), já nacional — nada cadastrado em dobro.
// Lê só public/, src/ e test/ (o que existe na imagem do servidor). Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-200-homolog-'));

let db, server, base, D172, HU;
const U = (id, role, perms = '[]') => ({ id, name: `Pessoa Ficticia ${id}`, role, company_id: 1, permissions: perms });
const admin = U(1, 'admin');
const aprovador = U(2, 'agent', '["estoque.ver","compras.aprovar"]');
const comprador = U(3, 'agent', '["estoque.ver","compras.solicitar","compras.gerenciar"]');
const now = () => Math.floor(Date.now() / 1000);
const ler = (f) => fs.readFileSync(f, 'utf8');
const CRU = /\b1[5-9]\d{8}\b|\b\d{4}-\d{2}-\d{2}\b/; // número de segundos (2017–2033) ou AAAA-MM-DD

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  D172 = await import('../src/decisoes-172.js');
  HU = await import('../src/core/horas-uteis.js');
  runMigrations();
  for (const u of [admin, aprovador, comprador]) db.prepare("INSERT OR REPLACE INTO users (id, name, username, password_hash, role, company_id, permissions) VALUES (?, ?, ?, 'x', ?, 1, ?)").run(u.id, u.name, `u200-${u.id}`, u.role, u.permissions);
  (await import('../src/empresas.js')).defaultEntity(1);
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const auth = (req, res, next) => { req.user = { 2: aprovador, 3: comprador }[Number(req.headers['x-quem'])] || admin; next(); };
  app.use('/api/faturamento', (await import('../src/faturamento-completo.js')).faturamentoCompletoRouter({ auth }));
  app.use('/api/frota-patrimonio', (await import('../src/frota/p170-routes.js')).frotaPatrimonioRouter({ auth }));
  app.use('/api/decisoes-172', D172.decisoesRouter({ auth }));
  await new Promise((ok) => { server = app.listen(0, '127.0.0.1', ok); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server?.close(); fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); });
const call = async (method, url, body, quem = 1) => {
  const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', 'x-quem': String(quem) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch { /* CSV */ }
  return { status: res.status, text, body: json };
};

// ============================================================================ 1
test('200/1 (P-199c): faturas (CSV), relatório de OS (CSV) e impresso do fechamento (PDF) saem com data em dd/mm/aaaa', async () => {
  const t = now();
  // Faturamento › Exportar (CSV)
  const d = await call('POST', '/api/faturamento/rascunhos', { customer_doc: '52998224725', customer_name: 'Cliente Ficticio 200', items: [{ category: 'locacao', description: 'Diárias (exemplo)', qty: 2, unit: '100,00' }] });
  assert.equal(d.status, 200, d.text.slice(0, 300));
  const em = await call('POST', `/api/faturamento/rascunhos/${d.body.id}/emitir`, {});
  assert.equal(em.status, 200, em.text.slice(0, 300));
  const csv = await call('GET', '/api/faturamento/exportar.csv');
  assert.equal(csv.status, 200);
  const linha = csv.text.split('\n').find((l) => l.includes('Cliente Ficticio 200'));
  assert.ok(linha, 'a fatura está no arquivo');
  assert.match(linha, /;\d{2}\/\d{2}\/\d{4};\d{2}\/\d{2}\/\d{4};/, `Emissão e Vencimento em dd/mm/aaaa: ${linha}`);
  assert.doesNotMatch(linha, CRU, linha);

  // Patrimônio da frota › relatório de ordens de serviço (CSV)
  const veic = Number(db.prepare("INSERT INTO fleet_vehicles (company_id, plate, status, created_at, updated_at) VALUES (1, 'ZZZ0H01', 'disponivel', ?, ?)").run(t, t).lastInsertRowid);
  db.prepare("INSERT INTO fleet_work_orders (company_id, number, vehicle_id, plate, kind, status, problem, opened_date, created_by, created_at, updated_at) VALUES (1, 901, ?, 'ZZZ0H01', 'corretiva', 'em_execucao', 'Exemplo', '2027-01-05', 1, ?, ?)").run(veic, t, t);
  const rel = await call('GET', '/api/frota-patrimonio/os-relatorio.csv');
  assert.equal(rel.status, 200, rel.text.slice(0, 300));
  const os1 = rel.text.split('\n').find((l) => l.includes('ZZZ0H01'));
  assert.ok(os1, 'a OS está no arquivo');
  assert.match(os1, /;05\/01\/2027;ZZZ0H01;/, os1);
  assert.doesNotMatch(os1, CRU, os1);

  // Cadastros LOCAVIA › Impressos › fechamento da locação (PDF): a devolução é um instante em segundos
  const L = await import('../src/locavia-186.js');
  const devolucao = 1798563600; // 29/12/2026 13:00 em Cuiabá — o número que aparecia no papel
  const rid = Number(db.prepare(`INSERT INTO reservation_requests (company_id, code, status, customer_name, customer_doc, customer_phone, input_json, quote_json, quote_hash, total_cents, created_by_type, created_at, updated_at, start_at, end_at)
    VALUES (1, 'R200A', 'aprovada', 'Cliente Ficticio 200', '52998224725', '65999990000', '{}', '{}', 'h', 51000, 'user', ?, ?, ?, ?)`).run(t, t, devolucao - 4 * 86400, devolucao).lastInsertRowid);
  const lines = JSON.stringify([{ key: 'km', kind: 'cobranca', label: 'Km excedente', amount_cents: 5000 }]);
  const fid = Number(db.prepare(`INSERT INTO rent_closings (company_id, reservation_id, status, returned_at, days_contracted, days_charged, lines_json, charges_cents, credits_cents, net_cents, sha256, closed_by, closed_at)
    VALUES (1, ?, 'fechado', ?, 4, 4, ?, 5000, 0, 5000, ?, 1, ?)`).run(rid, devolucao, lines, crypto.createHash('sha256').update(lines).digest('hex'), t).lastInsertRowid);
  const pdf = L.closingPdf(1, { type: 'user', user: admin }, fid).content.toString('latin1');
  assert.doesNotMatch(pdf, /1798563600/, 'o número interno da devolução não vai para o papel');
  assert.match(pdf, /29\/12\/2026 13:00/, 'a devolução sai como 29/12/2026 13:00 (horário de Cuiabá)');
});

// ============================================================================ 2
test('200/2 (P-195c): prorrogar e trocar de categoria pedem a data em dd/mm/aaaa hh:mm (código real de public/rent.js)', () => {
  const src = ler('public/rent.js');
  const trecho = src.match(/const lerDataHora = \(txt\) => \{[\s\S]*?\n {2}\};/);
  assert.ok(trecho, 'public/rent.js tem o leitor de data e hora digitada');
  const lerDataHora = vm.runInNewContext(`${trecho[0]}; lerDataHora`, { String, RegExp });
  assert.equal(lerDataHora('25/12/2026 13:00'), '2026-12-25T13:00');
  assert.equal(lerDataHora(' 5/1/2027 8:05 '), '2027-01-05T08:05');
  assert.equal(lerDataHora('25/12/2026 às 13h30'), '2026-12-25T13:30');
  assert.equal(lerDataHora('25/12/2026'), '2026-12-25T00:00');
  assert.equal(lerDataHora('2026-12-25 13:00'), '2026-12-25T13:00', 'quem ainda digita no formato antigo não é recusado');
  assert.equal(lerDataHora('amanhã cedo'), null);
  assert.equal(lerDataHora('31-12 de tarde'), null);
  // as duas perguntas usam o leitor e avisam quando o texto não é data; nenhuma tela pede AAAA-MM-DD à pessoa
  // 201 (P-200e): a pergunta passou a usar o campo de data e hora nativo; o texto de apoio continua dd/mm/aaaa hh:mm
  assert.match(src, /rotulo: 'Nova data e hora de devolução', dica: 'dd\/mm\/aaaa hh:mm, horário de Cuiabá', tipo: 'datahora', valor: toLocal\(d\.end_at \+ 86400\)/);
  assert.match(src, /const new_end_at = lerDataHora\(v\);\s*if \(!new_end_at\) return dsToast\('Data não reconhecida/);
  assert.match(src, /const effective_at = when\.trim\(\) \? lerDataHora\(when\) : undefined;\s*if \(effective_at === null\) return dsToast\('Data não reconhecida/);
  for (const f of fs.readdirSync('public').filter((x) => x.endsWith('.js'))) {
    for (const l of ler(path.join('public', f)).split('\n')) {
      if (/(dsPrompt|cxPrompt|dsConfirm|dsToast|placeholder=)/.test(l)) assert.doesNotMatch(l.replace(/\/\/.*$/, ''), /AAAA-MM-DD/, `${f}: pergunta ou aviso pede/mostra AAAA-MM-DD: ${l.trim().slice(0, 160)}`);
    }
  }
  // Financeiro › Recorrentes › "Gerar o mês": o aviso mostra 12/2026, não 2026-12
  assert.match(ler('public/fin-rotinas.js'), /const mesBr = month\.split\('-'\)\.reverse\(\)\.join\('\/'\);[^\n]*\n\s*dsToast\(r\.created \? `\$\{r\.created\} cobrança\(s\) criada\(s\) para \$\{mesBr\}`/);
});

// ============================================================================ 3
test('200/3 (P-195c): o histórico do pedido não mostra código interno de registro', () => {
  const app = ler('public/app.js');
  // nomes cadastrados: o objeto de app.js mais os acréscimos das outras telas
  const nomes = new Set();
  const pegar = (txt) => { for (const m of txt.matchAll(/(?:^|[{,\s])([a-z][a-z0-9_]*): '/g)) nomes.add(m[1]); };
  pegar(app.match(/const ACTION_LABEL = \{[^\n]*\n/)[0]);
  for (const f of fs.readdirSync('public').filter((x) => x.endsWith('.js'))) for (const m of ler(path.join('public', f)).matchAll(/Object\.assign\(ACTION_LABEL, \{([\s\S]*?)\}\);/g)) pegar(m[1]);
  for (const a of ['prorrogacao_pedida', 'prorrogacao_aprovada', 'prorrogacao_rejeitada', 'prorrogacao_cancelada', 'troca_categoria_pedida', 'troca_categoria_aprovada', 'troca_categoria_rejeitada', 'troca_categoria_cancelada', 'locacao_fechada', 'locacao_fechamento_cancelado']) {
    assert.ok(nomes.has(a), `o registro "${a}" tem nome de tela`);
  }
  // todo registro que src/rent grava no histórico do pedido tem nome
  for (const f of fs.readdirSync('src/rent').filter((x) => x.endsWith('.js'))) {
    for (const m of ler(path.join('src/rent', f)).matchAll(/logEvent\([^;\n]*?, '([a-z][a-z0-9_]*)'/g)) assert.ok(nomes.has(m[1]), `src/rent/${f}: registro "${m[1]}" sem nome de tela`);
  }
  // e o que ainda não tiver nome sai em palavras, nunca com sublinhado
  const fn = app.match(/function acaoRotulo\(a\) \{[^\n]*\}/);
  assert.ok(fn, 'app.js tem a função que dá nome ao registro do histórico');
  const acaoRotulo = vm.runInNewContext(`const ACTION_LABEL = { criado: 'Pedido criado' }; ${fn[0]}; acaoRotulo`, { String });
  assert.equal(acaoRotulo('criado'), 'Pedido criado');
  assert.equal(acaoRotulo('registro_novo_qualquer'), 'Registro novo qualquer');
  assert.equal(acaoRotulo(''), '—');
  assert.match(app, /\$\{esc\(acaoRotulo\(ev\.action\)\)\}/);
  assert.doesNotMatch(app, /ACTION_LABEL\[ev\.action\] \|\| ev\.action/);
});

// ============================================================================ 4
test('200/4 (P-195c): relatório só da empresa toda mostra explicação para a pessoa restrita por unidade, sem "Tentar de novo"', () => {
  const tela = ler('public/orcamento.js');
  assert.match(tela, /if \(err\.data\?\.code === 'FORA_DA_UNIDADE'\) \{ ox\.report = null; dsEmpty\(out, \{ icone: '🏢', titulo: 'Relatório só da empresa toda'/);
  // o servidor manda o código junto da mensagem (a tela depende dele)
  assert.match(ler('src/orcamento.js'), /é da empresa toda; seu acesso é restrito à\(s\) unidade\(s\): \$\{nomesDasUnidades\(cid, scope\)\}\.`\), \{ code: 'FORA_DA_UNIDADE', status: 403 \}/);
  assert.match(ler('public/app.js'), /if \(!res\.ok\) throw Object\.assign\(new Error\(data\.error \|\| 'Erro'\), \{ data \}\);/);
});

// ============================================================================ 5
test('200/5 (P-199d): e-mail do setor de compras pela tela — permissão, validação, auditoria e tarefa apontando para a tela', async () => {
  // quem não é administrador nem aprova compras não lê nem grava
  assert.equal((await call('GET', '/api/decisoes-172/compras-email', null, 3)).status, 403);
  assert.equal((await call('POST', '/api/decisoes-172/compras-email', { email: 'compras@exemplo.test' }, 3)).status, 403);
  // quem aprova compras lê (vazio) e grava
  const vazio = await call('GET', '/api/decisoes-172/compras-email', null, 2);
  assert.equal(vazio.status, 200, vazio.text); assert.equal(vazio.body.compras_email_setor, null); assert.ok(vazio.body.remetente);
  const ruim = await call('POST', '/api/decisoes-172/compras-email', { email: 'compras-sem-arroba' }, 2);
  assert.equal(ruim.status, 400); assert.match(ruim.body.error, /E-mail inválido/);
  const ok = await call('POST', '/api/decisoes-172/compras-email', { email: ' Compras@Exemplo.Test ' }, 2);
  assert.equal(ok.status, 200); assert.equal(ok.body.compras_email_setor, 'compras@exemplo.test');
  assert.equal((await call('GET', '/api/decisoes-172/compras-email')).body.compras_email_setor, 'compras@exemplo.test');
  const aud = db.prepare("SELECT actor_id, detail FROM audit_log WHERE action = 'compras.email_setor' ORDER BY id DESC LIMIT 1").get();
  assert.deepEqual(JSON.parse(aud.detail), { de: null, para: 'compras@exemplo.test' }); assert.equal(String(aud.actor_id), '2');
  // em branco apaga (e fica na auditoria)
  assert.equal((await call('POST', '/api/decisoes-172/compras-email', { email: '' })).body.compras_email_setor, null);
  assert.equal(db.prepare("SELECT COUNT(*) FROM audit_log WHERE action = 'compras.email_setor'").pluck().get(), 2);
  // a lista de pendentes só cita o e-mail enquanto ele não foi cadastrado; o feriado estadual saiu da lista
  assert.ok(D172.situacao(1).pendentes.some((x) => /e-mail do setor de compras/.test(x)));
  await call('POST', '/api/decisoes-172/compras-email', { email: 'compras@exemplo.test' });
  assert.ok(!D172.situacao(1).pendentes.some((x) => /e-mail do setor de compras|feriado estadual/.test(x)));

  // a tela: campo de e-mail dentro de "Opções de compras", com validação e a rota certa
  const tela = ler('public/compras.js');
  assert.match(tela, /api\('\/api\/decisoes-172\/compras-email'\);/);
  assert.match(tela, /<input type="email" id="ceEmailSetorIn" name="email"/);
  assert.match(tela, /dsToast\('E-mail inválido\. Confira o endereço/);
  assert.match(tela, /api\('\/api\/decisoes-172\/compras-email', \{ method: 'POST', body: \{ email \} \}\)/);

  // as tarefas de decisão: a do e-mail aponta para a tela; nenhuma manda "informar ao administrador do sistema"
  const tarefa = D172.TAREFAS.find((x) => x.ref === 'P-68-email');
  assert.match(tarefa.desc, /Compras › Requisições › ⚙️ Opções de compras/);
  assert.doesNotMatch(tarefa.desc, /Informe o endereço ao administrador/);
  // migração 200: troca só o texto que ninguém editou e guarda o anterior
  const t = now();
  const ins = (ref, desc) => Number(db.prepare("INSERT INTO tasks (company_id, title, description, priority, status, link_type, link_ref, created_by, created_at, updated_at) VALUES (1, 'Tarefa ficticia', ?, 'normal', 'aberta', 'decisao_172', ?, 1, ?, ?)").run(desc, ref, t, t).lastInsertRowid);
  const intacta = ins('P-68-email', D172.TAREFAS_TEXTO_199['P-68-email']);
  const feriado = ins('P-44-mt', D172.TAREFAS_TEXTO_199['P-44-mt']);
  const editada = ins('P-68-email', 'Texto que a gerência reescreveu');
  db.prepare("DELETE FROM schema_migrations WHERE id = '200_tarefas_decisao_texto'").run();
  (await import('../src/core/migrate.js')).runMigrations();
  const desc = (id) => db.prepare('SELECT description FROM tasks WHERE id = ?').pluck().get(id);
  assert.equal(desc(intacta), tarefa.desc);
  assert.match(desc(feriado), /Lei Estadual nº 7\.879\/2002/);
  assert.equal(desc(editada), 'Texto que a gerência reescreveu', 'o que alguém editou fica como está');
  const reg = db.prepare("SELECT entity_id, detail FROM audit_log WHERE action = 'tarefas.texto_ajustado' AND entity_id IN (?, ?)").all(String(intacta), String(feriado));
  assert.equal(reg.length, 2); assert.ok(reg.every((r) => JSON.parse(r.detail).descricao_anterior));
});

// ============================================================================ 6
test('200/6 (P-196e): feriado estadual de MT — só o 20/11 (Lei Estadual 7.879/2002), que já é nacional; nada em dobro e a tarifa não muda', () => {
  const src = ler('src/core/horas-uteis.js');
  assert.match(src, /Lei Estadual nº 7\.879, de 27\/12\/2002/);
  assert.match(src, /al\.mt\.gov\.br\/norma-juridica\/urn:lex:br;mato\.grosso:estadual:lei\.ordinaria:2002-12-27;7879/);
  assert.doesNotMatch(src, /não foi conferido um ato oficial do Estado/);
  // o 20/11 conta uma vez só: está nos nacionais (desde 2024) e não foi repetido nos de Cuiabá
  assert.equal(HU.nationalFixedHolidays(2027).get('2027-11-20'), 'Dia Nacional de Zumbi e da Consciência Negra');
  assert.ok(!HU.cuiabaHolidays(2027).has('2027-11-20'));
  assert.deepEqual([...HU.cuiabaHolidays(2027).keys()], ['2027-03-26', '2027-04-08', '2027-05-27', '2027-12-08'], 'feriados de Cuiabá como antes');
  assert.equal(HU.nationalFixedHolidays(2027).size, 9, 'nenhum feriado novo na lista nacional');
  // ponto facultativo do Estado não virou feriado
  for (const dia of ['2027-02-09', '2027-10-28', '2027-12-24', '2027-12-31']) assert.ok(!HU.nationalFixedHolidays(2027).has(dia) && !HU.cuiabaHolidays(2027).has(dia), dia);
  // acréscimo de tarifa (regra do dono): continua com os feriados nacionais de data fixa a 25% — esta frente não mexe
  const tar = ler('src/tarifa-calendario-183.js');
  assert.match(tar, /tipo: 'feriado', modo: 'fixa', data_inicio: `2026-\$\{md\}`, data_fim: `2026-\$\{md\}`, repetir: 1, pct_bp: 2500/);
  assert.doesNotMatch(tar, /7\.879|estadual/i);
  const tarefa = D172.TAREFAS.find((x) => x.ref === 'P-44-mt');
  assert.match(tarefa.desc, /Lei Estadual nº 7\.879\/2002/); assert.match(tarefa.desc, /pode concluir esta tarefa/);
});
