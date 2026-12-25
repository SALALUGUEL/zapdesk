// Frente 229 — ACESSO (P-228a). As 117 funções da lista fechada do teste 210-d que paravam num erro de validação ANTES de
// olhar o autor ("validou") foram examinadas uma a uma (docs/ACESSO-FUNCOES-229.md). 75 delas gravavam ou devolviam dado
// restrito sem conferir o autor em nenhum ponto (só a rota, que exige pessoa com sessão, barrava) e passam a conferir
// por dentro. Este teste chama cada uma com DADOS VÁLIDOS:
//   1) como Lion, rotina, gateway, cliente do link, portal, automação, fluxo e autor vazio: recusa (403) sem gravar nada
//      (menos onde uma regra registrada autoriza a rotina — dito em cada caso);
//   2) como pessoa sem a permissão que a rota exige: recusa sem gravar nada (onde a função só é chamada pela rota);
//   3) como a pessoa que já podia: funciona — é a prova de que os dados eram válidos e de que nada mudou para ela;
//   4) sem autor (chamada interna): não é recusada por falta de autor.
// E, para as que já conferiam por dentro depois da validação (conclusão A), a recusa do Lion com dados válidos.
// Sem servidor e sem rede. Rodar: node --test test/229-a-acesso.test.js
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-f229a-'));

let db, M = {};
const U = (id, permissions = [], role = 'agent') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id: 1, permissions: JSON.stringify(permissions) } });
const admin = U(1, [], 'admin');
const MAQUINAS = [{ type: 'lion' }, { type: 'system' }, { type: 'gateway', id: 'asaas' }, { type: 'public' }, { type: 'portal', id: 1 }, { type: 'automation' }, { type: 'flow' }, {}];
const nomeDe = (m) => m.type || 'autor vazio';
const proibido = (e) => e?.status === 403 || e?.name === 'PermissionError' || e?.code === 'SEM_PERMISSAO';
const gravado = () => `${db.prepare('SELECT COUNT(*) FROM audit_log').pluck().get()}|${db.prepare('SELECT total_changes()').pluck().get()}`;
const dia = (n) => new Date(Date.now() - 4 * 3600e3 + n * 86400e3).toISOString().slice(0, 10);
const agora = () => Math.floor(Date.now() / 1000);
/** Chama (função comum ou assíncrona) e devolve { erro } — nunca lança. */
async function chamar(fn) { try { return { valor: await fn() }; } catch (erro) { return { erro }; } }
/** Insere uma linha preenchendo as colunas obrigatórias que não foram dadas (texto vazio / zero). */
function inserir(tabela, campos) {
  const cols = db.prepare(`PRAGMA table_info(${tabela})`).all();
  const linha = { ...campos };
  for (const c of cols) if (c.notnull && c.dflt_value == null && !c.pk && !(c.name in linha)) linha[c.name] = /INT|REAL|NUM/i.test(c.type) ? 0 : '';
  const ks = Object.keys(linha);
  return Number(db.prepare(`INSERT INTO ${tabela} (${ks.join(', ')}) VALUES (${ks.map(() => '?').join(', ')})`).run(...ks.map((k) => linha[k])).lastInsertRowid);
}
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const arquivo = (buffer, originalname, mimetype) => ({ buffer, originalname, mimetype, size: buffer.length });
/** WhatsApp de mentira: nada sai para fora (as funções recebem o remetente por parâmetro). */
const remetente = () => ({ connected: () => true, check: async (p) => `${p}@s.whatsapp.net`, sendText: async () => {}, sendFile: async () => {}, sendImage: async () => {} });

/**
 * Cada caso: [chave na lista do 210-d, o que faz, chamada(autor), opções].
 * Opções: perm = permissões da rota (a pessoa sem elas é recusada); soAdmin = a rota exige administrador;
 * rotina = tipos de autor que uma regra registrada autoriza (não são recusados); ficaNaLista = por que continua na lista;
 * erroDoAmbiente = erro (não de permissão) que a pessoa autorizada recebe neste ambiente de teste, sem rede.
 */
const CASOS = [];
const caso = (chave, oQue, run, opt = {}) => CASOS.push({ chave, oQue, run, ...opt });
const F = {}; // identificadores criados no preparo e pelos próprios casos (na ordem)

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  for (const [k, rel] of Object.entries({ cob: 'cobranca.js', fin: 'financeiro.js', crm: 'crm/customers.js', docs: 'crm/documents.js', seg: 'crm/segmentos.js', flow: 'flow/store.js',
    multas: 'frota/multas.js', p170: 'frota/p170-base.js', sit: 'frota/situacao-patrimonial.js', frota: 'frota/store.js', vist: 'frota/vistoria.js', pncp: 'licitacoes/pncp.js',
    lic: 'licitacoes/store.js', tender: 'licitacoes/tender.js', pacc: 'portal/accounts.js', pace: 'portal/acesso.js', pimp: 'portal/importar.js', portal: 'portal/store.js', l187: 'locavia-187.js',
    fm: 'fleet-master/store.js', aux: 'crm/pessoas-locavia.js', migr: 'migracao-locavia.js', compras: 'compras.js', bi: 'bi.js', gov: 'governanca.js', rh: 'rh.js', l186: 'locavia-186.js', resv: 'lion/reservations.js' })) M[k] = await import(`../src/${rel}`);
  (await import('../src/core/migrate.js')).runMigrations();
  const t = agora();
  for (const id of [1, 2, 3, 4, 5, 6, 7]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', 1)").run(id, `U${id}`, `f229u${id}`);
  db.prepare("UPDATE users SET role = 'admin' WHERE id = 1").run();
  F.cli = inserir('customers', { company_id: 1, type: 'pf', name: 'Cliente Fictício 229', phone: '5565988790001', doc: '52998224725', email: 'cliente229@exemplo.test', created_at: t, updated_at: t });
  F.cli2 = inserir('customers', { company_id: 1, type: 'pf', name: 'Cliente Repetido 229', phone: '5565988790002', created_at: t, updated_at: t });
  F.resv = inserir('reservation_requests', { company_id: 1, code: 'R229-1', customer_name: 'Pedido Fictício 229', customer_phone: '5565988790003', input_json: '{}', quote_json: '{}', quote_hash: 'f229', total_cents: 10000, created_at: t, updated_at: t });
  F.fech = inserir('rent_closings', { company_id: 1, reservation_id: F.resv, returned_at: t, lines_json: '[]', net_cents: 12345, sha256: 'f229', closed_at: t });
  F.seg = inserir('crm_segments', { company_id: 1, name: 'Segmento Fictício 229', created_at: t, updated_at: t });
  F.opp = inserir('opportunities', { company_id: 1, customer_id: F.cli, title: 'Oportunidade Fictícia 229', stage: 'novo', created_at: t, updated_at: t });
  F.doc = inserir('customer_documents', { company_id: 1, customer_id: F.cli, type: 'cnh', status: 'recebido', created_at: t });
  // cobranças em aberto para os acordos (criadas pela pessoa, como a tela faz)
  const cobranca = (n) => M.fin.createEntry(1, admin, { audience: 'cliente', doc: '52998224725', name: 'Cliente Fictício 229', description: `Locação fictícia 229 nº ${n}`, amount: 100 + n, due_date: dia(-10) }).id;
  F.e1 = cobranca(1); F.e2 = cobranca(2); F.e3 = cobranca(3); F.e4 = cobranca(4);
  F.propostaParaAprovar = M.cob.proposeAgreement(1, admin, { entry_ids: [F.e2], parcelas: 2, first_due: dia(10) }).id;
  F.propostaParaCancelar = M.cob.proposeAgreement(1, admin, { entry_ids: [F.e3], parcelas: 1, first_due: dia(10) }).id;
  F.acordoAtivo = M.cob.approveAgreement(1, admin, M.cob.proposeAgreement(1, admin, { entry_ids: [F.e4], parcelas: 2, first_due: dia(10) }).id).id;
  F.etapa = inserir('fin_dunning_steps', { company_id: 1, offset_days: 7, channel: 'whatsapp', message: 'Etapa fictícia 229', active: 0, created_at: t, updated_at: t });
  // frota
  F.carro = M.frota.createVehicle(1, admin, { plate: 'EXE2A29', brand: 'Marca Exemplo', model: 'Modelo Exemplo', km: 1000 }).id;
  F.carro2 = M.frota.createVehicle(1, admin, { plate: 'EXE2B29', brand: 'Marca Exemplo', model: 'Modelo Exemplo', km: 1000 }).id;
  F.carro3 = M.frota.createVehicle(1, admin, { plate: 'EXE2C29', brand: 'Marca Exemplo', model: 'Modelo Exemplo', km: 1000 }).id;
  M.frota.startUse(1, admin, F.carro2, { customer_name: 'Cliente Fictício 229', phone: '65988790001', doc: '52998224725', start_date: dia(-3) });
  F.uso = db.prepare('SELECT MAX(id) FROM fleet_uses WHERE vehicle_id = ?').pluck().get(F.carro2);
  M.frota.addService(1, admin, F.carro, { kind: 'revisao', status: 'agendada', date: dia(5), description: 'Revisão fictícia 229' });
  F.servico = db.prepare('SELECT MAX(id) FROM fleet_services WHERE vehicle_id = ?').pluck().get(F.carro);
  F.multa = M.multas.createFine(1, admin, { plate: 'EXE2A29', infraction_date: dia(-20), organ: 'Órgão Exemplo' }).id;
  F.multaAviso = M.multas.createFine(1, admin, { plate: 'EXE2A29', infraction_date: dia(-21), organ: 'Órgão Exemplo' }).id;
  F.vistoria = M.vist.createInspection(1, admin, F.carro, { kind: 'avulsa', km: 1000, fuel: 4, notes: 'Vistoria fictícia 229' }, [arquivo(PNG, 'foto.png', 'image/png')]).id;
  // licitações
  F.bid = M.lic.createBid(1, admin, { organ: 'Órgão Exemplo 229', number: '1/2029', object: 'Locação fictícia', vehicles: 2, months: 12 }).id;
  F.contrato = M.lic.createContract(1, admin, { organ: 'Órgão Exemplo 229', number: 'CT 229', start_date: dia(-30), end_date: dia(300), monthly: '1.000,00', vehicles: 2 }).id;
  F.certidao = M.lic.saveCertificate(1, admin, null, { kind: 'fgts', valid_until: dia(60) }).id;
  M.lic.addInvoice(1, admin, F.contrato, { period: dia(0).slice(0, 7), amount: '1.000,00' });
  F.nota = db.prepare('SELECT MAX(id) FROM gov_invoices WHERE contract_id = ?').pluck().get(F.contrato);
  M.tender.addRequirement(1, admin, F.bid, { section: 'proposta', description: 'Documento fictício 229' });
  F.req = () => db.prepare('SELECT MAX(id) FROM gov_bid_requirements WHERE bid_id = ?').pluck().get(F.bid);
  M.tender.addCost(1, admin, F.bid, { kind: 'veiculo_mes', description: 'Custo fictício 229', value: '1.000,00' });
  F.custo = () => db.prepare('SELECT MAX(id) FROM gov_bid_costs WHERE bid_id = ?').pluck().get(F.bid);
  M.tender.addCommitment(1, admin, F.contrato, { number: '2029NE000229', amount: '5.000,00', issued_at: dia(-5) });
  F.empenho = db.prepare('SELECT MAX(id) FROM gov_commitments WHERE contract_id = ?').pluck().get(F.contrato);
  M.tender.addMeasurement(1, admin, F.contrato, { period: dia(-40).slice(0, 7), gross: '1.000,00' });
  F.medicao = db.prepare('SELECT MAX(id) FROM gov_measurements WHERE contract_id = ?').pluck().get(F.contrato);
  F.medicaoAtestada = inserir('gov_measurements', { contract_id: F.contrato, period: dia(-70).slice(0, 7), status: 'atestada', gross_cents: 100000, created_at: t, updated_at: t });
  // portal
  const sol = await M.portal.staffCreateRequest(1, admin, { type: 'documentos', name: 'Cliente Fictício 229', doc: '52998224725', phone: '65988790001', email: 'cliente229@exemplo.test', doc_kind: 'Recibo de pagamento', details: 'Pedido fictício 229' }, []);
  F.sol = sol.id;
  F.conta = inserir('portal_accounts', { company_id: 1, audience: 'cliente', doc: '52998224725', active: 1, created_at: t });
  F.fornecedor = inserir('suppliers', { company_id: 1, name: 'Fornecedor Fictício 229', cnpj: '11222333000181', status: 'em_analise', created_at: t, updated_at: t });
  const pedidoAcesso = (n) => inserir('portal_access_requests', { company_id: 1, audience: 'cliente', doc: '52998224725', name: 'Cliente Fictício 229', channel: 'email', email: `acesso${n}@exemplo.test`, token_hash: `f229-${n}`, kind: 'acesso', status: 'pendente', created_at: t });
  F.acesso1 = pedidoAcesso(1); F.acesso2 = pedidoAcesso(2);

  // ------------------------------------------------------------------------------------------------ os 75 casos
  const fin = ['financeiro.editar'], neg = ['financeiro.negociar'], crmE = ['crm.editar'], fro = ['frota.editar'], lic = ['licitacoes.editar'], sol1 = ['solicitacoes.atender'];
  // Cobrança (src/cobranca.js) — acordo, régua e quem negocia
  caso('src/cobranca.js proposeAgreement', 'propõe acordo', (a) => M.cob.proposeAgreement(1, a, { entry_ids: [F.e1], parcelas: 2, first_due: dia(10) }), { perm: fin });
  caso('src/cobranca.js approveAgreement', 'APROVA acordo (cancela as cobranças e cria as parcelas)', (a) => M.cob.approveAgreement(1, a, F.propostaParaAprovar), { perm: neg });
  caso('src/cobranca.js cancelAgreement', 'cancela acordo', (a) => M.cob.cancelAgreement(1, a, F.propostaParaCancelar, 'Cancelamento fictício 229'), { perm: fin });
  caso('src/cobranca.js breakAgreement', 'quebra acordo (cancela parcelas e cria a cobrança do saldo)', (a) => M.cob.breakAgreement(1, a, F.acordoAtivo, 'Quebra fictícia 229'), { perm: neg });
  caso('src/cobranca.js createStep', 'cria etapa da régua de cobrança', (a) => M.cob.createStep(1, a, { offset_days: 9, channel: 'email', subject: 'Assunto', message: 'Mensagem fictícia 229' }), { perm: neg });
  caso('src/cobranca.js updateStep', 'altera etapa da régua', (a) => M.cob.updateStep(1, a, F.etapa, { message: 'Mensagem alterada 229' }), { perm: neg });
  caso('src/cobranca.js setPaused', 'pausa a régua de uma cobrança', (a) => M.cob.setPaused(1, a, F.e1, true), { perm: fin });
  caso('src/cobranca.js setNegotiator', 'DÁ a uma pessoa a permissão de negociar acordos', (a) => M.cob.setNegotiator(1, a, 6, true), { soAdmin: true });
  // Financeiro (src/financeiro.js)
  const ROTINA_FIN = ['system', 'gateway']; // rotinas registradas: mensalidade automática, conta a pagar da multa, baixa pelo gateway de pagamento
  caso('src/financeiro.js createEntry', 'cria lançamento financeiro', (a) => M.fin.createEntry(1, a, { audience: 'cliente', doc: '52998224725', description: 'Lançamento fictício 229', amount: 50, due_date: dia(5) }), { rotina: ROTINA_FIN });
  caso('src/financeiro.js updateEntry', 'altera lançamento (inclusive dar baixa)', (a) => M.fin.updateEntry(1, a, F.e1, { notes: 'Observação fictícia 229' }), { rotina: ROTINA_FIN });
  caso('src/financeiro.js importEntries', 'importa planilha de lançamentos', (a) => M.fin.importEntries(1, a, F.planilhaFin, {}), { perm: fin });
  caso('src/financeiro.js notifyEntry', 'manda a cobrança ao cliente pelo WhatsApp', (a) => M.fin.notifyEntry(1, a, F.e1, remetente(), { phone: '65988790001' }), { perm: fin });
  // Clientes (src/crm/*)
  caso('src/crm/customers.js createCustomer', 'cria cadastro de cliente', (a) => M.crm.createCustomer(1, a, { type: 'pf', name: `Cliente Novo 229 ${a?.type || 'interno'}` }),
    { rotina: ['lion', 'system'], ficaNaLista: 'o Lion (pelo pedido de reserva) e a rotina do sistema abrem cadastro por regra registrada (teste 210-d, item 3)' });
  caso('src/crm/customers.js updateCustomer', 'altera cadastro de cliente', (a) => M.crm.updateCustomer(1, a, F.cli2, { notes: 'Observação fictícia 229' }), { perm: crmE });
  caso('src/crm/customers.js addNote', 'anota no cadastro', (a) => M.crm.addNote(1, a, F.cli, 'Nota fictícia 229'), { perm: crmE });
  caso('src/crm/customers.js addReminder', 'cria lembrete', (a) => M.crm.addReminder(1, a, { customer_id: F.cli, text: 'Lembrete fictício 229', due_at: agora() + 86400 }), { perm: crmE });
  caso('src/crm/customers.js saveOpportunity', 'altera oportunidade', (a) => M.crm.saveOpportunity(1, a, F.opp, { title: 'Oportunidade alterada 229' }), { perm: crmE });
  caso('src/crm/customers.js mergeCustomers', 'une dois cadastros', (a) => M.crm.mergeCustomers(1, a, F.cli, F.cli2), { perm: crmE });
  caso('src/crm/documents.js storeExtraction', 'guarda a leitura de um documento do cliente', (a) => M.docs.storeExtraction(1, a, F.doc, { nome: 'Cliente Fictício 229' }), { perm: ['docs.ver'] });
  caso('src/crm/segmentos.js markUsedInBroadcast', 'marca o segmento como usado num disparo', (a) => M.seg.markUsedInBroadcast(1, a, F.seg, 1));
  // Robô de atendimento (src/flow/store.js)
  const FLUXO = { start: 'a', nodes: { a: { type: 'message', text: 'Olá (fictício 229)', next: null } } };
  caso('src/flow/store.js saveDraft', 'salva o rascunho do robô', (a) => M.flow.saveDraft(1, a, 'whatsapp', FLUXO), { soAdmin: true });
  caso('src/flow/store.js publish', 'publica o robô (passa a atender os clientes)', (a) => M.flow.publish(1, a, 'whatsapp', 'publicação fictícia 229'), { soAdmin: true });
  caso('src/flow/store.js restoreVersion', 'restaura uma versão do robô', (a) => M.flow.restoreVersion(1, a, 'whatsapp', db.prepare('SELECT MAX(id) FROM bot_flow_versions').pluck().get()), { soAdmin: true });
  caso('src/flow/store.js unpublish', 'tira o robô do ar', (a) => M.flow.unpublish(1, a, 'whatsapp'), { soAdmin: true });
  // Frota (src/frota/*)
  caso('src/frota/store.js createVehicle', 'cadastra veículo', (a) => M.frota.createVehicle(1, a, { plate: 'EXE2D29', brand: 'Marca Exemplo', model: 'Modelo Exemplo' }), { perm: fro });
  caso('src/frota/store.js updateVehicle', 'altera veículo', (a) => M.frota.updateVehicle(1, a, F.carro, { color: 'Prata' }), { perm: fro });
  caso('src/frota/store.js importVehicles', 'importa a planilha da frota', (a) => M.frota.importVehicles(1, a, F.planilhaFrota, {}), { perm: fro });
  caso('src/frota/store.js addService', 'registra manutenção', (a) => M.frota.addService(1, a, F.carro, { kind: 'revisao', status: 'agendada', date: dia(9), description: 'Manutenção fictícia 229' }));
  caso('src/frota/store.js updateService', 'altera manutenção', (a) => M.frota.updateService(1, a, F.servico, { description: 'Manutenção alterada 229' }), { perm: fro });
  caso('src/frota/store.js startUse', 'registra a SAÍDA do carro', (a) => M.frota.startUse(1, a, F.carro3, { customer_name: 'Cliente Fictício 229', phone: '65988790001', start_date: dia(0) }));
  caso('src/frota/store.js endUse', 'registra a DEVOLUÇÃO do carro', (a) => M.frota.endUse(1, a, F.uso, { returned_at: dia(0), km_in: 1200 }));
  caso('src/frota/multas.js createFine', 'registra multa', (a) => M.multas.createFine(1, a, { plate: 'EXE2A29', infraction_date: dia(-22), organ: 'Órgão Exemplo' }), { perm: fro });
  caso('src/frota/multas.js updateFine', 'altera multa', (a) => M.multas.updateFine(1, a, F.multa, { notes: 'Observação fictícia 229' }), { perm: fro });
  caso('src/frota/multas.js askCustomer', 'avisa o cliente da multa (abre solicitação)', (a) => M.multas.askCustomer(1, a, F.multaAviso, M.portal.staffCreateRequest, { customer_name: 'Cliente Fictício 229', phone: '65988790001', doc: '52998224725', notify: false }), { perm: fro });
  caso('src/frota/vistoria.js createInspection', 'registra vistoria', (a) => M.vist.createInspection(1, a, F.carro, { kind: 'avulsa', km: 1000, fuel: 4 }, [arquivo(PNG, 'foto.png', 'image/png')]), { perm: fro });
  caso('src/frota/vistoria.js addPhotos', 'acrescenta fotos à vistoria', (a) => M.vist.addPhotos(1, a, F.vistoria, [arquivo(PNG, 'foto2.png', 'image/png')], {}), { perm: fro });
  caso('src/frota/vistoria.js sendToCustomer', 'manda a vistoria ao cliente pelo WhatsApp', (a) => M.vist.sendToCustomer(1, a, F.vistoria, remetente(), { phone: '65988790001' }), { perm: fro });
  caso('src/frota/p170-base.js createDrafts', 'gera rascunhos FINANCEIROS (contas a pagar/receber a conferir)', (a) => M.p170.createDrafts(1, a, 'os', 229, [{ label: 'Parcela fictícia', audience: 'fornecedor', doc: '11222333000181', name: 'Fornecedor Fictício 229', description: 'Rascunho fictício 229', amount_cents: 1000, due_date: dia(10) }]));
  caso('src/frota/p170-base.js addFile', 'anexa arquivo a um registro da Frota/Compras', (a) => M.p170.addFile(1, a, Object.keys(M.p170.FILE_KINDS || { multa: 1 })[0], 229, arquivo(PDF, 'anexo.pdf', 'application/pdf')));
  caso('src/frota/situacao-patrimonial.js marcarSituacao', 'marca o carro como "À venda", "Roubado" ou "Perda total"', (a) => M.sit.marcarSituacao(1, F.carro, 'a_venda', { origem: 'teste', actor: a }),
    { autorNasOpcoes: true, ficaNaLista: 'o autor vai dentro de um objeto de opções e a varredura do teste 210-d não o entrega' });
  // Licitações e contratos públicos (src/licitacoes/*)
  caso('src/licitacoes/store.js createBid', 'cria licitação', (a) => M.lic.createBid(1, a, { organ: 'Órgão Exemplo 229', number: '2/2029' }), { perm: lic });
  caso('src/licitacoes/store.js updateBid', 'altera licitação', (a) => M.lic.updateBid(1, a, F.bid, { object: 'Objeto alterado 229' }), { perm: lic });
  caso('src/licitacoes/store.js createContract', 'cria CONTRATO público', (a) => M.lic.createContract(1, a, { organ: 'Órgão Exemplo 229', number: 'CT 229-B', start_date: dia(-30), end_date: dia(300), monthly: '1.000,00' }), { perm: lic });
  caso('src/licitacoes/store.js updateContract', 'altera CONTRATO público (inclusive valor)', (a) => M.lic.updateContract(1, a, F.contrato, { monthly: '1.100,00' }), { perm: lic });
  caso('src/licitacoes/store.js addEvent', 'registra aditivo/reajuste do contrato', (a) => M.lic.addEvent(1, a, F.contrato, { kind: 'reajuste', date: dia(0), value: '1.200,00' }), { perm: lic });
  caso('src/licitacoes/store.js addInvoice', 'lança NOTA do contrato', (a) => M.lic.addInvoice(1, a, F.contrato, { period: dia(-100).slice(0, 7), amount: '1.000,00' }), { perm: lic });
  caso('src/licitacoes/store.js updateInvoice', 'altera a nota (inclusive marcar PAGA)', (a) => M.lic.updateInvoice(1, a, F.nota, { paid_now: true }), { perm: lic });
  caso('src/licitacoes/store.js saveCertificate', 'cadastra certidão', (a) => M.lic.saveCertificate(1, a, null, { kind: 'trabalhista', valid_until: dia(30) }), { perm: lic });
  caso('src/licitacoes/pncp.js importOne', 'importa licitação do PNCP', (a) => M.pncp.importOne(1, a, '03347101000121-1-000279/2025', async () => ({ ok: false, status: 503, json: async () => ({}), text: async () => '' })), { perm: lic, erroDoAmbiente: /./ });
  caso('src/licitacoes/tender.js addRequirement', 'acrescenta item de habilitação', (a) => M.tender.addRequirement(1, a, F.bid, { section: 'proposta', description: 'Item fictício 229' }), { perm: lic });
  caso('src/licitacoes/tender.js addDefaultChecklist', 'acrescenta a lista padrão de habilitação', (a) => M.tender.addDefaultChecklist(1, a, F.bid), { perm: lic });
  caso('src/licitacoes/tender.js updateRequirement', 'altera item de habilitação', (a) => M.tender.updateRequirement(1, a, F.req(), { notes: 'Observação fictícia 229' }), { perm: lic });
  caso('src/licitacoes/tender.js removeRequirement', 'remove item de habilitação', (a) => M.tender.removeRequirement(1, a, F.req()), { perm: lic });
  caso('src/licitacoes/tender.js addCost', 'acrescenta custo à composição de preço', (a) => M.tender.addCost(1, a, F.bid, { kind: 'veiculo_mes', description: 'Custo fictício 229-B', value: '500,00' }), { perm: lic });
  caso('src/licitacoes/tender.js updateCost', 'altera custo da composição', (a) => M.tender.updateCost(1, a, F.custo(), { description: 'Custo alterado 229' }), { perm: lic });
  caso('src/licitacoes/tender.js applyComposition', 'aplica o PREÇO calculado na licitação', (a) => M.tender.applyComposition(1, a, F.bid), { perm: lic });
  caso('src/licitacoes/tender.js removeCost', 'remove custo da composição', (a) => M.tender.removeCost(1, a, F.custo()), { perm: lic });
  caso('src/licitacoes/tender.js addCommitment', 'lança empenho do contrato', (a) => M.tender.addCommitment(1, a, F.contrato, { number: '2029NE000230', amount: '2.000,00', issued_at: dia(-2) }), { perm: lic });
  caso('src/licitacoes/tender.js updateCommitment', 'altera empenho (inclusive valor)', (a) => M.tender.updateCommitment(1, a, F.empenho, { notes: 'Observação fictícia 229' }), { perm: lic });
  caso('src/licitacoes/tender.js addMeasurement', 'lança MEDIÇÃO do contrato', (a) => M.tender.addMeasurement(1, a, F.contrato, { period: dia(-130).slice(0, 7), gross: '1.000,00' }), { perm: lic });
  caso('src/licitacoes/tender.js updateMeasurement', 'altera medição (valor, glosa, situação)', (a) => M.tender.updateMeasurement(1, a, F.medicao, { glosa: '10,00', glosa_reason: 'Glosa fictícia 229' }), { perm: lic });
  caso('src/licitacoes/tender.js invoiceFromMeasurement', 'gera a NOTA a partir da medição atestada', (a) => M.tender.invoiceFromMeasurement(1, a, F.medicaoAtestada, { number: 'NF 229' }), { perm: lic });
  // Solicitações e portal (src/portal/*)
  caso('src/portal/store.js staffCreateRequest', 'abre solicitação em nome do cliente', (a) => M.portal.staffCreateRequest(1, a, { type: 'documentos', name: 'Cliente Fictício 229', doc: '52998224725', phone: '65988790001', email: 'cliente229@exemplo.test', doc_kind: 'Recibo de pagamento', details: 'Outro pedido fictício 229' }, []));
  caso('src/portal/store.js staffMessage', 'responde a solicitação', (a) => M.portal.staffMessage(1, a, F.sol, { text: 'Nota interna fictícia 229', internal: true }, []));
  caso('src/portal/store.js updateRequest', 'altera a solicitação', (a) => M.portal.updateRequest(1, a, F.sol, { status: 'em_andamento', notify: false }));
  caso('src/portal/store.js regenerateKey', 'gera nova chave de acompanhamento (a anterior deixa de valer)', (a) => M.portal.regenerateKey(1, a, F.sol), { perm: sol1 });
  caso('src/portal/store.js linkCustomer', 'liga a solicitação ao cadastro do cliente', (a) => M.portal.linkCustomer(1, a, F.sol), { perm: sol1 });
  caso('src/portal/store.js updateSupplier', 'altera o cadastro do fornecedor', (a) => M.portal.updateSupplier(1, a, F.fornecedor, { notes: 'Observação fictícia 229' }), { perm: sol1 });
  caso('src/portal/accounts.js staffSetAccountActive', 'bloqueia ou libera o acesso de uma conta do portal', (a) => M.pacc.staffSetAccountActive(1, a, F.conta, false), { perm: sol1 });
  caso('src/portal/accounts.js staffEnsureFolder', 'cria a pasta de documentos do cliente/fornecedor', (a) => M.pacc.staffEnsureFolder(1, a, { supplierId: F.fornecedor }), { perm: sol1, erroDoAmbiente: /Dropbox/ });
  caso('src/portal/acesso.js approveAccess', 'LIBERA pedido de acesso ao portal (troca o contato do cadastro)', (a) => M.pace.approveAccess(1, a, F.acesso1), { soAdmin: true });
  caso('src/portal/acesso.js rejectAccess', 'recusa pedido de acesso ao portal', (a) => M.pace.rejectAccess(1, a, F.acesso2, 'Recusa fictícia 229'), { soAdmin: true });
  caso('src/portal/importar.js importRows', 'importa a listagem de clientes ou fornecedores', (a) => M.pimp.importRows(1, a && a.type === 'user' ? { type: 'user', id: a.user.id, user: a.user } : a, 'clientes', [['Nome', 'CPF/CNPJ'], ['Cliente Importado 229', '111.444.777-35']]), { soAdmin: true }); // 230 (P-229a): a rota entrega a ficha e a função confere "administrador" por dentro
  caso('src/portal/importar.js importXlsx', 'importa a planilha de clientes ou fornecedores', (a) => M.pimp.importXlsx(1, a && a.type === 'user' ? { type: 'user', id: a.user.id, user: a.user } : a, 'clientes', Buffer.from('não é planilha')), { soAdmin: true, erroDoAmbiente: /./ }); // 230 (P-229a): idem
  // Locações (src/locavia-187.js)
  caso('src/locavia-187.js closingPayment', 'devolve cliente, valor e formas de pagamento de um fechamento', (a) => M.l187.closingPayment(1, a, F.fech), { perm: ['reservas.ver'], leitura: true, semAutorJaRecusava: true });
  // planilhas de exemplo (montadas aqui, sem arquivo)
  const { writeXlsx } = await import('../src/core/xlsx.js').catch(() => ({}));
  if (writeXlsx) {
    F.planilhaFin = writeXlsx([['CPF/CNPJ', 'Nome', 'Descrição', 'Valor', 'Vencimento'], ['529.982.247-25', 'Cliente Fictício 229', 'Importado 229', '10,00', dia(5).split('-').reverse().join('/')]]);
    F.planilhaFrota = writeXlsx([['Placa', 'Marca', 'Modelo'], ['EXE2E29', 'Marca Exemplo', 'Modelo Exemplo']]);
  }
});

test('229: as 75 funções recusam por dentro Lion, rotinas, portal e autor vazio COM DADOS VÁLIDOS, sem gravar nada; quem já podia consegue o mesmo', async () => {
  assert.equal(CASOS.length, 75, 'os 75 casos da conclusão D de docs/ACESSO-FUNCOES-229.md');
  assert.equal(new Set(CASOS.map((c) => c.chave)).size, 75, 'uma linha por função');
  const problemas = [];
  for (const c of CASOS) {
    const liberadas = c.rotina || [];
    // 1) quem não é pessoa
    for (const m of MAQUINAS) {
      if (liberadas.includes(m.type)) continue;
      const antes = gravado();
      const r = await chamar(() => c.run(m));
      if (!r.erro || !proibido(r.erro)) problemas.push(`${c.chave} como ${nomeDe(m)}: ${r.erro ? `erro que não é de permissão — ${String(r.erro.message).slice(0, 90)}` : 'PASSOU'}`);
      if (gravado() !== antes) problemas.push(`${c.chave} como ${nomeDe(m)}: gravou antes de recusar`);
    }
    // 2) pessoa sem a permissão da rota
    const semPerm = c.soAdmin ? U(5, Object.keys((await import('../src/core/permissions.js')).PERMISSIONS)) : c.perm ? U(4, c.perm.map((p) => `-${p}`)) : null;
    if (semPerm && !c.semFicha) {
      const antes = gravado();
      const r = await chamar(() => c.run(semPerm));
      if (!r.erro || !proibido(r.erro)) problemas.push(`${c.chave} como pessoa ${c.soAdmin ? 'que não é administradora (com todas as permissões avulsas)' : `sem ${c.perm.join(' + ')}`}: ${r.erro ? String(r.erro.message).slice(0, 90) : 'PASSOU'}`);
      if (gravado() !== antes) problemas.push(`${c.chave} como pessoa sem a permissão: gravou antes de recusar`);
    }
    // 3) a pessoa que já podia: funciona (os dados eram válidos)
    const antes = gravado();
    const r = await chamar(() => c.run(admin));
    if (r.erro && proibido(r.erro)) problemas.push(`${c.chave} como administrador: recusado — ${r.erro.message}`);
    else if (r.erro && !(c.erroDoAmbiente && c.erroDoAmbiente.test(String(r.erro.message)))) problemas.push(`${c.chave} como administrador: os dados do teste não eram válidos — ${String(r.erro.message).slice(0, 120)}`);
    else if (!r.erro && !c.leitura && gravado() === antes) problemas.push(`${c.chave} como administrador: não gravou nada (o caso não prova a gravação)`);
    // as rotinas autorizadas por regra registrada continuam passando
    for (const tipo of liberadas) {
      const rr = await chamar(() => c.run({ type: tipo, id: 'teste-229' }));
      if (rr.erro && proibido(rr.erro)) problemas.push(`${c.chave} como ${tipo} (autorizado por regra registrada): recusado — ${rr.erro.message}`);
    }
  }
  assert.deepEqual(problemas, [], problemas.join('\n'));
});

test('229: chamada interna SEM autor não é recusada por falta de autor (continua como antes)', async () => {
  const problemas = [];
  for (const c of CASOS) {
    if (c.autorNasOpcoes) { assert.equal(typeof M.sit.marcarSituacao(1, F.carro2, 'a_venda', { origem: 'teste' }), 'boolean'); continue; }
    if (c.semAutorJaRecusava) continue; // leitura que sempre exigiu a permissão: sem autor já era recusada
    const r = await chamar(() => c.run(null));
    if (r.erro && proibido(r.erro)) problemas.push(`${c.chave} sem autor: recusado — ${r.erro.message}`);
  }
  assert.deepEqual(problemas, [], problemas.join('\n'));
});

test('229: nenhuma operação financeira, contratual ou de acesso é alcançável pelo Lion com dados válidos', async () => {
  // as de maior gravidade, de novo e uma a uma, com o que o banco tinha antes e depois
  const LION = { type: 'lion' };
  const foto = () => JSON.stringify({
    acordos: db.prepare('SELECT id, status FROM fin_agreements ORDER BY id').all(),
    lancamentos: db.prepare('SELECT id, status, amount_cents, paid_cents FROM fin_entries ORDER BY id').all(),
    permissoes: db.prepare('SELECT id, permissions FROM users ORDER BY id').all(),
    contratos: db.prepare('SELECT id, monthly_cents, total_cents FROM gov_contracts ORDER BY id').all(),
    notas: db.prepare('SELECT id, paid_at, paid_cents FROM gov_invoices ORDER BY id').all(),
    acessos: db.prepare('SELECT id, status FROM portal_access_requests ORDER BY id').all(),
    robo: db.prepare('SELECT id, published_version_id FROM bot_flows ORDER BY id').all(),
    usos: db.prepare('SELECT id, returned_at FROM fleet_uses ORDER BY id').all(),
  });
  const t = agora();
  const eNovo = M.fin.createEntry(1, admin, { audience: 'cliente', doc: '52998224725', description: 'Cobrança fictícia 229 (Lion)', amount: 300, due_date: dia(-5) }).id;
  const proposta = M.cob.proposeAgreement(1, admin, { entry_ids: [eNovo], parcelas: 2, first_due: dia(10) }).id;
  const acesso = inserir('portal_access_requests', { company_id: 1, audience: 'cliente', doc: '52998224725', name: 'Cliente Fictício 229', channel: 'email', email: 'acesso3@exemplo.test', token_hash: 'f229-3', kind: 'acesso', status: 'pendente', created_at: t });
  M.frota.startUse(1, admin, F.carro, { customer_name: 'Cliente Fictício 229', phone: '65988790001', start_date: dia(0) });
  const uso = db.prepare('SELECT MAX(id) FROM fleet_uses WHERE vehicle_id = ?').pluck().get(F.carro);
  const antes = foto();
  const tentativas = [
    ['aprovar acordo', () => M.cob.approveAgreement(1, LION, proposta)],
    ['cancelar acordo', () => M.cob.cancelAgreement(1, LION, proposta, 'motivo')],
    ['dar a permissão de negociar', () => M.cob.setNegotiator(1, LION, 6, true)],
    ['dar baixa num lançamento', () => M.fin.updateEntry(1, LION, eNovo, { status: 'pago', paid: '300,00' })],
    ['cancelar um lançamento', () => M.fin.updateEntry(1, LION, eNovo, { status: 'cancelado' })],
    ['criar lançamento', () => M.fin.createEntry(1, LION, { audience: 'fornecedor', doc: '11222333000181', description: 'x', amount: 999, due_date: dia(1) })],
    ['mudar o valor do contrato público', () => M.lic.updateContract(1, LION, F.contrato, { monthly: '9.999,00' })],
    ['marcar a nota do contrato como paga', () => M.lic.updateInvoice(1, LION, F.nota, { paid_now: true, paid_at: dia(0) })],
    ['liberar pedido de acesso ao portal', () => M.pace.approveAccess(1, LION, acesso)],
    ['tirar o robô do ar', () => M.flow.unpublish(1, LION, 'whatsapp')],
    ['registrar a devolução do carro', () => M.frota.endUse(1, LION, uso, { returned_at: dia(0) })],
  ];
  for (const [nome, fn] of tentativas) { const r = await chamar(fn); assert.ok(r.erro && proibido(r.erro), `Lion: ${nome} → ${r.erro ? r.erro.message : 'PASSOU'}`); }
  assert.equal(foto(), antes, 'nada mudou no banco');
});

test('229: cancelar acordo segue a regra da rota — a proposta, quem propôs ou quem negocia; o acordo aprovado, só quem negocia', () => {
  const editor = U(2, ['financeiro.ver', 'financeiro.editar']); const outroEditor = U(3, ['financeiro.ver', 'financeiro.editar']); const negociador = U(6, ['financeiro.ver', 'financeiro.editar', 'financeiro.negociar']);
  const nova = (n) => M.fin.createEntry(1, admin, { audience: 'cliente', doc: '52998224725', description: `Cobrança fictícia 229 (cancelar ${n})`, amount: 200 + n, due_date: dia(-5) }).id;
  const p1 = M.cob.proposeAgreement(1, editor, { entry_ids: [nova(1)], parcelas: 1, first_due: dia(10) });
  assert.throws(() => M.cob.cancelAgreement(1, outroEditor, p1.id, 'motivo'), proibido, 'quem não propôs nem negocia não cancela a proposta de outro');
  assert.equal(M.cob.cancelAgreement(1, editor, p1.id, 'desisti').status, 'cancelado', 'quem propôs cancela a própria proposta');
  const p2 = M.cob.proposeAgreement(1, editor, { entry_ids: [nova(2)], parcelas: 1, first_due: dia(10) });
  M.cob.approveAgreement(1, negociador, p2.id);
  assert.throws(() => M.cob.cancelAgreement(1, editor, p2.id, 'motivo'), proibido, 'acordo aprovado: quem só propõe não cancela');
  assert.equal(M.cob.cancelAgreement(1, negociador, p2.id, 'cliente desistiu').status, 'cancelado', 'quem negocia cancela');
});

test('229: as que já conferiam por dentro DEPOIS da validação (conclusão A) recusam o Lion e as rotinas com dados válidos', async () => {
  const t = agora();
  const req = M.compras.createPurchase(1, admin, { title: 'Requisição fictícia 229', items: [{ description: 'Item fictício', qty: 1, unit: '10,00' }] });
  const acao = inserir('gov_actions', { company_id: 1, number: 229, origin: 'manual', what: 'Ação fictícia 229', status: 'aberta', who_id: 2, due_date: dia(10), created_at: t, updated_at: t });
  const A = [
    ['src/compras.js updatePurchase', (a) => M.compras.updatePurchase(1, a, req.id, { title: 'Outro título' })],
    ['src/compras.js setLines', (a) => M.compras.setLines(1, a, req.id, [{ description: 'Outro item', qty: 2, unit: '5,00' }])],
    ['src/compras.js submit', (a) => M.compras.submit(1, a, req.id)],
    ['src/compras.js cancel', (a) => M.compras.cancel(1, a, req.id, { reason: 'motivo' })],
    ['src/compras.js addFile', (a) => M.compras.addFile(1, a, req.id, arquivo(PDF, 'anexo.pdf', 'application/pdf'), {})],
    ['src/fleet-master/store.js addChild', (a) => M.fm.addChild(1, a, 'itens', 1, {})],
    ['src/fleet-master/store.js updateChild', (a) => M.fm.updateChild(1, a, 'itens', 1, {})],
    ['src/fleet-master/store.js removeChild', (a) => M.fm.removeChild(1, a, 'itens', 1)],
    ['src/fleet-master/store.js setMasterStatus', (a) => M.fm.setMasterStatus(1, a, 1, { status: 'cancelado', note: 'motivo fictício' })],
    ['src/crm/pessoas-locavia.js saveAux', (a) => M.aux.saveAux(1, a, null, { kind: 'motivo_bloqueio', name: 'Motivo fictício 229' })],
    ['src/migracao-locavia.js originOf', (a) => M.migr.originOf(1, a, 'fleet_vehicles', F.carro)],
    ['src/governanca.js followAction', (a) => M.gov.followAction(1, a, acao, { nota: 'Acompanhamento' })],
    ['src/governanca.js concludeAction', (a) => M.gov.concludeAction(1, a, acao, { resultado: 'Feito' })],
    ['src/bi.js runConfig', (a) => M.bi.runConfig(1, a, { report_key: 'financeiro.aging', period: 'mes_atual' }, dia(0))],
  ];
  const problemas = [];
  for (const [chave, run] of A) for (const m of MAQUINAS) {
    const antes = gravado();
    const r = await chamar(() => run(m));
    if (!r.erro || !proibido(r.erro)) problemas.push(`${chave} como ${nomeDe(m)}: ${r.erro ? String(r.erro.message).slice(0, 90) : 'PASSOU'}`);
    if (gravado() !== antes) problemas.push(`${chave} como ${nomeDe(m)}: gravou`);
  }
  assert.deepEqual(problemas, [], problemas.join('\n'));
});

test('229: leituras que o Lion tem pela permissão registrada continuam valendo para ele; rotinas e portal são recusados', () => {
  // conclusão C: o Lion só tem "ver reservas", "criar pedido de reserva" e "ver clientes" (LION_ALLOWED) — teste 210-d, item 1
  const LION = { type: 'lion' };
  assert.ok(Array.isArray(M.l186.listDrivers(1, LION, F.cli)), 'condutores de UM cliente: o Lion consulta o cadastro');
  assert.ok(M.l186.reservationExtra(1, LION, F.resv).code, 'origem e voucher de UM pedido');
  for (const m of MAQUINAS.filter((x) => x.type !== 'lion')) {
    assert.throws(() => M.l186.listDrivers(1, m, F.cli), proibido, `listDrivers como ${nomeDe(m)}`);
    assert.throws(() => M.l186.reservationExtra(1, m, F.resv), proibido, `reservationExtra como ${nomeDe(m)}`);
    assert.throws(() => M.resv.updateProposal(1, m, F.resv, {}), proibido, `updateProposal como ${nomeDe(m)}`);
  }
  // o fechamento (cliente, valor e pagamento) não: passou a ser só de pessoa nesta frente
  assert.throws(() => M.l187.closingPayment(1, LION, F.fech), proibido);
  assert.equal(M.l187.closingPayment(1, admin, F.fech).net_cents, 12345, 'a pessoa recebe o mesmo');
});

test('229: a lista fechada do teste 210-d só perdeu linhas; as 117 "validou" estão explicadas uma a uma em docs/ACESSO-FUNCOES-229.md', () => {
  const lista = JSON.parse(fs.readFileSync(path.join(RAIZ, 'test', '210-lion-funcoes.json'), 'utf8'));
  const ficam = new Set(CASOS.filter((c) => c.ficaNaLista).map((c) => c.chave));
  for (const c of CASOS) {
    if (ficam.has(c.chave)) assert.equal(lista[c.chave], 'validou', `${c.chave} continua na lista: ${c.ficaNaLista}`);
    else assert.equal(lista[c.chave], undefined, `${c.chave} não depende mais da rota`);
  }
  assert.ok(Object.keys(lista).length <= 93, `a lista caiu de 166 para 93 (tem ${Object.keys(lista).length})`);
  assert.equal(Object.values(lista).filter((v) => v === 'validou').length, 44, 'das 117 "validou", 73 saíram da lista e 44 ficaram (explicadas no documento)');
  const doc = path.join(RAIZ, 'docs', 'ACESSO-FUNCOES-229.md');
  if (!fs.existsSync(doc)) return; // a imagem do servidor não leva docs/
  const texto = fs.readFileSync(doc, 'utf8');
  const todas = [...Object.entries(lista).filter(([, v]) => v === 'validou').map(([k]) => k), ...CASOS.map((c) => c.chave)];
  const semLinha = [...new Set(todas)].filter((k) => { const [arq, fn] = k.split(' '); return !texto.split('\n').some((l) => l.startsWith('|') && l.includes(`\`${fn}\``) && l.includes(arq)); });
  assert.deepEqual(semLinha, [], `função sem linha no documento: ${semLinha.join(', ')}`);
  assert.equal([...new Set(todas)].length, 117, 'as 117 funções');
});
