// ---------------------------------------------------------------------------
// Marketplace/Franquias — relatório MENSAL do que seria devido por licenciado (migração 119_lic_royalty_bases).
// Completa royaltiesReport() de src/licenciamento.js (062), que só somava a mensalidade e não calculava o royalty.
//
// Por mês (AAAA-MM), para cada licenciado ativo:
//   - mensalidade do plano (vazia = "definir (P-22)");
//   - taxa de adesão, só no mês do início do contrato (contract_start) e só se o plano tiver o valor;
//   - royalty = percentual do plano × BASE DO MÊS informada pela equipe (ex.: o faturamento que o licenciado
//     declarou, conforme a base escrita no plano). Sem percentual: "definir (P-22)"; sem base informada: "informe a
//     base". O sistema não estima base nenhuma (o licenciado ainda não tem login nem dados na plataforma).
// NÃO gera cobrança, conta a receber nem lançamento (operação financeira é humana; forma de cobrança depende de P-22).
// CSV para conferência. Quem: ver = licenciamento.ver/gerenciar; informar a base = licenciamento.gerenciar
// (ambas HUMAN_ONLY), só na matriz (ou superadmin); outra empresa e o Lion: 403. Tudo auditado.
// Documentação: docs/LICENCIAMENTO.md (seção "Relatório mensal do que seria devido").
// ---------------------------------------------------------------------------
import express from 'express';
import { db } from './db.js';
import { migration } from './core/migrate.js';
import { audit } from './core/tenancy.js';
import { PermissionError, can } from './core/permissions.js';
import { isMatriz, P22, today } from './licenciamento.js';

migration('119_lic_royalty_bases', (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS lic_royalty_bases (
    company_id INTEGER NOT NULL,
    licensee_id INTEGER NOT NULL REFERENCES lic_licensees(id),
    month TEXT NOT NULL,                       -- AAAA-MM
    base_cents INTEGER NOT NULL,               -- base do royalty no mês, informada pela equipe
    note TEXT,                                 -- de onde veio (ex.: declaração do licenciado)
    updated_by INTEGER, updated_at INTEGER NOT NULL,
    PRIMARY KEY (licensee_id, month)
  )`);
});

const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const money = (c) => (c == null ? null : (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
function pessoa(actor, perm) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só pessoas da matriz fazem isto. O Lion apenas consulta os contadores do licenciamento.');
  if (!isMatriz(actor.user)) throw new PermissionError('O licenciamento é exclusivo da matriz (SAL)');
  const ok = perm === 'ver' ? can(actor, 'licenciamento.ver') || can(actor, 'licenciamento.gerenciar') : can(actor, 'licenciamento.gerenciar');
  if (!ok) throw new PermissionError(perm === 'ver' ? 'Sem permissão: ver o licenciamento (precisa de "Licenciamento: ver")' : 'Sem permissão: alterar o licenciamento (precisa de "Licenciamento: gerenciar")');
  return actor.user;
}
function mesOk(mes) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(mes || ''));
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) throw fail('MES_INVALIDO', 'Escolha o mês (AAAA-MM)');
  if (`${m[1]}-${m[2]}` > today().slice(0, 7)) throw fail('MES_INVALIDO', 'Mês ainda não começou');
  return `${m[1]}-${m[2]}`;
}
function centsDe(v) {
  let s = String(v ?? '').trim().replace(/^R\$\s*/, '');
  if (!s) return null;
  if (/,\d{1,2}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0) throw fail('VALOR_INVALIDO', 'Base do royalty: valor inválido');
  return Math.round(n * 100);
}

/** Relatório do mês (sem gerar nada). */
export function monthlyDue(cid, actor, mes) {
  pessoa(actor, 'ver');
  const month = mesOk(mes);
  const rows = db.prepare("SELECT * FROM lic_licensees WHERE company_id = ? AND status = 'ativo' ORDER BY razao_social").all(cid);
  const list = rows.map((l) => {
    const p = l.plan_id ? db.prepare('SELECT * FROM lic_plans WHERE id = ?').get(l.plan_id) : null;
    const base = db.prepare('SELECT * FROM lic_royalty_bases WHERE licensee_id = ? AND month = ? AND company_id = ?').get(l.id, month, cid);
    const mensal = p?.monthly_fee_cents ?? null;
    const iniciou = !!l.contract_start && l.contract_start.slice(0, 7) === month;
    const adesao = iniciou ? (p?.adhesion_fee_cents ?? null) : 0;
    let royalty = null; let royaltyTxt;
    if (p?.royalty_pct == null) royaltyTxt = P22;
    else if (!base) royaltyTxt = 'informe a base do mês';
    else { royalty = Math.round(base.base_cents * p.royalty_pct / 100); royaltyTxt = money(royalty); }
    const partes = [mensal, adesao, royalty];
    return {
      id: l.id, name: l.nome_fantasia || l.razao_social, plan_name: p?.name || null,
      monthly_fee_cents: mensal, monthly_fee_text: money(mensal) || P22,
      adhesion_fee_cents: iniciou ? adesao : null, adhesion_fee_text: iniciou ? (money(adesao) || P22) : '—',
      royalty_pct: p?.royalty_pct ?? null, royalty_base_label: p?.royalty_base || null,
      base_cents: base?.base_cents ?? null, base_note: base?.note || null, royalty_cents: royalty, royalty_text: royaltyTxt,
      total_cents: partes.reduce((s, x) => s + (x || 0), 0), complete: partes.every((x) => x != null),
    };
  });
  return {
    month, list,
    total_cents: list.reduce((s, x) => s + x.total_cents, 0), incompletos: list.filter((x) => !x.complete).length,
    note: 'Relatório apenas informativo: nenhuma cobrança, conta a receber ou lançamento é gerado. Valores, percentuais, base e forma de cobrança dependem do modelo comercial, que a SAL ainda vai definir; a base do mês é a que a equipe informou.',
  };
}

/** Informa (ou limpa, com base vazia) a base do royalty de um licenciado no mês. */
export function saveBase(cid, actor, licenseeId, mes, b = {}) {
  const u = pessoa(actor, 'gerenciar');
  const month = mesOk(mes);
  const l = db.prepare('SELECT id, status FROM lic_licensees WHERE id = ? AND company_id = ?').get(Number(licenseeId), cid);
  if (!l) throw fail('NAO_ENCONTRADO', 'Licenciado não encontrado', 404);
  const cents = centsDe(b.base);
  const antes = db.prepare('SELECT base_cents FROM lic_royalty_bases WHERE licensee_id = ? AND month = ?').pluck().get(l.id, month) ?? null;
  if (cents == null) db.prepare('DELETE FROM lic_royalty_bases WHERE licensee_id = ? AND month = ?').run(l.id, month); // limpa a informação do mês (histórico na auditoria)
  else {
    db.prepare(`INSERT INTO lic_royalty_bases (company_id, licensee_id, month, base_cents, note, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(licensee_id, month) DO UPDATE SET base_cents = excluded.base_cents, note = excluded.note, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
      .run(cid, l.id, month, cents, String(b.note || '').trim().slice(0, 300) || null, u.id, now());
  }
  audit(cid, { type: 'user', id: u.id }, 'licenciamento.royalty_base', 'lic_licensee', l.id, { mes: month, de: antes, para: cents });
  return monthlyDue(cid, actor, month);
}

const cell = (v) => { const s = String(v ?? ''); return /[;"\n\r]/.test(s) || /^[=+\-@]/.test(s) ? `"${s.replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"` : s; };
export function monthlyDueCsv(cid, actor, mes) {
  const r = monthlyDue(cid, actor, mes);
  const n = (c) => (c == null ? '' : (c / 100).toFixed(2).replace('.', ','));
  const head = ['Licenciado', 'Plano', 'Mensalidade (R$)', 'Adesão (R$)', 'Royalty %', 'Base do royalty', 'Base do mês (R$)', 'Royalty (R$)', 'Total calculável (R$)', 'Pendências'];
  const lines = r.list.map((x) => [x.name, x.plan_name || '', x.monthly_fee_cents == null ? P22 : n(x.monthly_fee_cents), x.adhesion_fee_text === '—' ? '' : (x.adhesion_fee_cents == null ? P22 : n(x.adhesion_fee_cents)),
    x.royalty_pct == null ? P22 : String(x.royalty_pct).replace('.', ','), x.royalty_base_label || '', n(x.base_cents), x.royalty_cents == null ? x.royalty_text : n(x.royalty_cents), n(x.total_cents),
    x.complete ? '' : 'valores a definir/informar'].map(cell).join(';'));
  lines.push(['TOTAL', '', '', '', '', '', '', '', n(r.total_cents), r.incompletos ? `${r.incompletos} licenciado(s) com valor a definir` : ''].map(cell).join(';'));
  lines.push(cell(r.note));
  audit(cid, { type: 'user', id: actor.user.id }, 'licenciamento.royalties_csv', 'lic_licensee', null, { mes: r.month, linhas: r.list.length });
  return { name: `licenciamento-devido-${r.month}.csv`, csv: `\ufeff${[head.join(';'), ...lines].join('\r\n')}\r\n` };
}

export function licRoyaltiesRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = () => 1; // o licenciamento é da matriz: os dados ficam na empresa 1 (outras empresas recebem 403 em pessoa())
  const wrap = (fn) => (req, res) => {
    try { res.json(fn(req)); } catch (err) {
      const status = err instanceof PermissionError ? 403 : err.status || 400;
      res.status(status).json({ error: err.message, code: err.code || null });
    }
  };
  r.get('/devido', auth, wrap((req) => monthlyDue(cid(req), actor(req), String(req.query.mes || ''))));
  r.put('/devido/:id/base', auth, wrap((req) => saveBase(cid(req), actor(req), req.params.id, String(req.body?.mes || ''), req.body || {})));
  r.get('/devido.csv', auth, (req, res) => {
    try {
      const f = monthlyDueCsv(cid(req), actor(req), String(req.query.mes || ''));
      res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${f.name}"`, 'Cache-Control': 'private, no-store' });
      res.send(f.csv);
    } catch (err) { res.status(err instanceof PermissionError ? 403 : err.status || 400).json({ error: err.message, code: err.code || null }); }
  });
  return r;
}
