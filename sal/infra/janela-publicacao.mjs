#!/usr/bin/env node
// Diz se AGORA é permitido publicar em produção (horário de Cuiabá, UTC−4, sem horário de verão).
// Permitido: 00h–07h, 12h–14h, 18h–23h59. Bloqueado: 07h–12h e 14h–18h.
// Publicar = enviar ao branch main (o servidor atualiza sozinho em até 10 min + build de ~10 min).
// Por isso exige MARGEM (padrão 45 min) antes do início do próximo bloqueio.
// Uso: node sal/infra/janela-publicacao.mjs [--margem=45]  → código de saída 0 = pode, 1 = não pode
// FÉRIAS (22/12/2026, ordem do dono): se sal/infra/janelas-suspensas.json disser {"suspensas": true}, não há
// bloqueio de horário — publica a qualquer hora. Para voltar às janelas, troque para false (ou apague o arquivo).
import { readFileSync } from 'node:fs';
try {
  const f = JSON.parse(readFileSync(new URL('./janelas-suspensas.json', import.meta.url), 'utf8'));
  if (f && f.suspensas === true) { console.log(`PERMITIDO — janelas suspensas (${f.motivo || 'ordem do dono'}, desde ${f.desde || '?'}).`); process.exit(0); }
} catch { /* sem arquivo: valem as janelas */ }
const margem = Number((process.argv.find((a) => a.startsWith('--margem=')) || '--margem=45').split('=')[1]);
const agora = new Date(Date.now() - 4 * 3600 * 1000);
const min = agora.getUTCHours() * 60 + agora.getUTCMinutes();
const JANELAS = [[0, 7 * 60], [12 * 60, 14 * 60], [18 * 60, 24 * 60 + 7 * 60]]; // a última emenda com a madrugada
const hhmm = `${String(agora.getUTCHours()).padStart(2, '0')}:${String(agora.getUTCMinutes()).padStart(2, '0')}`;
const j = JANELAS.find(([a, b]) => min >= a && min < b);
if (!j) { console.log(`BLOQUEADO — ${hhmm} em Cuiabá está fora das janelas de publicação.`); process.exit(1); }
const resta = j[1] - min;
if (resta < margem) { console.log(`BLOQUEADO — ${hhmm} em Cuiabá: faltam ${resta} min para o bloqueio (margem ${margem}).`); process.exit(1); }
console.log(`PERMITIDO — ${hhmm} em Cuiabá; ${resta} min até o fim da janela.`);
