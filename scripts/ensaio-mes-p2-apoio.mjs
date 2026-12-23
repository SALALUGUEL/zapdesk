// Frente 208 — ENSAIO GERAL, 2ª parte: apoio. Passos de uma locação (cada um por quem o faria), leitura de PDF em
// texto e pequenas contas. Dados 100% fictícios.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ts, diaDe, DIA, dec } from './ensaio-mes-apoio.mjs';

export const dMais = (dia, n) => diaDe(ts(dia, '12:00') + n * DIA);
export const br = (c) => dec(c).replace('.', ','); // "1234,56" para os campos de valor
export const soma = (l, f = (x) => x) => l.reduce((s, x) => s + (Number(f(x)) || 0), 0);
/** "R$ 1.234,56" como aparece impresso. */
export const impresso = (c) => (Number(c) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** As pessoas do ensaio. */
export const pessoas = (E) => ({ adm: E.de('admin'), ana: E.de('ana.atendente'), bruno: E.de('bruno.gerente'), carla: E.de('carla.frota'), beto: E.de('beto.balcao'), diego: E.de('diego.financeiro') });

/** Passos de uma locação do RAC, um por vez (para o roteiro intercalar pagamento online, caução etc.). */
export function passos(E, X) {
  const P = pessoas(E);
  let itensOk = null;
  const checklist = async () => (itensOk ||= Object.fromEntries(((await P.carla.get('/api/frota/vistoria/meta')).checklist || []).map((i) => [i.k, { s: 'ok' }])));
  const usoAberto = (ficha) => (ficha.uses || []).find((u) => !u.returned_at && u.kind !== 'reserva')?.id;
  return {
    checklist, usoAberto,
    /** Pedido pela atendente. L = { cli, cat, carro, retirada, hora, dias, km_package, protection, fees }. */
    async pedido(L, extra = {}) {
      L.cliente = X.cli[L.cli]; L.veic = X.carro[L.carro]; L.unit_id = L.veic.unit_id;
      L.inicio = ts(L.retirada, L.hora || '09:00'); L.fim = L.inicio + L.dias * DIA;
      L.corpo = { model_id: X.mod[L.cat].id, start_at: L.inicio, end_at: L.fim, km_package: L.km_package || '300', protection: L.protection || 'prata', fees: L.fees || [], customer_id: L.cliente.id };
      const r = await P.ana.post('/api/lion/reservations', { ...L.corpo, customer_name: L.cliente.name, customer_doc: L.cliente.doc, customer_phone: L.cliente.phone, pickup_mode: 'loja', pickup_unit_id: L.unit_id, return_mode: 'loja', return_unit_id: L.unit_id, ...extra });
      L.resv = r.id; L.code = r.code;
      return L;
    },
    async aprovar(L, quem = P.bruno) {
      await quem.post(`/api/lion/reservations/${L.resv}/decision`, { decision: 'aprovar', justification: 'Cadastro e CNH conferidos' });
      L.det = await P.ana.get(`/api/lion/reservations/${L.resv}`);
      L.total = L.det.approved_total_cents;
      return L;
    },
    async contrato(L, quem = P.bruno) {
      const pre = await quem.get(`/api/contracts/precheck/${L.resv}`);
      L.contrato = await quem.post('/api/contracts', { reservation_id: L.resv, override_reason: pre.pending?.length ? 'Documentos conferidos no balcão' : undefined });
      return L;
    },
    async saida(L, dia = L.retirada) {
      const s = await P.carla.post(`/api/frota/veiculos/${L.veic.id}/saida`, { kind: 'locacao', reservation_id: L.resv, km_out: L.veic.km, start_date: dia, end_date: diaDe(L.fim) });
      L.uso = usoAberto(s); L.kmSaida = L.veic.km;
      await P.carla.post(`/api/frota/veiculos/${L.veic.id}/vistorias`, { kind: 'saida', use_id: L.uso, km: L.veic.km, fuel: 8, items: await checklist(), customer_name: L.cliente.name });
      return L;
    },
    async devolucao(L, dia, { rodou = 200 * L.dias, fuel = 8, avarias = {} } = {}) {
      const kmIn = L.kmSaida + rodou;
      await P.carla.post(`/api/frota/usos/${L.uso}/devolucao`, { km_in: kmIn, returned_at: dia });
      L.vistoriaDev = (await P.carla.post(`/api/frota/veiculos/${L.veic.id}/vistorias`, { kind: 'devolucao', use_id: L.uso, km: kmIn, fuel, items: { ...(await checklist()), ...avarias }, customer_name: L.cliente.name })).id;
      L.veic.km = kmIn; L.kmRodado = rodou; L.devolvidoEm = dia;
      return L;
    },
    async fechamento(L, dia, { hora = L.hora || '09:00', amounts = {}, justification, quem = P.beto } = {}) {
      const entrada = { returned_at: ts(dia, hora), lavagem: '', extras: [] };
      L.previa = await quem.post(`/api/rent/reservas/${L.resv}/fechamento/simular`, entrada);
      L.fech = await quem.post(`/api/rent/reservas/${L.resv}/fechamento`, { ...entrada, amounts, justification });
      return L;
    },
    async faturar(L, dia, venc) {
      const r = await P.diego.post('/api/faturamento/lote', { origem: 'rac', ids: [L.resv], emitir: true, entity_id: X.ent, issue_date: dia, due_date: venc || dMais(dia, 5) });
      if (!r.emitted?.length) { L.faturaErros = r.errors; return null; }
      L.fatura = await P.diego.get(`/api/faturamento/faturas/${r.emitted[0].invoice_id}`);
      return L.fatura;
    },
    async cobrancaDaFatura(fid) { return ((await P.diego.get('/api/financeiro/lancamentos?status=&audience=cliente')).list || []).filter((x) => String(x.source_ref || '').startsWith(`fatura:${fid}`)); },
    async receber(fid, dia, { conta = X.conta, valor = null } = {}) {
      const [fe] = await this.cobrancaDaFatura(fid);
      return P.diego.post(`/api/caixa/baixar/${fe.id}`, { account_id: conta, paid: br(valor ?? (fe.amount_cents - (fe.received_cents || 0))), paid_at: dia });
    },
  };
}

/** Texto de um PDF (pdftotext -layout, se houver; senão os textos dos fluxos do PDF). Devolve '' se não conseguir. */
export function textoDoPdf(bytes) {
  if (!bytes?.length || bytes.subarray(0, 5).toString() !== '%PDF-') return '';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ensaio-pdf-'));
  try {
    const arq = path.join(dir, 'doc.pdf');
    fs.writeFileSync(arq, bytes);
    const r = spawnSync('pdftotext', ['-layout', '-enc', 'UTF-8', arq, '-'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    if (r.status === 0 && r.stdout) return r.stdout;
    return textoDosFluxos(bytes);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
/** Sem pdftotext: abre os fluxos (FlateDecode) e junta o que está entre parênteses nos operadores Tj/TJ. */
export function textoDosFluxos(bytes) {
  const zlib = process.getBuiltinModule('node:zlib');
  const out = []; let i = 0;
  for (;;) {
    const a = bytes.indexOf('stream', i); if (a < 0) break;
    let ini = a + 6; if (bytes[ini] === 13) ini++; if (bytes[ini] === 10) ini++;
    const b = bytes.indexOf('endstream', ini); if (b < 0) break;
    let raw = bytes.subarray(ini, b);
    try { raw = zlib.inflateSync(raw); } catch { /* fluxo sem compressão */ }
    const s = raw.toString('latin1');
    for (const m of s.matchAll(/\(((?:\\.|[^\\)])*)\)\s*Tj|\[((?:\\.|[^\]])*)\]\s*TJ/g)) {
      const t = m[1] != null ? m[1] : [...m[2].matchAll(/\(((?:\\.|[^\\)])*)\)/g)].map((x) => x[1]).join('');
      out.push(t.replace(/\\([()\\])/g, '$1'));
    }
    i = b + 9;
  }
  return out.join('\n');
}
/** Texto visível de uma página HTML de impressão (sem marcação). */
export const textoDoHtml = (h) => String(h || '').replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ');
/** O texto traz o valor impresso (1.234,56)? Tolera espaço fino/quebra entre "R$" e o número. */
export const temValor = (texto, cents) => String(texto).replace(/[\u00a0\u202f]/g, ' ').includes(impresso(cents));
