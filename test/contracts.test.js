// Testes dos contratos (Missão 013): emissão só de reserva aprovada, pendências com justificativa,
// texto congelado e seguro, aceite pelo link, papel assinado, cancelamento e LGPD. Rodar: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-ct-'));

let db, cat, res, crm, docs, ct;
const admin = { type: 'user', user: { id: 1, name: 'Admin', role: 'admin', company_id: 1 } };
const agent = { type: 'user', user: { id: 2, name: 'Atendente', role: 'agent', company_id: 1, permissions: '[]' } };
const manager = { type: 'user', user: { id: 3, name: 'Gerente', role: 'agent', company_id: 1, permissions: '["reservas.aprovar","pagamentos.liberar","docs.validar","contratos.emitir"]' } };
const lion = { type: 'lion' };
const day = 86400;
const T0 = Math.floor(Date.UTC(2027, 0, 10, 13) / 1000);
// 189: validade da CNH relativa a hoje (daqui a 5 anos). Era '2030-01-01' fixo: a partir de 2030 o documento "vencido" não
// podia ser aprovado e três testes passavam a falhar.
const CNH_VALIDADE = new Date(Date.now() + 5 * 365 * 86400000).toISOString().slice(0, 10);
const png = (tag) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(`conteudo-${tag}-`.repeat(20))]);
let modelId; let cust;

function approvedReservation(extra = {}) {
  const r = res.createRequest(1, agent, { customer_name: cust.name, customer_doc: cust.doc, customer_phone: '65999990000', model_id: modelId, start_at: T0, end_at: T0 + 3 * day, km_package: '300', protection: 'prata', ...extra });
  db.prepare('UPDATE reservation_requests SET customer_id = ? WHERE id = ?').run(cust.id, r.id);
  res.decide(1, manager, r.id, 'aprovar', 'ok, conferido');
  return r;
}

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  cat = await import('../src/lion/catalog.js');
  res = await import('../src/lion/reservations.js');
  crm = await import('../src/crm/customers.js');
  docs = await import('../src/crm/documents.js');
  ct = await import('../src/contracts/store.js');
  for (const [id, name] of [[1, 'Admin'], [2, 'Atendente'], [3, 'Gerente']]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role) VALUES (?, ?, ?, 'x', 'agent')").run(id, name, `u${id}`);
  const popular = db.prepare("SELECT id FROM vehicle_categories WHERE company_id = 1 AND code = 'popular'").get().id;
  // 50 carros: estes testes tratam de contratos; as vagas da categoria têm testes próprios (lion-correcoes)
  modelId = cat.saveModel(1, null, { category_id: popular, brand: 'Fiat', model: 'Mobi', year: 2025, market_value_cents: 7000000, daily_cents: 15000, units: 50 });
  cat.saveKmPrices(1, popular, 0, { 1: 0, 100: 2000, 300: 4000, 1000: 7000 });
  cust = crm.createCustomer(1, agent, { name: 'Maria <b>Contrato</b>', doc: '52998224725', street: 'Rua A', number: '1', city: 'Cuiabá', state: 'MT', cnh_number: '01234567890', cnh_expires: CNH_VALIDADE });
});

test('não emite sem reserva aprovada, sem dados da empresa, nem pelo Lion/atendente', () => {
  const r = res.createRequest(1, agent, { customer_name: 'X', model_id: modelId, start_at: T0, end_at: T0 + day, km_package: '300' });
  db.prepare('UPDATE reservation_requests SET customer_id = ? WHERE id = ?').run(cust.id, r.id);
  assert.throws(() => ct.issueContract(1, manager, r.id), /aprovada/);
  assert.throws(() => ct.issueContract(1, lion, r.id), { code: 'SEM_PERMISSAO' });
  assert.throws(() => ct.issueContract(1, agent, r.id), { code: 'SEM_PERMISSAO' });
  // a migração 010 já preencheu os dados da SAL (empresa 1)
  const sal = ct.contractCompany(1);
  assert.equal(sal.razao, 'SAL ALUGUEL DE CARROS LTDA');
  assert.equal(sal.cnpj, '19226325000115');
  assert.equal(sal.foro, 'Cuiabá/MT');
  db.prepare("DELETE FROM company_settings WHERE company_id = 1 AND key LIKE 'contract_%'").run();
  const ok = approvedReservation();
  assert.throws(() => ct.issueContract(1, manager, ok.id), /razão social/);
  assert.throws(() => ct.saveContractCompany(1, manager, { razao: 'X' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => ct.saveContractCompany(1, admin, { cnpj: '11111111111111' }), { code: 'CNPJ_INVALIDO' });
  ct.saveContractCompany(1, admin, { razao: 'SAL LOCADORA LTDA', cnpj: '11.222.333/0001-81', endereco: 'Av. Teste, 1', foro: 'Cuiabá/MT' });
});

test('pendências de documentos exigem justificativa; texto congelado e escapado', () => {
  const r = approvedReservation();
  const pre = ct.precheck(1, r.id);
  assert.deepEqual(pre.blockers, []);
  assert.ok(pre.pending.some((p) => /Documentos/.test(p)));
  assert.throws(() => ct.issueContract(1, manager, r.id), { code: 'PENDENCIAS' });
  const k = ct.issueContract(1, manager, r.id, { override_reason: 'Cliente antigo, documentos no balcão' });
  assert.equal(k.status, 'emitido');
  assert.match(k.number, /^CT-\d{4}-00001$/);
  assert.equal(k.intact, true);
  assert.equal(k.outdated, false);
  const row = db.prepare('SELECT html, override_reason FROM contracts WHERE id = ?').get(k.id);
  assert.ok(row.html.includes('Maria &lt;b&gt;Contrato&lt;/b&gt;'), 'nome do cliente escapado');
  assert.ok(!row.html.includes('<b>Contrato</b>'));
  assert.ok(row.html.includes('529.982.247-25'));
  assert.ok(row.html.includes('11.222.333/0001-81'));
  assert.ok(row.html.includes('Fiat Mobi'));
  assert.ok(row.html.includes('10/01/2027 09:00'), 'horário de Cuiabá');
  assert.ok(row.html.includes('class="ct-values"'));
  assert.equal(row.override_reason, 'Cliente antigo, documentos no balcão');
  // segundo contrato para a mesma reserva: bloqueado
  assert.throws(() => ct.issueContract(1, manager, r.id, { override_reason: 'teste de novo' }), /contrato ativo/);
});

test('modelo: campos desconhecidos recusados, HTML do modelo não passa, versões', () => {
  assert.throws(() => ct.saveTemplate(1, manager, ct.DEFAULT_TEMPLATE + ' x'), { code: 'SEM_PERMISSAO' });
  assert.throws(() => ct.saveTemplate(1, admin, `${ct.DEFAULT_TEMPLATE}\n{{cliente.senha}}`), /desconhecidos/);
  const body = `# Contrato {{contrato.numero}}\n\n<script>alert(1)</script> **Cliente:** {{cliente.nome}}\n\n{{valores.tabela}}\n\nTexto suficiente para o modelo passar na conferência mínima.`;
  const t = ct.saveTemplate(1, admin, body, 'curto');
  assert.equal(t.version, 1);
  assert.equal(ct.listTemplateVersions(1).length, 1);
  const html = ct.renderTemplate(body, { contrato: { numero: 'CT-1', emitido_em: T0 }, empresa: {}, cliente: { name: 'Ana' }, reserva: {}, quote: { days: 1, rental: { dailyCents: 100, cents: 100 }, totalCents: 100, fees: [] } });
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(html.includes('<strong>Cliente:</strong> Ana'));
  // volta ao padrão para os próximos testes
  ct.saveTemplate(1, admin, ct.DEFAULT_TEMPLATE, 'padrão');
});

test('aceite pelo link: documento confere, tentativas limitadas, prova registrada', () => {
  // aprova os documentos obrigatórios para emitir sem pendência
  for (const type of ['cnh', 'comprovante_endereco']) {
    const d = docs.saveDocument(1, agent, cust.id, { type, buffer: png(type), originalName: `${type}.png` });
    docs.reviewDocument(1, manager, d.id, { status: 'aprovado', expires_at: type === 'cnh' ? CNH_VALIDADE : undefined });
  }
  const r = approvedReservation();
  assert.deepEqual(ct.precheck(1, r.id).pending, []);
  const k = ct.issueContract(1, manager, r.id);
  assert.throws(() => ct.createAcceptLink(1, agent, k.id), { code: 'SEM_PERMISSAO' });
  const { token } = ct.createAcceptLink(1, manager, k.id);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM contracts WHERE link_hash = ?').get(token).n, 0, 'token não fica no banco');
  const v = ct.publicView(token);
  assert.equal(v.state, 'pendente');
  assert.equal(v.doc_kind, 'CPF');
  assert.equal(ct.publicView('x'.repeat(43)).state, 'invalido');
  assert.throws(() => ct.acceptByToken(token, { doc: '52998224725', agree: false }), { code: 'ACEITE_OBRIGATORIO' });
  assert.throws(() => ct.acceptByToken(token, { doc: '11144477735', agree: true }), /Restam 4/);
  const out = ct.acceptByToken(token, { doc: '529.982.247-25', agree: true, ip: '200.1.2.3', ua: 'Teste' });
  assert.equal(out.ok, true);
  const d = ct.contractDetail(1, k.id);
  assert.equal(d.status, 'aceito');
  assert.equal(d.accepted_ip, '200.1.2.3');
  assert.equal(d.accepted_doc, '***.982.***-25');
  assert.equal(ct.publicView(token).state, 'aceito', 'o link passa a só mostrar o contrato aceito');
  assert.throws(() => ct.acceptByToken(token, { doc: '52998224725', agree: true }), /já foi aceito/);
  assert.ok(d.events.some((e) => e.action === 'aceito'));
  const page = ct.contractPage(ct.contractRowForPage(1, k.id));
  assert.ok(page.includes('Aceite eletrônico') && page.includes('200.1.2.3'));
  ct.cancelContract(1, manager, k.id, 'teste: prova continua depois de cancelar');
  assert.ok(ct.contractPage(ct.contractRowForPage(1, k.id)).includes('200.1.2.3'), 'prova do aceite fica visível no cancelado');
});

test('bloqueio por tentativas erradas e reserva alterada deixa o contrato desatualizado', () => {
  const r = approvedReservation();
  const k = ct.issueContract(1, manager, r.id);
  const { token } = ct.createAcceptLink(1, manager, k.id);
  for (let i = 0; i < 5; i++) assert.throws(() => ct.acceptByToken(token, { doc: '11144477735', agree: true }));
  assert.equal(ct.publicView(token).state, 'bloqueado');
  // novo link desbloqueia; mudança na reserva derruba
  const { token: t2 } = ct.createAcceptLink(1, manager, k.id);
  assert.equal(ct.publicView(token).state, 'invalido', 'link antigo deixa de valer');
  res.updateProposal(1, agent, r.id, { km_package: '1000' });
  assert.equal(ct.contractDetail(1, k.id).outdated, true);
  assert.equal(ct.publicView(t2).state, 'indisponivel');
  assert.throws(() => ct.createAcceptLink(1, manager, k.id), { code: 'DESATUALIZADO' });
  assert.throws(() => ct.cancelContract(1, manager, k.id, ''), { code: 'MOTIVO_OBRIGATORIO' });
  const c = ct.cancelContract(1, manager, k.id, 'Reserva alterada');
  assert.equal(c.status, 'cancelado');
});

test('papel assinado vai para os documentos; LGPD apaga só contratos não aceitos', () => {
  const r = approvedReservation();
  const k = ct.issueContract(1, manager, r.id);
  const d = docs.saveDocument(1, agent, cust.id, { type: 'contrato_assinado', buffer: png('assinado'), originalName: 'assinado.png' });
  assert.throws(() => ct.markSigned(1, manager, k.id, 999999), { code: 'ARQUIVO_OBRIGATORIO' });
  const s = ct.markSigned(1, manager, k.id, d.id);
  assert.equal(s.status, 'assinado');
  assert.equal(s.signed_by_name, 'Gerente');
  // um emitido (não aceito) para ver a anonimização
  const r2 = approvedReservation();
  const k2 = ct.issueContract(1, manager, r2.id);
  crm.anonymizeCustomer(1, admin, cust.id, 'pedido do titular');
  const kept = db.prepare('SELECT status, html FROM contracts WHERE id = ?').get(k.id);
  assert.equal(kept.status, 'assinado');
  assert.ok(kept.html.length > 100, 'contrato assinado fica guardado');
  const gone = db.prepare('SELECT status, html, data_json FROM contracts WHERE id = ?').get(k2.id);
  assert.equal(gone.status, 'cancelado');
  assert.equal(gone.html, '');
  assert.equal(gone.data_json, '{}');
  assert.ok(ct.listContracts(1, { q: 'CT-' }).length >= 4);
});

test('regras e valores: padrão de mercado, editáveis pelo admin e congelados no contrato', () => {
  const rules = ct.contractRules(1);
  assert.equal(rules.caucao, 100000);
  assert.equal(rules.idade_minima, 21);
  assert.throws(() => ct.saveContractRules(1, manager, { caucao: 1 }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => ct.saveContractRules(1, admin, { caucao: -5 }), { code: 'VALOR_INVALIDO' });
  assert.throws(() => ct.saveContractRules(1, admin, { area_circulacao: '' }), { code: 'VALOR_OBRIGATORIO' });
  ct.saveContractRules(1, admin, { caucao: 150000, limpeza_especial: 25000 });
  assert.equal(ct.contractRules(1).caucao, 150000);
  // nenhum campo do modelo padrão fica sem valor conhecido
  assert.deepEqual(ct.checkTemplate(ct.DEFAULT_TEMPLATE), []);
  db.prepare("UPDATE protection_plans SET deductible = 'R$ 2.000,00 por ocorrência' WHERE company_id = 1 AND code = 'prata'").run();
  const cust2 = crm.createCustomer(1, agent, { name: 'João Regras', doc: '11144477735', street: 'Rua B', city: 'Cuiabá', cnh_number: '99999999999' });
  const r = res.createRequest(1, agent, { customer_name: cust2.name, model_id: modelId, start_at: T0, end_at: T0 + 2 * day, km_package: '300', protection: 'prata' });
  db.prepare('UPDATE reservation_requests SET customer_id = ? WHERE id = ?').run(cust2.id, r.id);
  res.decide(1, manager, r.id, 'aprovar', 'aprovado no teste');
  const k = ct.issueContract(1, manager, r.id, { override_reason: 'teste de regras' });
  const html = db.prepare('SELECT html FROM contracts WHERE id = ?').get(k.id).html;
  const plain = html.replace(/\u00a0/g, ' ');
  assert.ok(plain.includes('R$ 1.500,00'), 'caução nova');
  assert.ok(plain.includes('R$ 250,00'), 'limpeza especial nova');
  assert.ok(html.includes('R$ 2.000,00 por ocorrência'), 'franquia da proteção');
  assert.ok(html.includes('21 anos'));
  assert.ok(!/\{\{/.test(html), 'nenhum campo sem preencher');
  // mudar regra depois não altera o contrato emitido
  ct.saveContractRules(1, admin, { caucao: 999900 });
  assert.equal(db.prepare('SELECT html FROM contracts WHERE id = ?').get(k.id).html, html);
});
