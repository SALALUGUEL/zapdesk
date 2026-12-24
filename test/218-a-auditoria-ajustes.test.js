// Frente 218 (P-217c) — Auditoria: o registro "Ajustes · Alterados" mostrava o nome técnico de cada ajuste salvo
// ("Chaves: Horas enabled, Menu text"). Agora cada ajuste sai com o nome de tela (src/core/auditoria-rotulos-218.js).
// O segundo teste lê, no próprio código, os campos que as cinco rotas de ajustes aceitam: campo novo sem nome falha aqui.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as L from '../src/core/auditoria-leitura.js';
import { AJUSTES_218 } from '../src/core/auditoria-rotulos-218.js';

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ler = (p) => fs.readFileSync(path.join(RAIZ, p), 'utf8');

test('218 auditoria: os ajustes alterados saem com o nome de tela, sem palavra em inglês', () => {
  assert.equal(L.campoLegivel('chaves'), 'Ajustes alterados'); // era "Chaves"
  assert.equal(L.detalheTexto({ area: 'geral', chaves: ['hours_enabled', 'menu_text'] }),
    'Área: Geral; Ajustes alterados: Avisar quem escreve fora do horário, Texto do menu de setores'); // era "Horas enabled, Menu text"
  assert.equal(L.detalheTexto({ area: 'chat_do_site', chaves: ['enabled', 'origins'] }), 'Área: Chat do site; Ajustes alterados: Ligado, Sites autorizados'); // era "Enabled, Origins"
  assert.equal(L.ajusteLegivel('anthropic_api_key (trocada)'), 'Chave da API da IA (trocada)'); // a chave de acesso só aparece como "trocada"
  assert.equal(L.detalheItens({ campos: ['department_id'] })[0].valor, 'Setor (nº)'); // a lista de campos alterados continua como era
  assert.equal(L.ajusteLegivel('prazo_dias'), 'Prazo dias'); // ajuste sem nome próprio: palavras do nome, nunca o código cru
});

test('218 auditoria: todo ajuste que as rotas de Ajustes aceitam tem nome de tela', () => {
  const servidor = ler('src/server.js');
  const trecho = (ini, fim) => { const i = servidor.indexOf(ini); assert.ok(i >= 0, `não achei ${ini}`); const f = servidor.indexOf(fim, i + ini.length); assert.ok(f > i, `não achei o fim de ${ini}`); return servidor.slice(i, f); };
  const campos = new Set();
  const colher = (texto, objetos) => {
    for (const o of objetos) for (const m of texto.matchAll(new RegExp(`\\b${o}\\??\\.([a-z][a-z0-9_]*)`, 'g'))) campos.add(m[1]);
    for (const m of texto.matchAll(/for \(const k of \[([^\]]+)\]\)/g)) for (const s of m[1].matchAll(/'([a-z0-9_]+)'/g)) campos.add(s[1]);
    for (const m of texto.matchAll(/const \{([^}]+)\} = req\.body/g)) for (const s of m[1].split(',')) campos.add(s.trim());
    for (const m of texto.matchAll(/\bn\('([a-z0-9_]+)'/g)) campos.add(m[1]);
  };
  colher(trecho("app.put('/api/settings'", "app.get('/api/whatsapp'"), ['b', 'req\\.body']);
  colher(trecho("app.put('/api/supervisor'", "app.post('/api/supervisor/test'"), ['b']);
  const funcao = (arq, nome) => { const s = ler(arq); const i = s.indexOf(`export function ${nome}(`); assert.ok(i >= 0, `não achei ${nome} em ${arq}`); return s.slice(i, s.indexOf('\n}\n', i)); };
  colher(funcao('src/avisos.js', 'saveAvisosSettings'), ['b']);
  colher(funcao('src/webchat.js', 'saveWebchatSettings'), ['b']);
  colher(funcao('src/encaminhamento.js', 'salvarSetor'), ['corpo']);
  for (const fora of ['trim', 'slice', 'length', 'checked', 'value']) campos.delete(fora); // métodos, não campos
  assert.ok(campos.size >= 50, `a leitura do código achou só ${campos.size} ajustes — a forma de salvar mudou?`);
  for (const c of ['hours_enabled', 'menu_text', 'sup_phone', 'origins', 'grupo_jid', 'kinds']) assert.ok(campos.has(c), `a leitura do código deixou de achar "${c}"`);
  const semNome = [...campos].filter((c) => !AJUSTES_218[c]).sort();
  assert.deepEqual(semNome, [], 'ajuste sem nome de tela — dê nome em src/core/auditoria-rotulos-218.js (AJUSTES_218)');
  for (const [c, nome] of Object.entries(AJUSTES_218)) assert.ok(!/[_]|\b(enabled|text|msg|min|max)\b/i.test(nome), `nome técnico em ${c}: ${nome}`);
});
