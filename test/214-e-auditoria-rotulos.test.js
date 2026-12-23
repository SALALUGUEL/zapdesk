// Frente 214 (P-211d) — Auditoria sem termo em inglês.
// A tela nunca mostra o código cru: quando a ação, a entidade ou o campo não tem nome próprio, o nome sai das palavras
// do código. Este teste falha quando o código passa a gravar algo cujas palavras a tela não conhece em português —
// é a hora de dar nome em src/core/auditoria-rotulos-214.js (ou acrescentar a palavra ao vocabulário, se já é português).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as L from '../src/core/auditoria-leitura.js';

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const gravado = JSON.parse(fs.readFileSync(path.join(RAIZ, 'test', '214-auditoria-gravado.json'), 'utf8'));

// todas as gravações escritas no código: audit(empresa, autor, 'acao', 'entidade', …)
function doCodigo() {
  const acoes = new Map(); const entidades = new Map();
  const varrer = (dir) => {
    for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, f.name);
      if (f.isDirectory()) { varrer(p); continue; }
      if (!f.name.endsWith('.js')) continue;
      const s = fs.readFileSync(p, 'utf8');
      const onde = path.relative(RAIZ, p);
      for (const m of s.matchAll(/\baudit\w*\(\s*[^,()]+(?:\([^()]*\))?\s*,\s*[^,]+?(?:\([^()]*\))?\s*,\s*(['"`])([^'"`]+)\1\s*,\s*(?:(['"`])([^'"`]*)\3)?/g)) {
        if (!m[2].includes('${') && /^[a-z0-9_]+\.[a-z0-9_.]+$/.test(m[2])) acoes.set(m[2], onde);
        if (m[4] && !m[4].includes('${') && /^[a-z0-9_]+$/.test(m[4])) entidades.set(m[4], onde);
      }
    }
  };
  varrer(path.join(RAIZ, 'src'));
  return { acoes, entidades };
}

test('214 auditoria: os exemplos apontados na pendência saem em português', () => {
  assert.equal(L.entidadeLegivel('tag'), 'Etiqueta'); // era "Tag nº 6"
  assert.equal(L.entidadeLegivel('department'), 'Setor'); // era "Department"
  assert.equal(L.entidadeLegivel('quick_reply'), 'Resposta rápida');
  assert.equal(L.acaoLegivel('atendimento.etiqueta_criar'), 'Atendimento · Etiqueta criada'); // era "Etiqueta criar"
  assert.equal(L.acaoLegivel('atendimento.motivo_alterar'), 'Atendimento · Motivo de encerramento alterado');
  const t = L.detalheTexto({ enabled: true, origins: ['https://exemplo.com.br'], campos: ['enabled', 'origins', 'department_id'] });
  assert.equal(t, 'Ligado: Sim; Sites autorizados: https://exemplo.com.br; Campos alterados: Ligado, Sites autorizados, Setor (nº)');
  assert.equal(L.valorLegivel('entidade', 'department'), 'Setor');
  assert.equal(L.valorLegivel('situacao', 'enabled'), 'Ligado');
  assert.equal(L.entidadeLegivel('hr_leave'), 'Afastamento ou férias'); // era "Hr leave"
  assert.equal(L.campoLegivel('allow_self'), 'Permite aprovar o próprio pedido'); // era "Allow self"
});

test('214 auditoria: toda ação escrita no código tem nome em português', () => {
  const { acoes } = doCodigo();
  assert.ok(acoes.size > 700, `a varredura achou só ${acoes.size} ações — a forma de gravar mudou?`);
  const faltam = [];
  for (const [a, onde] of acoes) { const f = L.acaoSemNome(a); if (f.length) faltam.push(`${a} (${onde}): ${f.join(', ')}`); }
  assert.deepEqual(faltam, [], 'ação sem nome de tela — dê nome em src/core/auditoria-rotulos-214.js (ACOES_214) ou acrescente a palavra');
  for (const a of acoes.keys()) assert.ok(!/[_]|\bundefined\b/.test(L.acaoLegivel(a)), `código cru na tela: ${a} → ${L.acaoLegivel(a)}`);
});

test('214 auditoria: toda entidade escrita no código tem nome próprio', () => {
  const { entidades } = doCodigo();
  assert.ok(entidades.size > 150, `a varredura achou só ${entidades.size} entidades`);
  const faltam = [...entidades].filter(([e]) => L.entidadeSemNome(e).length).map(([e, onde]) => `${e} (${onde})`);
  assert.deepEqual(faltam, [], 'entidade sem nome de tela — acrescente em ENTIDADES_214');
});

test('214 auditoria: tudo o que a suíte grava de verdade (ações montadas, entidades e campos do detalhe) tem nome', () => {
  assert.ok(gravado.acoes.length > 1200 && gravado.entidades.length > 250 && gravado.chaves.length > 850);
  const faltam = [];
  for (const a of gravado.acoes) { const f = L.acaoSemNome(a); if (f.length) faltam.push(`ação ${a}: ${f.join(', ')}`); }
  for (const e of gravado.entidades) if (L.entidadeSemNome(e).length) faltam.push(`entidade ${e}`);
  for (const k of gravado.chaves) { const f = L.campoSemNome(k); if (f.length) faltam.push(`campo ${k}: ${f.join(', ')}`); }
  assert.deepEqual(faltam, []);
  for (const k of gravado.chaves) assert.ok(!/_/.test(L.campoLegivel(k)), `campo com sublinhado na tela: ${k}`);
});

test('214 auditoria: ação, entidade ou campo novo, com palavra que a tela não conhece, é apontado', () => {
  assert.deepEqual(L.acaoSemNome('crm.widget_synced'), ['widget', 'synced']);
  assert.deepEqual(L.acaoSemNome('modulo_inventado.cliente_criado'), ['módulo modulo_inventado']);
  assert.deepEqual(L.entidadeSemNome('crm_widget'), ['crm_widget']);
  assert.deepEqual(L.campoSemNome('shipping_cents'), ['shipping']);
  assert.deepEqual(L.acaoSemNome('crm.cliente_criado'), []);
  // mesmo sem nome, a tela continua sem mostrar o código cru
  assert.equal(L.acaoLegivel('crm.widget_synced'), 'Clientes (CRM) · Widget synced');
});

test('214 auditoria: as exportações novas (clientes e lançamentos) aparecem com nome', () => {
  assert.equal(L.acaoLegivel('crm.clientes_exportados'), 'Clientes (CRM) · Lista de clientes exportada');
  assert.match(L.acaoLegivel('financeiro.lancamentos_exportados'), / · Lista de lançamentos exportada$/);
  assert.equal(L.detalheTexto({ formato: 'xlsx', linhas: 12, com_busca: true, so_carteira: false }), 'Formato: Excel; Linhas: 12; Com texto de busca: Sim; Só a própria carteira: Não');
});
