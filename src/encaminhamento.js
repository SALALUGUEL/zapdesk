// Encaminhamento por setor: etapa 1 da reestruturação do robô (aprovada). Três peças, sem mudar nenhum fluxo atual:
//  1) Protocolos por prefixo (COM-000001, LIC-000001…), numerados sem repetir nem pular, dentro de uma transação.
//  2) Caixa de saída: cada mensagem tem um status verdadeiro. "enviado" só quando o WhatsApp devolve o identificador
//     da mensagem; "entregue" só com o recibo que o próprio WhatsApp manda. Quando não sai, guarda o motivo e tenta
//     de novo até o limite. Nunca reenvia sozinha uma mensagem que pode ter chegado.
//  3) Cadastro de grupo e responsável por setor (Ajustes › Setores e robô).
// Quem decide quando encaminhar é o fluxo que chama enfileirar(). Nesta etapa, nenhum fluxo chama.
import { db } from './db.js';
import { migration } from './core/migrate.js';
import { bus } from './chats.js';
import { destinoJid } from './manutencao.js'; // o import também faz as migrações 015–017 (que o cadastro usa) rodarem antes da 018

export const LIMITE_TENTATIVAS = 3;   // envios que não deram certo antes de marcar "falhou"
const PRAZO_ENVIO_MS = 60000;         // sem resposta do WhatsApp nesse tempo, a mensagem pode ter chegado: vai para "falhou"
const MEMORIA_RECIBO_MS = 120000;     // recibo que chega antes de gravarmos o identificador da mensagem fica guardado por este tempo
const PREFIXO_RESERVADO = 'MNT';      // protocolo da manutenção: numerado pelo próprio agendamento
const RE_PREFIXO = /^[A-Z]{2,4}$/;
const agora = () => Math.floor(Date.now() / 1000);

migration('018_encaminhamento', (d) => {
  d.exec(`
    CREATE TABLE IF NOT EXISTS encaminhamento_setores (
      department_id INTEGER PRIMARY KEY REFERENCES departments(id) ON DELETE CASCADE,
      prefixo TEXT UNIQUE,
      grupo_jid TEXT,
      responsavel TEXT,
      responsavel_contato TEXT,
      atualizado_em INTEGER
    );
    CREATE TABLE IF NOT EXISTS protocolos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      codigo TEXT NOT NULL UNIQUE,
      prefixo TEXT NOT NULL,
      numero INTEGER NOT NULL,
      department_id INTEGER,
      origem TEXT,
      criado_em INTEGER NOT NULL,
      UNIQUE (prefixo, numero)
    );
    CREATE TABLE IF NOT EXISTS caixa_saida (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      chave TEXT NOT NULL UNIQUE,
      department_id INTEGER,
      protocolo TEXT,
      destino TEXT,
      texto TEXT NOT NULL,
      status TEXT NOT NULL,
      tentativas INTEGER NOT NULL DEFAULT 0,
      ultimo_erro TEXT,
      msg_id TEXT,
      recibo INTEGER,
      criado_em INTEGER NOT NULL,
      atualizado_em INTEGER NOT NULL,
      enviado_em INTEGER,
      entregue_em INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_caixa_status ON caixa_saida (status, id);
    CREATE INDEX IF NOT EXISTS idx_caixa_msg ON caixa_saida (msg_id);`);
});

// ---------- protocolos ----------

/** Próximo protocolo do prefixo (COM-000001, COM-000002…). Dentro de uma transação: não repete nem pula número. */
export function gerarProtocolo({ prefixo, departmentId = null, origem = 'sistema' } = {}) {
  const p = String(prefixo || '').trim().toUpperCase();
  if (!RE_PREFIXO.test(p)) throw new Error('Prefixo de protocolo inválido: use de 2 a 4 letras (ex.: COM)');
  if (p === PREFIXO_RESERVADO) throw new Error('MNT é reservado para o agendamento de manutenção');
  return db.transaction(() => {
    const { n } = db.prepare('SELECT COALESCE(MAX(numero), 0) + 1 AS n FROM protocolos WHERE prefixo = ?').get(p);
    const codigo = `${p}-${String(n).padStart(6, '0')}`;
    db.prepare('INSERT INTO protocolos (codigo, prefixo, numero, department_id, origem, criado_em) VALUES (?, ?, ?, ?, ?, ?)')
      .run(codigo, p, n, departmentId, origem, agora());
    return codigo;
  })();
}

// ---------- cadastro de grupo e responsável por setor ----------

// Prefixos da proposta aprovada. Só entram se estiverem livres. Não são grupos nem números: são o começo do protocolo.
const SUGESTOES = [[/\bcomercial\b/, 'COM'], [/licita/, 'LIC'], [/financeiro/, 'FIN'], [/frota/, 'FRO'], [/recursos humanos|\brh\b/, 'RH'], [/juridic/, 'JUR']];
const semAcento = (s) => String(s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Cria a linha de cadastro dos setores de primeiro nível que ainda não têm uma. A manutenção fica de fora: ela tem o próprio destino. */
export function garantirCadastro() {
  const setores = db.prepare('SELECT id, name FROM departments WHERE parent_id IS NULL AND intake IS NULL ORDER BY position, id').all();
  const existentes = db.prepare('SELECT department_id, prefixo FROM encaminhamento_setores').all();
  const tem = new Set(existentes.map((e) => e.department_id));
  const usados = new Set(existentes.map((e) => e.prefixo).filter(Boolean));
  for (const s of setores) {
    if (tem.has(s.id)) continue;
    const sugerido = SUGESTOES.find(([re]) => re.test(semAcento(s.name)))?.[1];
    const prefixo = sugerido && !usados.has(sugerido) ? sugerido : null;
    if (prefixo) usados.add(prefixo);
    db.prepare('INSERT INTO encaminhamento_setores (department_id, prefixo, atualizado_em) VALUES (?, ?, ?)').run(s.id, prefixo, agora());
  }
}

/** Cadastro que vale para um departamento. Subsetor usa o cadastro do setor de cima. */
function cadastroDoSetor(departmentId) {
  if (departmentId == null) return null;
  return db.prepare(`SELECT d.id, d.name, s.prefixo, s.grupo_jid FROM departments d
    LEFT JOIN encaminhamento_setores s ON s.department_id = COALESCE(d.parent_id, d.id)
    WHERE d.id = ?`).get(departmentId) || null;
}

/** Grava o cadastro do setor de uma vez (prefixo, grupo, responsável e contato). Valida tudo antes de gravar. */
export function salvarSetor(departmentId, corpo = {}) {
  garantirCadastro();
  const dep = db.prepare('SELECT id, parent_id, intake FROM departments WHERE id = ?').get(departmentId);
  if (!dep || dep.intake) throw new Error('Setor não encontrado');
  if (dep.parent_id) throw new Error('Este é um subsetor: o grupo e o prefixo são os do setor de cima');
  const prefixo = String(corpo.prefixo ?? '').trim().toUpperCase() || null;
  if (prefixo && !RE_PREFIXO.test(prefixo)) throw new Error('O prefixo tem de 2 a 4 letras (ex.: COM)');
  if (prefixo === PREFIXO_RESERVADO) throw new Error('MNT é reservado para o agendamento de manutenção');
  const outro = prefixo && db.prepare(`SELECT d.name FROM encaminhamento_setores s JOIN departments d ON d.id = s.department_id
    WHERE s.prefixo = ? AND s.department_id != ?`).get(prefixo, dep.id);
  if (outro) throw new Error(`O prefixo ${prefixo} já é usado pelo setor ${outro.name}`);
  const grupo = String(corpo.grupo_jid ?? '').trim() || null;
  if (grupo && (!/@g\.us$/.test(grupo) || !db.prepare('SELECT 1 FROM chats WHERE id = ?').get(grupo))) {
    throw new Error('Escolha um grupo da lista (o grupo precisa já ter conversado com o ZapDesk)');
  }
  const responsavel = String(corpo.responsavel ?? '').trim() || null;
  if (responsavel && responsavel.length > 80) throw new Error('O nome do responsável pode ter até 80 letras');
  const contatoDigitado = String(corpo.responsavel_contato ?? '').trim();
  const contato = contatoDigitado ? destinoJid(contatoDigitado) : null;
  if (contatoDigitado && !contato?.endsWith('@s.whatsapp.net')) throw new Error('Contato do responsável inválido: informe DDD + número (ex.: 67 99999-0000)');
  db.prepare(`INSERT INTO encaminhamento_setores (department_id, prefixo, grupo_jid, responsavel, responsavel_contato, atualizado_em)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(department_id) DO UPDATE SET prefixo = excluded.prefixo, grupo_jid = excluded.grupo_jid,
      responsavel = excluded.responsavel, responsavel_contato = excluded.responsavel_contato, atualizado_em = excluded.atualizado_em`)
    .run(dep.id, prefixo, grupo, responsavel, contato, agora());
}

// ---------- caixa de saída ----------

/** Põe uma mensagem na caixa do setor. A mesma chave nunca entra duas vezes: reprocessar não duplica. */
export function enfileirar({ chave, departmentId = null, protocolo = null, texto }) {
  const corpo = String(texto ?? '').trim();
  if (!chave) throw new Error('Falta a chave da mensagem');
  if (!corpo) throw new Error('Mensagem vazia');
  const t = agora();
  const r = db.prepare(`INSERT OR IGNORE INTO caixa_saida (chave, department_id, protocolo, texto, status, criado_em, atualizado_em)
    VALUES (?, ?, ?, ?, 'pendente', ?, ?)`).run(String(chave), departmentId, protocolo, corpo, t, t);
  return { criado: r.changes === 1, item: db.prepare('SELECT * FROM caixa_saida WHERE chave = ?').get(String(chave)) };
}

let enviarMensagem = null;      // (jid, texto) => mensagem enviada pelo WhatsApp (wa.sendText)
let conectado = () => false;
let prazoMs = PRAZO_ENVIO_MS;

/** Liga a caixa ao envio do WhatsApp. Separado para o módulo poder ser testado sem conexão. */
export function configurarEnvio({ enviar, conectado: estaConectado, prazo = PRAZO_ENVIO_MS }) {
  enviarMensagem = enviar;
  conectado = estaConectado;
  prazoMs = prazo;
}

let rodando = null;                  // rodada da caixa em andamento
let envios = 0;                      // envios em andamento: recibos que chegam agora podem ser deles
const recibosAntecipados = new Map();

const mudarStatus = (id, status) => db.prepare('UPDATE caixa_saida SET status = ?, atualizado_em = ? WHERE id = ? AND status != ?')
  .run(status, agora(), id, status);

/** Passa pela caixa e envia o pendente ao grupo de cada setor. Se já estiver rodando, espera a rodada atual: não envia duas vezes. */
export function processarCaixa() {
  if (!rodando) rodando = executarCaixa().catch((err) => console.error('caixa de saída:', err)).finally(() => { rodando = null; });
  return rodando;
}

async function executarCaixa() {
  if (!enviarMensagem) return;
  const fila = db.prepare("SELECT id FROM caixa_saida WHERE status IN ('pendente', 'sem_destino') ORDER BY id LIMIT 200").all();
  for (const { id } of fila) {
    const item = db.prepare('SELECT id, department_id, texto, status FROM caixa_saida WHERE id = ?').get(id);
    if (!item || !['pendente', 'sem_destino'].includes(item.status)) continue;
    const grupo = cadastroDoSetor(item.department_id)?.grupo_jid || null;
    if (!grupo) { mudarStatus(item.id, 'sem_destino'); continue; }
    if (!conectado()) { mudarStatus(item.id, 'pendente'); continue; }
    await enviarItem(item, grupo);
  }
}

async function enviarItem(item, grupo) {
  let enviado;
  envios++;
  try {
    enviado = await comPrazo(enviarMensagem(grupo, item.texto), prazoMs);
  } catch (err) {
    if (err?.prazo) return marcarIncerto(item.id, 'o WhatsApp não respondeu a tempo: a mensagem pode ter chegado, confira no grupo antes de reenviar');
    return marcarErro(item.id, err?.message || 'falha ao enviar'); // não saiu: conta a tentativa
  } finally {
    envios--;
  }
  const msgId = enviado?.key?.id;
  if (!msgId) return marcarIncerto(item.id, 'o WhatsApp não confirmou o envio: confira no grupo antes de reenviar');
  const t = agora();
  db.prepare(`UPDATE caixa_saida SET status = 'enviado', destino = ?, msg_id = ?, tentativas = tentativas + 1,
    ultimo_erro = NULL, enviado_em = ?, atualizado_em = ? WHERE id = ?`).run(grupo, msgId, t, t, item.id);
  const antecipado = recibosAntecipados.get(msgId); // o recibo pode ter chegado antes de gravarmos o identificador
  if (antecipado) { recibosAntecipados.delete(msgId); registrarRecibo(antecipado); }
}

function comPrazo(promessa, ms) {
  let relogio;
  const prazo = new Promise((_, recusa) => {
    relogio = setTimeout(() => recusa(Object.assign(new Error('prazo esgotado'), { prazo: true })), ms);
  });
  return Promise.race([promessa, prazo]).finally(() => clearTimeout(relogio));
}

/** Não saiu: a tentativa conta; volta para pendente, ou vira falhou no limite. */
function marcarErro(id, motivo) {
  db.prepare(`UPDATE caixa_saida SET status = CASE WHEN tentativas + 1 >= ? THEN 'falhou' ELSE 'pendente' END,
    tentativas = tentativas + 1, ultimo_erro = ?, atualizado_em = ? WHERE id = ?`).run(LIMITE_TENTATIVAS, motivo, agora(), id);
}

/** Talvez tenha saído: não reenvia sozinha (evita duplicar). Fica falhou, com o aviso para conferir no grupo. */
function marcarIncerto(id, motivo) {
  db.prepare("UPDATE caixa_saida SET status = 'falhou', tentativas = tentativas + 1, ultimo_erro = ?, atualizado_em = ? WHERE id = ?")
    .run(motivo, agora(), id);
}

function guardarAntecipado(r) {
  const limite = Date.now() - MEMORIA_RECIBO_MS;
  for (const [id, v] of recibosAntecipados) if (v.em < limite) recibosAntecipados.delete(id);
  recibosAntecipados.set(r.id, { ...r, em: Date.now() });
}

/** Recibo do WhatsApp (chega pelo barramento 'wa:ack'): 2 = servidor, 3 = entregue, 4 = lida, -1 = recusada. */
export function registrarRecibo({ id, status, code } = {}) {
  if (!id) return;
  const item = db.prepare('SELECT id, status FROM caixa_saida WHERE msg_id = ?').get(id);
  if (!item) {
    if (envios > 0) guardarAntecipado({ id, status, code });
    return;
  }
  const t = agora();
  if (status >= 3) {
    db.prepare(`UPDATE caixa_saida SET status = 'entregue', recibo = MAX(COALESCE(recibo, 0), ?), entregue_em = COALESCE(entregue_em, ?),
      ultimo_erro = NULL, atualizado_em = ? WHERE id = ? AND status IN ('enviado', 'entregue')`).run(status, t, t, item.id);
  } else if (status === 2) {
    db.prepare("UPDATE caixa_saida SET recibo = MAX(COALESCE(recibo, 0), 2), atualizado_em = ? WHERE id = ? AND status = 'enviado'").run(t, item.id);
  } else if (status === -1 && item.status === 'enviado') {
    // O WhatsApp recusou depois de aceitar: a tentativa conta; volta para a fila (ou falha, no limite)
    db.prepare(`UPDATE caixa_saida SET status = CASE WHEN tentativas >= ? THEN 'falhou' ELSE 'pendente' END,
      msg_id = NULL, recibo = NULL, enviado_em = NULL, ultimo_erro = ?, atualizado_em = ? WHERE id = ? AND status = 'enviado'`)
      .run(LIMITE_TENTATIVAS, `o WhatsApp recusou a mensagem${code ? ` (código ${code})` : ''}`, t, item.id);
    processarCaixa();
  }
}

let iniciado = false;
/** Liga a caixa no servidor: passa pelo pendente a cada 30 s, quando o WhatsApp conecta e quando chega um recibo. */
export function iniciarCaixa() {
  if (iniciado) return;
  iniciado = true;
  bus.on('wa:ack', (r) => { try { registrarRecibo(r); } catch (err) { console.error('recibo do WhatsApp:', err); } });
  bus.on('wa:status', (s) => { if (s?.status === 'conectado') processarCaixa(); });
  setInterval(() => processarCaixa(), 30000).unref();
}

// ---------- tela de Ajustes › Setores e robô ----------

/** O que a tela mostra: setores com cadastro, grupos conhecidos, situação do WhatsApp, resumo e a caixa (últimas 100). */
export function painel() {
  garantirCadastro();
  const grupos = db.prepare("SELECT id, name FROM chats WHERE id LIKE '%@g.us' ORDER BY name").all();
  const nomeDoGrupo = new Map(grupos.map((g) => [g.id, g.name || g.id]));
  const setores = db.prepare(`SELECT d.id, d.name, d.position, d.active, s.prefixo, s.grupo_jid, s.responsavel, s.responsavel_contato
    FROM departments d LEFT JOIN encaminhamento_setores s ON s.department_id = d.id
    WHERE d.parent_id IS NULL AND d.intake IS NULL ORDER BY d.position, d.id`).all().map((s) => ({
    ...s,
    active: !!s.active,
    grupo_nome: s.grupo_jid ? nomeDoGrupo.get(s.grupo_jid) || s.grupo_jid : null,
    contato: s.responsavel_contato ? s.responsavel_contato.replace(/@.*$/, '').replace(/^55/, '') : '',
  }));
  const resumo = Object.fromEntries(db.prepare('SELECT status, COUNT(*) AS n FROM caixa_saida GROUP BY status').all().map((r) => [r.status, r.n]));
  const itens = db.prepare(`SELECT c.id, c.protocolo, c.texto, c.status, c.tentativas, c.ultimo_erro, c.recibo, c.criado_em, c.entregue_em, d.name AS setor
    FROM caixa_saida c LEFT JOIN departments d ON d.id = c.department_id ORDER BY c.id DESC LIMIT 100`).all();
  return { setores, grupos, conectado: !!conectado(), resumo, itens };
}

/** Mensagem de teste para o grupo do setor. Não usa número de protocolo. */
export async function testarSetor(departmentId) {
  garantirCadastro();
  const dep = db.prepare('SELECT id, parent_id, intake FROM departments WHERE id = ?').get(departmentId);
  if (!dep || dep.intake) throw new Error('Setor não encontrado');
  const raiz = dep.parent_id ?? dep.id;
  const setor = cadastroDoSetor(raiz);
  if (!setor?.grupo_jid) throw new Error('Escolha o grupo deste setor antes de testar');
  const { item } = enfileirar({
    chave: `teste:${raiz}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`,
    departmentId: raiz,
    texto: `Teste do ZapDesk: encaminhamento do setor ${setor.name}. Esta mensagem não tem protocolo e pode ser ignorada.`,
  });
  await processarCaixa();
  return db.prepare('SELECT * FROM caixa_saida WHERE id = ?').get(item.id);
}

/** Põe de volta na fila uma mensagem que falhou. Só para "falhou": quem reenvia confirma que ela pode ser mandada de novo. */
export async function reenviar(itemId) {
  const item = db.prepare('SELECT id, status FROM caixa_saida WHERE id = ?').get(itemId);
  if (!item) throw new Error('Mensagem não encontrada');
  if (item.status !== 'falhou') throw new Error('Só dá para reenviar mensagens que falharam');
  db.prepare("UPDATE caixa_saida SET status = 'pendente', tentativas = 0, ultimo_erro = NULL, atualizado_em = ? WHERE id = ?").run(agora(), itemId);
  await processarCaixa();
  return db.prepare('SELECT * FROM caixa_saida WHERE id = ?').get(itemId);
}
