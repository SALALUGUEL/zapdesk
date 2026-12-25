// Frente 231 (P-230a) — as operações que NENHUM teste nem ensaio executava (docs/ACESSO-CHAMADAS-230.md, seção 5), agora
// de ponta a ponta no SERVIDOR DE VERDADE (src/server.js em outro processo), pela rota real, com a sessão (cookie) de uma
// pessoa com a permissão certa, conferindo o efeito GRAVADO (banco, arquivo, mensagem entregue ao simulado) e a recusa de
// quem não tem a permissão:
//   1. guardar a leitura de um documento do cliente (`storeExtraction`, POST /api/crm/documents/:id/extract);
//   2. marcar o segmento como usado num disparo (`markUsedInBroadcast`, POST e PUT /api/broadcasts);
//   3. enviar a vistoria ao cliente (`sendToCustomer`, POST /api/frota/vistorias/:id/enviar);
//   4. avisar o cliente da multa (`staffCreateRequest`, POST /api/frota/multas/:id/avisar);
//   5. mensagem da Assistência 24h pela solicitação (`staffMessage`, POST /api/assistencia/chamados/:id/mensagem);
//   6. pasta de documentos do portal (`staffEnsureFolder`, da solicitação e do fornecedor);
//   7. venda de veículo e 8. alienação fiduciária pela rota, gerando os rascunhos financeiros (`createDrafts`), o anexo
//      genérico (`addFile`, POST /api/frota-patrimonio/anexos/:kind/:id) e a aprovação do rascunho por quem tem
//      "Financeiro: aprovar rascunhos" — o Lion continua recusado.
// Nada sai para a internet: o servidor sobe com a rede externa bloqueada e com WhatsApp (canal oficial), IA e Dropbox
// trocados por simulados locais (test/231-servidor.mjs). Dados 100% fictícios.
// Rodar: node --test test/231-a-operacoes.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { subir, ok, modulosNoMesmoBanco, LION, isoDay, nowS, DAY } from './e2e-servidor.js';
import { vazouInterno } from './210-apoio.js';

let S; let sim; let db;
const C = {}; // cookies por pessoa
const U = {}; // id por pessoa
const pedidos = []; // tudo o que chegou ao simulado local (WhatsApp oficial e IA)
let leituraIA = null; // o que a "IA" devolve na próxima leitura de documento
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
const cpf = (n) => { const b = String(231400100 + n * 1013).padStart(9, '0').slice(0, 9).split('').map(Number); const dv = (a) => { const s = a.reduce((t, d, i) => t + d * (a.length + 1 - i), 0); const r = (s * 10) % 11; return r === 10 ? 0 : r; }; const d1 = dv(b); return [...b, d1, dv([...b, d1])].join(''); };
const cnpj = (n) => { const b = `${String(23100200 + n * 37).padStart(8, '0')}0001`.split('').map(Number); const dv = (a) => { const p = a.length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]; const r = a.reduce((t, d, i) => t + d * p[i], 0) % 11; return r < 2 ? 0 : 11 - r; }; const d1 = dv(b); return [...b, d1, dv([...b, d1])].join(''); };
const hoje = () => isoDay(nowS());
const form = (campos) => { const f = new FormData(); for (const [k, v] of Object.entries(campos)) { if (v && v.buf) f.append(k, new Blob([v.buf], { type: v.mime }), v.nome); else f.append(k, String(v)); } return f; };
const q = (sql, ...a) => { const d = S.dbx(); try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const q1 = (sql, ...a) => q(sql, ...a)[0];
const auditoria = (acao) => q('SELECT * FROM audit_log WHERE action = ? ORDER BY id', acao);
const waTextos = () => pedidos.filter((p) => p.method === 'POST' && /\/messages$/.test(p.path) && p.body?.type === 'text').map((p) => ({ to: p.body.to, text: p.body.text?.body || '' }));
const waImagens = () => pedidos.filter((p) => p.method === 'POST' && /\/messages$/.test(p.path) && p.body?.type === 'image');
const dropbox = () => { const f = path.join(S.dataDir, 'dropbox-231.jsonl'); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []; };

/** Recusa de quem não tem a permissão: 403, com texto de gente (nada técnico) e sem efeito. */
function recusado(r, oQue) {
  assert.equal(r.status, 403, `${oQue}: esperado 403, veio ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
  const texto = JSON.stringify(r.body);
  assert.ok(r.body.error && r.body.error.length > 8, `${oQue}: a recusa não explica nada: ${texto}`);
  assert.equal(vazouInterno(texto), null, `${oQue}: a recusa mostra detalhe técnico: ${texto.slice(0, 300)}`);
}
/** Resposta de sucesso sem detalhe técnico. */
function certo(r, oQue) {
  const b = ok(r, 200, oQue);
  assert.equal(vazouInterno(JSON.stringify(b).slice(0, 4000)), null, `${oQue}: a resposta mostra detalhe técnico`);
  return b;
}

before(async () => {
  // simulado local: canal oficial do WhatsApp (Cloud API) e IA (leitura de documento) — só registra e responde
  sim = http.createServer((req, res) => {
    const partes = [];
    req.on('data', (c) => partes.push(c));
    req.on('end', () => {
      const bruto = Buffer.concat(partes);
      let body = null; if ((req.headers['content-type'] || '').includes('json')) { try { body = JSON.parse(bruto.toString()); } catch { body = null; } }
      pedidos.push({ method: req.method, path: req.url.split('?')[0], body, bytes: bruto.length });
      const manda = (status, json) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(json)); };
      if (req.method === 'POST' && /^\/v1\/messages/.test(req.url)) {
        if (!leituraIA) return manda(500, { type: 'error', error: { type: 'api_error', message: 'simulado: sem leitura preparada' } });
        return manda(200, { id: 'msg_231', type: 'message', role: 'assistant', model: body?.model || 'simulado', content: [{ type: 'text', text: JSON.stringify(leituraIA) }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } });
      }
      if (req.method === 'POST' && /\/1555000231\/messages$/.test(req.url)) return manda(200, { messaging_product: 'whatsapp', messages: [{ id: `wamid.F231.${pedidos.length}` }] });
      if (req.method === 'POST' && /\/1555000231\/media$/.test(req.url)) return manda(200, { id: `MIDIA231-${pedidos.length}` });
      if (req.method === 'GET' && /\/1555000231\?/.test(req.url)) return manda(200, { display_phone_number: '+55 65 0000-0231', quality_rating: 'GREEN', messaging_limit_tier: 'TIER_1K' });
      return manda(404, { error: { message: 'rota desconhecida no simulado 231', code: 100 } });
    });
  });
  await new Promise((r) => sim.listen(0, '127.0.0.1', r));
  process.env.F231_SIMULADO = `http://127.0.0.1:${sim.address().port}`;
  S = await subir('f231a', { script: 'test/231-servidor.mjs' });
  delete process.env.F231_SIMULADO;
  const P = {
    adm: { role: 'admin' },
    docs: { perms: ['crm.ver', 'crm.editar', 'docs.ver'] },
    semdocs: { perms: ['crm.ver', 'crm.editar', '-docs.ver'] },
    frota: { perms: ['frota.ver', 'frota.editar', 'frota.vender', 'frota.alienacao', 'assistencia.ver', 'assistencia.atender', 'solicitacoes.ver', 'solicitacoes.atender'] },
    sofrota: { perms: ['frota.ver', 'assistencia.ver', 'assistencia.atender', '-frota.editar', '-solicitacoes.atender', '-frota.vender', '-frota.alienacao'] },
    fin: { perms: ['financeiro.ver', 'financeiro.aprovar_rascunhos', '-frota.editar'] },
    semfin: { perms: ['financeiro.ver', 'financeiro.editar', '-financeiro.aprovar_rascunhos'] },
    atende: { perms: ['solicitacoes.ver', 'solicitacoes.atender'] },
  };
  for (const [nome, o] of Object.entries(P)) { U[nome] = S.user(`${nome}231`, o); C[nome] = await S.login(`${nome}231`); }
  ({ db } = await modulosNoMesmoBanco(S.dataDir));
});
after(() => { S?.stop(); sim?.close(); });

test('231-a ambiente: o WhatsApp do servidor é o simulado local e está conectado', async () => {
  const d = certo(await S.get('/api/me', C.adm), 'situação do WhatsApp');
  assert.equal(d.whatsapp?.status, 'conectado', JSON.stringify(d.whatsapp).slice(0, 300));
  assert.equal(d.whatsapp.provider, 'meta');
  assert.equal(d.ai, true, 'a leitura por IA está ligada (apontada para o simulado local)');
});

test('231-a 1) leitura de documento: guarda o que a IA leu e aponta a divergência; sem "ver documentos" → 403', async () => {
  const CPF = cpf(1);
  const cli = certo(await S.post('/api/crm/customers', { name: 'Marina Fictícia 231', doc: CPF, phone: '65988792311' }, C.docs), 'cadastra cliente');
  const doc = certo(await S.call('POST', `/api/crm/customers/${cli.id}/documents`, form({ type: 'cnh', file: { buf: PNG, mime: 'image/png', nome: 'cnh-ficticia.png' } }), C.docs), 'envia a CNH');
  const docId = doc.id || doc.document?.id || q1('SELECT id FROM customer_documents WHERE customer_id = ? ORDER BY id DESC', cli.id).id;
  leituraIA = { tipo_identificado: 'CNH', nome: 'Marina Outra Pessoa', cpf_cnpj: CPF, numero_documento: '01234567890', categoria_cnh: 'B', validade: '2031-05-20', data_emissao: '2021-05-20', endereco: '', legibilidade: 'boa', observacoes: '' };
  // quem não vê documentos não lê: 403 e nada gravado
  recusado(await S.post(`/api/crm/documents/${docId}/extract`, {}, C.semdocs), 'leitura sem "ver documentos"');
  assert.equal(q1('SELECT extracted_json FROM customer_documents WHERE id = ?', docId).extracted_json, null);
  const antes = pedidos.length;
  const lido = certo(await S.post(`/api/crm/documents/${docId}/extract`, {}, C.docs), 'leitura do documento');
  assert.ok(pedidos.slice(antes).some((p) => p.path === '/v1/messages'), 'a leitura foi pedida à IA simulada (local)');
  const g = q1('SELECT * FROM customer_documents WHERE id = ?', docId);
  assert.deepEqual(JSON.parse(g.extracted_json), leituraIA, 'a leitura ficou gravada');
  assert.equal(g.expires_at, '2031-05-20', 'a validade lida foi para o documento');
  assert.equal(g.status, 'em_validacao');
  assert.match(JSON.parse(g.divergences).join(' | '), /Nome no documento: "Marina Outra Pessoa"/);
  assert.ok(JSON.stringify(lido).includes('Marina Outra Pessoa'));
  const a = auditoria('docs.lido_por_ia').at(-1);
  assert.ok(a && Number(a.entity_id ?? a.target_id ?? docId) === docId, 'auditoria da leitura');
  leituraIA = null;
});

test('231-a 2) disparo com segmento: criar e alterar o disparo marca o segmento como usado; quem não é administrador → 403', async () => {
  const seg = certo(await S.post('/api/crm/segmentos', { name: 'Segmento Fictício 231', filters: {} }, C.adm), 'cria o segmento');
  assert.equal(q1('SELECT last_used_at FROM crm_segments WHERE id = ?', seg.id).last_used_at, null);
  const corpo = { name: 'Disparo Fictício 231', bodies: ['Olá (fictício 231)'], audience: { type: 'segment', segment_id: seg.id }, send_at: '2099-01-10T10:00' };
  recusado(await S.post('/api/broadcasts', corpo, C.docs), 'disparo por quem não é administrador');
  assert.equal(q('SELECT id FROM broadcasts').length, 0, 'a recusa não criou disparo');
  assert.equal(auditoria('crm.segmento_usado_disparo').length, 0);
  const b = certo(await S.post('/api/broadcasts', corpo, C.adm), 'cria o disparo com segmento');
  assert.equal(b.audience.segment_id, seg.id);
  const u1 = q1('SELECT last_used_at FROM crm_segments WHERE id = ?', seg.id).last_used_at;
  assert.ok(u1 > 0, 'o segmento ficou marcado como usado');
  let a = auditoria('crm.segmento_usado_disparo');
  assert.equal(a.length, 1);
  assert.equal(JSON.parse(a[0].detail).disparo, b.id);
  assert.equal(a[0].actor_type, 'user'); assert.equal(Number(a[0].actor_id), U.adm);
  // alterar (PUT) marca de novo
  recusado(await S.put(`/api/broadcasts/${b.id}`, { ...corpo, name: 'Outro nome' }, C.docs), 'alterar disparo por quem não é administrador');
  const b2 = certo(await S.put(`/api/broadcasts/${b.id}`, { ...corpo, name: 'Disparo Fictício 231 (alterado)' }, C.adm), 'altera o disparo');
  assert.equal(b2.name, 'Disparo Fictício 231 (alterado)');
  a = auditoria('crm.segmento_usado_disparo');
  assert.equal(a.length, 2, 'a alteração também registra o uso do segmento');
  assert.equal(JSON.parse(a[1].detail).disparo, b.id);
  assert.equal(waTextos().filter((m) => /fictício 231\)/.test(m.text)).length, 0, 'o disparo é para 2099: nada foi enviado');
});

test('231-a 3) vistoria: o resumo e as fotos vão para o WhatsApp do cliente (simulado) e a vistoria fica marcada como enviada; sem "Frota: editar" → 403', async () => {
  const v = certo(await S.post('/api/frota/veiculos', { plate: 'FIC2A31', brand: 'Fiat', model: 'Mobi', km: 12000, year: 2025 }, C.frota), 'cadastra o carro');
  const vis = certo(await S.call('POST', `/api/frota/veiculos/${v.id}/vistorias`, form({ kind: 'avulsa', km: '12050', fuel: '4', notes: 'Vistoria fictícia 231', customer_name: 'Cliente Fictício 231',
    photos: { buf: PNG, mime: 'image/png', nome: 'frente.png' } }), C.frota), 'registra a vistoria com foto');
  assert.equal(vis.photos.length, 1);
  recusado(await S.post(`/api/frota/vistorias/${vis.id}/enviar`, { phone: '65988792313' }, C.sofrota), 'enviar vistoria sem "Frota: editar"');
  assert.equal(q1('SELECT sent_at FROM fleet_inspections WHERE id = ?', vis.id).sent_at, null);
  const antes = pedidos.length;
  const env = certo(await S.post(`/api/frota/vistorias/${vis.id}/enviar`, { phone: '(65) 98879-2313' }, C.frota), 'envia a vistoria ao cliente');
  assert.equal(env.photos, 1);
  const novos = pedidos.slice(antes);
  const texto = novos.find((p) => /\/messages$/.test(p.path) && p.body?.type === 'text');
  assert.ok(texto, 'o resumo foi entregue ao WhatsApp simulado');
  assert.match(texto.body.to, /65988792313$/);
  assert.match(texto.body.text.body, /FIC2A31/);
  assert.ok(novos.some((p) => /\/media$/.test(p.path) && p.bytes > PNG.length), 'a foto foi enviada ao simulado');
  assert.equal(novos.filter((p) => /\/messages$/.test(p.path) && p.body?.type === 'image').length, 1, 'uma mensagem de imagem');
  assert.ok(q1('SELECT sent_at FROM fleet_inspections WHERE id = ?', vis.id).sent_at > 0, 'vistoria marcada como enviada');
  const a = auditoria('frota.vistoria_enviada');
  assert.equal(a.length, 1); assert.equal(Number(a[0].entity_id), vis.id); assert.equal(Number(a[0].actor_id), U.frota);
});

test('231-a 4) multa: "avisar o cliente" abre a solicitação em nome dele, avisa pelo WhatsApp (simulado) e liga à multa; sem "Frota: editar" → 403', async () => {
  const CPF = cpf(4);
  const m = certo(await S.post('/api/frota/multas', { plate: 'FIC2A31', infraction_date: isoDay(nowS() - 10 * DAY), ait: 'AIT231F001', organ: 'Órgão Fictício', amount: '195,23', description: 'Excesso de velocidade (fictício)',
    customer_name: 'Condutor Fictício 231', phone: '65988792314', doc: CPF }, C.frota), 'lança a multa');
  recusado(await S.post(`/api/frota/multas/${m.id}/avisar`, {}, C.sofrota), 'avisar o cliente sem "Frota: editar"');
  assert.equal(q1('SELECT portal_request_id FROM fleet_fines WHERE id = ?', m.id).portal_request_id, null);
  assert.equal(q("SELECT id FROM portal_requests WHERE type = 'multa'").length, 0, 'a recusa não abriu solicitação');
  const antes = pedidos.length;
  const r = certo(await S.post(`/api/frota/multas/${m.id}/avisar`, {}, C.frota), 'avisa o cliente da multa');
  assert.match(r.protocol, /^SOL-/);
  const sol = q1('SELECT * FROM portal_requests WHERE protocol = ?', r.protocol);
  assert.equal(sol.type, 'multa'); assert.equal(sol.doc, CPF); assert.equal(sol.plate, 'FIC2A31'); assert.equal(sol.assigned_user_id, U.frota); assert.equal(sol.status, 'em_andamento');
  const f = q1('SELECT * FROM fleet_fines WHERE id = ?', m.id);
  assert.equal(f.portal_request_id, sol.id, 'a multa ficou ligada à solicitação');
  assert.equal(f.status, 'aguardando_condutor');
  assert.equal(r.notified, true, `o cliente foi avisado: ${JSON.stringify(r).slice(0, 300)}`);
  const msg = pedidos.slice(antes).find((p) => /\/messages$/.test(p.path) && p.body?.type === 'text');
  assert.ok(msg, 'o aviso chegou ao WhatsApp simulado');
  assert.match(msg.body.to, /65988792314$/);
  assert.ok(msg.body.text.body.includes(r.protocol), 'o aviso leva o protocolo');
  const a = auditoria('frota.multa_cliente_avisado');
  assert.equal(a.length, 1); assert.equal(Number(a[0].entity_id), m.id); assert.equal(Number(a[0].actor_id), U.frota);
  // avisar de novo: recusa clara, sem segunda solicitação
  const de_novo = await S.post(`/api/frota/multas/${m.id}/avisar`, {}, C.frota);
  assert.equal(de_novo.status, 409, JSON.stringify(de_novo.body));
  assert.match(de_novo.body.error, /já foi avisado/);
  assert.equal(q("SELECT id FROM portal_requests WHERE type = 'multa'").length, 1);
});

test('231-a 5) Assistência 24h: a mensagem "pela solicitação" entra na solicitação do cliente e vai ao WhatsApp (simulado); sem "atender solicitações" → 403', async () => {
  const CPF = cpf(5);
  const aberta = certo(await S.call('POST', '/portal/api/requests', form({ type: 'assistencia', name: 'Cliente Assistência 231', phone: '(65) 98879-2315', email: 'assist231@exemplo.test', doc: CPF, plate: 'FIC2A31',
    location: 'Av. Fictícia, km 2, Cuiabá', problem: 'Pneu furado', can_drive: 'nao', details: 'Pneu dianteiro (fictício)', consent: '1' })), 'cliente pede assistência pelo site');
  const sol = q1('SELECT * FROM portal_requests WHERE protocol = ?', aberta.protocol);
  const ch = certo(await S.post(`/api/assistencia/solicitacao/${sol.id}`, { assign_me: '1' }, C.frota), 'abre o chamado a partir da solicitação');
  assert.equal(q1('SELECT portal_request_id FROM ass_calls WHERE id = ?', ch.id).portal_request_id, sol.id);
  const texto = 'O guincho chega em 30 minutos (fictício 231)';
  // tem a Assistência mas não atende solicitações do site: recusado, e nada entra na solicitação
  recusado(await S.post(`/api/assistencia/chamados/${ch.id}/mensagem`, { via: 'solicitacao', text: texto }, C.sofrota), 'mensagem pela solicitação sem "atender solicitações"');
  assert.equal(q('SELECT id FROM portal_events WHERE request_id = ? AND text = ?', sol.id, texto).length, 0);
  // sem a Assistência: recusado
  recusado(await S.post(`/api/assistencia/chamados/${ch.id}/mensagem`, { via: 'solicitacao', text: texto }, C.atende), 'mensagem sem "Assistência 24h: atender"');
  const antes = pedidos.length;
  certo(await S.post(`/api/assistencia/chamados/${ch.id}/mensagem`, { via: 'solicitacao', text: texto }, C.frota), 'mensagem ao cliente pela solicitação');
  const ev = q('SELECT * FROM portal_events WHERE request_id = ? AND text = ?', sol.id, texto);
  assert.equal(ev.length, 1, 'a mensagem entrou na solicitação');
  assert.equal(ev[0].internal, 0, 'visível para o cliente'); assert.equal(ev[0].user_id, U.frota);
  assert.ok(q("SELECT id FROM ass_events WHERE call_id = ? AND kind = 'mensagem'", ch.id).length === 1, 'o chamado registra a mensagem');
  const a = auditoria('assistencia.mensagem');
  assert.equal(a.length, 1); assert.equal(JSON.parse(a[0].detail).via, 'solicitacao');
  // o cliente vê a mensagem pela chave de acompanhamento
  const visto = certo(await S.call('POST', '/portal/api/track', { protocol: aberta.protocol, key: aberta.key }), 'cliente acompanha pela chave');
  assert.ok(JSON.stringify(visto).includes(texto), 'o cliente enxerga a mensagem');
  assert.ok(pedidos.slice(antes).some((p) => /\/messages$/.test(p.path) && /65988792315$/.test(p.body?.to || '')), 'o cliente foi avisado pelo WhatsApp simulado');
});

test('231-a 6) pasta do portal: criada no Dropbox (simulado) para o cliente da solicitação e, na solicitação do fornecedor, para o fornecedor; sem "atender solicitações" → 403', async () => {
  const sol = q1("SELECT * FROM portal_requests WHERE type = 'assistencia' ORDER BY id DESC");
  recusado(await S.post(`/api/portal/requests/${sol.id}/folder`, {}, C.sofrota), 'criar pasta sem "atender solicitações"');
  assert.equal(dropbox().length, 0, 'a recusa não tocou o Dropbox');
  const p1 = certo(await S.post(`/api/portal/requests/${sol.id}/folder`, {}, C.atende), 'cria a pasta do cliente da solicitação');
  assert.ok(p1.folder, JSON.stringify(p1));
  const conta = q1("SELECT * FROM portal_accounts WHERE doc = ? AND audience = 'cliente'", sol.doc);
  assert.equal(conta.dropbox_path, p1.folder, 'o caminho ficou gravado no acesso do cliente');
  assert.ok(dropbox().some((c) => c.op === 'createFolder' && c.path === p1.folder), 'a pasta foi criada no Dropbox simulado');
  assert.equal(dropbox().filter((c) => c.op === 'createFolder').length, 3, 'pasta + 2 subpastas');
  // fornecedor: a solicitação dele leva para a pasta do FORNECEDOR (staffEnsureFolder chama a si mesma)
  const CN = cnpj(6);
  certo(await S.call('POST', '/portal/api/requests', form({ type: 'credenciamento', name: 'Oficina Fictícia 231 Ltda', doc: CN, contact_name: 'Ana Fictícia', phone: '65988792316', email: 'oficina231@exemplo.test',
    categories: 'Oficina mecânica', cities: 'Cuiabá', details: 'Oficina (fictício)', consent: '1', website: '', nao_preencha: '' })), 'fornecedor envia o cadastro');
  const forn = q1('SELECT * FROM suppliers WHERE cnpj = ?', CN);
  const solF = q1('SELECT * FROM portal_requests WHERE supplier_id = ? ORDER BY id DESC', forn.id);
  const p2 = certo(await S.post(`/api/portal/requests/${solF.id}/folder`, {}, C.atende), 'cria a pasta a partir da solicitação do fornecedor');
  assert.match(p2.folder, new RegExp(CN));
  assert.equal(q1('SELECT dropbox_path FROM suppliers WHERE id = ?', forn.id).dropbox_path, p2.folder, 'o caminho ficou gravado no fornecedor');
  const a = auditoria('portal.pasta_criada');
  assert.equal(a.length, 2);
  assert.deepEqual(a.map((x) => x.entity), ['portal_account', 'supplier']);
  assert.equal(Number(a[1].entity_id), forn.id); assert.equal(Number(a[1].actor_id), U.atende);
  // pedir de novo pela rota do fornecedor devolve a mesma pasta, sem criar outra
  const n = dropbox().filter((c) => c.op === 'createFolder').length;
  const p3 = certo(await S.post(`/api/portal/suppliers/${forn.id}/folder`, {}, C.atende), 'pasta do fornecedor de novo');
  assert.equal(p3.folder, p2.folder);
  assert.equal(dropbox().filter((c) => c.op === 'createFolder').length, n);
});

let rascunhoVenda; let vendaId;
test('231-a 7) venda de veículo pela rota: pré-venda, venda aprovada por quem vende, recebíveis em RASCUNHO, anexo na venda; sem a permissão → 403', async () => {
  const CPF = cpf(7);
  const v = certo(await S.post('/api/frota/veiculos', { plate: 'FIC7V31', brand: 'Fiat', model: 'Argo', km: 80000, year: 2022 }, C.frota), 'cadastra o carro a vender');
  recusado(await S.post('/api/frota/desmobilizacao', { vehicle_id: v.id, reason: 'venda', motive: 'Idade' }, C.sofrota), 'desmobilizar sem "Frota: editar"');
  const d = certo(await S.post('/api/frota/desmobilizacao', { vehicle_id: v.id, reason: 'venda', motive: 'Idade (fictício)' }, C.frota), 'abre a desmobilização');
  const tipo = certo(await S.post('/api/frota-patrimonio/tipos-venda', { name: 'Varejo fictício 231' }, C.frota), 'tipo de venda');
  certo(await S.put(`/api/frota-patrimonio/desmobilizacao/${d.id}`, { sale_type_id: tipo.id, conf_equip: 1, conf_check: 1, pend_multas: 1, remocao_equip: 1, restricao_vendas: 1 }, C.frota), 'conferências da pré-venda');
  const lib = certo(await S.post(`/api/frota-patrimonio/desmobilizacao/${d.id}/liberar-venda`, { justification: 'Conferido (fictício)' }, C.frota), 'libera para venda');
  assert.match(lib.situacao_locavia, /À venda/);
  const corpoVenda = { customer_doc: CPF, customer_name: 'Comprador Fictício 231', sale_date: hoje(), items: [{ vehicle_id: v.id, value: '40000' }],
    payments: [{ method: 'pix', value: '10000', first_due: hoje() }, { method: 'boleto', value: '30000', installments: 2, first_due: hoje() }] };
  recusado(await S.post('/api/frota-patrimonio/vendas', corpoVenda, C.sofrota), 'criar venda sem "Frota: editar"');
  const s = certo(await S.post('/api/frota-patrimonio/vendas', corpoVenda, C.frota), 'cria a venda');
  assert.equal(s.total_cents, 4000000);
  vendaId = s.id;
  // anexo genérico na venda (addFile): quem não edita a Frota não anexa; arquivo de tipo errado é recusado com texto claro
  const anexo = () => form({ file: { buf: PDF, mime: 'application/pdf', nome: 'recibo-ficticio.pdf' } });
  recusado(await S.call('POST', `/api/frota-patrimonio/anexos/venda/${s.id}`, anexo(), C.fin), 'anexar sem "Frota: editar"');
  const ruim = await S.call('POST', `/api/frota-patrimonio/anexos/venda/${s.id}`, form({ file: { buf: Buffer.from('texto qualquer'), mime: 'text/plain', nome: 'a.txt' } }), C.frota);
  assert.equal(ruim.status, 400); assert.match(ruim.body.error, /Envie PDF, imagem/);
  assert.equal(q('SELECT id FROM p170_files').length, 0);
  const an = certo(await S.call('POST', `/api/frota-patrimonio/anexos/venda/${s.id}`, anexo(), C.frota), 'anexa o recibo na venda');
  const arq = q1('SELECT * FROM p170_files WHERE id = ?', an.id);
  assert.equal(arq.kind, 'venda'); assert.equal(arq.ref_id, s.id); assert.equal(arq.name, 'recibo-ficticio.pdf'); assert.equal(arq.mime, 'application/pdf'); assert.equal(arq.user_id, U.frota);
  const baixado = await fetch(`${S.base}/api/frota-patrimonio/anexos/venda/${s.id}/${an.id}`, { headers: { cookie: C.frota } });
  assert.equal(baixado.status, 200);
  assert.ok(Buffer.from(await baixado.arrayBuffer()).equals(PDF), 'o anexo volta igual ao enviado (guardado cifrado)');
  assert.equal(auditoria('p170.anexo').length, 1);
  // aprovar a venda: só quem vende
  recusado(await S.post(`/api/frota-patrimonio/vendas/${s.id}/aprovar`, { confirm_cents: 4000000 }, C.sofrota), 'aprovar venda sem "Frota: vender"');
  assert.equal(q1('SELECT status FROM fleet_vehicles WHERE id = ?', v.id).status === 'vendido', false);
  const ap = certo(await S.post(`/api/frota-patrimonio/vendas/${s.id}/aprovar`, { confirm_cents: 4000000 }, C.frota), 'aprova a venda');
  assert.equal(ap.status, 'aprovada');
  assert.equal(ap.drafts.length, 3, 'pix + 2 boletos');
  const rs = q("SELECT * FROM p170_fin_drafts WHERE origin = 'venda_veiculo' AND origin_id = ? ORDER BY seq", s.id);
  assert.equal(rs.length, 3);
  assert.ok(rs.every((x) => x.status === 'rascunho' && x.audience === 'cliente' && x.fin_entry_id == null), 'três rascunhos de conta a receber');
  assert.equal(rs.reduce((t, x) => t + x.amount_cents, 0), 4000000);
  assert.deepEqual(q1('SELECT status, sale_cents FROM fleet_vehicles WHERE id = ?', v.id), { status: 'vendido', sale_cents: 4000000 });
  assert.equal(q("SELECT id FROM fin_entries WHERE source LIKE 'p170%'").length, 0, 'nada entra no Financeiro antes da aprovação do rascunho');
  assert.equal(auditoria('p170.rascunhos_gerados').length, 1);
  rascunhoVenda = rs;
});

let rascunhoAlienacao;
test('231-a 8) alienação fiduciária pela rota: contrato, parcelas em RASCUNHO, quitação; sem "Frota: alienação" → 403', async () => {
  const CN = cnpj(8);
  const v = certo(await S.post('/api/frota/veiculos', { plate: 'FIC8A31', brand: 'Fiat', model: 'Cronos', km: 100, year: 2026 }, C.frota), 'cadastra o carro financiado');
  recusado(await S.post('/api/frota-patrimonio/alienacao/tipos', { name: 'CDC' }, C.sofrota), 'tipo de alienação sem a permissão');
  const tp = certo(await S.post('/api/frota-patrimonio/alienacao/tipos', { name: 'CDC fictício 231', nature_principal: 'Financiamento de veículos', nature_interest: 'Juros de financiamento' }, C.frota), 'tipo de alienação');
  const corpo = { type_id: tp.id, number: 'CT-231-F', amortization: 'price', supplier_doc: CN, supplier_name: 'Banco Fictício 231', n_installments: 6, first_due: isoDay(nowS() + 30 * DAY), start_date: hoje(),
    payment_method: 'boleto', rate: '1', has_down: 1, down_value: '10.000,00', down_due: isoDay(nowS() + 5 * DAY), vehicles: [{ vehicle_id: v.id, value: '70000' }] };
  recusado(await S.post('/api/frota-patrimonio/alienacao', corpo, C.sofrota), 'contrato de alienação sem a permissão');
  const c = certo(await S.post('/api/frota-patrimonio/alienacao', corpo, C.frota), 'cria o contrato de alienação');
  assert.equal(c.simulation.rows.length, 6);
  recusado(await S.post(`/api/frota-patrimonio/alienacao/${c.id}/gerar-pagamentos`, {}, C.sofrota), 'gerar parcelas sem a permissão');
  assert.equal(q("SELECT id FROM p170_fin_drafts WHERE origin = 'alienacao'").length, 0);
  const g = certo(await S.post(`/api/frota-patrimonio/alienacao/${c.id}/gerar-pagamentos`, {}, C.frota), 'gera as parcelas');
  assert.equal(g.status, 'pagamento_gerado');
  const rs = q("SELECT * FROM p170_fin_drafts WHERE origin = 'alienacao' AND origin_id = ? ORDER BY seq", c.id);
  assert.equal(rs.length, 7, 'entrada + 6 parcelas');
  assert.ok(rs.every((x) => x.status === 'rascunho' && x.audience === 'fornecedor' && x.doc === CN));
  assert.equal(rs[0].amount_cents, 1000000, 'a entrada');
  assert.equal(q("SELECT id FROM fin_entries WHERE source LIKE 'p170%'").length, 0);
  rascunhoAlienacao = rs;
  // anexo no contrato (rota própria da alienação)
  const an = certo(await S.call('POST', `/api/frota-patrimonio/alienacao/${c.id}/anexos`, form({ file: { buf: PDF, mime: 'application/pdf', nome: 'contrato-ficticio.pdf' } }), C.frota), 'anexa o contrato');
  assert.ok(an);
  // quitação antecipada: gera o rascunho da quitação e descarta as parcelas pendentes
  recusado(await S.post(`/api/frota-patrimonio/alienacao/${c.id}/quitar`, { date: hoje(), value: '55000' }, C.sofrota), 'quitar sem a permissão');
  const qt = certo(await S.post(`/api/frota-patrimonio/alienacao/${c.id}/quitar`, { date: hoje(), value: '55000' }, C.frota), 'quita o contrato');
  assert.equal(qt.status, 'quitado');
  const pend = q("SELECT * FROM p170_fin_drafts WHERE origin = 'alienacao' AND origin_id = ? AND status = 'rascunho'", c.id);
  assert.equal(pend.length, 1, 'fica só o rascunho da quitação');
  assert.equal(pend[0].label, 'Quitação'); assert.equal(pend[0].amount_cents, 5500000);
  rascunhoAlienacao = pend;
});

test('231-a 9) rascunho financeiro: só quem tem "Financeiro: aprovar rascunhos" lança no Financeiro; o Lion e quem não tem continuam recusados', async () => {
  const B = await import('../src/frota/p170-base.js');
  const ids = [rascunhoVenda[0].id, rascunhoAlienacao[0].id];
  // pela rota: quem vende, quem edita o Financeiro (sem a permissão de aprovar) e quem só atende → 403, nada lançado
  for (const [quem, nome] of [[C.frota, 'quem aprovou a venda'], [C.semfin, 'Financeiro sem "aprovar rascunhos"'], [C.atende, 'atendente']]) recusado(await S.post('/api/frota-patrimonio/rascunhos/aprovar', { ids }, quem), `aprovar rascunho — ${nome}`);
  // o Lion (e uma automação) chamando a função direto: recusado
  assert.throws(() => B.approveDrafts(1, LION, ids), /Só quem aprova rascunhos financeiros/);
  assert.throws(() => B.approveDrafts(1, { type: 'system' }, ids), /Só quem aprova rascunhos financeiros/);
  assert.throws(() => B.createDrafts(1, LION, 'venda_veiculo', vendaId, [{ seq: 9, label: 'x', audience: 'cliente', description: 'x', amount_cents: 100, due_date: hoje() }]), /Só uma pessoa da equipe/);
  assert.equal(q("SELECT id FROM fin_entries WHERE source LIKE 'p170%'").length, 0);
  assert.equal(q("SELECT id FROM p170_fin_drafts WHERE status <> 'rascunho' AND id IN (?, ?)", ...ids).length, 0);
  const ap = certo(await S.post('/api/frota-patrimonio/rascunhos/aprovar', { ids, note: 'Conferido (fictício 231)' }, C.fin), 'aprova os rascunhos');
  assert.equal(ap.approved.length, 2);
  const dv = q1('SELECT * FROM p170_fin_drafts WHERE id = ?', ids[0]); const da = q1('SELECT * FROM p170_fin_drafts WHERE id = ?', ids[1]);
  const ev = q1('SELECT * FROM fin_entries WHERE id = ?', dv.fin_entry_id); const ea = q1('SELECT * FROM fin_entries WHERE id = ?', da.fin_entry_id);
  assert.ok(ev && ea, 'os dois lançamentos existem no Financeiro');
  assert.equal(ev.source, 'p170_venda_veiculo'); assert.equal(ev.amount_cents, rascunhoVenda[0].amount_cents); assert.equal(ev.status, 'aberto'); assert.equal(ev.audience, 'cliente');
  assert.equal(ea.source, 'p170_alienacao'); assert.equal(ea.amount_cents, 5500000); assert.equal(ea.status, 'aberto'); assert.equal(ea.audience, 'fornecedor');
  assert.equal(dv.status, 'aprovado'); assert.equal(dv.decided_by, U.fin); assert.equal(da.status, 'aprovado');
  const a = auditoria('p170.rascunhos_aprovados').at(-1);
  assert.equal(Number(a.actor_id), U.fin); assert.equal(a.actor_type, 'user');
  // aprovar de novo: recusa clara, sem duplicar
  const de_novo = await S.post('/api/frota-patrimonio/rascunhos/aprovar', { ids: [ids[0]] }, C.fin);
  assert.equal(de_novo.status, 409, JSON.stringify(de_novo.body)); assert.match(de_novo.body.error, /já está/);
  assert.equal(q("SELECT id FROM fin_entries WHERE source LIKE 'p170%'").length, 2);
});

test('231-a no fim: o servidor não registrou erro interno nem tentou sair para a internet', () => {
  const linhas = S.logs.split('\n').filter((l) => !/Migra/.test(l));
  const erros = linhas.filter((l) => /SqliteError|TypeError|ReferenceError|ECONNREFUSED|rede bloqueada|is not a function|Cannot read/.test(l));
  assert.deepEqual(erros, [], `erros no registro do servidor:\n${erros.join('\n')}`);
  assert.ok(pedidos.length > 5, 'o simulado local recebeu os pedidos');
});
