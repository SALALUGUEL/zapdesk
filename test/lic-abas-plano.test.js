// Licenciamento (128): abas internas fora do plano no painel. Confere que o mapa ABAS_PLANO de public/menu-modulos.js
// bate com o portão do servidor (ROTAS_MODULO / moduloDaRota em src/licenciamento-regras.js): cada aba escondida usa uma
// rota de módulo DIFERENTE do módulo do cartão onde ela fica, cada módulo existe na lista do plano e cada aba existe
// na tela (index.html ou no script que a acrescenta). A tela é conferida com o navegador fora do npm test.
// Rodar: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-lic-abas-'));
const R = await import('../src/licenciamento-regras.js');
const L = await import('../src/licenciamento.js');

const menu = fs.readFileSync('public/menu-modulos.js', 'utf8');
const pub = fs.readdirSync('public').filter((f) => f.endsWith('.js') || f.endsWith('.html')).map((f) => fs.readFileSync(path.join('public', f), 'utf8')).join('\n');
const bloco = menu.match(/const ABAS_PLANO = \[([\s\S]*?)\n {2}\];/);
const ABAS = bloco ? [...bloco[1].matchAll(/\['([^']+)', '([^']+)', '([^']+)', '([^']+)', '([^']+)'\]/g)].map((m) => m.slice(1)) : [];
const PLANO_BTN = JSON.parse(menu.match(/const PLANO_BTN = (\{[^}]+\})/)[1].replace(/(\w+):/g, '"$1":').replace(/'/g, '"'));
// diálogo → botão do rail que o abre (o módulo do cartão)
const CARTAO = { '#comTabs': 'btnCom', '#frotaTabs': 'btnFrota', '#finTabs': 'btnFin' };

test('ABAS_PLANO existe e cobre Manutenção, Sinistros e Logística na Frota e Contratos no Comercial', () => {
  assert.ok(ABAS.length >= 10, `mapa lido: ${ABAS.length}`);
  const tem = (nav, val, mod) => ABAS.some(([n, , v, m]) => n === nav && v === val && m === mod);
  assert.ok(tem('#frotaTabs', 'frOS', 'manutencao'));
  assert.ok(tem('#frotaTabs', 'frSin', 'sinistros'));
  assert.ok(tem('#frotaTabs', 'frLog', 'logistica'));
  assert.ok(tem('#frotaTabs', 'frComb', 'logistica'));
  assert.ok(tem('#comTabs', 'comContracts', 'contratos'));
});

test('cada aba: módulo do servidor para a rota = módulo do mapa, diferente do módulo do cartão, e conhecido no plano', () => {
  const modulos = Object.keys(L.MODULES || {});
  for (const [nav, , val, mod, rota] of ABAS) {
    assert.equal(R.moduloDaRota('GET', `${rota}/x`), mod, `${val}: ${rota}`);
    assert.equal(R.moduloDaRota('POST', `${rota}/x`), mod, `${val}: ${rota} (POST)`);
    const cartao = PLANO_BTN[CARTAO[nav]];
    assert.ok(cartao, `${nav} sem cartão conhecido`);
    assert.notEqual(mod, cartao, `${val} é do mesmo módulo do cartão (${cartao}): não precisa esconder`);
    if (modulos.length) assert.ok(modulos.includes(mod), `${mod} não está na lista de módulos do plano`);
  }
});

test('cada aba do mapa existe na tela (data-atributo no index.html ou no script que a cria)', () => {
  for (const [nav, attr, val] of ABAS) {
    const html = pub.includes(`data-${attr}="${val}"`);
    const js = new RegExp(`\\b${val}\\s*:\\s*'`).test(pub); // abas criadas por script: PANES = { fgCen: '…' }
    assert.ok(html || js, `${nav} ${val} não encontrada em public/`);
  }
});

test('empresa principal tem todos os módulos das abas (nada some para ela)', () => {
  // moduleAllowed é a regra do portão e de meu-plano.modulos
  for (const [, , , mod] of ABAS) assert.equal(L.moduleAllowed(1, mod), true, `empresa principal sem ${mod}`);
});

test('atalhos de atendimento só somem com esconder_modulos e sem atendimento (/api/me atendimento === false)', () => {
  assert.match(menu, /const SO_ATD = new Set\(\['btnTeam', 'btnNew', 'btnBroadcast'\]\)/);
  assert.match(menu, /const SO_ATD_MAIS = new Set\(\['fechadas', 'web', 'new', 'flow'\]\)/);
  assert.match(menu, /const semAtd = esconde && typeof state === 'object' && state\?\.me\?\.atendimento === false/);
  // empresa-ativa.js carrega depois do app.js: aplica o "sem atendimento" mesmo quando o /api/me voltou antes dele
  assert.match(fs.readFileSync('public/empresa-ativa.js', 'utf8'), /state\.me\.atendimento === false && !document\.body\.classList\.contains\('sem-atendimento'\)\) semAtendimento\(\)/);
});
