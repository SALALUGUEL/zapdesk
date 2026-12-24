// ---------------------------------------------------------------------------
// Webhooks de saída (SAL CONNECT) — migração 100_webhooks_saida.
// Eventos da plataforma → URLs cadastradas pela empresa, assinados com HMAC-SHA256, com fila e reenvio.
//
// Regras:
//  - Só pessoas com "webhooks.gerenciar" (HUMAN_ONLY; administrador por padrão). O Lion nunca cadastra nem vê.
//  - Isolamento por empresa: cada destino é da empresa de quem cadastrou; eventos só vão para destinos da mesma
//    empresa. Os eventos do atendimento (WhatsApp/chat do site) são da empresa 1, dona do núcleo do atendimento.
//  - Segredo de assinatura gerado pelo servidor (32 bytes), mostrado UMA vez (ao criar ou rotacionar) e guardado
//    cifrado (AES-256-GCM, encrypt() de src/crm/documents.js, amarrado a empresa+destino). Depois só os 4 últimos.
//  - Segurança da URL: só https, sem usuário/senha na URL, sem localhost/IPs internos (conferido no cadastro e de
//    novo, pelo DNS, a cada envio); redirecionamento não é seguido.
//  - Assinatura: cabeçalho X-SAL-Assinatura = "sha256=" + HMAC_SHA256(segredo, `${X-SAL-Timestamp}.${corpo}`) em hex.
//    O receptor confere o HMAC e recusa timestamps velhos (ex.: > 5 min) para evitar repetição.
//  - Fila: cada evento vira uma entrega por destino (wh_deliveries). Sucesso = HTTP 2xx em até 10 s.
//    Falha → nova tentativa em 1 min, 5 min, 30 min, 2 h, 6 h e 12 h (7 tentativas); depois "desistiu".
//    "Reenviar" manual recoloca na fila. Nada é apagado.
//  - Dados pessoais (LGPD): por padrão o evento leva só identificadores internos (atendimento, canal, setor,
//    atendente). Nome e telefone do cliente só vão se o destino tiver "incluir_contato" ligado.
//  - Falhas e desistências vão para o log da Central de integrações (chave "webhooks_saida"), sem segredos.
// Catálogo de eventos: EVENTOS abaixo e docs/WEBHOOKS.md.
// ---------------------------------------------------------------------------
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import express from 'express';
import { db } from './db.js';
import { comTeto, levarTeto, comLista, tetoDe } from './core/lista-teto.js'; // 221 (P-219a): listas com teto informam o total
import { migration } from './core/migrate.js';
import { audit, companyOf } from './core/tenancy.js';
import { can } from './core/permissions.js';
import { encrypt, decrypt } from './crm/documents.js';
import { logIntegration } from './core/integracoes-log.js';
import { setPublicador } from './core/eventos.js'; // 106: eventos de reservas, contratos, faturas, cobranças e frota

migration('100_webhooks_saida', (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS wh_endpoints (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    url TEXT NOT NULL,
    events TEXT NOT NULL DEFAULT '[]',        -- JSON com os nomes dos eventos (ver EVENTOS)
    include_contact INTEGER NOT NULL DEFAULT 0,
    secret_enc BLOB NOT NULL,
    secret_last4 TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    created_by INTEGER, created_at INTEGER NOT NULL,
    updated_by INTEGER, updated_at INTEGER
  )`);
  d.exec('CREATE INDEX IF NOT EXISTS idx_wh_endpoints_company ON wh_endpoints(company_id, active)');
  d.exec(`CREATE TABLE IF NOT EXISTS wh_deliveries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    endpoint_id INTEGER NOT NULL REFERENCES wh_endpoints(id),
    event TEXT NOT NULL,
    event_id TEXT NOT NULL,
    payload TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pendente',  -- pendente | entregue | desistiu
    attempts INTEGER NOT NULL DEFAULT 0,
    next_at INTEGER,
    last_http INTEGER,
    last_error TEXT,
    created_at INTEGER NOT NULL,
    delivered_at INTEGER
  )`);
  d.exec('CREATE INDEX IF NOT EXISTS idx_wh_deliveries_due ON wh_deliveries(status, next_at)');
  d.exec('CREATE INDEX IF NOT EXISTS idx_wh_deliveries_company ON wh_deliveries(company_id, endpoint_id, id)');
});

// ---------------------------------------------------------------- catálogo de eventos
// Cada evento: descrição e campos do "dados". Para um módulo novo publicar um evento: acrescente aqui e chame
// emitEvent(companyId, 'nome', dados). Campos com dado pessoal ficam em `contato` (só vai com incluir_contato).
export const EVENTOS = {
  'atendimento.aberto': {
    descricao: 'Cliente iniciou (ou reabriu) uma conversa no WhatsApp ou no chat do site.',
    campos: { atendimento_id: 'número do atendimento', canal: 'whatsapp | site', aberto_em: 'ISO 8601' },
  },
  'atendimento.na_fila': {
    descricao: 'Conversa entrou na fila de um setor (escolha no menu ou transferência).',
    campos: { atendimento_id: 'número', canal: 'whatsapp | site', setor_id: 'id do setor', setor: 'nome do setor' },
  },
  'atendimento.atribuido': {
    descricao: 'A distribuição automática entregou a conversa a um atendente.',
    campos: { atendimento_id: 'número', canal: 'whatsapp | site', setor_id: 'id', setor: 'nome', atendente_id: 'id do usuário', atendente: 'nome', modo: 'rodizio | menor_carga' },
  },
  'atendimento.finalizado': {
    descricao: 'Atendimento finalizado pela equipe.',
    campos: { atendimento_id: 'número', canal: 'whatsapp | site', setor: 'nome', atendente: 'nome', aberto_em: 'ISO', finalizado_em: 'ISO', primeira_resposta_s: 'segundos', duracao_s: 'segundos', motivo: 'motivo de encerramento (se houver)' },
  },
  'atendimento.avaliado': {
    descricao: 'Cliente respondeu a pesquisa de satisfação (nota 1 a 5).',
    campos: { atendimento_id: 'número', canal: 'whatsapp | site', nota: '1 a 5', atendente: 'nome' },
  },
  'atendimento.sla_violado': {
    descricao: 'Atendimento passou do prazo (SLA) de primeira resposta ou de resolução da fila.',
    campos: { atendimento_id: 'número', canal: 'whatsapp | site', setor: 'nome', tipo: 'primeira_resposta | resolucao', limite_min: 'minutos', atendente: 'nome ou vazio' },
  },
  // 106: eventos dos módulos de negócio (publicados por src/core/eventos.js; só identificadores e valores).
  'reserva.criada': {
    descricao: 'Pedido de reserva criado (atendente, site ou Lion). Ainda depende de aprovação humana.',
    campos: { reserva_id: 'id do pedido', codigo: 'RES-AAAA-NNNNN', origem: 'atendente | site | lion', categoria_id: 'id da categoria', modelo_id: 'id do modelo', retirada_em: 'ISO', devolucao_em: 'ISO', total_centavos: 'valor da proposta em centavos' },
  },
  'reserva.aprovada': {
    descricao: 'Uma pessoa aprovou o pedido de reserva (a vaga da categoria fica ocupada no período).',
    campos: { reserva_id: 'id', codigo: 'código', versao: 'versão aprovada', total_centavos: 'valor aprovado', aprovada_em: 'ISO', validade_ate: 'ISO (prazo do checkout)', retirada_em: 'ISO', devolucao_em: 'ISO' },
  },
  'contrato.emitido': {
    descricao: 'Contrato de locação emitido (aguarda aceite pelo link ou assinatura no papel).',
    campos: { contrato_id: 'id', numero: 'número do contrato', reserva_id: 'id do pedido', codigo_reserva: 'código', total_centavos: 'valor', renovacao_de: 'número do contrato renovado ou vazio', emitido_em: 'ISO' },
  },
  'fatura.emitida': {
    descricao: 'Fatura emitida no Faturamento.',
    campos: { fatura_id: 'id', numero: 'número da fatura no CNPJ emissor', emissor_id: 'id do CNPJ emissor', emissao: 'AAAA-MM-DD', vencimento: 'AAAA-MM-DD', competencia: 'AAAA-MM ou vazio', total_centavos: 'valor', contrato: 'número do contrato ou vazio', placa: 'placa ou vazio' },
  },
  'fatura.paga': {
    descricao: 'Fatura baixada como paga (baixa manual ou confirmação do gateway).',
    campos: { fatura_id: 'id', numero: 'número', emissor_id: 'id do CNPJ', total_centavos: 'valor', pago_em: 'AAAA-MM-DD', forma: 'pix | boleto | cartao | … ou vazio', origem: 'manual | gateway' },
  },
  'cobranca.paga': {
    descricao: 'Cobrança a receber do Financeiro marcada como paga.',
    campos: { cobranca_id: 'id do lançamento', descricao: 'descrição', referencia: 'referência ou vazio', valor_centavos: 'valor', pago_centavos: 'valor pago', pago_em: 'AAAA-MM-DD', forma: 'forma ou vazio', origem: 'manual | faturamento | … (módulo que criou)' },
  },
  'veiculo.devolvido': {
    descricao: 'Carro devolvido (fim de uma saída da frota: locação, uso interno ou substituto).',
    campos: { veiculo_id: 'id', placa: 'placa', saida_id: 'id da saída', tipo: 'locacao | uso_interno | substituto | reserva', saida_em: 'AAAA-MM-DD', devolvido_em: 'AAAA-MM-DD', km_saida: 'km ou vazio', km_devolucao: 'km ou vazio', reserva_id: 'id do pedido ou vazio', contrato_id: 'id do contrato ou vazio', situacao_carro: 'disponivel | manutencao' },
  },
  // 109: mais eventos de negócio (mesmas regras: só identificadores e valores; contato só com "incluir contato").
  'reserva.cancelada': {
    descricao: 'Pedido de reserva cancelado por uma pessoa da equipe ou pelo estorno do pagamento no gateway (114) — a vaga da categoria é liberada.',
    campos: { reserva_id: 'id do pedido', codigo: 'código', situacao_anterior: 'situação antes do cancelamento', total_centavos: 'valor da proposta', retirada_em: 'ISO', devolucao_em: 'ISO', cancelada_em: 'ISO', origem: 'equipe | estorno_gateway' },
  },
  'contrato.aceito': {
    descricao: 'Contrato aceito pelo cliente no link ou assinado em papel (registrado pela equipe).',
    campos: { contrato_id: 'id', numero: 'número do contrato', reserva_id: 'id do pedido', codigo_reserva: 'código', total_centavos: 'valor', forma: 'link | papel', aceito_em: 'ISO' },
  },
  'veiculo.retirado': {
    descricao: 'Saída do carro registrada na Frota (locação, uso interno ou substituto; não vale para a "reserva de carro").',
    campos: { veiculo_id: 'id', placa: 'placa', saida_id: 'id da saída', tipo: 'locacao | uso_interno | substituto', saida_em: 'AAAA-MM-DD', devolucao_prevista: 'AAAA-MM-DD ou vazio', km_saida: 'km ou vazio', reserva_id: 'id do pedido ou vazio', contrato_id: 'id do contrato ou vazio' },
  },
  'multa.registrada': {
    descricao: 'Multa de trânsito lançada na Frota (pela placa e data da infração).',
    campos: { multa_id: 'id', placa: 'placa', veiculo_id: 'id ou vazio', ait: 'número do auto de infração ou vazio', orgao: 'órgão autuador ou vazio', data_infracao: 'AAAA-MM-DD', codigo_infracao: 'código ou vazio', valor_centavos: 'valor ou vazio', prazo_indicacao: 'AAAA-MM-DD ou vazio', vencimento: 'AAAA-MM-DD ou vazio', saida_id: 'saída da frota em que ocorreu ou vazio', cliente_identificado: 'true | false' },
  },
  'webhook.teste': {
    descricao: 'Evento de teste enviado pelo botão "Enviar teste" (só para o destino escolhido).',
    campos: { mensagem: 'texto fixo' },
  },
};
const EVENT_NAMES = Object.keys(EVENTOS);

// ---------------------------------------------------------------- dependências (os testes trocam por falsas)
export const TIMEOUT_MS = 10000;
export const BACKOFF_S = [60, 300, 1800, 7200, 21600, 43200]; // depois da 1ª, 2ª … 6ª falha
export const MAX_TENTATIVAS = BACKOFF_S.length + 1;
const real = {
  fetch: (...a) => globalThis.fetch(...a),
  lookup: (host) => dns.lookup(host, { all: true }),
  now: () => Date.now(),
  allowHttp: false,
};
let deps = { ...real };
export function setTestDeps(over) { deps = over ? { ...real, ...over } : { ...real }; }
const nowS = () => Math.floor(deps.now() / 1000);

// ---------------------------------------------------------------- erros e permissão
class WhError extends Error { constructor(msg, status = 400, code = 'INVALIDO') { super(msg); this.status = status; this.code = code; } }
function manager(actor) {
  if (!actor || actor.type !== 'user') throw new WhError('Somente pessoas cadastram webhooks (o Lion não tem acesso).', 403, 'SEM_PERMISSAO');
  if (!can(actor, 'webhooks.gerenciar')) throw new WhError('Sem permissão: Webhooks de saída.', 403, 'SEM_PERMISSAO');
}

// ---------------------------------------------------------------- URL segura
/** Endereço IP interno/reservado (IPv4 e IPv6), que não pode receber webhook. */
export function ipInterno(ip) {
  const v = net.isIP(ip);
  if (v === 4) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  if (v === 6) {
    const x = ip.toLowerCase();
    if (x.startsWith('::ffff:')) return ipInterno(x.slice(7));
    return x === '::' || x === '::1' || x.startsWith('fc') || x.startsWith('fd') || x.startsWith('fe80') || x.startsWith('ff');
  }
  return true;
}
/** Confere a URL de destino (cadastro). Devolve a URL normalizada. */
export function validarUrl(raw) {
  let u;
  try { u = new URL(String(raw || '').trim()); } catch { throw new WhError('URL inválida. Use o endereço completo, começando com https://'); }
  if (u.protocol !== 'https:' && !(deps.allowHttp && u.protocol === 'http:')) throw new WhError('A URL precisa começar com https:// (conexão segura).');
  if (u.username || u.password) throw new WhError('Não coloque usuário ou senha na URL: o destino confere a assinatura HMAC.');
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || (!host.includes('.') && !net.isIP(host))) {
    throw new WhError('Endereço interno não é permitido: use um endereço público.');
  }
  if (net.isIP(host) && ipInterno(host)) throw new WhError('Endereço IP interno não é permitido: use um endereço público.');
  if (u.href.length > 500) throw new WhError('URL longa demais (máximo 500 caracteres).');
  return u.href;
}
async function conferirDns(url) {
  const host = new URL(url).hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host)) { if (ipInterno(host)) throw new Error('endereço interno'); return; }
  const addrs = await deps.lookup(host);
  if (!addrs?.length) throw new Error('domínio não encontrado');
  if (addrs.some((a) => ipInterno(a.address))) throw new Error('o domínio aponta para endereço interno');
}

// ---------------------------------------------------------------- segredo
const aad = (cid, id) => `wh:${cid}:${id}`;
const novoSegredo = () => `whsec_${crypto.randomBytes(32).toString('hex')}`;
function lerSegredo(ep) { return decrypt(ep.secret_enc, aad(ep.company_id, ep.id)).toString('utf8'); }
/** Assinatura do corpo (o receptor faz a mesma conta). */
export function assinar(secret, timestamp, body) {
  return `sha256=${crypto.createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`;
}

// ---------------------------------------------------------------- cadastro
const parseEvents = (s) => { try { const a = JSON.parse(s || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } };
function view(ep) {
  return {
    id: ep.id, name: ep.name, url: ep.url, events: parseEvents(ep.events), include_contact: !!ep.include_contact,
    active: !!ep.active, secret_last4: ep.secret_last4, created_at: ep.created_at, updated_at: ep.updated_at,
    pendentes: db.prepare("SELECT COUNT(*) FROM wh_deliveries WHERE endpoint_id = ? AND status = 'pendente'").pluck().get(ep.id),
    falhas_24h: db.prepare("SELECT COUNT(*) FROM wh_deliveries WHERE endpoint_id = ? AND last_error IS NOT NULL AND created_at >= ?").pluck().get(ep.id, nowS() - 86400),
  };
}
function cleanEvents(list) {
  const arr = Array.isArray(list) ? list.map(String) : [];
  const bad = arr.filter((e) => !EVENT_NAMES.includes(e) || e === 'webhook.teste');
  if (bad.length) throw new WhError(`Evento desconhecido: ${bad.join(', ')}`);
  const ok = [...new Set(arr)];
  if (!ok.length) throw new WhError('Escolha pelo menos um evento.');
  return ok;
}
function getEp(cid, id) {
  const ep = db.prepare('SELECT * FROM wh_endpoints WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!ep) throw new WhError('Destino não encontrado.', 404, 'NAO_ENCONTRADO');
  return ep;
}

export function listEndpoints(cid, actor) {
  manager(actor);
  return db.prepare('SELECT * FROM wh_endpoints WHERE company_id = ? ORDER BY id').all(cid).map(view);
}

/** Cadastra um destino. Devolve o segredo UMA vez. */
export function createEndpoint(cid, actor, b = {}) {
  manager(actor);
  const name = String(b.name || '').trim().slice(0, 80);
  if (!name) throw new WhError('Dê um nome ao destino (ex.: "CRM", "Planilha de BI").');
  const url = validarUrl(b.url);
  const events = cleanEvents(b.events);
  const secret = novoSegredo();
  const t = nowS();
  const id = db.transaction(() => {
    const r = db.prepare(`INSERT INTO wh_endpoints (company_id, name, url, events, include_contact, secret_enc, secret_last4, active, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, X'00', ?, 1, ?, ?)`).run(cid, name, url, JSON.stringify(events), b.include_contact ? 1 : 0, secret.slice(-4), actor.user.id, t);
    const newId = Number(r.lastInsertRowid);
    db.prepare('UPDATE wh_endpoints SET secret_enc = ? WHERE id = ?').run(encrypt(Buffer.from(secret), aad(cid, newId)), newId);
    return newId;
  })();
  audit(cid, { type: 'user', id: actor.user.id }, 'webhook.criar', 'wh_endpoint', id, { name, host: new URL(url).hostname, events, include_contact: !!b.include_contact });
  return { ...view(getEp(cid, id)), secret };
}

export function updateEndpoint(cid, actor, id, b = {}) {
  manager(actor);
  const ep = getEp(cid, id);
  const f = {};
  if (b.name !== undefined) { f.name = String(b.name).trim().slice(0, 80); if (!f.name) throw new WhError('O nome não pode ficar vazio.'); }
  if (b.url !== undefined) f.url = validarUrl(b.url);
  if (b.events !== undefined) f.events = JSON.stringify(cleanEvents(b.events));
  if (b.include_contact !== undefined) f.include_contact = b.include_contact ? 1 : 0;
  if (b.active !== undefined) f.active = b.active ? 1 : 0;
  const keys = Object.keys(f);
  if (!keys.length) return view(ep);
  db.prepare(`UPDATE wh_endpoints SET ${keys.map((k) => `${k} = @${k}`).join(', ')}, updated_by = @uid, updated_at = @t WHERE id = @id`)
    .run({ ...f, uid: actor.user.id, t: nowS(), id: ep.id });
  audit(cid, { type: 'user', id: actor.user.id }, 'webhook.alterar', 'wh_endpoint', ep.id, { campos: keys, ...(f.url ? { host: new URL(f.url).hostname } : {}) });
  return view(getEp(cid, ep.id));
}

/** Gera um segredo novo (o antigo para de valer na hora). Devolve o novo UMA vez. */
export function rotateSecret(cid, actor, id) {
  manager(actor);
  const ep = getEp(cid, id);
  const secret = novoSegredo();
  db.prepare('UPDATE wh_endpoints SET secret_enc = ?, secret_last4 = ?, updated_by = ?, updated_at = ? WHERE id = ?')
    .run(encrypt(Buffer.from(secret), aad(cid, ep.id)), secret.slice(-4), actor.user.id, nowS(), ep.id);
  audit(cid, { type: 'user', id: actor.user.id }, 'webhook.rotacionar_segredo', 'wh_endpoint', ep.id, { last4: secret.slice(-4) });
  return { ...view(getEp(cid, ep.id)), secret };
}

export function listDeliveries(cid, actor, { endpoint_id, status } = {}) {
  manager(actor);
  const rows = comTeto(`SELECT d.id, d.endpoint_id, e.name AS endpoint, d.event, d.event_id, d.status, d.attempts, d.next_at, d.last_http, d.last_error,
      d.created_at, d.delivered_at FROM wh_deliveries d JOIN wh_endpoints e ON e.id = d.endpoint_id
    WHERE d.company_id = @cid AND (@ep IS NULL OR d.endpoint_id = @ep) AND (@st IS NULL OR d.status = @st)
    ORDER BY d.id DESC`, [{ cid, ep: endpoint_id ? Number(endpoint_id) : null, st: status ? String(status) : null }], 200);
  return rows;
}

export function retryDelivery(cid, actor, id) {
  manager(actor);
  const d = db.prepare('SELECT * FROM wh_deliveries WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!d) throw new WhError('Entrega não encontrada.', 404, 'NAO_ENCONTRADO');
  if (d.status === 'entregue') throw new WhError('Esta entrega já foi recebida pelo destino.');
  db.prepare("UPDATE wh_deliveries SET status = 'pendente', next_at = ?, attempts = 0 WHERE id = ?").run(nowS(), d.id);
  audit(cid, { type: 'user', id: actor.user.id }, 'webhook.reenviar', 'wh_delivery', d.id, { event: d.event });
  kick();
  return { ok: true };
}

/** Enfileira um evento de teste só para este destino e tenta entregar na hora. */
export async function sendTest(cid, actor, id) {
  manager(actor);
  const ep = getEp(cid, id);
  const [dId] = enqueue(cid, 'webhook.teste', { mensagem: 'Teste dos webhooks de saída da plataforma SAL' }, { only: ep.id });
  audit(cid, { type: 'user', id: actor.user.id }, 'webhook.testar', 'wh_endpoint', ep.id, {});
  await deliver(dId);
  return db.prepare('SELECT id, status, attempts, last_http, last_error, delivered_at FROM wh_deliveries WHERE id = ?').get(dId);
}

// ---------------------------------------------------------------- publicar eventos
function enqueue(cid, event, data, { only = null, contato = null } = {}) {
  const eps = only
    ? db.prepare('SELECT * FROM wh_endpoints WHERE id = ? AND company_id = ?').all(only, cid)
    : db.prepare('SELECT * FROM wh_endpoints WHERE company_id = ? AND active = 1').all(cid).filter((e) => parseEvents(e.events).includes(event));
  if (!eps.length) return [];
  const t = nowS();
  const eventId = `evt_${crypto.randomBytes(12).toString('hex')}`;
  const ids = [];
  const ins = db.prepare(`INSERT INTO wh_deliveries (company_id, endpoint_id, event, event_id, payload, status, next_at, created_at)
    VALUES (?, ?, ?, ?, ?, 'pendente', ?, ?)`);
  db.transaction(() => {
    for (const ep of eps) {
      const dados = ep.include_contact && contato ? { ...data, contato } : data;
      const payload = JSON.stringify({ id: eventId, evento: event, empresa_id: cid, criado_em: new Date(t * 1000).toISOString(), dados });
      ids.push(Number(ins.run(cid, ep.id, event, eventId, payload, t, t).lastInsertRowid));
    }
  })();
  return ids;
}

/**
 * Publica um evento da plataforma (para os destinos da empresa inscritos nele). Nunca lança: o fluxo de quem
 * chamou (atendimento em produção) não pode parar por causa de webhook.
 * @param {number} cid empresa
 * @param {string} event nome do evento (EVENTOS)
 * @param {object} data dados sem dado pessoal
 * @param {{contato?: object}} [opts] dados pessoais do cliente (só para destinos com incluir_contato)
 */
export function emitEvent(cid, event, data, opts = {}) {
  try {
    if (!EVENTOS[event]) return 0;
    const n = enqueue(Number(cid) || 1, event, data || {}, { contato: opts.contato || null }).length;
    if (n) kick();
    return n;
  } catch (err) {
    console.error('Webhooks de saída (publicar):', err.message);
    return 0;
  }
}

// ---------------------------------------------------------------- entrega
const curta = (s) => String(s || '').replace(/[\r\n\t]+/g, ' ').slice(0, 200);
async function deliver(id) {
  const d = db.prepare('SELECT * FROM wh_deliveries WHERE id = ?').get(id);
  if (!d || d.status !== 'pendente') return;
  const ep = db.prepare('SELECT * FROM wh_endpoints WHERE id = ?').get(d.endpoint_id);
  let http = null; let erro = null;
  if (!ep || (!ep.active && d.event !== 'webhook.teste')) erro = 'destino desligado';
  else {
    try {
      await conferirDns(ep.url);
      const ts = String(nowS());
      const r = await deps.fetch(ep.url, {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'user-agent': 'SAL-Webhooks/1.0',
          'x-sal-evento': d.event,
          'x-sal-entrega': String(d.id),
          'x-sal-evento-id': d.event_id,
          'x-sal-timestamp': ts,
          'x-sal-assinatura': assinar(lerSegredo(ep), ts, d.payload),
        },
        body: d.payload,
      });
      http = r.status;
      if (r.status < 200 || r.status >= 300) erro = `HTTP ${r.status}`;
    } catch (err) {
      erro = err?.name === 'TimeoutError' ? `sem resposta em ${TIMEOUT_MS / 1000} s` : curta(err?.message || err);
    }
  }
  const attempts = d.attempts + 1;
  const t = nowS();
  if (!erro) {
    db.prepare("UPDATE wh_deliveries SET status = 'entregue', attempts = ?, last_http = ?, last_error = NULL, delivered_at = ?, next_at = NULL WHERE id = ?")
      .run(attempts, http, t, d.id);
    return;
  }
  const desistiu = attempts >= MAX_TENTATIVAS || d.event === 'webhook.teste';
  db.prepare('UPDATE wh_deliveries SET status = ?, attempts = ?, last_http = ?, last_error = ?, next_at = ? WHERE id = ?')
    .run(desistiu ? 'desistiu' : 'pendente', attempts, http, erro, desistiu ? null : t + BACKOFF_S[attempts - 1], d.id);
  logIntegration(d.company_id, 'webhooks_saida', false,
    `${ep?.name || 'destino'}: ${d.event} falhou (${erro})${desistiu ? (d.event === 'webhook.teste' ? '' : ' — desistiu após 7 tentativas') : ` — nova tentativa ${attempts + 1}/${MAX_TENTATIVAS}`}`);
}

let running = false;
/** Entrega o que está vencido na fila (no máximo `limit` por rodada). */
export async function processQueue(limit = 20) {
  if (running) return 0;
  running = true;
  try {
    const due = db.prepare("SELECT id FROM wh_deliveries WHERE status = 'pendente' AND next_at <= ? ORDER BY next_at, id LIMIT ?").all(nowS(), limit);
    for (const r of due) await deliver(r.id);
    return due.length;
  } finally { running = false; }
}
let kickTimer = null;
function kick() {
  if (kickTimer || process.env.NODE_TEST_CONTEXT) return; // nos testes a fila roda só quando o teste chama
  kickTimer = setTimeout(() => { kickTimer = null; processQueue().catch((err) => console.error('Webhooks de saída:', err.message)); }, 1000);
  kickTimer.unref?.();
}
let worker = null;
/** Chamado pelo servidor: confere a fila a cada 30 s. */
export function startWebhooks() {
  if (worker) return;
  worker = setInterval(() => processQueue().catch((err) => console.error('Webhooks de saída:', err.message)), 30000);
  worker.unref();
}

/** 106: algum destino ativo da empresa quer este evento? (para não montar dados à toa) */
export function temInscrito(cid, event) {
  return db.prepare('SELECT events FROM wh_endpoints WHERE company_id = ? AND active = 1').all(Number(cid) || 1)
    .some((e) => parseEvents(e.events).includes(event));
}
setPublicador(emitEvent, temInscrito); // 106: os módulos publicam por src/core/eventos.js

export function catalogo() {
  return Object.entries(EVENTOS).map(([nome, e]) => ({ nome, ...e }));
}

// ---------------------------------------------------------------- rotas (/api/webhooks-saida)
export function webhooksRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Webhooks de saída:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  r.get('/eventos', auth, wrap((req) => { manager(actor(req)); return { list: catalogo(), backoff_s: BACKOFF_S, max_tentativas: MAX_TENTATIVAS }; }));
  r.get('/destinos', auth, wrap((req) => ({ list: listEndpoints(cid(req), actor(req)) })));
  r.post('/destinos', auth, wrap((req) => createEndpoint(cid(req), actor(req), req.body || {})));
  r.put('/destinos/:id', auth, wrap((req) => updateEndpoint(cid(req), actor(req), req.params.id, req.body || {})));
  r.post('/destinos/:id/segredo', auth, wrap((req) => rotateSecret(cid(req), actor(req), req.params.id)));
  r.post('/destinos/:id/testar', auth, wrap((req) => sendTest(cid(req), actor(req), req.params.id)));
  r.get('/entregas', auth, wrap((req) => comLista(listDeliveries(cid(req), actor(req), req.query))));
  r.post('/entregas/:id/reenviar', auth, wrap((req) => retryDelivery(cid(req), actor(req), req.params.id)));
  return r;
}
