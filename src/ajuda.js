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
  ['Administração', ['BUSCA-GLOBAL', 'EMPRESAS', 'INTEGRACOES', 'LICENCIAMENTO', 'MIGRACAO', 'BACKUP', 'HORAS-UTEIS']],
];

const TECH_SENTENCE = /(src\/|test\/|public\/[a-z-]+\.js|\btestes?\b:|\bc[oó]digo:|\bmiss[aã]o\s+(m?\d)|migra[cç][aã]o\s+`?\d{3}|\b\d{3}_[a-z0-9_]{3,}|npm test)/i;
const TECH_HEADING = /^(fun[cç][oõ]es\b|api\b|rotas?\b|banco\b|tabelas?\b|testes?\b|c[oó]digo\b|arquivos\b|endpoints?\b|migra[cç][aã]o\b.*\d{3}|seguran[cç]a e testes)/i;

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** Markdown mínimo em linha: **negrito**, `código`, links [t](u) viram só o texto. */
const inline = (s) => esc(s).replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>');

/** Tira do título/tópico o que é só de controle interno: "(migração 102)", "(Missão M20)", "(M12)", "— src/…". */
export const tidy = (h) => String(h).replace(/\s*\([^()]*(src|public|test)\/[^()]*\)/g, '').replace(/\s*[—-]\s*(src|public)\/.*$/, '').replace(/\s*\((?:[^()]*\b(?:migra[cç](?:[aã]o|[oõ]es)|miss[aã]o)\b[^()]*|M\d{1,2})\)/gi, '')
  .replace(/,?\s*migra[cç](?:[aã]o|[oõ]es)\s+`?\d{3}[^,)]*/gi, '')
  // 195: códigos internos de pendência ("P-53", "(P-11 / P-18)") não vão para a tela de ajuda
  .replace(/\s*\((?:pend[êe]ncias?\s+)?P-\d+[a-z]?(?:\s*[\/,e]\s*P-\d+[a-z]?)*\)/g, '').replace(/\s*(?:,|\be|[—–-])\s*P-\d+[a-z]?\b/g, '').replace(/\s{2,}/g, ' ').trim();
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
<meta name="theme-color" content="#B62025">
<link rel="icon" href="/icons/icon-192.png">
<style>
  /* 163: cores oficiais do Manual da Marca SAL: vermelho #B62025 e amarelo #FFD41B; #8E191D é o tom
     escuro derivado do vermelho oficial, só para títulos/links sobre fundo claro (contraste AA) */
  :root { --sal-red: #B62025; --sal-red-dark: #8E191D; --sal-yellow: #FFD41B; --ink: #1f2933; --muted: #5b6573; --line: #eadfdc; --card: rgba(255, 255, 255, .92); --bg: #fbf7f5; --code: #fdf1ef; --link: #8E191D; }
  * { box-sizing: border-box; }
  html { scroll-behavior: smooth; scroll-padding-top: 12px; }
  /* 163: sem a marca-d'água do logo antigo atrás do texto (o manual não permite o logo como fundo/estampa) */
  body { font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; margin: 0; line-height: 1.55; color: var(--ink); overflow-wrap: anywhere; background: var(--bg); }
  /* faixa no vermelho oficial: é o fundo exigido pela variação "caixa branca, letras vermelhas" do logo */
  .topo { background: var(--sal-red); color: #fff; border-bottom: 4px solid var(--sal-yellow); padding: 18px 20px 16px; }
  .topo > div, main { max-width: 920px; margin: 0 auto; }
  /* logo oficial: só a largura definida (proporção 22×12,5), ≥ 96 px, e área de segurança de 3x (3/22 da largura) livre embaixo */
  .marca { display: block; width: 132px; height: auto; margin: 0 0 18px; }
  h1 { font-size: 1.6em; line-height: 1.25; margin: 8px 0 4px; color: #fff; }
  .topo p { margin: 0; color: #fff; }
  main { padding: 8px 20px 60px; }
  h2 { margin-top: 36px; color: var(--sal-red-dark); border-bottom: 3px solid var(--sal-yellow); padding-bottom: 4px; }
  h3 { margin: 0 0 6px; color: var(--sal-red-dark); }
  section { background: var(--card); border: 1px solid var(--line); border-left: 4px solid var(--sal-red); border-radius: 10px; padding: 12px 16px; margin: 14px 0; }
  a { color: var(--link); text-decoration-color: rgba(182, 32, 37, .35); text-underline-offset: 2px; }
  a:hover { text-decoration-color: currentColor; }
  .indice { background: var(--card); border: 1px solid var(--line); border-radius: 10px; padding: 8px 16px 8px 8px; margin: 16px 0; }
  .indice ul { padding-left: 22px; } .indice > ul { list-style: none; padding-left: 10px; } .indice > ul > li { margin: 6px 0 10px; } .indice li { margin: 3px 0; }
  .h { font-weight: 600; margin: 10px 0 2px; } .tp { color: var(--muted); font-size: .95em; } .top { font-size: .85em; margin: 8px 0 0; }
  .muted { color: var(--muted); } code { background: var(--code); padding: 0 4px; border-radius: 4px; font-size: .92em; }
  @media (min-width: 860px) { .indice > ul { columns: 2; column-gap: 28px; } .indice > ul > li { break-inside: avoid; } }
  @media (max-width: 600px) {
    .topo { padding: 14px 14px 12px; } main { padding: 4px 12px 48px; } h1 { font-size: 1.3em; } .marca { width: 108px; margin-bottom: 15px; } h2 { font-size: 1.25em; margin-top: 28px; }
    section { padding: 10px 12px; } .indice ul { padding-left: 20px; } .indice > ul { padding-left: 6px; }
    .indice li li { margin: 8px 0; } .top a { display: inline-block; padding: 6px 0; } /* alvos de toque maiores */
  }
  @media (prefers-color-scheme: dark) {
    :root { --ink: #e5e7eb; --muted: #a3acb9; --line: #33405a; --card: rgba(23, 33, 49, .94); --bg: #0d1420; --code: #1f2937; --link: #FFD41B; }
    h2, h3 { color: #FFD41B; } section { border-left-color: var(--sal-yellow); } a { text-decoration-color: rgba(255, 212, 27, .4); }
  }
</style>
</head>
<body>
<a id="topo"></a>
<header class="topo"><div>
<img class="marca" src="/marca/sal-logo-branco-fundo-vermelho.svg" alt="SAL Aluguel de Carros" width="132" height="75">
<h1>❓ Ajuda — guia de uso por módulo</h1>
<p>Resumo de cada módulo da plataforma, gerado a partir da documentação do sistema. Cada módulo aparece para quem tem a permissão correspondente. Dúvida que não está aqui: fale com o administrador da sua empresa.</p>
</div></header>
<main>
<nav class="indice"><ul>${toc}</ul></nav>
${groups.map(([label, ts]) => `<h2>${esc(label)}</h2>\n${ts.map(card).join('\n')}`).join('\n')}
</main>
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
