import express from 'express';
import multer from 'multer';
import { db } from '../db.js';
import { companyOf, audit } from '../core/tenancy.js';
import { requirePerm } from '../core/permissions.js';
import { saveDocument, MAX_BYTES } from '../crm/documents.js';
import * as k from './store.js';

const memUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_BYTES, files: 1 } });

// ---------------------------------------------------------------------------
// API de contratos (/api/contracts) + página pública de aceite (/contrato/:token).
// Documentação: docs/CONTRATOS.md e docs/API.md
// ---------------------------------------------------------------------------

/** Endereço público do painel (para montar o link do cliente). */
function baseUrl(req) {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/+$/, '');
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  return `${proto}://${req.headers.host}`;
}
const clientIp = (req) => String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || '';

// Dados de exemplo para a pré-visualização do modelo
const SAMPLE = () => ({
  contrato: { numero: 'CT-EXEMPLO', emitido_em: Math.floor(Date.now() / 1000) },
  empresa: { razao: 'LOCADORA EXEMPLO LTDA', cnpj: '11222333000181', endereco: 'Av. Exemplo, 100 — Cuiabá/MT', foro: 'Cuiabá/MT', telefone: '(65) 0000-0000' },
  cliente: { type: 'pf', name: 'CLIENTE DE EXEMPLO', doc: '52998224725', phone: '65999990000', email: 'cliente@exemplo.com', cnh_number: '01234567890', cnh_category: 'B', cnh_expires: '2030-01-31', street: 'Rua Exemplo', number: '10', district: 'Centro', city: 'Cuiabá', state: 'MT', cep: '78000-000' },
  condutores: [],
  reserva: { code: 'RES-EXEMPLO' },
  quote: {
    days: 3, rental: { dailyCents: 15000, cents: 45000 }, km: { label: '100 km/dia', cents: 0, franchiseKm: 300, extraKmCents: 120 }, discount: { pct: 0, cents: 0 },
    protection: { code: 'prata', name: 'Prata', cents: 9000 }, fees: [], totalCents: 54000,
    vehicle: { brand: 'Marca', model: 'Modelo', year: 2025, category: 'Econômico' },
    period: { start_at: Math.floor(Date.now() / 1000) + 86400, end_at: Math.floor(Date.now() / 1000) + 4 * 86400 },
  },
});

export function contractsRouter({ auth, sendText, recordOutgoing }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Contratos:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null, pending: err.pending || undefined });
    }
  };
  const perm = (p) => (req, res, next) => { try { requirePerm(actor(req), p); next(); } catch (err) { res.status(403).json({ error: err.message, code: err.code }); } };
  const ver = perm('contratos.ver');

  r.get('/meta', auth, ver, wrap((req) => ({
    status: k.CONTRACT_STATUS, fields: k.FIELDS, company: k.contractCompany(cid(req)), template: k.getTemplate(cid(req)),
    versions: k.listTemplateVersions(cid(req)), default_template: k.DEFAULT_TEMPLATE,
    rules: k.contractRules(cid(req)), rule_defs: k.RULES, numbering: k.numberingConfig(cid(req)),
  })));
  r.put('/numbering', auth, wrap((req) => k.saveNumbering(cid(req), actor(req), req.body || {})));
  r.get('/renewals/:reservationId', auth, ver, wrap((req) => ({ list: k.renewalCandidates(cid(req), req.params.reservationId) })));
  r.put('/rules', auth, wrap((req) => k.saveContractRules(cid(req), actor(req), req.body || {})));
  r.put('/company', auth, wrap((req) => k.saveContractCompany(cid(req), actor(req), req.body || {})));
  r.put('/template', auth, wrap((req) => k.saveTemplate(cid(req), actor(req), req.body?.body, req.body?.note)));
  r.get('/template/:version', auth, ver, wrap((req) => k.templateVersion(cid(req), req.params.version)));
  r.post('/template/preview', auth, ver, wrap((req) => {
    const body = String(req.body?.body || '');
    const data = SAMPLE();
    const company = k.contractCompany(cid(req));
    if (company.razao) data.empresa = company; // usa os dados reais da empresa, se já preenchidos
    data.regras = k.contractRules(cid(req));
    return { html: k.renderTemplate(body, data), errors: k.checkTemplate(body) };
  }));
  r.get('/precheck/:reservationId', auth, ver, wrap((req) => {
    const { blockers, pending } = k.precheck(cid(req), req.params.reservationId);
    return { blockers, pending };
  }));
  r.get('/', auth, ver, wrap((req) => ({
    list: k.listContracts(cid(req), { reservation_id: req.query.reservation_id ? Number(req.query.reservation_id) : null, status: String(req.query.status || ''), q: String(req.query.q || '') }),
  })));
  r.post('/', auth, wrap((req) => k.issueContract(cid(req), actor(req), req.body?.reservation_id, { override_reason: req.body?.override_reason, renews_contract_id: req.body?.renews_contract_id ? Number(req.body.renews_contract_id) : null })));
  r.get('/:id', auth, ver, wrap((req) => k.contractDetail(cid(req), req.params.id)));
  r.get('/:id/series', auth, ver, wrap((req) => ({ list: k.contractSeries(cid(req), req.params.id) })));

  // Página para ler/imprimir (Imprimir → Salvar como PDF)
  r.get('/:id/print', auth, ver, (req, res) => {
    try {
      const row = k.contractRowForPage(cid(req), req.params.id);
      audit(cid(req), { type: 'user', id: req.user.id }, 'contrato.visualizado', 'contract', row.id, { number: row.number });
      const detail = k.contractDetail(cid(req), row.id);
      const warn = row.status === 'cancelado' ? `CANCELADO — ${k.escHtml(row.cancel_reason || '')}` : detail.outdated ? 'DESATUALIZADO — a reserva mudou depois da emissão' : '';
      res.setHeader('Cache-Control', 'no-store');
      res.type('html').send(k.contractPage(row, {
        banner: `<div class="ct-bar"><button onclick="print()">🖨️ Imprimir / salvar PDF</button><span>${k.escHtml(k.CONTRACT_STATUS[row.status])}</span>${warn ? `<span class="ct-warn">${warn}</span>` : ''}</div>`,
      }));
    } catch (err) { res.status(err.status || 404).type('text').send(err.message); }
  });
  r.post('/:id/link', auth, wrap((req) => {
    const { token, expires_at } = k.createAcceptLink(cid(req), actor(req), req.params.id);
    return { url: `${baseUrl(req)}/contrato/${token}`, expires_at };
  }));
  r.post('/:id/send', auth, wrap(async (req) => {
    const c = k.contractDetail(cid(req), req.params.id);
    const resv = db.prepare('SELECT chat_id FROM reservation_requests WHERE id = ? AND company_id = ?').get(c.reservation_id, cid(req));
    if (!resv?.chat_id) throw Object.assign(new Error('Esta reserva não tem conversa no WhatsApp. Use "Copiar link".'), { code: 'SEM_CONVERSA' });
    const { token } = k.createAcceptLink(cid(req), actor(req), c.id);
    const text = k.linkMessage(c, `${baseUrl(req)}/contrato/${token}`);
    const sent = await sendText(resv.chat_id, text);
    recordOutgoing(resv.chat_id, sent, text, req.user);
    return { ok: true };
  }));
  r.post('/:id/signed', auth, memUpload.single('file'), wrap((req) => {
    const c = k.contractDetail(cid(req), req.params.id);
    if (c.status !== 'emitido') throw Object.assign(new Error(`Contrato ${c.status_label.toLowerCase()}`), { code: 'STATUS_INVALIDO' });
    requirePerm(actor(req), 'contratos.emitir', 'Você não tem permissão para registrar contratos.');
    if (!req.file) throw Object.assign(new Error('Anexe a foto ou o PDF do contrato assinado'), { code: 'ARQUIVO_OBRIGATORIO' });
    const doc = saveDocument(cid(req), actor(req), c.customer_id, { type: 'contrato_assinado', buffer: req.file.buffer, originalName: `${c.number} assinado` });
    return k.markSigned(cid(req), actor(req), c.id, doc.id);
  }));
  r.post('/:id/cancel', auth, wrap((req) => k.cancelContract(cid(req), actor(req), req.params.id, req.body?.reason)));
  return r;
}

/** Página pública do link de aceite e o envio do aceite. Sem login: o token é a chave. */
export function mountPublicContracts(app, { note }) {
  const page = (res, html, status = 200) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Robots-Tag', 'noindex');
    res.status(status).type('html').send(html);
  };
  const simple = (title, msg) => `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${k.escHtml(title)}</title>
<style>body{font-family:system-ui,sans-serif;background:#f3f3f3;color:#111;margin:0;display:flex;min-height:100vh;align-items:center;justify-content:center;padding:16px}div{background:#fff;padding:28px;border-radius:12px;max-width:440px;box-shadow:0 1px 4px rgba(0,0,0,.12)}</style></head>
<body><div><h2>${k.escHtml(title)}</h2><p>${k.escHtml(msg)}</p></div></body></html>`;

  app.get('/contrato/:token', (req, res) => {
    const v = k.publicView(req.params.token);
    if (v.state === 'invalido') return page(res, simple('Link inválido', 'Confira se o link foi copiado inteiro ou peça um novo à locadora.'), 404);
    if (v.state === 'expirado') return page(res, simple('Link vencido', `O link do contrato ${v.number} venceu. Peça um novo à locadora.`), 410);
    if (v.state === 'bloqueado') return page(res, simple('Link bloqueado', 'Houve tentativas com documento diferente do contrato. Fale com a locadora.'), 423);
    if (v.state === 'indisponivel') return page(res, simple('Contrato indisponível', `O contrato ${v.number} não está mais disponível para aceite. Fale com a locadora.`), 410);
    const row = { number: v.number, html: v.html, sha256: v.sha256, status: 'emitido' };
    const form = `<form id="acc" class="no-print" style="margin-top:28px;padding:16px;border:2px solid #111;border-radius:10px;font-family:system-ui,sans-serif">
  <h2 style="margin-top:0">Aceite do contrato</h2>
  <label style="display:block;margin-bottom:10px">Seu ${v.doc_kind}<br><input name="doc" inputmode="numeric" autocomplete="off" required style="font-size:17px;padding:8px;width:100%;max-width:260px;box-sizing:border-box"></label>
  <label style="display:flex;gap:8px;align-items:flex-start;margin-bottom:14px"><input type="checkbox" name="agree" required style="width:20px;height:20px"> <span>Li todo o contrato acima e <b>aceito</b> as condições.</span></label>
  <button style="font-size:17px;padding:10px 18px;border-radius:8px;border:0;background:#111;color:#fff;cursor:pointer">Aceitar contrato</button>
  <p id="msg" role="status" style="margin:12px 0 0"></p>
  <p style="font-size:12px;color:#555">Ao aceitar, registramos data, hora, endereço IP, navegador e o código do texto, como prova do aceite.</p>
</form>
<script>
document.getElementById('acc').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target, msg = document.getElementById('msg'), b = f.querySelector('button');
  b.disabled = true; msg.textContent = 'Enviando…';
  try {
    const r = await fetch(location.pathname.replace('/contrato/', '/api/public/contracts/') + '/accept', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ doc: f.doc.value, agree: f.agree.checked }) });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || 'Erro');
    location.reload();
  } catch (err) { msg.textContent = err.message; msg.style.color = '#a40000'; b.disabled = false; }
});
</script>`;
    if (v.state === 'aceito') {
      return page(res, k.contractPage({ ...row, status: 'aceito_publico' }, {
        banner: '<div class="ct-bar"><b>✅ Contrato aceito.</b> Obrigado! <button onclick="print()">Salvar/Imprimir</button></div>', signatures: false,
        extra: `<p class="ct-foot">Aceito em ${k.escHtml(k.fmtDateTime(v.accepted_at))} (horário de Cuiabá).</p>`,
      }));
    }
    return page(res, k.contractPage(row, { title: `Contrato ${v.number} — ${v.company}`, extra: form, signatures: false }));
  });

  app.post('/api/public/contracts/:token/accept', (req, res) => {
    try {
      const out = k.acceptByToken(req.params.token, { doc: req.body?.doc, agree: req.body?.agree === true, ip: clientIp(req), ua: req.headers['user-agent'] });
      if (out.chat_id) { try { note(out.chat_id, `📄 Contrato ${out.number} aceito pelo cliente pelo link (${k.fmtDateTime(out.accepted_at)}).`); } catch { /* conversa apagada */ } }
      res.json({ ok: true });
    } catch (err) { res.status(err.status || 400).json({ error: err.message, code: err.code || null }); }
  });
}
