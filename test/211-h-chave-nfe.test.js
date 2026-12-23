// Frente 211 (P-170-07) — dígito verificador da chave de acesso da NF-e conferido com a fonte oficial: Manual de
// Orientação do Contribuinte (MOC 7.0), "Visão Geral", item 2.2.6.2, no Portal da NF-e (consultado em 23/12/2026).
// O exemplo abaixo é o do próprio manual. Sem rede; banco em pasta temporária. Rodar: npm test
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-211h-'));
process.env.DATA_DIR = dir;
const { nfeKeyDv, parseNfeKey } = await import('../src/frota/p170-base.js');
after(() => fs.rmSync(dir, { recursive: true, force: true }));

// exemplo do manual: 43 primeiros caracteres da chave; a soma das ponderações dá 644, 644 / 11 = 58 e sobra 6, DV = 11 − 6 = 5
const EXEMPLO_43 = '5206043300991100250655012000000780026730161';

test('P-170-07: o exemplo do manual oficial — pesos 2 a 9 da direita para a esquerda, soma 644, resto 6, DV 5', () => {
  assert.equal(EXEMPLO_43.length, 43);
  let soma = 0; let peso = 2;
  for (let i = EXEMPLO_43.length - 1; i >= 0; i -= 1) { soma += Number(EXEMPLO_43[i]) * peso; peso = peso === 9 ? 2 : peso + 1; }
  assert.equal(soma, 644, 'somatória das ponderações do manual');
  assert.equal(soma % 11, 6);
  assert.equal(nfeKeyDv(EXEMPLO_43), 5);
  const k = parseNfeKey(`${EXEMPLO_43}5`);
  assert.equal(k.chave, `${EXEMPLO_43}5`);
  assert.deepEqual([k.uf, k.aamm, k.emitente, k.modelo, k.serie, k.numero], ['52', '0604', '33009911002506', '55', '12', '780']);
});

test('P-170-07: "quando o resto da divisão for 0 ou 1, o DV é 0"; dígito trocado é recusado', () => {
  // acha, a partir do exemplo, chaves cujo resto é 0 e 1 (troca só os últimos algarismos do código numérico)
  const comResto = (alvo) => {
    for (let n = 0; n < 1000; n += 1) {
      const c = EXEMPLO_43.slice(0, 40) + String(n).padStart(3, '0');
      let soma = 0; let peso = 2;
      for (let i = c.length - 1; i >= 0; i -= 1) { soma += Number(c[i]) * peso; peso = peso === 9 ? 2 : peso + 1; }
      if (soma % 11 === alvo) return c;
    }
    return null;
  };
  for (const resto of [0, 1]) { const c = comResto(resto); assert.ok(c, `chave com resto ${resto}`); assert.equal(nfeKeyDv(c), 0, `resto ${resto} → DV 0`); assert.ok(parseNfeKey(`${c}0`)); }
  for (const dv of [0, 1, 2, 3, 4, 6, 7, 8, 9]) assert.throws(() => parseNfeKey(`${EXEMPLO_43}${dv}`), /dígito verificador não confere/, `DV ${dv} recusado`);
  assert.throws(() => parseNfeKey('123'), /44 dígitos/);
  assert.equal(parseNfeKey(''), null);
});
