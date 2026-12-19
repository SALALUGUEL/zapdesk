// ---------------------------------------------------------------------------
// Pesquisa de satisfação POR CANAL — migração 119_atendimento_pesquisa_canal (frente Comercial/Financeiro/Portais r4).
// Reaproveita os canais de src/atendimento-canais.js (112): WhatsApp (número conectado) e chat do site.
//
// Cada canal escolhe: "geral" (segue Ajustes › Robô › "Pedir uma nota de 1 a 5 ao finalizar", como sempre),
// "ligada" (pede a nota neste canal mesmo com o ajuste geral desligado) ou "desligada" (não pede neste canal).
// Sem escolha = "geral": o robô se comporta exatamente como antes. A mensagem e o agradecimento continuam os do
// ajuste geral (o sistema não cria texto); ligar exige a mensagem da pesquisa preenchida. Grupos nunca recebem.
// O relatório do atendimento já separa as notas por canal (src/atendimento-avancado.js).
//
// Permissão: atendimento.gerir (HUMAN_ONLY, já existente), só na empresa do atendimento (as demais: 404).
// O Lion não configura nada aqui. Documentação: docs/ATENDIMENTO.md (seção "Pesquisa de satisfação por canal").
// ---------------------------------------------------------------------------
import express from 'express';
import { db, getSetting } from './db.js';
import { migration } from './core/migrate.js';
import { audit, companyOf } from './core/tenancy.js';
import { can } from './core/permissions.js';
import { ATD_COMPANY, CANAIS_HORARIO, canalDoChat } from './atendimento-canais.js';

migration('119_atendimento_pesquisa_canal', (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS atd_channel_survey (
    company_id INTEGER NOT NULL,
    canal TEXT NOT NULL,                       -- whatsapp | site
    mode TEXT NOT NULL DEFAULT 'geral',        -- geral | ligada | desligada
    updated_by INTEGER, updated_at INTEGER,
    PRIMARY KEY (company_id, canal)
  )`);
});

export const MODOS = { geral: 'Segue o ajuste geral do robô', ligada: 'Ligada neste canal', desligada: 'Desligada neste canal' };
const nowS = () => Math.floor(Date.now() / 1000);

class PesquisaError extends Error { constructor(msg, status = 400, code = 'INVALIDO') { super(msg); this.status = status; this.code = code; } }
function gestor(actor) {
  if (!actor || actor.type !== 'user' || !actor.user) throw new PesquisaError('Somente pessoas configuram o atendimento (o Lion não tem acesso).', 403, 'SEM_PERMISSAO');
  if (companyOf(actor.user) !== ATD_COMPANY) throw new PesquisaError('O atendimento (WhatsApp e chat do site) é da empresa principal.', 404, 'NAO_ENCONTRADO');
  if (!can(actor, 'atendimento.gerir')) throw new PesquisaError('Sem permissão: Atendimento — SLA, distribuição, motivos e relatórios.', 403, 'SEM_PERMISSAO');
}
const modoDe = (canal) => db.prepare('SELECT mode FROM atd_channel_survey WHERE company_id = ? AND canal = ?').pluck().get(ATD_COMPANY, canal) || 'geral';
const geralLigada = () => getSetting('rating_enabled') === '1';

/**
 * O robô pede a nota nesta conversa? `geral` = o ajuste geral (rating_enabled). Sem escolha no canal: o geral.
 * Grupos: nunca. Nunca lança (em erro, vale o geral — igual a antes).
 */
export function pesquisaNoCanal(chatId, geral = geralLigada()) {
  try {
    const canal = canalDoChat(chatId);
    if (!canal) return false;
    const m = modoDe(canal);
    if (m === 'ligada') return !!String(getSetting('msg_rating') || '').trim();
    if (m === 'desligada') return false;
    return !!geral;
  } catch (err) {
    console.error('Atendimento (pesquisa por canal):', err.message);
    return !!geral;
  }
}

function shape(canal) {
  const mode = modoDe(canal);
  const geral = geralLigada();
  const temMsg = !!String(getSetting('msg_rating') || '').trim();
  const efetiva = mode === 'ligada' ? temMsg : mode === 'desligada' ? false : geral;
  return { canal, nome: CANAIS_HORARIO[canal], mode, mode_label: MODOS[mode], efetiva };
}

export function listPesquisa(actor) {
  gestor(actor);
  return { geral: geralLigada(), tem_mensagem: !!String(getSetting('msg_rating') || '').trim(), modos: MODOS, list: Object.keys(CANAIS_HORARIO).map(shape) };
}

export function savePesquisa(actor, canal, mode) {
  gestor(actor);
  if (!Object.hasOwn(CANAIS_HORARIO, canal)) throw new PesquisaError('Canal inválido (whatsapp ou site).', 404, 'NAO_ENCONTRADO');
  if (!Object.hasOwn(MODOS, mode)) throw new PesquisaError('Escolha: geral, ligada ou desligada.');
  if (mode === 'ligada' && !String(getSetting('msg_rating') || '').trim()) throw new PesquisaError('Escreva a mensagem da pesquisa em Ajustes › Robô antes de ligar (o sistema não usa texto padrão).');
  const de = modoDe(canal);
  db.prepare(`INSERT INTO atd_channel_survey (company_id, canal, mode, updated_by, updated_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(company_id, canal) DO UPDATE SET mode = excluded.mode, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
    .run(ATD_COMPANY, canal, mode, actor.user.id, nowS());
  audit(ATD_COMPANY, { type: 'user', id: actor.user.id }, 'atendimento.pesquisa_canal', 'atd_channel_survey', canal, { de, para: mode });
  return shape(canal);
}

// Rotas (/api/atendimento, junto com src/atendimento-canais.js)
export function atendimentoPesquisaRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Atendimento (pesquisa por canal):', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  r.get('/pesquisa-canal', auth, wrap((req) => listPesquisa(actor(req))));
  r.put('/pesquisa-canal/:canal', auth, wrap((req) => savePesquisa(actor(req), req.params.canal, String(req.body?.mode || ''))));
  return r;
}
