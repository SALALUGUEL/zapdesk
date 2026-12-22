import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PERMISSIONS } from './core/permissions.js';

// ---------------------------------------------------------------------------
// Frente 185 — MANUAL DA PLATAFORMA (dentro da própria plataforma).
//
// Só LEITURA: o Manual explica cada módulo, aba e função para qualquer pessoa logada; ele nunca dá acesso a
// nada. O conteúdo mora em public/manual/ (a imagem de produção copia só src/, public/ e test/):
//   public/manual/indice.json   → { grupos: [{ id, nome, icone }], modulos: ['primeiros-passos', 'frota', …] } (ordem do índice)
//   public/manual/<modulo>.json → um arquivo por módulo, com os capítulos (uma aba/tela/função por capítulo)
//
// Rotas (todas exigem login; nenhuma exige permissão):
//   GET /api/manual/indice       → índice leve (módulos, capítulos, declaração de acesso e os rótulos das permissões citadas)
//   GET /api/manual/modulo/:id   → o conteúdo inteiro de um módulo (carregado quando a pessoa abre o capítulo ou pesquisa)
// A pasta /manual/ do site estático também pede login (src/server.js), para o conteúdo não ficar aberto na internet.
//
// O selo "Sem acesso"/"Você tem acesso" é decidido NA TELA (public/manual.js) com as permissões que GET /api/me devolve
// (userPermissions de src/core/permissions.js — a mesma conta que o servidor faz em cada rota). Aqui não há cópia da regra.
//
// 198 — IMAGENS das telas: capítulo e tarefa aceitam "imagens": [{ arquivo, legenda, alt }]. Os arquivos ficam em
// public/manual/img/ e saem pelo servidor estático de sempre (a pasta /manual/ pede login; a CSP do painel já aceita
// imagem do próprio servidor). Ao carregar o Manual, o servidor lê a largura e a altura de cada arquivo e manda junto
// ("largura", "altura"), para a página não pular quando a imagem chega. Limites de tamanho e imagem órfã: o teste.
//
// A busca da tela inicial (src/busca-global.js) usa buscarManual() para o grupo "Manual".
// Formato dos arquivos, como acrescentar capítulo e o teste de cobertura: docs/MANUAL.md e test/185-manual.test.js.
// ---------------------------------------------------------------------------

export const DIR_MANUAL = fileURLToPath(new URL('../public/manual/', import.meta.url));

/** Minúsculas e sem acento (á→a, ç→c) — a mesma normalização da busca global. */
export const semAcento = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const semMarca = (s) => String(s ?? '').replace(/\*\*/g, '');

/** Nome de arquivo aceito em public/manual/img/ (minúsculas, números e hífen; WebP, JPEG ou PNG). */
export const IMG_NOME = /^[a-z0-9][a-z0-9-]*\.(?:webp|jpg|png)$/;

/** Largura e altura de uma imagem WebP, JPEG ou PNG, lidas do cabeçalho do arquivo. Devolve null se não reconhecer. */
export function dimensoesImagem(buf) {
  try {
    if (buf.length >= 24 && buf.readUInt32BE(0) === 0x89504e47) return { largura: buf.readUInt32BE(16), altura: buf.readUInt32BE(20) }; // PNG
    if (buf.length >= 30 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') {
      const tipo = buf.toString('latin1', 12, 16);
      if (tipo === 'VP8 ') return { largura: buf.readUInt16LE(26) & 0x3fff, altura: buf.readUInt16LE(28) & 0x3fff };
      if (tipo === 'VP8L') { const b = buf.readUInt32LE(21); return { largura: (b & 0x3fff) + 1, altura: ((b >> 14) & 0x3fff) + 1 }; }
      if (tipo === 'VP8X') return { largura: buf.readUIntLE(24, 3) + 1, altura: buf.readUIntLE(27, 3) + 1 };
      return null;
    }
    if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) { // JPEG: procura o marcador de início de quadro (SOF)
      let i = 2;
      while (i + 9 < buf.length) {
        if (buf[i] !== 0xff) { i += 1; continue; }
        const m = buf[i + 1];
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { largura: buf.readUInt16BE(i + 7), altura: buf.readUInt16BE(i + 5) };
        i += 2 + buf.readUInt16BE(i + 2);
      }
    }
  } catch { /* arquivo cortado */ }
  return null;
}

/** 198: acrescenta largura e altura em cada imagem citada (o arquivo que faltar fica sem as medidas; o teste acusa). */
function medirImagens(modulo, dir) {
  const medir = (lista) => {
    for (const img of Array.isArray(lista) ? lista : []) {
      if (!img || !IMG_NOME.test(String(img.arquivo || ''))) continue;
      try {
        const fd = fs.openSync(path.join(dir, 'img', img.arquivo), 'r');
        try { const buf = Buffer.alloc(4096); const n = fs.readSync(fd, buf, 0, 4096, 0); const d = dimensoesImagem(buf.subarray(0, n)); if (d) Object.assign(img, d); } finally { fs.closeSync(fd); }
      } catch { /* sem o arquivo: a tela mostra só o texto alternativo */ }
    }
  };
  for (const c of modulo.capitulos || []) { medir(c.imagens); for (const t of c.tarefas || []) medir(t.imagens); }
  return modulo;
}

let cache = { dir: null, chave: '', manual: null };

/** Lê public/manual/ (com cache pela data dos arquivos). Devolve { grupos, modulos: [conteúdo completo] }. */
export function carregarManual(dir = DIR_MANUAL) {
  let nomes = [];
  try { nomes = fs.readdirSync(dir).filter((n) => n.endsWith('.json')).sort(); } catch { return { grupos: [], modulos: [] }; }
  const chave = nomes.map((n) => { try { return `${n}:${fs.statSync(path.join(dir, n)).mtimeMs}`; } catch { return n; } }).join('|');
  if (cache.dir === dir && cache.chave === chave && cache.manual) return cache.manual;
  const ler = (n) => JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8'));
  const indice = ler('indice.json');
  const modulos = [];
  for (const id of indice.modulos || []) {
    try { modulos.push(medirImagens(ler(`${id}.json`), dir)); } catch (err) { console.error(`Manual: não foi possível ler ${id}.json:`, err.message); }
  }
  const manual = { grupos: indice.grupos || [], modulos };
  cache = { dir, chave, manual };
  return manual;
}

const permsDe = (acesso) => (Array.isArray(acesso?.perms) ? acesso.perms : []);

/** Índice leve: o que a tela precisa para montar a navegação e os selos de acesso, sem o texto dos capítulos. */
export function indiceManual(dir) {
  const m = carregarManual(dir);
  const usadas = new Set();
  const modulos = m.modulos.map((x) => {
    permsDe(x.acesso).forEach((p) => usadas.add(p));
    return {
      id: x.id, titulo: x.titulo, icone: x.icone || '', grupo: x.grupo || '', btn: x.btn || null, dlg: x.dlg || null, acesso: x.acesso || null, resumo: x.resumo || '',
      capitulos: (x.capitulos || []).map((c) => {
        permsDe(c.acesso).forEach((p) => usadas.add(p));
        return { id: c.id, titulo: c.titulo, aba: c.aba || null, sub: c.sub || null, dentro: c.dentro || null, acesso: c.acesso || null };
      }),
    };
  });
  const permissoes = {};
  for (const p of usadas) if (PERMISSIONS[p]) permissoes[p] = PERMISSIONS[p];
  return { grupos: m.grupos, modulos, permissoes };
}

/** Textos pesquisáveis de um capítulo, do mais importante para o menos: [peso, texto, âncora]. */
export function trechosDoCapitulo(c) {
  const t = [[0, c.titulo, '']];
  (c.tarefas || []).forEach((x, i) => { t.push([1, x.titulo, `t${i}`]); (x.passos || []).forEach((p) => t.push([3, p, `t${i}`])); });
  if (c.chaves?.length) t.push([2, c.chaves.join(' · '), '']);
  if (c.serve) t.push([3, c.serve, 'serve']);
  (c.regras || []).forEach((r) => t.push([3, r, 'regras']));
  (c.duvidas || []).forEach((d, i) => { t.push([3, d[0], `d${i}`]); t.push([3, d[1], `d${i}`]); });
  // 202 (P-198d): legenda e texto alternativo das imagens também são pesquisáveis (as do capítulo levam ao topo; as da tarefa, à tarefa)
  const figuras = (lista, ancora) => (Array.isArray(lista) ? lista : []).forEach((f) => { if (f?.legenda) t.push([3, f.legenda, ancora]); if (f?.alt) t.push([3, f.alt, ancora]); });
  figuras(c.imagens, '');
  (c.tarefas || []).forEach((x, i) => figuras(x.imagens, `t${i}`));
  return t.map(([peso, texto, ancora]) => [peso, semMarca(texto), ancora]);
}

/**
 * Busca no Manual inteiro, sem acento e sem diferenciar maiúsculas. Todas as palavras do termo têm de aparecer no
 * capítulo. Devolve [{ modulo, capitulo, titulo, trecho, ancora, peso }] do melhor para o pior.
 */
export function buscarManual(termo, { limite = 5, dir } = {}) {
  const palavras = semAcento(termo).split(/\s+/).filter(Boolean).slice(0, 6);
  if (!palavras.length) return [];
  const achados = [];
  for (const m of carregarManual(dir).modulos) {
    for (const c of m.capitulos || []) {
      const trechos = trechosDoCapitulo(c);
      const tudo = semAcento(`${m.titulo} ${trechos.map((x) => x[1]).join(' ')}`);
      if (!palavras.every((p) => tudo.includes(p))) continue;
      let melhor = null;
      for (const [peso, texto, ancora] of trechos) {
        const n = semAcento(texto);
        const i = n.indexOf(palavras[0]);
        if (i < 0) continue;
        const todas = palavras.every((p) => n.includes(p));
        const nota = peso - (todas ? 0.5 : 0);
        if (!melhor || nota < melhor.nota) melhor = { nota, texto, i, ancora };
      }
      if (!melhor) melhor = { nota: 4, texto: semMarca(c.serve || c.titulo), i: 0, ancora: '' };
      const ini = Math.max(0, melhor.i - 40);
      const trecho = `${ini > 0 ? '…' : ''}${melhor.texto.slice(ini, melhor.i + 90)}${melhor.texto.length > melhor.i + 90 ? '…' : ''}`;
      achados.push({ modulo: m.id, capitulo: c.id, titulo: `${m.titulo} › ${c.titulo}`, trecho, ancora: melhor.ancora, peso: melhor.nota });
    }
  }
  achados.sort((a, b) => a.peso - b.peso);
  return limite ? achados.slice(0, limite) : achados;
}

export function manualRouter({ auth }) {
  const r = express.Router();
  r.get('/indice', auth, (req, res) => {
    res.set('Cache-Control', 'no-cache');
    try { return res.json(indiceManual()); } catch (err) { console.error('Manual (índice):', err); return res.status(500).json({ error: 'Não foi possível carregar o Manual agora.' }); }
  });
  r.get('/modulo/:id', auth, (req, res) => {
    res.set('Cache-Control', 'no-cache');
    try {
      const m = carregarManual().modulos.find((x) => x.id === String(req.params.id));
      if (!m) return res.status(404).json({ error: 'Este capítulo do Manual não existe.' });
      return res.json(m);
    } catch (err) { console.error('Manual (módulo):', err); return res.status(500).json({ error: 'Não foi possível carregar o Manual agora.' }); }
  });
  return r;
}
