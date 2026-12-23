// Frente 205 — nome e dados da empresa.
//  1. P-204b: o nome técnico do cadastro de empresas do sistema ("Empresa principal", que nasce com o banco) não aparece
//     na tela nem em documento: Frota (cabeçalho do CSV e da ficha impressa), RH (aviso de férias coletivas), painel
//     principal, Lion e seletor de empresa ativa usam o nome fantasia do CNPJ; empresa com nome próprio continua com ele.
//  2. P-198c: ZAPDESK_DEMO=1 faz o banco NOVO nascer com a empresa fictícia "Locadora Exemplo"; sem a variável o banco
//     novo nasce como sempre nasceu; banco que já existe não muda com a variável.
// Dados FICTÍCIOS. Lê só src/, public/ e test/. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const RAIZ = fileURLToPath(new URL('..', import.meta.url));
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-205-empresa-'));
delete process.env.ZAPDESK_DEMO; // este processo é o banco "sem a variável"
const ler = (rel) => fs.readFileSync(path.join(RAIZ, rel), 'utf8');
const temporarias = [process.env.DATA_DIR];

let db, EMP;
before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  await import('../src/empresas.js');
  runMigrations();
  EMP = await import('../src/core/email-empresa-203.js');
});
after(() => { for (const d of temporarias) fs.rmSync(d, { recursive: true, force: true }); });

// ============================================================================ 1. P-204b
test('205 P-204b: nome de tela da empresa — nunca o nome técnico; empresa com nome próprio continua com ele', async () => {
  assert.equal(db.prepare('SELECT name FROM companies WHERE id = 1').pluck().get(), EMP.NOME_TECNICO, 'o banco novo nasce com o nome técnico');
  db.prepare("UPDATE legal_entities SET fantasia = 'Locadora Ficticia' WHERE company_id = 1 AND is_default = 1").run();
  assert.equal(EMP.nomeDeTela(1), 'Locadora Ficticia', 'nome técnico → nome fantasia do CNPJ padrão');
  assert.equal(EMP.nomeDeTela(1, 'Empresa principal'), 'Locadora Ficticia');
  assert.equal(EMP.nomeDeTela(1, ''), 'Locadora Ficticia', 'sem nome → nome fantasia');
  assert.equal(EMP.nomeDeTela(1, 'SAL Matriz'), 'SAL Matriz', 'nome próprio dado pela empresa continua valendo');
  // outra empresa do sistema (licenciado): o nome dela, como sempre
  const t = Math.floor(Date.now() / 1000);
  const outra = Number(db.prepare("INSERT INTO companies (name, slug, created_at) VALUES ('Licenciado Ficticio', 'lic-205', ?)").run(t).lastInsertRowid);
  assert.equal(EMP.nomeDeTela(outra), 'Licenciado Ficticio');

  // seletor de empresa ativa: a empresa de origem aparece com o nome de tela
  const ativa = await import('../src/core/empresa-ativa.js');
  db.prepare("INSERT INTO users (id, name, username, password_hash, role, company_id) VALUES (9205, 'Pessoa Ficticia', 'u205', 'x', 'admin', 1)").run();
  const lista = ativa.empresasDo({ id: 9205, company_id: 1 });
  assert.equal(lista[0].name, 'Locadora Ficticia');
  assert.doesNotMatch(JSON.stringify(lista), /Empresa principal/);
});

test('205 P-204b: Frota, RH, painel principal e Lion não leem mais o nome técnico para mostrar à pessoa', () => {
  for (const f of ['src/frota/routes.js', 'src/rh-gestao.js']) {
    const s = ler(f);
    assert.doesNotMatch(s, /SELECT name FROM companies/, `${f}: sem o nome do cadastro técnico`);
    assert.match(s, /nomeDaEmpresa\(/, `${f}: usa o nome fantasia do CNPJ`);
  }
  for (const f of ['src/painel-exec.js', 'src/lion/assistente.js', 'src/core/empresa-ativa.js']) assert.match(ler(f), /nomeDeTela\(/, `${f}: nome de tela`);
  assert.doesNotMatch(ler('src/lion/assistente.js'), /SELECT name FROM companies/);
});

// ============================================================================ 2. P-198c
const SONDA = `
  const { db } = await import('./src/db.js');
  const { runMigrations } = await import('./src/core/migrate.js');
  await import('./src/lion/index.js'); await import('./src/empresas.js');
  runMigrations();
  const cfg = Object.fromEntries(db.prepare("SELECT key, value FROM company_settings WHERE company_id = 1 AND key LIKE 'contract_%'").all().map((r) => [r.key, r.value]));
  const ent = db.prepare('SELECT razao, cnpj, endereco, telefone, email FROM legal_entities WHERE company_id = 1 ORDER BY is_default DESC, id').all();
  process.stdout.write('@@' + JSON.stringify({ cfg, ent }) + '@@');
`;
function nascer(dataDir, demo) {
  const env = { ...process.env, DATA_DIR: dataDir };
  delete env.ZAPDESK_DEMO;
  if (demo != null) env.ZAPDESK_DEMO = demo;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', SONDA], { cwd: RAIZ, env, encoding: 'utf8', timeout: 120000 });
  const m = /@@(.*)@@/s.exec(r.stdout || '');
  assert.ok(m, `o banco subiu (${(r.stderr || '').slice(-400)})`);
  return JSON.parse(m[1]);
}
const pastaNova = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-205-demo-')); temporarias.push(d); return d; };

test('205 P-198c: sem ZAPDESK_DEMO o banco novo nasce como sempre (nada muda); com ZAPDESK_DEMO=1 nasce com a empresa fictícia', () => {
  // sem a variável: o mesmo cadastro inicial de antes (o deste processo e o de um banco novo à parte)
  const aqui = Object.fromEntries(db.prepare("SELECT key, value FROM company_settings WHERE company_id = 1 AND key LIKE 'contract_%'").all().map((r) => [r.key, r.value]));
  const d1 = pastaNova();
  const padrao = nascer(d1, null);
  assert.deepEqual(padrao.cfg, aqui, 'banco novo sem a variável = banco de sempre');
  assert.equal(padrao.cfg.contract_razao, 'SAL ALUGUEL DE CARROS LTDA');
  assert.equal(padrao.ent.length, 1); assert.equal(padrao.ent[0].razao, 'SAL ALUGUEL DE CARROS LTDA'); assert.equal(padrao.ent[0].cnpj, padrao.cfg.contract_cnpj);
  // valores que não são "1" não ligam a demonstração
  for (const v of ['', '0', 'true']) assert.deepEqual(nascer(pastaNova(), v).cfg, padrao.cfg, `ZAPDESK_DEMO="${v}" não muda nada`);

  // com a variável: empresa fictícia, sem nenhum dado da empresa real
  const demo = nascer(pastaNova(), '1');
  assert.equal(demo.cfg.contract_razao, 'LOCADORA EXEMPLO LTDA');
  assert.equal(demo.cfg.contract_cnpj, '11222333000181');
  assert.match(demo.cfg.contract_email, /\.example$/); assert.match(demo.cfg.contract_site, /\.example$/);
  assert.equal(demo.ent.length, 1); assert.equal(demo.ent[0].razao, 'LOCADORA EXEMPLO LTDA'); assert.equal(demo.ent[0].cnpj, '11222333000181');
  const tudo = JSON.stringify(demo);
  for (const real of Object.values(padrao.cfg).filter((v) => v !== demo.cfg.contract_foro)) assert.ok(!tudo.includes(real), `nada do cadastro real no banco de demonstração: ${real.slice(0, 12)}…`);
  assert.deepEqual(Object.keys(demo.cfg).sort(), Object.keys(padrao.cfg).sort(), 'as mesmas chaves do cadastro inicial');

  // banco que já existe não muda quando a variável aparece depois (a produção nunca é tocada)
  assert.deepEqual(nascer(d1, '1'), padrao, 'banco existente + ZAPDESK_DEMO=1 = igual');
});

test('205 P-198c: a variável está documentada e os scripts de captura e de QA sobem o servidor com ela', (t) => {
  assert.match(ler('src/contracts/store.js'), /process\.env\.ZAPDESK_DEMO === '1'/);
  const amb = path.join(RAIZ, 'scripts', 'ambiente-local.mjs');
  if (!fs.existsSync(amb)) return t.skip('scripts/ não existe nesta cópia (imagem do servidor)');
  assert.match(fs.readFileSync(amb, 'utf8'), /ZAPDESK_DEMO: '1'/);
  for (const f of ['scripts/manual-capturas.mjs', 'scripts/qa-telas/rodar.mjs']) assert.match(ler(f), /subirServidor\(dataDir, \{[^}]*demo: true/, `${f} sobe o banco de demonstração`);
  const doc = path.join(RAIZ, 'docs', 'QA-TELAS.md');
  if (fs.existsSync(doc)) assert.match(fs.readFileSync(doc, 'utf8'), /ZAPDESK_DEMO=1/);
});
