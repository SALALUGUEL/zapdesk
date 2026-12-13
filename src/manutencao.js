// Agendamento de manutenção pelo WhatsApp e pelo chat do site.
// Um setor com o tipo "Agendar manutenção" (departments.intake = 'manutencao') faz o robô coletar o problema,
// o veículo e os dados de contato, gerar um protocolo (MNT-000123), guardar a solicitação e encaminhá-la para o
// número ou grupo configurado em Ajustes › Setores e robô. Depois a conversa vai para a fila desse setor.
import { db, getSetting } from './db.js';
import { migration, hasColumn } from './core/migrate.js';
import { anonymizeHooks } from './crm/hooks.js';

export const INTAKE_MANUTENCAO = 'manutencao';
export const TIPOS_PROBLEMA = ['Barulho', 'Luz de alerta no painel', 'Pneu ou roda', 'Freio', 'Motor ou não liga', 'Ar-condicionado', 'Vazamento', 'Outro'];

migration('015_manutencao', (d) => {
  if (!hasColumn('chats', 'manut_state')) d.exec('ALTER TABLE chats ADD COLUMN manut_state TEXT');
  if (!hasColumn('departments', 'intake')) d.exec('ALTER TABLE departments ADD COLUMN intake TEXT');
  d.exec(`CREATE TABLE IF NOT EXISTS maintenance_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    protocol TEXT UNIQUE,
    chat_id TEXT NOT NULL,
    department_id INTEGER,
    customer_name TEXT,
    contact_phone TEXT,
    category TEXT,
    problem TEXT,
    can_drive INTEGER,
    plate TEXT,
    km INTEGER,
    location TEXT,
    created_at INTEGER NOT NULL,
    forwarded_to TEXT,
    forwarded_at INTEGER,
    forward_error TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_maintenance_chat ON maintenance_requests (chat_id);`);
  // setor pronto para ligar: entra no menu só quando a equipe o ativa em Ajustes › Setores e robô
  if (!d.prepare('SELECT 1 FROM departments WHERE intake = ?').get(INTAKE_MANUTENCAO)) {
    const pos = (d.prepare('SELECT MAX(position) AS m FROM departments').get().m || 0) + 1;
    d.prepare('INSERT INTO departments (name, position, active, intake) VALUES (?, ?, 0, ?)').run('Agendar manutenção', pos, INTAKE_MANUTENCAO);
  }
});

// A solicitação passa a guardar a ficha do cliente no CRM (para a anonimização LGPD). Migração nova, não edição da 015.
migration('016_manutencao_cliente', (d) => {
  if (!hasColumn('maintenance_requests', 'customer_id')) d.exec('ALTER TABLE maintenance_requests ADD COLUMN customer_id INTEGER');
  d.exec('CREATE INDEX IF NOT EXISTS idx_maintenance_customer ON maintenance_requests (customer_id)');
});

// O agendamento fica dentro de um setor do menu principal (departments.parent_id), na segunda tela dele, e não na primeira.
// Na primeira vez, vai para dentro do setor de frota, se houver um só ativo com esse nome. Depois disso, quem escolhe é o administrador.
migration('017_setor_dentro_de', (d) => {
  if (!hasColumn('departments', 'parent_id')) d.exec('ALTER TABLE departments ADD COLUMN parent_id INTEGER');
  const manut = d.prepare('SELECT id FROM departments WHERE intake = ? AND parent_id IS NULL').get(INTAKE_MANUTENCAO);
  if (!manut) return;
  const frotas = d.prepare("SELECT id FROM departments WHERE parent_id IS NULL AND active = 1 AND id != ? AND LOWER(name) LIKE '%frota%'").all(manut.id);
  if (frotas.length === 1) d.prepare('UPDATE departments SET parent_id = ? WHERE id = ?').run(frotas[0].id, manut.id);
});

// LGPD: ao anonimizar o cliente, a solicitação perde o que identifica a pessoa (nome, telefone, local, texto livre
// e o vínculo com a conversa, que tem o número). Ficam protocolo, categoria, placa e km: histórico do veículo.
anonymizeHooks.push((_companyId, customerId) => {
  db.prepare(`UPDATE maintenance_requests SET customer_name = ?, contact_phone = NULL, location = NULL, problem = NULL, chat_id = 'anonimizado'
    WHERE customer_id = ?`).run(`Titular anonimizado #${customerId}`, customerId);
});

// ---------- validações (funções puras) ----------

/** Resposta de sim/não. Devolve true, false ou null (não entendi). */
export function simNao(texto) {
  const s = String(texto || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase().replace(/[.!]+$/, '');
  if (['sim', 's', 'ok', 'isso', 'certo', 'yes'].includes(s)) return true;
  if (['nao', 'n', 'no'].includes(s)) return false;
  return null;
}

/** Placa do Brasil: ABC1234 (antiga) ou ABC1D23 (Mercosul). Devolve sem hífen, em maiúsculas. */
export function placaValida(texto) {
  const p = String(texto || '').toUpperCase().replace(/[\s-]/g, '');
  return /^[A-Z]{3}\d{4}$/.test(p) || /^[A-Z]{3}\d[A-Z]\d{2}$/.test(p) ? p : null;
}

/** Quilometragem: só números (aceita ponto ou vírgula de milhar). */
export function kmValido(texto) {
  const n = String(texto || '').replace(/[.,\s]/g, '');
  return /^\d{1,7}$/.test(n) && Number(n) <= 2000000 ? Number(n) : null;
}

/** Telefone com DDD (10 ou 11 dígitos, com ou sem 55). Devolve só os dígitos locais. */
export function telefoneValido(texto) {
  const d = String(texto || '').replace(/\D/g, '');
  if (/^\d{10,11}$/.test(d)) return d;
  if (/^55\d{10,11}$/.test(d)) return d.slice(2);
  return null;
}

/** Destino do encaminhamento: número com DDD (vira 55…@s.whatsapp.net) ou ID de grupo (…@g.us). */
export function destinoJid(texto) {
  const v = String(texto || '').trim();
  if (!v) return null;
  if (/^[\d-]+@g\.us$/.test(v)) return v;
  const local = telefoneValido(v);
  return local ? `55${local}@s.whatsapp.net` : null;
}

const formatarTelefone = (d) => (!d ? '' : d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`);

// ---------- conversa ----------

const ORDEM = ['categoria', 'descricao', 'rodar', 'placa', 'km', 'local', 'nome', 'telefone', 'confirmar'];
const proximoPasso = (passo) => ORDEM[ORDEM.indexOf(passo) + 1];
const SAIDA = 'Para desistir a qualquer momento, digite *cancelar*.';
const SEGURANCA = 'Entendi. Por segurança, não use o veículo até a avaliação. Vamos seguir com o agendamento.';

const VALIDA = {
  categoria: (t) => { const n = Number(String(t).trim()); return Number.isInteger(n) && n >= 1 && n <= TIPOS_PROBLEMA.length ? n : null; },
  descricao: (t) => { const s = String(t).trim(); return s.length >= 5 && s.length <= 300 ? s : null; },
  rodar: (t) => simNao(t),
  placa: (t) => placaValida(t),
  km: (t) => kmValido(t),
  local: (t) => { const s = String(t).trim(); return s.length >= 3 && s.length <= 200 ? s : null; },
  nome: (t) => { const s = String(t).trim().replace(/\s+/g, ' '); return s.length >= 3 && s.length <= 100 && /[A-Za-zÀ-ÿ]{2}/.test(s) ? s : null; },
  telefone: (t, ctx) => (ctx.telefonePadrao && simNao(t) === true ? ctx.telefonePadrao : telefoneValido(t)),
};

function pergunta(passo, ctx) {
  switch (passo) {
    case 'categoria': return `Vamos agendar a manutenção do seu veículo. Qual é o problema?\n\n${TIPOS_PROBLEMA.map((t, i) => `*${i + 1}* - ${t}`).join('\n')}\n\n${SAIDA}`;
    case 'descricao': return 'Descreva em uma frase o que está acontecendo com o veículo.';
    case 'rodar': return 'O veículo consegue rodar com segurança? Responda *SIM* ou *NÃO*.';
    case 'placa': return 'Qual é a placa do veículo? (ex.: ABC1D23 ou ABC-1234)';
    case 'km': return 'Qual é a quilometragem atual? Responda só com os números (ex.: 45320).';
    case 'local': return 'Onde a manutenção deve ser feita? Informe a unidade ou o endereço onde o veículo está.';
    case 'nome': return 'Qual é o seu nome completo?';
    case 'telefone': return ctx.telefonePadrao
      ? `Para contato, podemos usar o WhatsApp ${formatarTelefone(ctx.telefonePadrao)}? Responda *SIM* ou digite outro número com DDD.`
      : 'Qual número devemos usar para contato? Informe com DDD (ex.: 67 99999-0000).';
    case 'confirmar': return `${resumo(ctx.dados)}\n\nEstá tudo certo? Responda *SIM* para confirmar ou *NÃO* para recomeçar.`;
    default: return '';
  }
}

function dica(passo, ctx) {
  switch (passo) {
    case 'categoria': return `Responda com o número do problema, de 1 a ${TIPOS_PROBLEMA.length}.`;
    case 'descricao': return 'Descreva um pouco mais o problema, por favor.';
    case 'rodar': return 'Responda *SIM* ou *NÃO*.';
    case 'placa': return 'Não reconheci a placa. Use o formato ABC1D23 ou ABC-1234.';
    case 'km': return 'Informe só os números da quilometragem, por exemplo 45320.';
    case 'local': return 'Informe a unidade ou o endereço, por favor.';
    case 'nome': return 'Informe seu nome completo, por favor.';
    case 'telefone': return ctx.telefonePadrao
      ? 'Não reconheci o número. Responda *SIM* para usar este WhatsApp ou informe outro com DDD.'
      : 'Não reconheci o número. Informe com DDD, por exemplo 67 99999-0000.';
    case 'confirmar': return 'Responda *SIM* para confirmar ou *NÃO* para recomeçar.';
    default: return '';
  }
}

const resumo = (d = {}) => [
  '*Confira os dados da solicitação:*',
  `Problema: ${d.categoria || '—'}${d.descricao ? ` — ${d.descricao}` : ''}`,
  `Pode rodar com segurança: ${d.pode_rodar ? 'sim' : 'não'}`,
  `Placa: ${d.placa || '—'} · ${Number(d.km || 0).toLocaleString('pt-BR')} km`,
  `Local: ${d.local || '—'}`,
  `Nome: ${d.nome || '—'}`,
  `Telefone para contato: ${formatarTelefone(d.telefone) || '—'}`,
].join('\n');

/** Texto que chega ao número ou grupo que cuida das manutenções. */
function textoEncaminhado(protocolo, d, criadoEm) {
  const quando = new Date(criadoEm * 1000).toLocaleString('pt-BR', { timeZone: getSetting('timezone') || 'America/Cuiaba' });
  return [
    `*Solicitação de manutenção* · protocolo *${protocolo}*`,
    `Aberta em ${quando}`,
    '',
    `*Cliente:* ${d.nome}`,
    `*Contato:* ${formatarTelefone(d.telefone)}`,
    `*Veículo:* placa ${d.placa} · ${Number(d.km).toLocaleString('pt-BR')} km`,
    `*Problema:* ${d.categoria} — ${d.descricao}`,
    `*Pode rodar com segurança:* ${d.pode_rodar ? 'sim' : 'não'}`,
    `*Local da manutenção:* ${d.local}`,
  ].join('\n');
}

// Telefone sugerido: o próprio WhatsApp de onde o cliente escreve (no chat do site, o informado no início)
function telefonePadrao(chatId, telefone) {
  if (String(chatId).endsWith('@web')) return telefoneValido(telefone);
  return telefoneValido(telefone || String(chatId).split('@')[0]);
}

const estadoInicial = (deptId) => ({ passo: 'categoria', dados: {}, erros: 0, deptId });

function lerEstado(json, deptId) {
  try {
    const e = JSON.parse(json);
    if (e && ORDEM.includes(e.passo)) return { ...e, dados: e.dados || {}, erros: e.erros || 0, deptId: e.deptId ?? deptId };
  } catch { /* estado guardado inválido: recomeça do primeiro passo */ }
  return estadoInicial(deptId);
}

function guardar(dados, passo, valor) {
  if (passo === 'categoria') dados.categoria = TIPOS_PROBLEMA[valor - 1];
  else if (passo === 'rodar') dados.pode_rodar = valor;
  else dados[passo] = valor; // descricao, placa, km, local, nome, telefone
}

/**
 * Robô do agendamento de manutenção. As dependências vêm de bot.js (envio, notas, fila, encaminhamento),
 * para que as regras possam ser testadas sem WhatsApp.
 */
export function createManutencao({ send, note, update, queue, menu, forward, cliente = () => null }) {
  const gravar = (chatId, estado) => db.prepare('UPDATE chats SET manut_state = ? WHERE id = ?').run(JSON.stringify(estado), chatId);
  const limpar = (chatId) => db.prepare('UPDATE chats SET manut_state = NULL WHERE id = ?').run(chatId);

  async function start(chat, dept) {
    update(chat.id, { bot_state: INTAKE_MANUTENCAO, department_id: dept.id, status: 'fila', assigned_to: null });
    gravar(chat.id, estadoInicial(dept.id));
    await send(chat.id, pergunta('categoria', {}));
    return true;
  }

  // quatro respostas que o robô não entende: a conversa não vai para a equipe, volta para o menu do robô
  async function voltarAoMenu(chat, estado) {
    limpar(chat.id);
    const coletado = Object.entries(estado.dados).map(([k, v]) => `${k}: ${v}`).join(' · ') || 'nada';
    update(chat.id, { bot_state: 'awaiting', department_id: null, status: 'fila', assigned_to: null });
    note(chat.id, `Agendamento de manutenção interrompido (parou em "${estado.passo}" após várias tentativas). Dados coletados: ${coletado}`);
    await send(chat.id, 'Não consegui entender as suas respostas, então vou voltar ao menu. Se quiser, escolha a opção de manutenção de novo.');
    await menu(chat.id);
    return true;
  }

  async function errar(chat, estado, ctx) {
    estado.erros += 1;
    if (estado.erros >= 4) return voltarAoMenu(chat, estado);
    gravar(chat.id, estado);
    await send(chat.id, dica(estado.passo, ctx));
    return true;
  }

  async function cancelar(chatId) {
    limpar(chatId);
    update(chatId, { bot_state: 'awaiting', department_id: null, status: 'fila', assigned_to: null });
    note(chatId, 'Cliente cancelou o agendamento de manutenção');
    await menu(chatId);
    return true;
  }

  async function concluir(chat, estado) {
    const d = estado.dados;
    const criadoEm = Math.floor(Date.now() / 1000);
    const info = db.prepare(`INSERT INTO maintenance_requests
      (chat_id, department_id, customer_name, contact_phone, category, problem, can_drive, plate, km, location, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(chat.id, estado.deptId, d.nome, d.telefone, d.categoria, d.descricao, d.pode_rodar ? 1 : 0, d.placa, d.km, d.local, criadoEm);
    const id = Number(info.lastInsertRowid);
    const protocolo = `MNT-${String(id).padStart(6, '0')}`;
    db.prepare('UPDATE maintenance_requests SET protocol = ? WHERE id = ?').run(protocolo, id);
    limpar(chat.id); // antes de qualquer espera: uma segunda mensagem não repete a solicitação
    queue(chat.id, estado.deptId);
    // ficha do cliente no CRM (a anonimização LGPD usa este vínculo). Só depois de limpar e enfileirar: o await não deixa a conversa com o robô
    const clienteId = (await cliente(chat.id)) ?? null;
    if (clienteId) db.prepare('UPDATE maintenance_requests SET customer_id = ? WHERE id = ?').run(clienteId, id);

    const destino = destinoJid(getSetting('maint_destination'));
    let problema = null;
    if (!destino) problema = 'nenhum número ou grupo configurado em Ajustes › Setores e robô';
    else {
      try {
        await forward(destino, textoEncaminhado(protocolo, d, criadoEm));
        db.prepare('UPDATE maintenance_requests SET forwarded_to = ?, forwarded_at = ? WHERE id = ?').run(destino, Math.floor(Date.now() / 1000), id);
      } catch (err) {
        problema = err.message;
        console.error('Falha ao encaminhar manutenção:', err.message);
      }
    }
    if (problema) db.prepare('UPDATE maintenance_requests SET forward_error = ? WHERE id = ?').run(String(problema).slice(0, 300), id);
    note(chat.id, `Solicitação de manutenção ${protocolo} registrada. ${problema ? `Não foi encaminhada: ${problema}.` : 'Encaminhada para o número ou grupo configurado.'}`);
    await send(chat.id, `Pronto! Registramos a sua solicitação de manutenção.\nProtocolo: *${protocolo}*\n\n`
      + `Nossa equipe vai confirmar o agendamento com você pelo número ${formatarTelefone(d.telefone)}. Guarde este protocolo para acompanhar.`);
    return true;
  }

  /** Mensagem do cliente numa conversa que está no agendamento. Devolve false se a conversa não está nele. */
  async function handle(chat, message) {
    const row = db.prepare('SELECT bot_state, manut_state, department_id, phone, assigned_to FROM chats WHERE id = ?').get(chat.id);
    // o robô só conduz enquanto ninguém da equipe assumiu a conversa
    if (!row || row.bot_state !== INTAKE_MANUTENCAO || row.assigned_to) return false;
    const estado = lerEstado(row.manut_state, row.department_id);
    const ctx = { telefonePadrao: telefonePadrao(chat.id, row.phone), dados: estado.dados };
    if (message.type !== 'text') {
      await send(chat.id, `Pode enviar as fotos por aqui, que nossa equipe vê na conversa. Agora, por favor, responda em texto:\n\n${pergunta(estado.passo, ctx)}`);
      return true;
    }
    const texto = String(message.body || '');
    if (/^\s*cancelar\s*$/i.test(texto)) return cancelar(chat.id);

    if (estado.passo === 'confirmar') {
      const ok = simNao(texto);
      if (ok === true) return concluir(chat, estado);
      if (ok === false) {
        const novo = estadoInicial(estado.deptId);
        gravar(chat.id, novo);
        await send(chat.id, `Tudo bem, vamos recomeçar.\n\n${pergunta('categoria', {})}`);
        return true;
      }
      return errar(chat, estado, ctx);
    }

    const valor = VALIDA[estado.passo](texto, ctx);
    if (valor === null || valor === undefined) return errar(chat, estado, ctx);
    const anterior = estado.passo;
    guardar(estado.dados, anterior, valor);
    estado.erros = 0;
    estado.passo = proximoPasso(anterior);
    gravar(chat.id, estado);
    const aviso = anterior === 'rodar' && valor === false ? `${SEGURANCA}\n\n` : '';
    await send(chat.id, aviso + pergunta(estado.passo, { telefonePadrao: ctx.telefonePadrao, dados: estado.dados }));
    return true;
  }

  return { start, handle };
}
