#!/usr/bin/env node
// Frente 212 — ROTINAS AUTOMÁTICAS RODANDO DUAS VEZES sobre a base grande (cópia; o servidor fica parado).
// As rotinas do servidor disparam por relógio (de 10 em 10 min, de hora em hora); aqui cada uma é chamada direto, num
// PROCESSO por passada — como o servidor que reinicia e roda a rotina de novo:
//   passada 1  liga a régua, prepara reservas vencidas e uma conta recorrente, e roda tudo: é quem faz o trabalho;
//   passada 2  (outro processo, mesmo instante) roda tudo de novo: não pode mandar outra mensagem, bloquear de novo,
//              expirar de novo nem lançar a mesma conta outra vez;
//   passada 3  só a régua, no dia seguinte — o ensaio dispara DOIS processos juntos (dois servidores por engano).
//   node scripts/ensaio-carga-rotinas.mjs <pasta-da-base> <1|2|3>      (chamado por ensaio-carga.mjs --carga)
import fs from 'node:fs';
import { fixarRelogio } from '../test/apoio-relogio.js';
import './ensaio-carga-sem-rede.mjs';

const dataDir = process.argv[2]; const passada = Number(process.argv[3] || 1);
if (!dataDir || !fs.existsSync(`${dataDir}/zapdesk.db`)) { console.error('informe a pasta da base'); process.exit(2); }
fixarRelogio(passada === 3 ? '2026-12-29T10:00:00-04:00' : '2026-12-28T10:00:00-04:00');
Object.assign(process.env, { DATA_DIR: dataDir, DOCS_ENCRYPTION_KEY: '' });
const raiz = new URL('../src/', import.meta.url).href;
const { db } = await import(`${raiz}db.js`);
await import(`${raiz}lion/index.js`);
const n = (sql, ...a) => db.prepare(sql).pluck().get(...a);
const R = { passada };
const adm = { type: 'user', user: db.prepare("SELECT * FROM users WHERE role = 'admin' ORDER BY id LIMIT 1").get() };
const t = Math.floor(Date.now() / 1000);

// ---- régua de cobrança (WhatsApp/e-mail de mentira que só contam os envios)
{
  const c = await import(`${raiz}cobranca.js`);
  if (passada === 1) { c.createSuggested(1, adm); c.saveDunningConfig(1, adm, { enabled: true }); }
  const enviados = [];
  const respiro = () => new Promise((r) => setTimeout(r, 1)); // o envio de verdade demora: dá vez ao outro processo
  const deps = { whatsapp: { connected: () => true, check: async (d) => `${d}@s.whatsapp.net`, send: async (jid, body) => { await respiro(); enviados.push(`${jid}|${body}`); } },
    mail: { configured: () => true, send: async (m) => { await respiro(); enviados.push(`${m.to}|${m.text}`); } } };
  const previstas = c.dueSteps(1).length;
  const r = await c.runRegua({ deps, force: true, max: 100000 });
  R.regua = { previstas, retorno: r, enviados: enviados.length, repetidos_nesta_passada: enviados.length - new Set(enviados).size, envios: enviados.map((e) => e.slice(0, 120)),
    registros_em_dobro: db.prepare('SELECT step_id, fin_entry_id, due_date, COUNT(*) AS q FROM fin_dunning_log GROUP BY step_id, fin_entry_id, due_date HAVING q > 1').all().length };
}
if (passada !== 3) {
  // ---- bloqueio automático do inadimplente ("em débito")
  const p = await import(`${raiz}crm/pessoas-locavia.js`);
  const antes = n("SELECT COUNT(*) FROM customers WHERE situation = 'em_debito'");
  R.bloqueio_inadimplente = { em_debito_antes: antes, retorno: p.sweepDebts(), em_debito_depois: n("SELECT COUNT(*) FROM customers WHERE situation = 'em_debito'"),
    clientes_com_aviso_em_dobro: db.prepare("SELECT entity_id, COUNT(*) AS q FROM audit_log WHERE action = 'crm.em_debito_automatico' GROUP BY entity_id HAVING q > 1").all().length };
  // ---- expiração da aprovação da reserva (48 h)
  if (passada === 1) { // 40 pedidos aprovados, sem carro na rua, passam a estar com a validade vencida
    const molde = db.prepare('SELECT * FROM reservation_requests ORDER BY id DESC LIMIT 1').get(); delete molde.id;
    const cols = Object.keys(molde); const ins = db.prepare(`INSERT INTO reservation_requests (${cols.join(', ')}) VALUES (${cols.map((c) => `@${c}`).join(', ')})`);
    const alvo = [];
    db.transaction(() => { for (let i = 0; i < 40; i++) alvo.push(ins.run({ ...molde, code: `RES-2026-EXP${String(i).padStart(2, '0')}`, status: i % 2 ? 'aprovada' : 'aguardando_pagamento', approval_expires_at: t - 3600, vehicle_id: null }).lastInsertRowid); })();
    R.reservas_preparadas = alvo.length;
  }
  const l = await import(`${raiz}lion/reservations.js`);
  const ev = () => n("SELECT COUNT(*) FROM reservation_events WHERE to_status = 'expirada'");
  const e0 = ev(); l.sweepExpired();
  R.expiracao_reserva = { expirados: ev() - e0 };
  // ---- contas recorrentes (modelo com "gerar sozinho")
  const f = await import(`${raiz}fin-rotinas.js`);
  if (passada === 1) { try { f.createRecurring(1, adm, { audience: 'fornecedor', name: 'Imobiliária Rotina Ltda', doc: '11444777000161', description: 'Aluguel da loja (fictício)', amount: '3.500,00', due_day: 5, start_month: '2026-12', auto: true, lead_days: 30 }); } catch (e) { R.recorrente_erro = e.message; } }
  const q = () => n("SELECT COUNT(*) FROM fin_entries WHERE source LIKE '%recorr%' AND status != 'cancelado'");
  const q0 = q(); const ret = f.runRecurring();
  R.recorrentes = { lancadas: q() - q0, retorno: ret, no_banco: q() };
}
console.log(`RESULTADO ${JSON.stringify(R)}`);
process.exit(0);
