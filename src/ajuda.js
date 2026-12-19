// ---------------------------------------------------------------------------
// AJUDA (121) — guia de uso por módulo, GERADO a partir dos docs/ do repositório (nada é escrito à mão aqui).
// Gera public/ajuda.html, aberto pelo menu do usuário (topo › seu nome › "❓ Ajuda").
//   node src/ajuda.js        → regrava public/ajuda.html
// De cada documento de módulo pega: o título (linha "# "), a introdução (texto antes do primeiro "## ", sem as frases
// técnicas — caminhos de código, testes, migrações, missões), a seção "Onde fica" quando existe e a lista de tópicos
// (títulos "## ", sem os técnicos: API, rotas, banco, tabelas, testes). Não inventa funcionalidade: o que não está no
// documento não aparece. Rode de novo quando um doc mudar.
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const GROUPS = [
  ['Atendimento e comercial', ['ATENDIMENTO', 'CHAT-DO-SITE', 'LION-COTACAO', 'LION-FLOW', 'APROVACAO-E-PAGAMENTOS', 'LOCACOES', 'CONTRATOS', 'CRM', 'LION-DOCS', 'MARKETING', 'PRECIFICACAO', 'PORTAL', 'PORTAIS', 'EMAIL']],
  ['Frota', ['FROTA', 'MANUTENCAO', 'VISTORIA', 'MULTAS', 'SINISTROS', 'COMBUSTIVEL-LOGISTICA', 'RENTABILIDADE']],
  ['Financeiro', ['FINANCEIRO', 'CAIXA', 'COBRANCA', 'FIN-GESTAO', 'FATURAMENTO', 'PAGAMENTOS', 'CONTABILIDADE', 'FISCAL', 'ORCAMENTO-BI', 'BI']],
  ['Gestão', ['DIRETORIA', 'ALCADAS', 'GOVERNANCA', 'COMPLIANCE', 'SEGURANCA', 'RH', 'JURIDICO', 'COMPRAS-ESTOQUE', 'PATRIMONIO', 'LICITACOES', 'QUALIDADE', 'TAREFAS', 'SAL-DOCS', 'AVISOS']],
  ['Administração', ['EMPRESAS', 'INTEGRACOES', 'LICENCIAMENTO', 'MIGRACAO', 'BACKUP', 'HORAS-UTEIS']],
];

const TECH_SENTENCE = /(src\/|test\/|public\/[a-z-]+\.js|\btestes?\b:|\bc[oó]digo:|\bmiss[aã]o\s+(m?\d)|migra[cç][aã]o\s+`?\d{3}|\b\d{3}_[a-z0-9_]{3,}|npm test)/i;
const TECH_HEADING = /^(fun[cç][oõ]es\b|api\b|rotas?\b|banco\b|tabelas?\b|testes?\b|c[oó]digo\b|arquivos\b|endpoints?\b|migra[cç][aã]o\b.*\d{3}|seguran[cç]a e testes)/i;

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** Markdown mínimo em linha: **negrito**, `código`, links [t](u) viram só o texto. */
const inline = (s) => esc(s).replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>');

/** Tira do título/tópico o que é só de controle interno: "(migração 102)", "(Missão M20)", "(M12)", "— src/…". */
export const tidy = (h) => String(h).replace(/\s*\([^()]*(src|public|test)\/[^()]*\)/g, '').replace(/\s*[—-]\s*(src|public)\/.*$/, '').replace(/\s*\((?:[^()]*\b(?:migra[cç](?:[aã]o|[oõ]es)|miss[aã]o)\b[^()]*|M\d{1,2})\)/gi, '')
  .replace(/,?\s*migra[cç](?:[aã]o|[oõ]es)\s+`?\d{3}[^,)]*/gi, '').replace(/\s{2,}/g, ' ').trim();
function cleanParagraph(p) {
  if (/^\s*(\||```|<)/.test(p)) return '';
  const flat = p.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/^\s*>\s?/gm, '').replace(/\s+/g, ' ').trim().replace(/[`*]*docs\/([A-Z0-9-]+)\.md[`*]*/g, (_, n) => `[[${n.toLowerCase()}]]`); // vira link para o tópico (buildHelpHtml)
  const sentences = flat.split(/(?<=[.!?:])\s+(?=[A-ZÁÉÍÓÚÂÊÔÃÕÇ*`(🦁-🧿])/u).filter((x) => x && !TECH_SENTENCE.test(x));
  while (sentences.length && /:$/.test(sentences[sentences.length - 1])) sentences.pop(); // "Avisos do cliente:" sem o resto (técnico)
  return sentences.join(' ').trim();
}
const paragraphs = (text) => text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);

/** Tópico de um documento: { id, title, intro: [parágrafos], where: [itens], topics: [títulos] }. */
export function topicFrom(name, md) {
  const lines = md.replace(/\r/g, '').split('\n');
  const title = tidy((lines.find((l) => /^#\s/.test(l)) || `# ${name}`).replace(/^#\s+/, '').trim());
  const body = lines.slice(lines.findIndex((l) => /^#\s/.test(l)) + 1).join('\n');
  const parts = body.split(/^##\s+/m);
  const intro = paragraphs(parts[0]).map((p) => (/^\s*[-*]\s/.test(p) ? p.split('\n').map((l) => cleanParagraph(l.replace(/^\s*[-*]\s+/, ''))).filter(Boolean).map((l) => `• ${l}`).join('\n') : cleanParagraph(p))).filter(Boolean);
  const sections = parts.slice(1).map((s) => { const [h, ...rest] = s.split('\n'); return { h: h.trim(), text: rest.join('\n') }; });
  const whereSec = sections.find((s) => /^onde (fica|est[aá])/i.test(s.h));
  const where = whereSec ? whereSec.text.split('\n').filter((l) => /^\s*[-*]\s/.test(l)).map((l) => cleanParagraph(l.replace(/^\s*[-*]\s+/, ''))).filter(Boolean) : [];
  if (whereSec && !where.length) { const p = paragraphs(whereSec.text).map(cleanParagraph).filter(Boolean)[0]; if (p) where.push(p); }
  const topics = sections.map((s) => tidy(s.h.replace(/[*`]/g, ''))).filter((h) => h).filter((h) => !TECH_HEADING.test(h) && !/^onde (fica|est[aá])/i.test(h));
  return { id: name.toLowerCase(), title, intro, where, topics };
}

export function buildHelpHtml(docsDir) {
  const groups = GROUPS.map(([label, names]) => [label, names.filter((n) => fs.existsSync(path.join(docsDir, `${n}.md`)))
    .map((n) => topicFrom(n, fs.readFileSync(path.join(docsDir, `${n}.md`), 'utf8')))]);
  const toc = groups.map(([label, ts]) => `<li><b>${esc(label)}</b><ul>${ts.map((t) => `<li><a href="#${t.id}">${inline(t.title)}</a></li>`).join('')}</ul></li>`).join('');
  const card = (t) => `<section id="${t.id}"><h3>${inline(t.title)}</h3>
${t.intro.map((p) => `<p>${inline(p).replace(/\n/g, '<br>')}</p>`).join('\n')}
${t.where.length ? `<p class="h">Onde fica</p><ul>${t.where.map((w) => `<li>${inline(w)}</li>`).join('')}</ul>` : ''}
${t.topics.length ? `<p class="h">Tópicos do guia completo</p><p class="tp">${t.topics.map(inline).join(' · ')}</p>` : ''}
<p class="top"><a href="#topo">↑ voltar ao índice</a></p></section>`;
  const titles = new Map(groups.flatMap(([, ts]) => ts.map((t) => [t.id, t.title])));
  const links = (html) => html.replace(/\[\[([a-z0-9-]+)\]\]/g, (_, id) => (titles.has(id) ? `<a href="#${id}">${inline(titles.get(id))}</a>` : 'o guia completo do módulo'));
  return links(`<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Ajuda — guia de uso por módulo</title>
<style>
  body { font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; max-width: 920px; margin: 0 auto; padding: 16px 20px 60px; line-height: 1.5; color: #1f2933; }
  h1 { font-size: 1.6em; margin-bottom: 4px; } h2 { margin-top: 36px; border-bottom: 2px solid #e4e7eb; padding-bottom: 4px; }
  h3 { margin: 0 0 6px; } section { border: 1px solid #e4e7eb; border-radius: 10px; padding: 12px 16px; margin: 14px 0; }
  .h { font-weight: 600; margin: 10px 0 2px; } .tp { color: #52606d; font-size: .95em; } .top { font-size: .85em; margin: 8px 0 0; }
  .muted { color: #616e7c; } code { background: #f0f4f8; padding: 0 4px; border-radius: 4px; font-size: .92em; }
  @media (prefers-color-scheme: dark) { body { background: #111827; color: #e5e7eb; } section, h2 { border-color: #374151; } code { background: #1f2937; } .tp, .muted { color: #9ca3af; } a { color: #93c5fd; } }
</style>
</head>
<body>
<a id="topo"></a>
<h1>❓ Ajuda — guia de uso por módulo</h1>
<p class="muted">Resumo de cada módulo da plataforma, gerado a partir da documentação do sistema. Cada módulo aparece para quem tem a permissão correspondente. Dúvida que não está aqui: fale com o administrador da sua empresa.</p>
<ul>${toc}</ul>
${groups.map(([label, ts]) => `<h2>${esc(label)}</h2>\n${ts.map(card).join('\n')}`).join('\n')}
</body>
</html>
`);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const out = path.join(root, 'public', 'ajuda.html');
  fs.writeFileSync(out, buildHelpHtml(path.join(root, 'docs')));
  console.log(`Ajuda gerada: ${out}`);
}
