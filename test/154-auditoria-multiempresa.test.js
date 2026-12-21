// Frente 154 (auditoria final): varredura multiempresa em TODAS as rotas GET do servidor real.
// O apoio test/154-varredura-rotas.mjs enumera as rotas registradas no Express, semeia uma linha-marcador em toda
// tabela (com company_id → empresa 1; sem company_id → tabela antiga da empresa principal) e chama cada rota como
// administrador da empresa 1, de outra empresa do grupo e da empresa de um licenciado. Nenhum dado da empresa 1 pode
// aparecer para as outras; a empresa do licenciado também não vê as tabelas antigas da principal (setores, conversas…).
// Rodar: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const portaLivre = () => new Promise((r) => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); });

test('varredura multiempresa: nenhuma rota GET devolve dados da empresa 1 para outra empresa', { timeout: 600000 }, async () => {
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-154-out-')), 'varredura.json');
  const r = spawnSync(process.execPath, ['test/154-varredura-rotas.mjs', out, String(await portaLivre())], { encoding: 'utf8', timeout: 580000 });
  assert.ok(fs.existsSync(out), `a varredura não terminou: ${r.stderr?.slice(-2000)}`);
  const v = JSON.parse(fs.readFileSync(out, 'utf8'));
  // a enumeração funcionou e a semeadura alcançou as telas (senão o teste passaria sem provar nada)
  assert.ok(v.total_rotas > 500, `poucas rotas enumeradas: ${v.total_rotas}`);
  assert.ok(v.semeadas.empresa > 200, `poucas tabelas semeadas: ${JSON.stringify(v.semeadas)}`);
  const vistasPorA = v.res.filter((x) => x.A.m1).length;
  assert.ok(vistasPorA > 200, `a empresa 1 devia ver o marcador em muitas rotas (viu em ${vistasPorA})`);
  const doGrupo = v.res.filter((x) => x.B.m1).map((x) => `${x.url} (${x.B.s})`);
  assert.deepEqual(doGrupo, [], 'empresa do grupo viu dados da empresa 1');
  const doLicenciado = v.res.filter((x) => x.C.m1 || x.C.g1).map((x) => `${x.url} (${x.C.s})`);
  assert.deepEqual(doLicenciado, [], 'empresa do licenciado viu dados da empresa 1 ou da principal');
  const erros = v.res.filter((x) => typeof x.B.s !== 'number' || x.B.s >= 500 || typeof x.C.s !== 'number' || x.C.s >= 500).map((x) => `${x.url} B=${x.B.s} C=${x.C.s}`);
  assert.deepEqual(erros, [], 'rotas com erro interno para as outras empresas');
});
