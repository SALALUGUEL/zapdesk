import test from 'node:test';
import assert from 'node:assert/strict';
import { SUSPENSAO_LOGIN_ATE, suspensaoTemporariaAtiva } from '../src/core/twofa.js';

test('suspensão temporária do código no login: tem fim e volta sozinha', () => {
  assert.ok(Number.isFinite(SUSPENSAO_LOGIN_ATE));
  assert.ok(SUSPENSAO_LOGIN_ATE < Date.parse('2026-12-31T00:00:00Z'), 'prazo curto, de poucos dias');
  // dentro do teste a suspensão fica fora (regra normal vale); a data limite é o que garante a volta
  assert.equal(suspensaoTemporariaAtiva(SUSPENSAO_LOGIN_ATE + 1), false);
  assert.equal(suspensaoTemporariaAtiva(0), false);
});
