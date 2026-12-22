// Frente 192 — homologação pela tela (Playwright, banco vazio, dados fictícios): defeitos de tela achados ao executar
// os fluxos do Manual de ponta a ponta. Cada teste falha sem a correção correspondente. Nenhuma regra comercial ou
// financeira mudou: são campos em branco, janelas que não abriam e listas que escondiam o que a regra já aceitava.
// (A troca de carro do mesmo pedido está em test/checkout-reserva.test.js.)
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-192-'));
process.env.DATA_DIR = DIR;
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const pub = (f) => fs.readFileSync(path.join(ROOT, 'public', f), 'utf8');

let db, S;
const admin = { type: 'user', user: { id: 1, name: 'Admin', role: 'admin', company_id: 1, permissions: '[]' } };

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  S = await import('../src/fleet-master/store.js');
});
after(() => { try { fs.rmSync(DIR, { recursive: true, force: true }); } catch { /* segue */ } });

test('Fleet: item do master com "Valor por km", franquia e hora extra em branco salva com zero (antes: erro do banco na tela)', () => {
  const t = Math.floor(Date.now() / 1000);
  const entity = db.prepare('SELECT id FROM legal_entities WHERE company_id = 1 ORDER BY is_default DESC LIMIT 1').pluck().get()
    || Number(db.prepare("INSERT INTO legal_entities (company_id, razao, fantasia, cnpj, is_default, active, created_at, updated_at) VALUES (1, 'Locadora Exemplo Ltda', 'Exemplo', '11222333000181', 1, 1, ?, ?)").run(t, t).lastInsertRowid);
  const m = S.createMaster(1, admin, { entity_id: entity, kind: 'fleet', description: 'Frota Exemplo', customer_doc: '11444777000161', customer_name: 'Agro Exemplo Ltda', renewal_type: 'mes_cheio', start_date: '2026-12-01' });
  // é assim que a tela manda os campos que a pessoa não preencheu: texto vazio
  const body = { model_name: 'Fiat Mobi', qty: 1, period_cents: 240000, pickup_location: 'Matriz', total_period: 12, km_cents: '', franchise_km: '', extra_hour_cents: '', entry_cents: '', net_period_cents: '' };
  const d = S.addChild(1, admin, 'itens', m.id, body);
  const it = d.itens[0];
  assert.equal(it.km_cents, 0);
  assert.equal(it.franchise_km, 0);
  assert.equal(it.extra_hour_cents, 0);
  assert.equal(it.period_cents, 240000);
  // apagar o valor ao alterar também não estoura
  const d2 = S.updateChild(1, admin, 'itens', it.id, { km_cents: '', franchise_km: '' });
  assert.equal(d2.itens[0].km_cents, 0);
  // o obrigatório continua obrigatório
  assert.throws(() => S.addChild(1, admin, 'itens', m.id, { ...body, period_cents: '' }), { code: 'OBRIGATORIO' });
});

test('Locações › Fechamento (tela): só o valor diferente do sugerido vira alteração, e a conta que não abre pede a devolução real', () => {
  const js = pub('rent.js');
  // a taxa administrativa (calculada sobre as outras linhas) ficava presa no valor antigo quando outro campo mudava
  assert.match(js, /const sugerido = Object\.fromEntries\(p\.lines\.map\(\(l\) => \[l\.key, l\.suggested_cents\]\)\)/);
  assert.match(js, /inp\.value\.trim\(\) !== '' && v !== sugerido\[inp\.dataset\.rfAmt\]/);
  assert.doesNotMatch(js, /if \(inp\.value\.trim\(\) !== ''\) input\.amounts\[inp\.dataset\.rfAmt\] = v;/);
  // carro devolvido no dia da retirada: a tela parava no erro, sem campo para informar a devolução
  const erro = js.slice(js.indexOf('fechamento/simular`, { method: \'POST\', body: input }); } catch (err) {'));
  assert.ok(erro.length > 100, 'trecho do erro da simulação');
  assert.match(erro.slice(0, 1200), /data-rf-ret/);
  assert.match(erro.slice(0, 1200), /data-rf-recalc/);
});

test('Clientes › Contrato de balcão (tela): depois de emitir, abre o Comercial no pedido (antes a ficha fechava e nada abria)', () => {
  const js = pub('cadastros-169.js');
  const i = js.indexOf("dsToast(`Contrato ${r.contract.number} emitido");
  assert.ok(i > 0);
  const trecho = js.slice(i, i + 600);
  assert.match(trecho, /await openCom\(\{ pane: 'comList' \}\);\s*openComDetail\(r\.reservation_id\)/);
});

test('Frota › saída (tela): o campo do pedido mostra o grupo "Troca de carro ou substituto" e a rota devolve a lista', async () => {
  const js = pub('contratos-extra.js');
  assert.match(js, /<optgroup label="Troca de carro ou substituto \(pedido que já teve saída\)">/);
  assert.match(js, /\(r\.trocas \|\| \[\]\)\.find\(\(x\) => x\.id === Number\(sel\.value\)\)/);
  const rotas = fs.readFileSync(path.join(ROOT, 'src', 'frota', 'routes.js'), 'utf8');
  assert.match(rotas, /trocas: ck\.swapCandidates\(cid\(req\), \{ vehicleId: vid \}\)/);
});

test('Cadastros LOCAVIA › Mapa de cotação (tela): a linha do mapa na lista acompanha a situação e os fornecedores do mapa aberto', () => {
  const js = pub('locavia-187.js');
  const i = js.indexOf("const m = await api(`${API}/mapas/${id}`)");
  assert.ok(i > 0);
  const trecho = js.slice(i, i + 900);
  assert.match(trecho, /const linha = cm\.querySelector\(`\[data-mapa="\$\{m\.id\}"\]`\)\?\.closest\('tr'\)/);
  assert.match(trecho, /linha\.cells\[2\]\.textContent = m\.status_label/);
  assert.match(trecho, /linha\.cells\[5\]\.textContent = m\.suppliers\.length/);
});
