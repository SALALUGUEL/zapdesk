// 189 — instabilidade da suíte: o relógio fixo dos testes (test/apoio-relogio.js) tem de fixar o "hoje" deste processo e
// dos processos filhos, continuar andando e não mexer em mais nada do Date. Sem rede. Rodar: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fixarRelogio, soltarRelogio, afastarDaViradaDoDia } from './apoio-relogio.js';

const RealDate = globalThis.__zapdeskDateReal || Date; // 211: o Date de verdade (este arquivo também roda numa data simulada)
const realAntes = (globalThis.__zapdeskDateReal || Date).now(); // 211: o relógio de verdade, mesmo quando a suíte roda numa data simulada
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));

test('fixarRelogio: "hoje" passa a ser o instante pedido, o relógio continua andando e o resto do Date não muda', async () => {
  assert.throws(() => fixarRelogio('2031-03-31'), /instante com fuso/);
  assert.throws(() => fixarRelogio('ontem'), /instante com fuso/);
  const alvo = fixarRelogio('2031-03-31T23:10:00-04:00');
  assert.equal(alvo, RealDate.UTC(2031, 3, 1, 3, 10));
  const t0 = Date.now();
  assert.ok(t0 >= alvo && t0 < alvo + 5000, 'começa no instante pedido');
  assert.equal(new Date().toISOString().slice(0, 13), '2031-04-01T03');
  assert.equal(new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10), '2031-03-31', 'dia em Cuiabá');
  assert.match(Date(), /2031/); // chamada sem new: texto da data de agora
  await pausa(30);
  const t1 = Date.now();
  assert.ok(t1 - t0 >= 25 && t1 - t0 < 5000, `o relógio anda (${t1 - t0} ms)`);
  // nada mais muda
  const d = new Date();
  assert.ok(d instanceof Date && d instanceof RealDate);
  assert.equal(Object.prototype.toString.call(d), '[object Date]');
  assert.equal(new Date(0).getTime(), 0);
  assert.equal(new Date('2026-06-10T16:00:00Z').toISOString(), '2026-06-10T16:00:00.000Z');
  assert.equal(new Date(2026, 0, 15, 12).getFullYear(), 2026);
  assert.equal(Date.UTC(2026, 0, 1), RealDate.UTC(2026, 0, 1));
  assert.equal(Date.parse('2026-01-01T00:00:00Z'), RealDate.parse('2026-01-01T00:00:00Z'));
  class Vencimento extends Date { dia() { return this.toISOString().slice(0, 10); } }
  assert.equal(new Vencimento('2027-02-28T12:00:00Z').dia(), '2027-02-28');
  assert.equal(new Vencimento().dia().slice(0, 4), '2031');
  assert.equal(JSON.stringify({ d: new Date(0) }), '{"d":"1970-01-01T00:00:00.000Z"}');
});

test('processo filho recebe o mesmo relógio (é assim que o servidor de verdade dos testes fica na mesma data)', () => {
  const r = spawnSync(process.execPath, ['-e', 'console.log(new Date().toISOString().slice(0, 10), new Date(Date.now()).getUTCFullYear(), new Date(86400000).toISOString().slice(0, 10))'], { encoding: 'utf8', env: { ...process.env } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), '2031-04-01 2031 1970-01-02');
});

test('soltarRelogio: volta ao relógio do sistema e os próximos filhos também', () => {
  soltarRelogio();
  assert.equal(Date, RealDate);
  const agora = Date.now();
  assert.ok(agora >= realAntes && agora - realAntes < 600000);
  const r = spawnSync(process.execPath, ['-e', 'console.log(Date.now())'], { encoding: 'utf8', env: { ...process.env } });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(Math.abs(Number(r.stdout) - Date.now()) < 600000, 'filho sem deslocamento');
});

test('afastarDaViradaDoDia: só mexe na última meia hora do dia de Cuiabá; atrasa 30 min, fica no mesmo dia e vale para os filhos', () => {
  const diaCuiaba = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 16);
  // 12:00 em Cuiabá: nada a fazer (com um relógio fixado, também não mexe)
  fixarRelogio('2027-01-31T12:00:00-04:00');
  assert.equal(afastarDaViradaDoDia(), 0, 'relógio já fixado: não mexe');
  soltarRelogio();
  // simula o relógio do SISTEMA perto da meia-noite: troca a fonte de tempo que o apoio usa
  const real = globalThis.__zapdeskDateReal;
  const originalNow = real.now;
  const em = (iso) => { const off = RealDate.parse(iso) - originalNow(); real.now = () => originalNow() + off; };
  try {
    em('2027-01-31T23:20:00-04:00');
    assert.equal(afastarDaViradaDoDia(), 0, '40 minutos antes da virada: não mexe');
    assert.equal(Date, RealDate);
    em('2027-01-31T00:00:05-04:00');
    assert.equal(afastarDaViradaDoDia(), 0, 'logo depois da virada: não mexe');
    em('2027-01-31T23:59:50-04:00');
    assert.equal(afastarDaViradaDoDia(), -30 * 60 * 1000);
    assert.equal(diaCuiaba(), '2027-01-31T23:29', 'mesmo dia, 30 minutos antes');
    const r = spawnSync(process.execPath, ['-e', 'console.log(process.env.ZAPDESK_TESTE_RELOGIO_MS)'], { encoding: 'utf8', env: { ...process.env } });
    assert.equal(r.stdout.trim(), '-1800000', 'o filho recebe o mesmo atraso');
  } finally { real.now = originalNow; soltarRelogio(); }
  assert.equal(Date, RealDate);
});
