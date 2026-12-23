#!/usr/bin/env node
// 213 — RETRATO de um banco do ZapDesk: de cada tabela, quantas linhas tem e a "soma" de todas as colunas (número soma
// o valor; texto soma o tamanho). Dois bancos com o mesmo retrato têm os mesmos dados; qualquer linha a menos, a mais ou
// alterada muda o retrato. Serve para:
//   - conferir, depois de uma restauração, que o banco restaurado é igual à cópia de onde ele veio;
//   - o teste automático de restauração (src/backup-ensaio.js), que restaura a última cópia numa pasta temporária e
//     compara o retrato com o que foi anotado na hora do backup.
// Uso:
//   node src/tools/retrato-banco.mjs <banco.db>                      → mostra o resumo (tabelas, linhas, verificação)
//   node src/tools/retrato-banco.mjs <banco.db> --json               → o retrato completo em JSON
//   node src/tools/retrato-banco.mjs <banco.db> --comparar <outro>   → compara com outro banco (.db) ou retrato (.json)
// Só LÊ (abre o banco em modo leitura). Não importa nada do sistema (roda com o ZapDesk parado).
// Documentação: docs/RESTAURACAO.md.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Retrato do banco em `arquivo`. `completo`: roda a verificação completa do SQLite (integrity_check) em vez da rápida. */
export async function retratoBanco(arquivo, { completo = true } = {}) {
  const { default: Database } = await import('better-sqlite3');
  const b = new Database(arquivo, { readonly: true, fileMustExist: true });
  try {
    const check = b.prepare(completo ? 'PRAGMA integrity_check' : 'PRAGMA quick_check').pluck().all();
    const integridade = check.length === 1 && check[0] === 'ok' ? 'ok' : String(check[0]).slice(0, 200);
    let chaves_estrangeiras = null;
    try { chaves_estrangeiras = b.prepare('PRAGMA foreign_key_check').all().length; } catch { /* banco sem suporte */ }
    const tabelas = {};
    let linhas = 0;
    const nomes = b.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").pluck().all();
    for (const t of nomes) {
      const cols = b.prepare(`PRAGMA table_info("${t.replace(/"/g, '""')}")`).all().map((c) => c.name);
      const soma = cols.map((c) => { const q = `"${c.replace(/"/g, '""')}"`; return `COALESCE(SUM(CASE WHEN typeof(${q}) IN ('integer','real') THEN ${q} ELSE length(CAST(${q} AS BLOB)) END), 0)`; }).join(' + ');
      const r = b.prepare(`SELECT COUNT(*) AS n, ${soma || 0} AS s FROM "${t.replace(/"/g, '""')}"`).get();
      tabelas[t] = `${r.n}|${r.s}`;
      linhas += r.n;
    }
    let migracoes = null;
    try { migracoes = b.prepare('SELECT COUNT(*) FROM schema_migrations').pluck().get(); } catch { /* banco sem a tabela */ }
    return { integridade, chaves_estrangeiras, tabelas, n_tabelas: nomes.length, linhas, migracoes, bytes: fs.statSync(arquivo).size };
  } finally { b.close(); }
}

/** Diferenças entre dois retratos: lista de { tabela, a, b } ("contagem|soma"; null = a tabela não existe). */
export function compararRetratos(a, b) {
  const dif = [];
  for (const t of [...new Set([...Object.keys(a.tabelas), ...Object.keys(b.tabelas)])].sort()) {
    if (a.tabelas[t] !== b.tabelas[t]) dif.push({ tabela: t, a: a.tabelas[t] ?? null, b: b.tabelas[t] ?? null });
  }
  return dif;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const arquivo = args.find((a) => !a.startsWith('--'));
  const i = args.indexOf('--comparar');
  const outro = i >= 0 ? args[i + 1] : null;
  if (!arquivo || (i >= 0 && !outro)) {
    console.error('Uso: node src/tools/retrato-banco.mjs <banco.db> [--json] [--comparar <outro banco.db ou retrato.json>]');
    process.exit(1);
  }
  try {
    const r = await retratoBanco(arquivo);
    if (args.includes('--json')) { console.log(JSON.stringify(r)); process.exit(r.integridade === 'ok' ? 0 : 2); }
    console.log(`Banco ${arquivo}: ${r.n_tabelas} tabelas, ${r.linhas} linhas, ${r.bytes} bytes; verificação do SQLite: ${r.integridade}.`);
    if (r.integridade !== 'ok') { console.error('Erro: o banco não passou na verificação. Não use esta cópia: restaure a de outro dia.'); process.exit(2); }
    if (outro) {
      const o = outro.endsWith('.json') ? JSON.parse(fs.readFileSync(outro, 'utf8')) : await retratoBanco(outro);
      const dif = compararRetratos(r, o.retrato || o);
      if (!dif.length) { console.log(`IGUAIS: as ${r.n_tabelas} tabelas têm a mesma contagem e a mesma soma nos dois.`); process.exit(0); }
      console.error(`DIFERENTES em ${dif.length} tabela(s):`);
      for (const d of dif.slice(0, 40)) console.error(`  ${d.tabela}: ${d.a ?? '(não existe)'} × ${d.b ?? '(não existe)'}   (linhas|soma)`);
      process.exit(3);
    }
  } catch (err) { console.error(`Erro: ${err.message}`); process.exit(1); }
}
