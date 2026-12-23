// Frente 211 (P-208j) — alerta de integridade "multa cobrada do cliente sem a conta a pagar ao órgão lançada".
// Só AVISA (conferência de leitura): não lança conta, não gera rascunho, não muda a multa. Sem rede. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-211a-'));
let db, integ, painel;
const U = (id, role, permissions = '[]', cid = 1) => ({ type: 'user', user: { id, name: `U${id}`, role, company_id: cid, permissions } });
const admin = U(1, 'admin');
const KEY = 'multa_repassada_sem_conta_pagar';
const t = Math.floor(Date.now() / 1000);
let n = 0;
function multa(cid, charge, { rascunho = null, pagaPeloCliente = false } = {}) {
  n += 1;
  const id = Number(db.prepare(`INSERT INTO fleet_fines (company_id, plate, ait, organ, infraction_date, amount_cents, charge, created_at, updated_at)
    VALUES (?, ?, ?, 'DETRAN-MT', '2026-12-05', 13016, ?, ?, ?)`).run(cid, `TST1A${String(10 + n)}`, `AIT-211-${n}`, charge, t, t).lastInsertRowid);
  if (pagaPeloCliente) db.prepare('INSERT INTO fine_billing (fine_id, company_id, paid_by_customer, updated_at) VALUES (?, ?, 1, ?)').run(id, cid, t);
  if (rascunho) db.prepare('INSERT INTO fine_payable_drafts (company_id, fine_id, organ_name, amount_cents, status, created_at) VALUES (?, ?, ?, 13016, ?, ?)').run(cid, id, 'DETRAN-MT', rascunho, t);
  return id;
}
const item = (cid = 1, actor = admin) => integ.verificarIntegridade(cid, actor).itens.find((i) => i.key === KEY);

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  integ = await import('../src/core/integridade.js');
  painel = await import('../src/painel-exec.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, created_at) VALUES (2, 'Outra Locadora', ?)").run(t);
  db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (1, 'U1', 'u1', 'x', 'admin', 1)").run();
});
after(() => { try { db.close(); } catch { /* já fechado */ } fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); });

test('P-208j: sem multa cobrada, a conferência não aponta nada', () => {
  const i = item();
  assert.ok(i, 'a verificação existe na conferência');
  assert.equal(i.total, 0);
  assert.equal(i.erro, undefined, 'a consulta roda sem erro');
});

test('P-208j: aponta a multa cobrada do cliente sem conta a pagar confirmada — e só ela', () => {
  const semNada = multa(1, 'cobrada');
  const rascunhoParado = multa(1, 'cobrada', { rascunho: 'rascunho' }); // o caso do ensaio 208: rascunho parado por falta do CNPJ
  const descartado = multa(1, 'cobrada', { rascunho: 'descartada' });
  const jaRecebida = multa(1, 'recebida');
  const confirmada = multa(1, 'cobrada', { rascunho: 'confirmada' });
  const clientePagou = multa(1, 'cobrada', { pagaPeloCliente: true });
  const aindaACobrar = multa(1, 'cobrar');
  const naoCobrar = multa(1, 'nao_cobrar');
  const aDefinir = multa(1, 'a_definir');
  const i = item();
  assert.deepEqual([...i.exemplos].sort((a, b) => a - b), [semNada, rascunhoParado, descartado, jaRecebida]);
  assert.equal(i.total, 4);
  for (const fora of [confirmada, clientePagou, aindaACobrar, naoCobrar, aDefinir]) assert.ok(!i.exemplos.includes(fora), `multa ${fora} fica de fora`);
  // orientação em linguagem simples: diz onde resolver e o que informar, sem nome técnico
  assert.match(i.label, /Multa cobrada do cliente sem a conta a pagar ao órgão/);
  assert.match(i.onde, /Faturamento › Rascunhos e medições/);
  assert.match(i.onde, /CNPJ do órgão/);
  assert.doesNotMatch(`${i.label} ${i.onde}`, /fine_|payable|fleet_|charge|draft/i);
  assert.equal(integ.verificarIntegridade(1, admin).ok, false);
});

test('P-208j: é só alerta — conferir não lança conta, não cria rascunho e não muda a multa', () => {
  const foto = () => JSON.stringify([
    db.prepare('SELECT COUNT(*) FROM fin_entries').pluck().get(),
    db.prepare('SELECT id, status, fin_entry_id FROM fine_payable_drafts ORDER BY id').all(),
    db.prepare('SELECT id, charge, charged_cents, paid_at, updated_at FROM fleet_fines ORDER BY id').all(),
  ]);
  const antes = foto();
  item(); item();
  assert.equal(foto(), antes);
});

test('P-208j: some da conferência quando a conta a pagar é confirmada; outra empresa não vê nem é vista', () => {
  const outra = multa(2, 'cobrada');
  assert.ok(!item(1).exemplos.includes(outra), 'multa da outra empresa não aparece na empresa 1');
  assert.deepEqual(item(2, U(9, 'admin', '[]', 2)).exemplos, [outra]);
  const antes = item(1).total;
  const alvo = item(1).exemplos[0];
  db.prepare("UPDATE fine_payable_drafts SET status = 'descartada' WHERE fine_id = ? AND status = 'rascunho'").run(alvo);
  db.prepare("INSERT INTO fine_payable_drafts (company_id, fine_id, amount_cents, status, created_at) VALUES (1, ?, 13016, 'confirmada', ?)").run(alvo, t);
  assert.equal(item(1).total, antes - 1);
});

test('P-208j: quem não vê a Segurança não roda a conferência; rótulo legível e destino na tela', () => {
  assert.throws(() => integ.verificarIntegridade(1, U(2, 'agent')), (e) => e.name === 'PermissionError' || e.status === 403);
  const ids = item(1).exemplos;
  const r = painel.rotulosIntegridade(1, admin, [{ key: KEY, ids }]).itens[KEY];
  assert.equal(r.btn, '#btnFat');
  assert.match(r.aba, /ftDraft/);
  assert.match(r.rotulos[String(ids[0])], /^Multa AIT AIT-211-\d+ · placa TST1A\d+ · DETRAN-MT$/);
  // rótulo só da empresa ativa
  const deFora = db.prepare('SELECT id FROM fleet_fines WHERE company_id = 2').pluck().get();
  assert.deepEqual(painel.rotulosIntegridade(1, admin, [{ key: KEY, ids: [deFora] }]).itens[KEY].rotulos, {});
});
