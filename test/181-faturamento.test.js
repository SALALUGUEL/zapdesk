// Frente 181 — pendência P-180c: substituição de fatura FORA de rascunho (fatura avulsa) copia para a nova o que a
// original tinha de formas de pagamento, endereço do cliente, grupo/referência e dados fiscais (sem regra nova).
// Dados FICTÍCIOS.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-181-fat-'));
let db, fat, fc, F;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const CPF = '52998224725';

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  fat = await import('../src/faturamento.js');
  fc = await import('../src/faturamento-completo.js');
  F = await import('../src/faturamento-174.js');
  db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (1, 'U1', 'u181f1', 'x', 'admin', 1)").run();
});

test('181 (P-180c): substituir fatura avulsa copia formas de pagamento, endereço, grupo, referência e dados fiscais', () => {
  const x = fat.issueInvoice(1, admin, {
    customer_doc: CPF, customer_name: 'Cliente Teste', due_date: '2099-01-10', plate: 'ABC1D23',
    items: [{ description: 'Diárias', qty: 3, unit: '100,00' }, { description: 'Taxa de entrega', qty: 1, unit: '50,00' }],
    formas_pagamento: [{ method: 'cartao', card_brand: 'Visa', card_number: '4111111111111111', preauth_code: 'PA-77', installments: 2, amount: '200,00' }, { method: 'pix', amount: '150,00' }],
    customer_address: { cep: '78000000', logradouro: 'Rua Fictícia', numero: '10', cidade: 'Cuiabá', uf: 'MT' },
    contract_group: 'GRUPO-A', reference: 'REF-181',
    fiscal: { identify_nfse: 1, service_code: '3.01', iss_rate: '5', iss_withheld: 1, pis: '2,27', cofins: '10,50', taker_im: '12345', service_description: 'Locação de veículo sem motorista' },
  });
  const antes = fat.invoiceDetail(1, admin, x.id);
  assert.equal(antes.payment_forms.length, 2);
  assert.equal(antes.fiscal.pis_cents, 227);
  // dados fiscais alterados DEPOIS da emissão também passam para a nova
  fc.saveInvoiceFiscal(1, admin, x.id, { identify_nfse: 1, service_code: '3.01', iss_rate: '5', iss_withheld: 1, pis: '2,27', cofins: '10,50', irrf: '5,25', taker_im: '12345', service_description: 'Locação de veículo sem motorista' });

  const r = F.replaceInvoice(1, admin, x.id, { motivo: 'Vencimento combinado errado', due_date: '2099-02-15' });
  assert.equal(r.original.status, 'cancelada');
  const nova = r.nova;
  assert.equal(nova.total_cents, antes.total_cents);
  assert.deepEqual(nova.payment_forms, antes.payment_forms, 'as formas de pagamento da original passam para a nova');
  assert.equal(nova.payment_forms[0].card_last4, '1111');
  assert.equal(nova.payment_forms.reduce((s, f) => s + f.amount_cents, 0), nova.total_cents);
  assert.deepEqual(nova.ext.customer_address, antes.ext.customer_address);
  assert.equal(nova.ext.contract_group, 'GRUPO-A');
  assert.equal(nova.ext.reference, 'REF-181');
  assert.ok(nova.fiscal, 'a nova tem dados fiscais');
  for (const k of ['identify_nfse', 'service_code', 'iss_rate_bp', 'iss_withheld', 'pis_cents', 'cofins_cents', 'taker_im', 'service_description']) assert.equal(nova.fiscal[k], antes.fiscal[k], k);
  assert.equal(nova.fiscal.irrf_cents, 525, 'o que foi alterado depois da emissão também é copiado');
  assert.equal(nova.fiscal.nfse_status, 'nao_emitida', 'a situação da NFS-e não é copiada');
  // nada foi apagado da original
  assert.equal(db.prepare('SELECT COUNT(*) FROM invoice_payment_forms WHERE invoice_id = ?').pluck().get(x.id), 2);
  assert.ok(db.prepare('SELECT 1 FROM invoice_fiscal WHERE invoice_id = ?').get(x.id));
});

test('181 (P-180c): fatura avulsa sem formas nem fiscal continua sendo substituída sem inventar nada', () => {
  const x = fat.issueInvoice(1, admin, { customer_doc: CPF, customer_name: 'Cliente Teste', due_date: '2099-01-10', items: [{ description: 'Diária', qty: 1, unit: '100,00' }] });
  const r = F.replaceInvoice(1, admin, x.id, { motivo: 'Observação errada', notes: 'Nova observação' });
  assert.equal(r.nova.payment_forms.length, 0);
  assert.equal(r.nova.fiscal, null);
});

test('181 (P-180c): fatura de rascunho com fiscal alterado depois da emissão — a nova leva o fiscal atual da original', () => {
  const d = fc.createDraft(1, admin, { customer_doc: CPF, customer_name: 'Cliente Teste', items: [{ kind: 'cobranca', category: 'diversos', description: 'Serviço', unit_cents: 10000 }] });
  const inv = fc.emitDraft(1, admin, d.id, {});
  fc.saveInvoiceFiscal(1, admin, inv.id, { identify_nfse: 1, service_code: '3.01', iss_rate: '2,5' });
  const r = F.replaceInvoice(1, admin, inv.id, { motivo: 'Emitida na data errada' });
  assert.equal(r.nova.fiscal?.service_code, '3.01');
  assert.equal(r.nova.fiscal?.iss_rate_bp, 250);
});
