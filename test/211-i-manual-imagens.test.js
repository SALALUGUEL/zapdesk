// Frente 211 (P-206d / P-206e) — imagens do Manual.
//   1. Todo capítulo tem imagem, menos os dois do Site (as páginas ficam fora do painel, com a marca de verdade, e não
//      entram na captura com dados fictícios). Capítulo novo sem imagem derruba o teste.
//   2. Legenda e texto alternativo citam NOMES (cartões, botões, colunas) e não números que mudam com o dado de exemplo
//      ("0Processos ativos", "0 Minhas em aberto") nem a data do dia da foto ("ter22/12").
//   3. Nenhum texto alternativo fica no genérico "A foto mostra o alto da tela".
// Só lê public/manual. Rodar: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PASTA = path.join(fileURLToPath(new URL('..', import.meta.url)), 'public', 'manual');
const modulos = fs.readdirSync(PASTA).filter((f) => f.endsWith('.json') && f !== 'indice.json')
  .map((f) => ({ id: f.replace(/\.json$/, ''), j: JSON.parse(fs.readFileSync(path.join(PASTA, f), 'utf8')) }));
const imagensDe = (c) => [...(c.imagens || []), ...(c.tarefas || []).flatMap((t) => t.imagens || [])];

// 223 (P-217a): os dois capítulos do Site (Minha conta e Área do fornecedor) ganharam imagem; nenhum capítulo fica sem.
test('211/223: todo capítulo tem imagem, inclusive os dois do Site', () => {
  const sem = [];
  for (const { id, j } of modulos) for (const c of j.capitulos || []) if (!imagensDe(c).length) sem.push(`${id}/${c.id}`);
  assert.deepEqual(sem.sort(), []);
});

test('211: legenda e alt não citam contador nem data do dia da foto, e nenhum alt é genérico', () => {
  const erros = [];
  for (const { id, j } of modulos) {
    for (const c of j.capitulos || []) {
      for (const img of imagensDe(c)) {
        const onde = `${id}/${c.id} ${img.arquivo}`;
        for (const campo of ['legenda', 'alt']) {
          const t = String(img[campo] || '');
          // número colado no nome de um cartão ("0Processos ativos") ou no começo do nome de um botão ("0 Minhas em aberto")
          if (/(^|[\s:,(])\d+[A-ZÁÉÍÓÚÂÊÔÃÕÇ][a-záéíóúâêôãõç]/.test(t)) erros.push(`${onde}: ${campo} cita contador colado ao nome`);
          if (/(?:[Bb]ot(?:ão|ões):? |[Cc]art(?:ão|ões):? )(?:[^.]*?(?:, | e ))?\d+ [A-ZÁÉÍÓÚ][a-záéíóú]/.test(t)) erros.push(`${onde}: ${campo} cita contador como nome de botão`);
          if (/\b(seg|ter|qua|qui|sex|sáb|dom) ?\d{1,2}\/\d{1,2}\b/.test(t)) erros.push(`${onde}: ${campo} cita a data do dia da foto`);
        }
        if (/A foto mostra o alto da tela/.test(String(img.alt || ''))) erros.push(`${onde}: alt genérico`);
      }
    }
  }
  assert.deepEqual(erros, [], erros.join('\n'));
});
