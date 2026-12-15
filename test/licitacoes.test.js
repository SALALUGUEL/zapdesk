// Licitações e contratos públicos: prazos, contrato a partir da licitação ganha, aditivo, reajuste,
// notas fiscais com pagamento atrasado, certidões vencendo e permissões.
// Rodar: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-licitacoes-'));

let s, perms;
const ACTOR = { type: 'user', user: { id: 1, role: 'admin' } };
const today = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
const day = (n) => new Date(Date.parse(`${today()}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const pdf = { originalname: 'cnd.pdf', buffer: Buffer.from('%PDF-1.4\n% teste de certidão\n%%EOF') };

before(async () => {
  await import('../src/db.js');
  await import('../src/lion/index.js');
  s = await import('../src/licitacoes/store.js');
  perms = await import('../src/core/permissions.js');
});

test('permissões: só quem recebe (ou administrador); o Lion nunca', () => {
  assert.equal(perms.can({ type: 'user', user: { role: 'agent', permissions: '[]' } }, 'licitacoes.ver'), false);
  assert.equal(perms.can({ type: 'user', user: { role: 'agent', permissions: '["licitacoes.ver"]' } }, 'licitacoes.ver'), true);
  assert.equal(perms.can(ACTOR, 'licitacoes.editar'), true);
  assert.equal(perms.can({ type: 'lion' }, 'licitacoes.ver'), false);
});

test('licitação: valida, avisa a sessão chegando e vira contrato quando ganha', () => {
  assert.throws(() => s.createBid(1, ACTOR, { number: '1/2027' }), /órgão/);
  assert.throws(() => s.createBid(1, ACTOR, { organ: 'X', link: 'javascript:alert(1)' }), /http/);
  const b = s.createBid(1, ACTOR, { organ: 'Prefeitura de Cuiabá', modality: 'Pregão eletrônico', number: '45/2027', object: 'Locação de 20 veículos', platform: 'BLL',
    session_at: `${day(2)}T09:00`, proposal_due: `${day(1)}T18:00`, estimated: '1.200.000,00', our: '980000', vehicles: 20, status: 'proposta' });
  assert.equal(b.estimated_cents, 120000000);
  assert.equal(b.our_cents, 98000000);
  assert.deepEqual(b.alerts.map((a) => a.kind), ['proposal_due', 'session_at']);
  assert.match(b.alerts[1].text, /Sessão em 2 dias .* às 09:00/);
  assert.equal(s.summary(1).sessoes_7_dias, 1);
  const c = s.createContract(1, ACTOR, { bid_id: b.id, number: 'CT 12/2027', start_date: day(-330), end_date: day(60), monthly: '81.666,67', payment_days: 30 });
  assert.equal(c.organ, 'Prefeitura de Cuiabá');
  assert.equal(c.vehicles, 20);
  assert.equal(c.total_cents, 98000000, 'herda o valor da proposta');
  assert.equal(c.base_date, day(-330), 'data-base = início');
  assert.equal(s.getBid(1, b.id).status, 'ganha');
  assert.equal(s.getBid(1, b.id).contract.id, c.id);
  assert.deepEqual(c.alerts.map((a) => a.kind).sort(), ['reajuste', 'vigencia']);
});

test('contrato: aditivo de prazo, reajuste e notas com pagamento atrasado', () => {
  const id = s.listContracts(1)[0].id;
  assert.throws(() => s.addEvent(1, ACTOR, id, { kind: 'aditivo_prazo' }), /nova data/);
  let c = s.addEvent(1, ACTOR, id, { kind: 'aditivo_prazo', date: today(), new_end_date: day(425), description: '1º termo aditivo' });
  assert.equal(c.end_date, day(425));
  assert.ok(!c.alerts.some((a) => a.kind === 'vigencia'));
  c = s.addEvent(1, ACTOR, id, { kind: 'reajuste', date: today(), value: '85.000,00' });
  assert.equal(c.monthly_cents, 8500000);
  assert.equal(c.base_date, today());
  assert.ok(!c.alerts.some((a) => a.kind === 'reajuste'), 'próximo reajuste daqui a 1 ano');
  assert.equal(c.events.length, 2);
  assert.throws(() => s.addInvoice(1, ACTOR, id, { period: '13-2027', amount: 10 }), /MM\/AAAA/);
  c = s.addInvoice(1, ACTOR, id, { period: '10/2026', number: 'NF 101', amount: '81.666,67', issued_at: day(-45) });
  c = s.addInvoice(1, ACTOR, id, { period: '11/2026', number: 'NF 115', amount: '81.666,67', issued_at: day(-10) });
  const late = c.invoices.find((i) => i.number === 'NF 101');
  assert.equal(late.late_days, 15);
  assert.equal(c.late_cents, 8166667);
  assert.equal(c.open_cents, 2 * 8166667);
  assert.ok(c.alerts.some((a) => a.kind === 'pagamento'));
  c = s.updateInvoice(1, ACTOR, late.id, { paid_now: true });
  assert.equal(c.invoices.find((i) => i.id === late.id).paid_at, today());
  assert.equal(c.late_cents, 0);
  assert.equal(s.summary(1).a_receber_cents, 8166667);
});

test('certidões: validade, arquivo criptografado e pendências', () => {
  assert.throws(() => s.saveCertificate(1, ACTOR, null, { kind: 'xyz' }), /tipo de certidão/);
  const a = s.saveCertificate(1, ACTOR, null, { kind: 'trabalhista', valid_until: day(10) }, pdf);
  assert.equal(a.has_file, true);
  assert.equal(a.alert.level, 'proximo');
  s.saveCertificate(1, ACTOR, null, { kind: 'fgts', valid_until: day(-1) });
  s.saveCertificate(1, ACTOR, null, { kind: 'federal', valid_until: day(120) });
  assert.deepEqual(s.certificateFile(1, a.id).buffer, pdf.buffer);
  assert.throws(() => s.certificateFile(2, a.id), /não tem arquivo/);
  assert.throws(() => s.saveCertificate(1, ACTOR, a.id, {}, { originalname: 'x.exe', buffer: Buffer.from('MZ binário qualquer') }), /PDF ou foto/);
  const p = s.pendencias(1).filter((x) => x.area === 'certidao');
  assert.deepEqual(p.map((x) => x.level), ['vencido', 'proximo']);
  assert.equal(s.summary(1).certidoes_vencendo, 2);
  // renovou: some da pendência
  s.saveCertificate(1, ACTOR, a.id, { valid_until: day(180) });
  assert.equal(s.pendencias(1).filter((x) => x.area === 'certidao').length, 1);
});
