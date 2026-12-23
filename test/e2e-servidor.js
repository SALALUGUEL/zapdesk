// Apoio dos testes de ponta a ponta (test/e2e-*.test.js): sobe o servidor de verdade (src/server.js) num DATA_DIR
// temporário, sem rede (WhatsApp, IA, gateway, e-mail e Dropbox ficam sem credencial, portanto desligados), e conversa
// com ele por HTTP com o cookie de sessão, como a tela faz. Este arquivo não é um teste (não termina em .test.js).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { subirServidor } from './apoio-servidor.js';
import { afastarDaViradaDoDia } from './apoio-relogio.js';

// 189: os testes de ponta a ponta guardam o "hoje" no começo e falam com o servidor por vários segundos. Na última meia
// hora do dia (Cuiabá) o relógio deste processo e do servidor é atrasado 30 minutos (mesmo dia, longe da virada), para o
// dia não virar no meio do arquivo. Roda aqui, na carga do módulo, antes de o arquivo de teste calcular qualquer data.
afastarDaViradaDoDia();
import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';

const cookieOf = (res) => (res.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
const UA = 'Mozilla/5.0 (Windows NT 10.0) Chrome/120.0 Safari/537.36';

export const DAY = 86400;
export const nowS = () => Math.floor(Date.now() / 1000);
export const isoDay = (ts) => new Date((ts - 4 * 3600) * 1000).toISOString().slice(0, 10); // Cuiabá (UTC-4)

/** Sobe o servidor. Devolve { base, dataDir, dbx, call, get, post, put, del, login, user, stop, logs }.
 *  157: `script` troca o arquivo que sobe o servidor (ex.: apoio com WhatsApp falso injetado) e `emergencia2fa: false`
 *  deixa a exigência de verificação em duas etapas valendo (padrão: suspensa, como sempre foi nestes testes). */
export async function subir(prefixo, { script = 'src/server.js', emergencia2fa = true } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), `zapdesk-${prefixo}-`));
  // frente 211: o PROCESSO DO TESTE também passa a apontar para a pasta temporária. Vários testes importam módulos de
  // src/ contando que um teste anterior chamou modulosNoMesmoBanco(); quando esse anterior falhava, o import abria o
  // banco padrão e criava a pasta data/ na raiz do repositório.
  if (!process.env.DATA_DIR) process.env.DATA_DIR = dataDir;
  const env = { ...process.env, DATA_DIR: dataDir, DOCS_ENCRYPTION_KEY: '', ZAPDESK_2FA_EMERGENCIA_OFF: emergencia2fa ? '1' : '' };
  for (const k of ['ANTHROPIC_API_KEY', 'DROPBOX_TOKEN', 'DROPBOX_REFRESH_TOKEN', 'SMTP_HOST', 'WA_TOKEN', 'ZAPDESK_MCP_READ_TOKEN', 'ZAPDESK_MCP_ACTION_TOKEN']) delete env[k];
  // 189: subida à prova de porta tomada por outro teste no intervalo (ver test/apoio-servidor.js)
  const { child, base, out } = await subirServidor({ script, env });

  async function call(method, url, body, cookie, extra = {}) {
    const isForm = body instanceof FormData;
    const res = await fetch(base + url, {
      method,
      headers: { ...(isForm ? {} : { 'content-type': 'application/json' }), 'user-agent': UA, ...(cookie ? { cookie } : {}), ...extra },
      body: body == null ? undefined : (isForm ? body : JSON.stringify(body)),
    });
    const text = await res.text();
    let json; try { json = JSON.parse(text); } catch { json = { _text: text }; }
    return { status: res.status, body: json, cookie: cookieOf(res) };
  }
  const dbx = () => new Database(path.join(dataDir, 'zapdesk.db'));
  /** Cria um usuário direto no banco (role 'admin' ou 'agent', permissões avulsas) na empresa indicada. */
  function user(username, { role = 'agent', company = 1, perms = [], name } = {}) {
    const d = dbx();
    try {
      d.prepare('INSERT INTO users (name, username, password_hash, role, company_id, permissions) VALUES (?, ?, ?, ?, ?, ?)')
        .run(name || username, username, bcrypt.hashSync(`${username}-senha-boa`, 8), role, company, JSON.stringify(perms));
      return d.prepare('SELECT id FROM users WHERE username = ?').pluck().get(username);
    } finally { d.close(); }
  }
  /** Login pela rota da tela. Se a verificação em duas etapas for exigida, adia pela rota do botão [data-l2=adiar]. */
  async function login(username, password = `${username}-senha-boa`) {
    let r = await call('POST', '/api/login', { username, password });
    if (r.status === 200 && r.body.need_2fa_setup) r = await call('POST', '/api/login', { username, password, adiar: true });
    assert.equal(r.status, 200, `login ${username}: ${JSON.stringify(r.body)}`);
    assert.ok(r.cookie, `login ${username} sem cookie`);
    return r.cookie;
  }
  function empresa(id, name) {
    const d = dbx();
    try { d.prepare('INSERT OR IGNORE INTO companies (id, name, slug, active, created_at) VALUES (?, ?, ?, 1, ?)').run(id, name, `emp-${id}`, nowS()); } finally { d.close(); }
  }
  return {
    base, dataDir, dbx, call, user, login, empresa,
    get: (u, c) => call('GET', u, null, c),
    post: (u, b, c) => call('POST', u, b ?? {}, c),
    put: (u, b, c) => call('PUT', u, b ?? {}, c),
    del: (u, c) => call('DELETE', u, null, c),
    get logs() { return out.logs; },
    stop: () => { if (child.exitCode == null) child.kill('SIGTERM'); },
  };
}

/** Confere status com mensagem útil. */
export function ok(r, status = 200, msg = '') {
  assert.equal(r.status, status, `${msg} esperado ${status}, veio ${r.status}: ${JSON.stringify(r.body).slice(0, 600)}`);
  return r.body;
}

/** Abre o banco do mesmo DATA_DIR dentro deste processo e importa os módulos (para chamar com o ator Lion).
 *  O servidor e o teste usam o mesmo arquivo SQLite (WAL). */
export async function modulosNoMesmoBanco(dataDir) {
  process.env.DATA_DIR = dataDir;
  const { db } = await import('../src/db.js');
  await import('../src/lion/index.js');
  return { db };
}
export const LION = { type: 'lion' };

/** Confere que a resposta é uma recusa de acesso (403 ou 404), sem vazar o dado. */
export function negado(r, msg = '', aceitos = [403, 404]) {
  assert.ok(aceitos.includes(r.status), `${msg} esperado ${aceitos.join('/')}, veio ${r.status}: ${JSON.stringify(r.body).slice(0, 300)}`);
  return r.body;
}

/**
 * Locação curta e completa pelas rotas (para os fluxos que começam depois do fechamento): tabela de preços, cliente PF,
 * pedido aprovado, contrato, saída, devolução com km excedente e fechamento. `quem` = cookie com as permissões do
 * comercial, frota e locações; `admin` = cookie do administrador (preços). Devolve { resv, total, closing, plate, doc, vehicle }.
 */
export async function locacaoFechada(S, { admin, quem, plate = 'QBE1A23', doc = '52998224725', nome = 'Maria Cliente PF' }) {
  const cat = ok(await S.get('/api/lion/catalog', admin));
  const popular = cat.categories.find((c) => c.code === 'popular');
  ok(await S.put(`/api/lion/categories/${popular.id}`, { extra_km_cents: 100 }, admin));
  const model = ok(await S.post('/api/lion/models', { category_id: popular.id, brand: 'Fiat', model: 'Mobi', year: 2025, market_value_cents: 7000000, daily_cents: 15000, units: 2 }, admin)).id;
  ok(await S.put('/api/lion/km-prices', { category_id: popular.id, model_id: 0, prices: { 1: 0, 100: 2000, 300: 4000, 1000: 7000 } }, admin));
  ok(await S.put('/api/contracts/company', { razao: 'SAL Aluguel de Carros Ltda', cnpj: '11222333000181', city: 'Cuiabá', state: 'MT' }, admin));
  const v = ok(await S.post('/api/frota/veiculos', { plate, brand: 'Fiat', model: 'Mobi', km: 10000, category: 'Popular', year: 2025 }, quem));
  const cli = ok(await S.post('/api/crm/customers', { name: nome, doc, phone: '65988887777', street: 'Rua A', number: '1', city: 'Cuiabá', state: 'MT', cnh_number: '01234567890', cnh_expires: '2035-01-01' }, quem));
  const T0 = Math.floor((nowS() + 5 * DAY) / 3600) * 3600;
  const body = { model_id: model, start_at: T0, end_at: T0 + 3 * DAY, km_package: '300', protection: 'prata', customer_name: nome, customer_doc: doc, customer_phone: '65988887777' };
  const r = ok(await S.post('/api/lion/reservations', body, quem));
  ok(await S.post(`/api/lion/reservations/${r.id}/decision`, { decision: 'aprovar', justification: 'Cliente conferido' }, quem));
  const det = ok(await S.get(`/api/lion/reservations/${r.id}`, quem));
  const k = ok(await S.post('/api/contracts', { reservation_id: r.id, override_reason: 'Documentos conferidos no balcão' }, quem));
  const use = ok(await S.post(`/api/frota/veiculos/${v.id}/saida`, { kind: 'locacao', reservation_id: r.id, km_out: 10000, start_date: isoDay(nowS()) }, quem));
  ok(await S.put('/api/rent/regras/0', { fuel_eighth_cents: 5000 }, admin));
  ok(await S.post(`/api/frota/usos/${use.id}/devolucao`, { km_in: 11500, returned_at: isoDay(det.end_at) }, quem));
  const closing = ok(await S.post(`/api/rent/reservas/${r.id}/fechamento`, { returned_at: det.end_at }, quem));
  return { resv: r.id, total: det.approved_total_cents, closing, plate: v.plate, doc, vehicle: v.id, contract: k, customer: cli };
}
