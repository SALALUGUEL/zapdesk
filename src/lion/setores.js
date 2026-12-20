// ---------------------------------------------------------------------------
// 132 — Lion no atendimento: coleta dos dados mínimos e encaminhamento ao setor.
//
// Quando, durante a conversa com o Lion (WhatsApp ou chat do site), o assunto é de
// outro setor (financeiro, frota/assistência, jurídico) — ou o cliente pede uma
// pessoa do comercial —, o Lion pergunta só os dados mínimos do setor e passa a
// conversa para a FILA do setor que já existe (tabela departments, Ajustes › Setores
// e robô), com nota interna, protocolo do setor (se o setor tiver prefixo em
// encaminhamento_setores, migração 018), registro em lion_routings, no log do Lion
// (lion_assist_log) e na auditoria (lion.encaminhou).
//
// O Lion NUNCA resolve o assunto: não informa saldo, não negocia, não promete
// estorno, não emite 2ª via, não abre chamado de assistência por conta própria.
// Só coleta e encaminha; quem decide é uma pessoa do setor (HUMAN_ONLY).
// ---------------------------------------------------------------------------
import { db } from '../db.js';
import { migration } from '../core/migrate.js';
import { audit, companySetting } from '../core/tenancy.js';
import { gerarProtocolo } from '../encaminhamento.js';

migration('132_lion_assistente', (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS lion_assist_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    user_id INTEGER,                    -- quem pediu (painel); NULL no atendimento ao cliente
    channel TEXT NOT NULL,              -- painel | whatsapp | site
    kind TEXT NOT NULL,                 -- pergunta | recusa | encaminhamento
    module TEXT, tab TEXT,
    chat_id TEXT,
    question TEXT,                      -- até 500 caracteres
    answer TEXT,                        -- até 2000 caracteres
    status TEXT NOT NULL,               -- ok | bloqueado | erro | sem_ia
    detail TEXT,                        -- JSON sem dados sensíveis
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_lion_assist_company ON lion_assist_log(company_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_lion_assist_user ON lion_assist_log(company_id, user_id, created_at);
  CREATE TABLE IF NOT EXISTS lion_routings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    chat_id TEXT NOT NULL,
    channel TEXT NOT NULL,              -- whatsapp | site
    sector TEXT NOT NULL,               -- financeiro | frota | comercial | juridico
    department_id INTEGER,
    protocol TEXT,
    data_json TEXT NOT NULL DEFAULT '{}',
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_lion_routings ON lion_routings(company_id, created_at);`);
});

const now = () => Math.floor(Date.now() / 1000);

/** Setores que o Lion sabe encaminhar e os dados mínimos de cada um (a pergunta vai ao cliente como está). */
export const SETORES = {
  financeiro: {
    rotulo: 'Financeiro', re: /financeiro/i,
    campos: [['nome', 'seu *nome completo*'], ['documento', 'o *CPF ou CNPJ* do titular'], ['assunto', 'o que você precisa (ex.: 2ª via, pagamento, dúvida numa cobrança)']],
  },
  frota: {
    rotulo: 'Frota / Assistência', re: /frota|manuten|assist/i,
    campos: [['placa', 'a *placa* do carro'], ['local', 'onde você e o carro estão agora'], ['assunto', 'o que aconteceu (pane, pneu, acidente, chave, outro)']],
  },
  comercial: {
    rotulo: 'Comercial', re: /comercial|vendas/i,
    campos: [['nome', 'seu *nome*'], ['assunto', 'o que você precisa']],
  },
  juridico: {
    rotulo: 'Jurídico', re: /jur[ií]dic/i,
    campos: [['nome', 'seu *nome completo*'], ['documento', 'o *CPF ou CNPJ*'], ['assunto', 'o assunto (ex.: notificação recebida, processo, reclamação formal)']],
  },
};
export const ROTULO_CAMPO = { nome: 'Nome', documento: 'CPF/CNPJ', placa: 'Placa', local: 'Local', assunto: 'Assunto' };

const limpa = (v, max = 200) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
/** Junta o que já foi coletado com o que a IA leu agora (o mais recente vale; vazio não apaga). */
export function juntarDados(antes = {}, novos = {}) {
  const out = { ...antes };
  for (const k of Object.keys(ROTULO_CAMPO)) {
    let v = limpa(novos?.[k], k === 'assunto' ? 300 : 200);
    if (k === 'documento') v = v.replace(/\D/g, '');
    if (k === 'documento' && v && v.length !== 11 && v.length !== 14) v = ''; // CPF tem 11 dígitos, CNPJ 14
    if (k === 'placa') v = v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 7);
    if (v) out[k] = v;
  }
  return out;
}
export const faltando = (setor, dados = {}) => (SETORES[setor]?.campos || []).filter(([k]) => !dados[k]);

/** Setor do sistema (departments) para o assunto: ajuste lion_setor_<setor> da empresa ou o primeiro setor ativo com o nome certo. */
export function departamentoDoSetor(cid, setor) {
  const def = SETORES[setor];
  if (!def) return null;
  const fixo = Number(companySetting(cid, `lion_setor_${setor}`, 0)) || 0;
  const ativos = db.prepare('SELECT id, name FROM departments WHERE active = 1 ORDER BY position, id').all();
  if (fixo) { const d = ativos.find((x) => x.id === fixo); if (d) return d; }
  return ativos.find((x) => def.re.test(x.name)) || null;
}

/** Máscara do documento para notas e logs (só os 4 últimos dígitos ficam visíveis fora do registro do encaminhamento). */
const mascara = (doc) => (doc ? `•••${String(doc).slice(-4)}` : '');

/**
 * Encaminha a conversa ao setor. deps: { route(chatId, deptId), note(chatId, text) }.
 * resumo (140): resumo da conversa feito pela IA (ai.summarize), anexado à nota interna e gravado em lion_routings.summary.
 * Devolve { department, protocolo } — department null quando a empresa não tem esse setor (vai para a fila geral).
 */
export function encaminhar({ cid = 1, chatId, setor, dados = {}, canal = 'whatsapp', resumo = null }, { route, note }) {
  const def = SETORES[setor];
  if (!def) throw Object.assign(new Error('Setor desconhecido'), { code: 'SETOR_INVALIDO' });
  const dep = departamentoDoSetor(cid, setor);
  let protocolo = null;
  if (dep) {
    const pref = db.prepare("SELECT prefixo FROM encaminhamento_setores WHERE department_id = ? AND prefixo IS NOT NULL AND prefixo != ''").pluck().get(dep.id);
    if (pref) { try { protocolo = gerarProtocolo({ prefixo: pref, departmentId: dep.id, origem: 'lion' }); } catch (err) { console.error('Lion: protocolo do setor:', err.message); } }
  }
  const linhas = Object.keys(ROTULO_CAMPO).filter((k) => dados[k]).map((k) => `• ${ROTULO_CAMPO[k]}: ${dados[k]}`);
  const t = now();
  const resumoTxt = resumo ? String(resumo).replace(/\r/g, '').trim().slice(0, 1500) : ''; // 140: resumo da conversa (IA) anexado ao encaminhamento
  db.transaction(() => {
    const rid = db.prepare('INSERT INTO lion_routings (company_id, chat_id, channel, sector, department_id, protocol, data_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(cid, chatId, canal, setor, dep?.id ?? null, protocolo, JSON.stringify(dados), t).lastInsertRowid;
    if (resumoTxt) db.prepare('UPDATE lion_routings SET summary = ? WHERE id = ?').run(resumoTxt, rid); // coluna da migração 140_lion_gestao
    db.prepare(`INSERT INTO lion_assist_log (company_id, user_id, channel, kind, module, chat_id, question, answer, status, detail, created_at)
      VALUES (?, NULL, ?, 'encaminhamento', ?, ?, ?, ?, 'ok', ?, ?)`)
      .run(cid, canal, setor, chatId, limpa(dados.assunto, 500) || null, `Encaminhado para ${dep?.name || 'a fila geral'}${protocolo ? ` (${protocolo})` : ''}`,
        JSON.stringify({ department_id: dep?.id ?? null, protocolo, campos: Object.keys(dados).filter((k) => dados[k]), documento: mascara(dados.documento) || undefined, resumo: !!resumoTxt }), t);
  })();
  // auditoria sem dados pessoais: quem (Lion), o que (encaminhou), onde (empresa), para qual setor
  audit(cid, { type: 'lion' }, 'lion.encaminhou', 'chat', chatId, { setor, department_id: dep?.id ?? null, protocolo, canal });
  note(chatId, [`🦁 Lion encaminhou para ${dep ? `o setor *${dep.name}*` : 'a fila geral (setor não encontrado)'}${protocolo ? ` — protocolo ${protocolo}` : ''}.`, 'Dados informados pelo cliente (conferir):', ...linhas,
    ...(resumoTxt ? ['', '📝 Resumo da conversa (feito pela IA, conferir na conversa):', resumoTxt] : []),
    'O Lion não resolveu nem prometeu nada: a decisão é da equipe do setor.'].join('\n'));
  route(chatId, dep?.id ?? null);
  return { department: dep, protocolo };
}

/** Encaminhamentos da empresa (painel do Lion › Atividade). */
export function listarEncaminhamentos(cid, { limit = 50 } = {}) {
  return db.prepare(`SELECT r.id, r.chat_id, r.channel, r.sector, r.department_id, d.name AS department, r.protocol, r.summary, r.created_at
    FROM lion_routings r LEFT JOIN departments d ON d.id = r.department_id WHERE r.company_id = ? ORDER BY r.id DESC LIMIT ?`).all(cid, Math.min(200, Math.max(1, Number(limit) || 50)));
}
