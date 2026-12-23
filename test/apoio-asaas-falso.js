// Frente 208 — GATEWAY SIMULADO LOCAL. Um servidor HTTP falso, em 127.0.0.1, que imita a parte da API do Asaas v3 que
// a plataforma usa (src/pagamentos/asaas.js e src/pagamentos/preautorizacao.js): clientes, cobrança Pix/boleto/link,
// QR Code do Pix, linha digitável, consulta, remoção, pré-autorização no cartão, captura, estorno e prazo da
// pré-autorização. Não é um teste (não termina em .test.js) e NADA aqui sai para a internet.
//
// O servidor de verdade (src/server.js) é apontado para cá pela variável SÓ DE TESTE `ZAPDESK_TESTE_ASAAS_URL`
// (ver src/pagamentos/asaas.js: só aceita 127.0.0.1/localhost e só no ambiente sandbox da empresa).
// Os "pagamentos" são feitos pelo roteiro: `pagar(ref)`, `estornar(ref)`… mudam a cobrança aqui dentro e devolvem o
// corpo do webhook que o Asaas mandaria; `entregar(...)` faz o POST na rota real /webhooks/pagamentos/asaas/:empresa.
//
// TARIFAS: os valores abaixo são FICTÍCIOS, só para o gateway devolver um "valor líquido" menor que o bruto (netValue)
// e o ensaio conferir o que a plataforma faz com a diferença. Não são a tabela de preços do Asaas.
import http from 'node:http';
import crypto from 'node:crypto';

export const TARIFA_FICTICIA = { PIX: (v) => 199, BOLETO: (v) => 199, CREDIT_CARD: (v) => Math.round(v * 0.0299) + 49, UNDEFINED: (v) => 199 };
const reais = (c) => Number((c / 100).toFixed(2));
const cents = (v) => Math.round(Number(v) * 100);

/** Sobe o gateway falso. `chave` = a chave de API que ele aceita (qualquer outra → 401, como o Asaas). */
export async function subirAsaasFalso({ chave = '$aact_hmlg_CHAVE_FICTICIA_DO_ENSAIO_208_nao_vale_nada_0000' } = {}) {
  const G = { chave, clientes: new Map(), cobrancas: new Map(), chamadas: [], seq: 0, evSeq: 0, prazoPreAut: 3, falhar: null };
  const novoId = (p) => `${p}_${String(++G.seq).padStart(6, '0')}${crypto.randomBytes(3).toString('hex')}`;
  const visao = (p) => ({
    object: 'payment', id: p.id, customer: p.customer, billingType: p.billingType, value: reais(p.valueCents), netValue: reais(p.netCents),
    status: p.status, dueDate: p.dueDate, description: p.description, externalReference: p.externalReference, deleted: p.deleted,
    invoiceUrl: `https://asaas-falso.invalid/i/${p.id}`, bankSlipUrl: p.billingType === 'BOLETO' ? `https://asaas-falso.invalid/b/${p.id}` : null,
    paymentDate: p.paymentDate || null, clientPaymentDate: p.paymentDate || null, confirmedDate: p.paymentDate || null,
    ...(p.authorizeOnly ? { authorizeOnly: true } : {}),
  });

  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => { raw += d; });
    req.on('end', () => {
      const u = new URL(req.url, 'http://127.0.0.1');
      const rota = u.pathname.replace(/^\/v3/, '');
      let body = null; try { body = raw ? JSON.parse(raw) : null; } catch { body = null; }
      G.chamadas.push({ method: req.method, rota, body, chave_ok: req.headers.access_token === G.chave });
      const sai = (status, data) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
      const erro = (status, description) => sai(status, { errors: [{ code: 'invalid_action', description }] });
      if (req.headers.access_token !== G.chave) return sai(401, { errors: [{ code: 'invalid_access_token', description: 'A chave de API informada é inválida' }] });
      if (G.falhar && G.falhar(req.method, rota, body)) return erro(400, 'Recusado pelo gateway falso (falha pedida pelo roteiro)');
      let m;
      if (rota === '/customers' && req.method === 'GET') {
        const doc = u.searchParams.get('cpfCnpj');
        const lista = [...G.clientes.values()].filter((c) => !doc || c.cpfCnpj === doc);
        return sai(200, { object: 'list', hasMore: false, totalCount: lista.length, data: lista.slice(0, Number(u.searchParams.get('limit')) || 10) });
      }
      if (rota === '/customers' && req.method === 'POST') {
        if (!body?.name || !/^\d{11}$|^\d{14}$/.test(String(body.cpfCnpj || ''))) return erro(400, 'O CPF/CNPJ informado é inválido.');
        const c = { object: 'customer', id: novoId('cus'), name: body.name, cpfCnpj: body.cpfCnpj, email: body.email || null, mobilePhone: body.mobilePhone || null, notificationDisabled: !!body.notificationDisabled };
        G.clientes.set(c.id, c);
        return sai(200, c);
      }
      if (rota === '/payments' && req.method === 'POST') {
        if (!G.clientes.has(body?.customer)) return erro(400, 'Cliente inválido ou não informado.');
        if (!['PIX', 'BOLETO', 'UNDEFINED', 'CREDIT_CARD'].includes(body.billingType)) return erro(400, 'Forma de pagamento inválida.');
        if (!(Number(body.value) > 0)) return erro(400, 'O valor da cobrança deve ser maior que zero.');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(body.dueDate || ''))) return erro(400, 'Data de vencimento inválida.');
        const valueCents = cents(body.value);
        const p = { id: novoId('pay'), customer: body.customer, billingType: body.billingType, valueCents, netCents: valueCents - (TARIFA_FICTICIA[body.billingType] || TARIFA_FICTICIA.PIX)(valueCents),
          status: 'PENDING', dueDate: body.dueDate, description: body.description || '', externalReference: body.externalReference || '', deleted: false, authorizeOnly: body.authorizeOnly === true, refundedCents: 0, paymentDate: null };
        G.cobrancas.set(p.id, p);
        return sai(200, visao(p));
      }
      if (rota === '/creditCard/preAuthorization/config' && req.method === 'POST') { G.prazoPreAut = Number(body?.daysToExpire) || 3; return sai(200, { daysToExpire: G.prazoPreAut }); }
      if ((m = rota.match(/^\/payments\/([^/]+)(\/[A-Za-z]+)?$/))) {
        const p = G.cobrancas.get(decodeURIComponent(m[1]));
        if (!p) return sai(404, { errors: [{ code: 'not_found', description: 'Cobrança não encontrada' }] });
        const sub = m[2] || '';
        if (!sub && req.method === 'GET') return sai(200, visao(p));
        if (!sub && req.method === 'DELETE') {
          if (['RECEIVED', 'CONFIRMED', 'REFUNDED'].includes(p.status)) return erro(400, 'Não é possível remover uma cobrança já recebida.');
          p.deleted = true;
          return sai(200, { deleted: true, id: p.id });
        }
        if (sub === '/pixQrCode' && req.method === 'GET') return sai(200, { encodedImage: 'iVBORw0KGgo=', payload: `00020126580014br.gov.bcb.pix-FALSO-${p.id}`, expirationDate: `${p.dueDate} 23:59:59` });
        if (sub === '/identificationField' && req.method === 'GET') return sai(200, { identificationField: `00190000090000000000${String(p.valueCents).padStart(14, '0')}0000000000001`, nossoNumero: '1', barCode: '0'.repeat(44) });
        if (sub === '/captureAuthorizedPayment' && req.method === 'POST') {
          if (p.status !== 'AUTHORIZED') return erro(400, 'Somente cobranças pré-autorizadas podem ser capturadas.');
          p.status = 'CONFIRMED';
          return sai(200, visao(p));
        }
        if (sub === '/refund' && req.method === 'POST') {
          if (!['RECEIVED', 'CONFIRMED'].includes(p.status)) return erro(400, 'Somente cobranças recebidas ou confirmadas podem ser estornadas.');
          const v = body?.value == null ? p.valueCents - p.refundedCents : cents(body.value);
          if (!(v > 0) || v > p.valueCents - p.refundedCents) return erro(400, 'Valor do estorno maior que o valor disponível.');
          p.refundedCents += v;
          if (p.refundedCents === p.valueCents) p.status = 'REFUNDED';
          return sai(200, visao(p));
        }
      }
      return sai(404, { errors: [{ code: 'not_found', description: `rota não prevista no gateway falso: ${req.method} ${rota}` }] });
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}/v3`;

  /** Corpo do webhook que o Asaas mandaria para um evento da cobrança `ref`. Cada chamada tem um id de evento NOVO. */
  const evento = (tipo, ref, extra = {}) => {
    const p = G.cobrancas.get(ref);
    if (!p) throw new Error(`gateway falso: cobrança ${ref} não existe`);
    return { id: `evt_${String(++G.evSeq).padStart(5, '0')}_${crypto.randomBytes(4).toString('hex')}`, event: tipo, dateCreated: new Date().toISOString(), payment: { ...visao(p), ...extra } };
  };
  return {
    base, G,
    cobranca: (ref) => G.cobrancas.get(ref),
    cobrancas: () => [...G.cobrancas.values()],
    chamadasDe: (method, re) => G.chamadas.filter((c) => c.method === method && re.test(c.rota)),
    /** O cliente pagou (valor exato, ou `valorCents` para simular pagamento a maior/menor). `forma`: PIX | BOLETO | CREDIT_CARD. */
    pagar(ref, { valorCents = null, forma = null, data = null, tipo = 'PAYMENT_RECEIVED' } = {}) {
      const p = G.cobrancas.get(ref);
      if (!p) throw new Error(`gateway falso: cobrança ${ref} não existe`);
      if (forma) p.billingType = forma;
      if (valorCents != null) { p.valueCents = valorCents; }
      p.netCents = p.valueCents - (TARIFA_FICTICIA[p.billingType] || TARIFA_FICTICIA.PIX)(p.valueCents);
      p.status = tipo === 'PAYMENT_CONFIRMED' ? 'CONFIRMED' : 'RECEIVED';
      p.paymentDate = data || p.paymentDate || new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
      return evento(tipo, ref);
    },
    /** O cliente digitou o cartão na página do gateway: a pré-autorização fica AUTHORIZED. */
    autorizar(ref) { const p = G.cobrancas.get(ref); p.status = 'AUTHORIZED'; p.billingType = 'CREDIT_CARD'; return evento('PAYMENT_AUTHORIZED', ref); },
    /** Estorno total feito no painel do gateway. */
    estornar(ref) { const p = G.cobrancas.get(ref); p.status = 'REFUNDED'; p.refundedCents = p.valueCents; return evento('PAYMENT_REFUNDED', ref); },
    vencer(ref) { const p = G.cobrancas.get(ref); p.status = 'OVERDUE'; return evento('PAYMENT_OVERDUE', ref); },
    remover(ref) { const p = G.cobrancas.get(ref); p.deleted = true; return evento('PAYMENT_DELETED', ref); },
    evento,
    /** Entrega o webhook na rota real do servidor da plataforma. Devolve { status, body }. */
    async entregar(baseDaPlataforma, empresa, token, corpo) {
      const r = await fetch(`${baseDaPlataforma}/webhooks/pagamentos/asaas/${empresa}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(token == null ? {} : { 'asaas-access-token': token }) }, body: JSON.stringify(corpo) });
      let body; try { body = await r.json(); } catch { body = {}; }
      return { status: r.status, body };
    },
    parar: () => new Promise((r) => server.close(r)),
  };
}
