// ---------------------------------------------------------------------------
// Avisos automáticos por WhatsApp: devolução amanhã, devolução atrasada, revisão do carro
// que está com o cliente, CNH vencendo, aniversário, solicitação do site esperando o cliente e lembrete de cobrança
// (Financeiro: antes de vencer e depois de vencido, com Pix, link e o boleto anexado) e contrato terminando (oferta de renovação).
// Cada aviso liga/desliga e tem texto próprio; cada um vai no máximo uma vez para o mesmo caso.
// Só envia no horário configurado e com o WhatsApp conectado. Documentação: docs/AVISOS.md
// ---------------------------------------------------------------------------
import { db, getSetting, setSetting } from './db.js';
import { migration } from './core/migrate.js';
import { normPhone } from './core/validate.js';

migration('031_avisos', (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS auto_notices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,
    ref TEXT NOT NULL,                  -- o caso (ex.: use:12:2026-12-20): impede mandar de novo
    phone TEXT, chat_id TEXT, name TEXT,
    body TEXT,
    status TEXT NOT NULL DEFAULT 'enviando', -- enviando | enviado | falhou | pulado
    error TEXT,
    created_at INTEGER NOT NULL,
    UNIQUE (kind, ref)
  );
  CREATE INDEX IF NOT EXISTS idx_auto_notices_at ON auto_notices(created_at);`);
});

export const KINDS = {
  devolucao_amanha: {
    label: 'Devolução chegando', icon: '🔑', days: 1, daysLabel: 'Avisar quantos dias antes', on: '1',
    help: 'Para quem está com um carro da frota (saída registrada em 🚗 Frota com WhatsApp).',
    msg: 'Olá, {nome}! Aqui é da SAL Locadora. Lembrete: a devolução do veículo *{veiculo}* (placa {placa}) está prevista para *{data}*.\nSe precisar prorrogar ou combinar o horário, é só responder esta mensagem. 🚗',
  },
  devolucao_atrasada: {
    label: 'Devolução atrasada', icon: '⏰', days: 1, daysLabel: 'Avisar quantos dias depois', on: '0',
    help: 'Uma vez só, quando o carro não voltou na data prevista.',
    msg: 'Olá, {nome}! Aqui é da SAL Locadora. A devolução do veículo *{veiculo}* (placa {placa}) estava prevista para *{data}* e ainda não foi registrada.\nPrecisa prorrogar? Responda esta mensagem para combinarmos.',
  },
  revisao_cliente: {
    label: 'Revisão do carro que está com o cliente', icon: '🔧', days: null, on: '1',
    help: 'Quando o carro locado chega perto da revisão (faltando 1.000 km ou 15 dias). Bom para locação mensal.',
    msg: 'Olá, {nome}! Aqui é da SAL Locadora. O veículo *{veiculo}* (placa {placa}) que está com você está chegando na revisão ({revisao}).\nVamos agendar? Responda esta mensagem com o melhor dia e horário.',
  },
  cnh_vencendo: {
    label: 'CNH vencendo', icon: '🪪', days: 30, daysLabel: 'Avisar quantos dias antes', on: '0',
    help: 'Clientes do CRM com a validade da CNH cadastrada.',
    msg: 'Olá, {nome}! Aqui é da SAL Locadora. Sua CNH vence em *{data}*. Para continuar alugando com a gente sem atraso, lembre de renovar e nos mandar a nova por aqui. 😉',
  },
  aniversario: {
    label: 'Aniversário', icon: '🎂', days: null, on: '0',
    help: 'Clientes do CRM com data de nascimento. Quem pediu para não receber mensagens (SAIR) fica de fora.',
    msg: 'Feliz aniversário, {nome}! 🎉 A equipe da SAL Locadora deseja um ótimo dia e um ano cheio de boas viagens.',
  },
  multa_prazo: {
    label: 'Multa: lembrete do prazo para indicar o condutor', icon: '🧾', days: 5, daysLabel: 'Avisar quantos dias antes do prazo', on: '1',
    help: 'Para multas avisadas ao cliente (🚗 Frota › Multas) que ainda esperam ele indicar o condutor.',
    msg: 'Olá, {nome}! Lembrete da SAL Locadora: o prazo para indicar o condutor da multa do veículo placa {placa} termina em *{data}*.\nResponda pela solicitação *{protocolo}* com nome, CPF e foto da CNH de quem dirigia.{link}',
  },
  cobranca_vencendo: {
    label: 'Cobrança: lembrete antes do vencimento', icon: '💰', days: 3, daysLabel: 'Avisar quantos dias antes', on: '1',
    help: 'Cobranças de clientes em aberto no 💰 Financeiro (marcadas para aparecer no site). Vai com o Pix, o link e o boleto/nota anexado.',
    msg: 'Olá, {nome}! Aqui é da SAL Locadora. Lembrete: *{descricao}* no valor de *{valor}* vence em *{data}*.{pix}{link}{minhaconta}\nSe já pagou, desconsidere. 😉',
  },
  cobranca_vencida: {
    label: 'Cobrança: vencida', icon: '🔔', days: 1, daysLabel: 'Avisar quantos dias depois do vencimento', on: '1',
    help: 'Uma vez só, quando a cobrança passou do vencimento e ainda não teve baixa no 💰 Financeiro.',
    msg: 'Olá, {nome}! Aqui é da SAL Locadora. Não identificamos o pagamento de *{descricao}* no valor de *{valor}*, vencido em *{data}*.{pix}{link}{minhaconta}\nSe já pagou, responda esta mensagem com o comprovante que damos baixa. Obrigado!',
  },
  contrato_vencendo: {
    label: 'Contrato terminando: oferecer renovação', icon: '📄', days: 5, daysLabel: 'Avisar quantos dias antes do fim', on: '0',
    help: 'Contratos aceitos ou assinados (Comercial › Contratos) cuja locação termina em breve e ainda sem pedido de renovação. Vai uma vez por contrato.',
    msg: 'Olá, {nome}! Aqui é da SAL Locadora. A locação do veículo *{veiculo}* (contrato {contrato}) termina em *{data}*.\nQuer renovar? É só responder esta mensagem que preparamos a renovação para você. 🚗',
  },
  solicitacao_aguardando: {
    label: 'Solicitação do site esperando o cliente', icon: '📥', days: 3, daysLabel: 'Depois de quantos dias sem resposta', on: '1',
    help: 'Solicitações em "Aguardando sua resposta" há alguns dias. Vai uma vez por resposta da equipe.',
    msg: 'Olá, {nome}! Sua solicitação *{protocolo}* ({tipo}) na SAL está aguardando sua resposta há {dias} dias.{link}\nSe já resolveu, é só nos avisar.',
  },
};
export const HOURS_DEFAULT = { start: 9, end: 18 };

const now = () => Math.floor(Date.now() / 1000);
const today = (t = now()) => new Date((t - 4 * 3600) * 1000).toISOString().slice(0, 10); // Cuiabá
const hourNow = (t = now()) => new Date((t - 4 * 3600) * 1000).getUTCHours();
const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const br = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
const first = (name) => { const n = String(name || '').trim().split(/\s+/)[0] || ''; return n ? n[0].toUpperCase() + n.slice(1).toLowerCase() : ''; };
const has = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
const fill = (tpl, vars) => String(tpl).replace(/\{(\w+)\}/g, (m, k) => (vars[k] != null ? String(vars[k]) : m)).replace(/Olá, !/g, 'Olá!').replace(/, !/g, '!');

// ---------------------------------------------------------------- configuração

export function avisosSettings() {
  const kinds = {};
  for (const [k, d] of Object.entries(KINDS)) {
    kinds[k] = {
      ...d,
      enabled: (getSetting(`aviso_${k}_on`) ?? d.on) === '1',
      message: getSetting(`aviso_${k}_msg`) || d.msg,
      default_message: d.msg,
      days: d.days == null ? null : Number(getSetting(`aviso_${k}_dias`)) || d.days,
    };
  }
  return {
    enabled: getSetting('avisos_on') === '1',
    hour_start: Number(getSetting('avisos_hora_inicio') ?? HOURS_DEFAULT.start) || HOURS_DEFAULT.start,
    hour_end: Number(getSetting('avisos_hora_fim') ?? HOURS_DEFAULT.end) || HOURS_DEFAULT.end,
    kinds,
  };
}

export function saveAvisosSettings(b = {}) {
  const fail = (msg) => Object.assign(new Error(msg), { status: 400 });
  const hs = b.hour_start !== undefined ? Number(b.hour_start) : null;
  const he = b.hour_end !== undefined ? Number(b.hour_end) : null;
  if (hs != null && !(hs >= 6 && hs <= 21)) throw fail('Horário de início entre 6 e 21 h');
  if (he != null && !(he >= 7 && he <= 22)) throw fail('Horário de fim entre 7 e 22 h');
  if ((hs ?? 0) >= (he ?? 24)) throw fail('O fim tem que ser depois do início');
  for (const [k, v] of Object.entries(b.kinds || {})) {
    if (!KINDS[k]) continue;
    if (v.message !== undefined && String(v.message).trim().length > 1000) throw fail(`${KINDS[k].label}: texto muito longo`);
    if (v.days !== undefined && KINDS[k].days != null && !(Number(v.days) >= 1 && Number(v.days) <= 90)) throw fail(`${KINDS[k].label}: dias entre 1 e 90`);
  }
  if (b.enabled !== undefined) setSetting('avisos_on', b.enabled ? '1' : '0');
  if (hs != null) setSetting('avisos_hora_inicio', String(hs));
  if (he != null) setSetting('avisos_hora_fim', String(he));
  for (const [k, v] of Object.entries(b.kinds || {})) {
    if (!KINDS[k]) continue;
    if (v.enabled !== undefined) setSetting(`aviso_${k}_on`, v.enabled ? '1' : '0');
    if (v.message !== undefined) { const m = String(v.message).trim(); setSetting(`aviso_${k}_msg`, m && m !== KINDS[k].msg ? m : ''); }
    if (v.days !== undefined && KINDS[k].days != null) setSetting(`aviso_${k}_dias`, String(Math.round(Number(v.days))));
  }
  return avisosSettings();
}

// ---------------------------------------------------------------- quem recebe

/** Casos de cada aviso que estão valendo agora (antes de tirar os já enviados). */
function candidates(kind, cfg, day) {
  const out = [];
  const car = (r) => [r.brand, r.model].filter(Boolean).join(' ') || r.plate;
  if ((kind === 'devolucao_amanha' || kind === 'devolucao_atrasada') && has('fleet_uses')) {
    const target = kind === 'devolucao_amanha' ? addDays(day, cfg.days) : addDays(day, -cfg.days);
    const rows = db.prepare(`SELECT u.id, u.customer_name, u.phone, u.end_date, v.plate, v.brand, v.model FROM fleet_uses u JOIN fleet_vehicles v ON v.id = u.vehicle_id
      WHERE u.company_id = 1 AND u.returned_at IS NULL AND u.kind IN ('locacao', 'substituto') AND u.phone IS NOT NULL AND u.end_date = ? AND u.start_date <= ?`).all(target, day);
    for (const r of rows) out.push({ ref: `use:${r.id}:${r.end_date}:${kind === 'devolucao_amanha' ? 'antes' : 'atraso'}`, phone: r.phone, name: r.customer_name,
      vars: { nome: first(r.customer_name), veiculo: car(r), placa: r.plate, data: br(r.end_date) } });
  }
  if (kind === 'revisao_cliente' && has('fleet_uses')) {
    const { alertsOf } = frota;
    const rows = db.prepare(`SELECT v.*, u.id AS use_id, u.customer_name, u.phone FROM fleet_uses u JOIN fleet_vehicles v ON v.id = u.vehicle_id
      WHERE u.company_id = 1 AND u.returned_at IS NULL AND u.kind IN ('locacao', 'substituto') AND u.phone IS NOT NULL AND u.start_date <= ?`).all(day);
    for (const r of rows) {
      const a = alertsOf({ ...r, id: r.id, _use: null }, day);
      if (!a.alerts.some((x) => x.kind === 'revisao' && x.level !== 'info')) continue;
      const n = a.next_revision;
      const rev = [n.km != null ? `${n.km.toLocaleString('pt-BR')} km` : null, n.date ? `até ${br(n.date)}` : null].filter(Boolean).join(' ou ');
      out.push({ ref: `rev:${r.id}:${n.km ?? ''}:${n.date ?? ''}`, phone: r.phone, name: r.customer_name, vars: { nome: first(r.customer_name), veiculo: car(r), placa: r.plate, revisao: rev } });
    }
  }
  if (kind === 'cnh_vencendo' && has('customers')) {
    const rows = db.prepare(`SELECT id, name, phone, cnh_expires FROM customers WHERE company_id = 1 AND anonymized_at IS NULL AND phone IS NOT NULL
      AND cnh_expires IS NOT NULL AND cnh_expires >= ? AND cnh_expires <= ?`).all(day, addDays(day, cfg.days));
    for (const r of rows) out.push({ ref: `cnh:${r.id}:${r.cnh_expires}`, phone: r.phone, name: r.name, vars: { nome: first(r.name), data: br(r.cnh_expires) } });
  }
  if (kind === 'aniversario' && has('customers')) {
    const rows = db.prepare(`SELECT id, name, phone, birth_date FROM customers WHERE company_id = 1 AND anonymized_at IS NULL AND phone IS NOT NULL
      AND type = 'pf' AND substr(birth_date, 6, 5) = ?`).all(day.slice(5));
    for (const r of rows) out.push({ ref: `niver:${r.id}:${day.slice(0, 4)}`, phone: r.phone, name: r.name, vars: { nome: first(r.name) } });
  }
  if (kind === 'multa_prazo' && has('fleet_fines')) {
    const track = portal.settings().track_url || '';
    for (const r of multas.finesAwaitingCustomer(day).filter((x) => x.indication_due <= addDays(day, cfg.days))) {
      out.push({ ref: `multa:${r.id}:${r.indication_due}`, phone: r.phone, name: r.customer_name,
        vars: { nome: first(r.customer_name), placa: r.plate, data: br(r.indication_due), protocolo: r.protocol || '', link: track && r.protocol ? `\n${track}?p=${r.protocol}` : '' } });
    }
  }
  if (kind === 'solicitacao_aguardando' && has('portal_requests')) {
    const limit = now() - cfg.days * 86400;
    const track = portal.settings().track_url || '';
    const rows = db.prepare(`SELECT id, protocol, type, name, phone, COALESCE(last_public_at, updated_at) AS since FROM portal_requests
      WHERE company_id = 1 AND status = 'aguardando_cliente' AND phone IS NOT NULL AND COALESCE(last_public_at, updated_at) <= ?`).all(limit);
    for (const r of rows) out.push({ ref: `sol:${r.id}:${r.since}`, phone: r.phone, name: r.name,
      vars: { nome: first(r.name), protocolo: r.protocol, tipo: portal.TYPES[r.type]?.label || r.type, dias: Math.floor((now() - r.since) / 86400), link: track ? `\nAcompanhe e responda em: ${track}?p=${r.protocol}` : '' } });
  }
  // régua de cobrança ligada (088, src/cobranca.js) substitui estes dois lembretes: nada sai em dobro
  const reguaOn = has('fin_dunning_config') && !!db.prepare('SELECT 1 FROM fin_dunning_config WHERE company_id = 1 AND enabled = 1').get();
  if ((kind === 'cobranca_vencendo' || kind === 'cobranca_vencida') && has('fin_entries') && !reguaOn) {
    const due = kind === 'cobranca_vencendo' ? addDays(day, cfg.days) : addDays(day, -cfg.days);
    for (const e of fin.billingDue(due)) {
      out.push({ ref: `fin:${e.id}:${e.due_date}:${kind === 'cobranca_vencendo' ? 'antes' : 'depois'}`, phone: e.phone, name: e.name,
        file: e.has_file ? { fin_entry: e.id } : null, vars: { nome: first(e.name), ...e.vars } });
    }
  }
  if (kind === 'contrato_vencendo' && has('contracts')) {
    // do início do dia de hoje até o fim do dia "hoje + N" (horário de Cuiabá)
    const from = Math.floor(Date.parse(`${day}T00:00:00-04:00`) / 1000);
    const to = Math.floor(Date.parse(`${addDays(day, cfg.days)}T23:59:59-04:00`) / 1000);
    for (const k of renov.expiringForNotice(1, from, to)) {
      const fim = today(k.end_at);
      out.push({ ref: `ctv:${k.id}:${fim}`, phone: k.phone, name: k.customer_name,
        vars: { nome: first(k.customer_name), veiculo: k.vehicle || 'locado', contrato: k.number, data: br(fim) } });
    }
  }
  return out;
}

// módulos opcionais (carregados sob demanda para não criar dependência circular)
let frota = null, portal = null, multas = null, fin = null, renov = null;
async function loadDeps() {
  frota ||= await import('./frota/store.js');
  portal ||= await import('./portal/store.js');
  multas ||= await import('./frota/multas.js');
  fin ||= await import('./financeiro.js');
  renov ||= await import('./contracts/renovacao.js');
}

/** O que seria enviado agora: casos válidos, com texto pronto, que ainda não foram mandados. */
export async function pending({ day = today() } = {}) {
  await loadDeps();
  const s = avisosSettings();
  const sent = db.prepare('SELECT 1 FROM auto_notices WHERE kind = ? AND ref = ?');
  const list = [];
  for (const [kind, cfg] of Object.entries(s.kinds)) {
    if (!cfg.enabled) continue;
    for (const c of candidates(kind, cfg, day)) {
      const phone = normPhone(c.phone);
      if (!phone || sent.get(kind, c.ref)) continue;
      list.push({ kind, label: cfg.label, icon: cfg.icon, ref: c.ref, phone, name: c.name, body: fill(cfg.message, c.vars), file: c.file || null });
    }
  }
  return list;
}

// ---------------------------------------------------------------- envio

let sender = null;
/** check(phone) → jid | null; send(jid, text) → envia e registra na conversa; optedOut(jid) → bool; connected() → bool;
 *  sendFile(jid, buffer, mime, name) → anexo (opcional; usado pelo lembrete de cobrança) */
export function setSender(s) { sender = s; }
/** O mesmo envio de WhatsApp, para ações humanas de outros módulos (ex.: enviar a fatura ao cliente). null = não configurado. */
export const getSender = () => sender;

let busy = false;
/** Envia os avisos pendentes (no horário e com o WhatsApp conectado). force: ignora o horário (botão "enviar agora"). */
export async function runAvisos({ force = false, max = 30, delayMs = [4000, 9000], t = now() } = {}) {
  const s = avisosSettings();
  if (!s.enabled) return { skipped: 'desligado' };
  if (!sender || !sender.connected()) return { skipped: 'whatsapp' };
  const h = hourNow(t);
  if (!force && (h < s.hour_start || h >= s.hour_end)) return { skipped: 'horario' };
  if (busy) return { skipped: 'ocupado' };
  busy = true;
  const res = { enviados: 0, falhas: 0, pulados: 0 };
  try {
    const list = (await pending({ day: today(t) })).slice(0, max);
    for (const [i, p] of list.entries()) {
      const id = db.prepare("INSERT OR IGNORE INTO auto_notices (kind, ref, phone, name, body, status, created_at) VALUES (?, ?, ?, ?, ?, 'enviando', ?)")
        .run(p.kind, p.ref, p.phone, p.name, p.body, now()).lastInsertRowid;
      if (!id) continue; // outro processo pegou
      try {
        const jid = await sender.check(p.phone);
        if (!jid) { db.prepare("UPDATE auto_notices SET status = 'pulado', error = 'número sem WhatsApp' WHERE id = ?").run(id); res.pulados += 1; continue; }
        if (sender.optedOut(jid)) { db.prepare("UPDATE auto_notices SET status = 'pulado', chat_id = ?, error = 'pediu para não receber mensagens' WHERE id = ?").run(jid, id); res.pulados += 1; continue; }
        await sender.send(jid, p.body);
        if (p.file?.fin_entry && sender.sendFile) {
          try { const f = fin.entryFileById(p.file.fin_entry); await sender.sendFile(jid, f.buffer, f.mime, f.name); } catch (err) { console.warn('Avisos: anexo da cobrança não enviado:', err.message); }
        }
        db.prepare("UPDATE auto_notices SET status = 'enviado', chat_id = ? WHERE id = ?").run(jid, id);
        res.enviados += 1;
      } catch (err) {
        db.prepare("UPDATE auto_notices SET status = 'falhou', error = ? WHERE id = ?").run(String(err.message || err).slice(0, 200), id);
        res.falhas += 1;
      }
      if (i < list.length - 1 && delayMs[1] > 0) await new Promise((r) => setTimeout(r, delayMs[0] + Math.random() * (delayMs[1] - delayMs[0])));
    }
  } finally { busy = false; }
  return res;
}

export function recentNotices(limit = 100) {
  return db.prepare('SELECT id, kind, phone, name, body, status, error, created_at FROM auto_notices ORDER BY id DESC LIMIT ?').all(Math.min(500, Number(limit) || 100))
    .map((r) => ({ ...r, label: KINDS[r.kind]?.label || r.kind, icon: KINDS[r.kind]?.icon || '' }));
}

/** Liga o envio automático (a cada 10 minutos). Chamado pelo servidor. */
export function startAvisos() {
  setInterval(() => runAvisos().catch((err) => console.error('Avisos automáticos:', err.message)), 10 * 60 * 1000).unref();
}
