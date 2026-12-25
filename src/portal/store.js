// Portal do cliente e do fornecedor (Fase A): solicitações enviadas pelo site, sem login.
// Quem envia recebe um protocolo (SOL-000123 ou FOR-000123) e uma chave de acompanhamento.
// A equipe atende no ZapDesk, aba "Solicitações": responsável, prazo, prioridade, nota interna,
// resposta ao cliente (vai também por WhatsApp), vínculo com o CRM e aprovação de fornecedores.
// Os formulários do site são montados a partir de TYPES (uma única definição para o site e o servidor).
// Fase B (login do cliente/fornecedor e pasta de documentos no Dropbox): ver ./accounts.js.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, DATA_DIR, getSetting, setSetting } from '../db.js';
import { comTeto, levarTeto, comLista, tetoDe } from '../core/lista-teto.js'; // 221 (P-219a): listas com teto informam o total
import { migration, hasColumn } from '../core/migrate.js';
import { audit } from '../core/tenancy.js';
import { anonymizeHooks } from '../crm/hooks.js';
import { digits, isCpf, isCnpj, normPhone, phoneVariants, isEmail, isoDate, ValidationError } from '../core/validate.js';
import { encrypt, decrypt, sniffMime } from '../crm/documents.js';
import { DEFAULT_ROOTS } from './dropbox.js';
import { enderecoDoSite } from '../core/dados-empresa-214.js'; // 214 (P-211c)
import { pessoaCom229, pessoaComAlguma229 } from '../core/autor-229.js'; // 229 (P-228a); 231 (P-230a)

migration('022_portal', (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS portal_accounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    audience TEXT NOT NULL,              -- cliente | fornecedor
    name TEXT, phone TEXT, email TEXT, doc TEXT,
    password_hash TEXT,                  -- opcional (Fase B): o padrão é entrar com código pelo WhatsApp
    customer_id INTEGER, supplier_id INTEGER,
    active INTEGER NOT NULL DEFAULT 1,
    last_login_at INTEGER,
    created_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_portal_accounts_phone ON portal_accounts(company_id, audience, phone);

  CREATE TABLE IF NOT EXISTS suppliers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    cnpj TEXT NOT NULL,
    name TEXT NOT NULL,                  -- razão social ou nome fantasia
    contact_name TEXT, phone TEXT, email TEXT,
    categories TEXT NOT NULL DEFAULT '[]',
    cities TEXT, address TEXT, website TEXT, description TEXT,
    status TEXT NOT NULL DEFAULT 'em_analise',  -- em_analise | aprovado | reprovado | bloqueado
    notes TEXT,                          -- observação interna
    reviewed_by INTEGER, reviewed_at INTEGER,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_suppliers_cnpj ON suppliers(company_id, cnpj);

  CREATE TABLE IF NOT EXISTS portal_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    protocol TEXT UNIQUE,
    audience TEXT NOT NULL,              -- cliente | fornecedor
    type TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'nova',
    priority TEXT NOT NULL DEFAULT 'normal',
    name TEXT, phone TEXT, email TEXT, doc TEXT, plate TEXT,
    summary TEXT,                        -- frase curta para a lista
    data TEXT NOT NULL DEFAULT '{}',     -- respostas do formulário (JSON)
    customer_id INTEGER, supplier_id INTEGER, account_id INTEGER,
    assigned_user_id INTEGER,
    due_at INTEGER,
    access_key_hash TEXT NOT NULL,
    consent_at INTEGER,
    ip TEXT, ua TEXT, page TEXT,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    closed_at INTEGER, last_public_at INTEGER, unread INTEGER NOT NULL DEFAULT 1
  );
  CREATE INDEX IF NOT EXISTS idx_portal_req_list ON portal_requests(company_id, status, created_at);
  CREATE INDEX IF NOT EXISTS idx_portal_req_customer ON portal_requests(customer_id);
  CREATE INDEX IF NOT EXISTS idx_portal_req_supplier ON portal_requests(supplier_id);

  CREATE TABLE IF NOT EXISTS portal_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    request_id INTEGER NOT NULL REFERENCES portal_requests(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,                  -- criada | mensagem | nota | status | responsavel | prioridade | prazo | sistema
    author TEXT NOT NULL,                -- cliente | equipe | sistema
    user_id INTEGER,
    internal INTEGER NOT NULL DEFAULT 0, -- 1 = só a equipe vê
    text TEXT,
    at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_portal_events_req ON portal_events(request_id, at);

  CREATE TABLE IF NOT EXISTS portal_attachments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    request_id INTEGER NOT NULL REFERENCES portal_requests(id) ON DELETE CASCADE,
    event_id INTEGER,
    author TEXT NOT NULL,                -- cliente | equipe
    internal INTEGER NOT NULL DEFAULT 0,
    name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL,
    file TEXT,                           -- nome do arquivo criptografado em data/portal (NULL = apagado)
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_portal_att_req ON portal_attachments(request_id);`);
  if (!hasColumn('portal_requests', 'account_id')) d.exec('ALTER TABLE portal_requests ADD COLUMN account_id INTEGER');
});

const now = () => Math.floor(Date.now() / 1000);
const H = 3600;
const PORTAL_DIR = path.join(DATA_DIR, 'portal');
export const COMPANY = 1; // o site é da empresa 1 (a instalação atual), como o robô e o chat do site

// ---------------------------------------------------------------- definições

export const STATUSES = {
  nova: 'Recebida',
  em_andamento: 'Em andamento',
  aguardando_cliente: 'Aguardando sua resposta',
  resolvida: 'Concluída',
  cancelada: 'Cancelada',
};
export const OPEN_STATUSES = ['nova', 'em_andamento', 'aguardando_cliente'];
export const PRIORITIES = { baixa: 'Baixa', normal: 'Normal', alta: 'Alta', urgente: 'Urgente' };
export const SUPPLIER_STATUSES = { em_analise: 'Em análise', aprovado: 'Aprovado', reprovado: 'Reprovado', bloqueado: 'Bloqueado' };
export const SUPPLIER_CATEGORIES = ['Oficina mecânica', 'Autopeças', 'Funilaria e pintura', 'Pneus e alinhamento', 'Guincho e reboque',
  'Lava-jato e higienização', 'Vistoria', 'Despachante', 'Concessionária', 'Vidros e para-brisa', 'Elétrica e ar-condicionado', 'Rastreamento', 'Seguros', 'Outro'];

// Campos de cada formulário. type: text | textarea | date | datetime | number | select | multi | yesno | plate | file
// Os campos de contato (nome, WhatsApp, e-mail, CPF/CNPJ) são comuns e ficam em CONTACT.
const opt = (k, label, type, extra = {}) => ({ k, label, type, ...extra });
const PLACA = opt('plate', 'Placa do veículo', 'plate', { req: true, help: 'Ex.: ABC1D23' });
const CONTRATO = opt('contract', 'Nº do contrato ou da reserva', 'text', { max: 40, help: 'Se tiver em mãos' });
const FOTOS = (label = 'Fotos ou documentos') => opt('files', label, 'file', { help: 'Até 6 arquivos (foto ou PDF, até 10 MB cada)' });

export const TYPES = {
  // ---------------- clientes
  assistencia: {
    audience: 'cliente', label: 'Assistência 24h / guincho', icon: '🛟', priority: 'urgente', sla: 2,
    desc: 'Pane, pneu furado, bateria, chave trancada ou veículo que não liga.',
    note: 'Em emergência com risco à vida, ligue 190 (Polícia) ou 193 (Bombeiros) antes de tudo.',
    fields: [PLACA, opt('location', 'Onde o veículo está agora', 'textarea', { req: true, max: 400, help: 'Endereço, rodovia e km ou ponto de referência' }),
      opt('problem', 'O que aconteceu', 'select', { req: true, opts: ['Não liga', 'Pneu furado', 'Bateria', 'Chave trancada ou perdida', 'Superaquecimento', 'Luz de alerta no painel', 'Acidente', 'Outro'] }),
      opt('can_drive', 'O veículo consegue andar?', 'yesno', { req: true }), opt('details', 'Detalhes', 'textarea', { max: 1500 }), FOTOS('Fotos (opcional)')],
  },
  avaria: {
    audience: 'cliente', label: 'Avaria, batida ou sinistro', icon: '💥', priority: 'alta', sla: 24,
    desc: 'Comunique batidas, arranhões, furto, roubo ou vidros quebrados.',
    note: 'Em caso de furto, roubo ou acidente com vítima, registre o Boletim de Ocorrência.',
    fields: [PLACA, opt('when', 'Quando aconteceu', 'datetime', { req: true }), opt('location', 'Local', 'text', { req: true, max: 300 }),
      opt('kind', 'Tipo', 'select', { req: true, opts: ['Batida com outro veículo', 'Batida sem outro veículo', 'Arranhão ou amassado', 'Vidro ou retrovisor', 'Furto', 'Roubo', 'Alagamento', 'Outro'] }),
      opt('third_party', 'Há outro veículo ou pessoa envolvida?', 'yesno', { req: true }), opt('third_party_info', 'Dados do terceiro (nome, telefone, placa, seguradora)', 'textarea', { max: 800 }),
      opt('bo', 'Nº do Boletim de Ocorrência', 'text', { max: 40 }), opt('details', 'Como aconteceu', 'textarea', { req: true, max: 3000 }),
      FOTOS('Fotos do veículo, do local e do BO')],
  },
  manutencao: {
    audience: 'cliente', label: 'Manutenção ou revisão', icon: '🔧', priority: 'normal', sla: 24,
    desc: 'Agende revisão, troca de óleo ou relate um problema mecânico sem urgência.',
    fields: [PLACA, opt('km', 'Quilometragem atual', 'number', { max: 9999999 }),
      opt('problem', 'O que precisa', 'select', { req: true, opts: ['Revisão programada', 'Troca de óleo', 'Barulho', 'Luz de alerta no painel', 'Pneu ou roda', 'Freio', 'Ar-condicionado', 'Vazamento', 'Outro'] }),
      opt('preferred_date', 'Melhor data para levar o veículo', 'date'), opt('details', 'Detalhes', 'textarea', { max: 1500 }), FOTOS('Fotos (opcional)')],
  },
  multa: {
    audience: 'cliente', label: 'Multa e indicação de condutor', icon: '🧾', priority: 'alta', sla: 48,
    desc: 'Indique o condutor de uma multa ou tire dúvidas sobre uma infração.',
    note: 'O prazo para indicar o condutor é de 30 dias a partir da notificação. Envie o quanto antes.',
    fields: [PLACA, opt('ait', 'Nº do auto de infração (AIT)', 'text', { max: 40 }), opt('infraction_date', 'Data da infração', 'date', { req: true }),
      opt('action', 'O que você precisa', 'select', { req: true, opts: ['Indicar o condutor', 'Recorrer da multa', 'Segunda via da notificação', 'Dúvida sobre cobrança da multa'] }),
      opt('driver_name', 'Nome do condutor', 'text', { max: 160 }), opt('driver_cnh', 'Nº da CNH do condutor', 'text', { max: 20 }),
      opt('details', 'Observações', 'textarea', { max: 1500 }), FOTOS('Notificação e CNH do condutor')],
  },
  prorrogacao: {
    audience: 'cliente', label: 'Prorrogar ou antecipar devolução', icon: '📅', priority: 'alta', sla: 12,
    desc: 'Fique mais tempo com o carro ou devolva antes da data combinada.',
    fields: [CONTRATO, opt('plate', 'Placa do veículo', 'plate'), opt('action', 'O que deseja', 'select', { req: true, opts: ['Prorrogar (ficar mais tempo)', 'Antecipar a devolução', 'Trocar o local de devolução'] }),
      opt('new_date', 'Nova data e hora de devolução', 'datetime', { req: true }), opt('details', 'Observações', 'textarea', { max: 1000 })],
  },
  documentos: {
    audience: 'cliente', label: '2ª via: boleto, nota ou contrato', icon: '📄', priority: 'normal', sla: 24,
    desc: 'Peça boleto, nota fiscal, contrato, recibo ou extrato da sua locação.',
    fields: [opt('doc_kind', 'Documento', 'select', { req: true, opts: ['Boleto', 'Nota fiscal', 'Contrato', 'Recibo de pagamento', 'Extrato da locação', 'Declaração'] }),
      CONTRATO, opt('period', 'Período ou mês de referência', 'text', { max: 60 }), opt('details', 'Observações', 'textarea', { max: 1000 })],
  },
  orcamento_pj: {
    audience: 'cliente', label: 'Orçamento de frota para empresas', icon: '🏢', priority: 'alta', sla: 24,
    desc: 'Terceirização de frota e locação mensal para a sua empresa.',
    fields: [opt('company', 'Empresa', 'text', { req: true, max: 160 }), opt('cnpj', 'CNPJ', 'text', { req: true, cnpj: true }),
      opt('qty', 'Quantos veículos', 'number', { req: true, max: 10000 }),
      opt('categories', 'Tipos de veículo', 'multi', { req: true, opts: ['Econômico', 'Sedã', 'SUV', 'Picape', 'Utilitário / furgão', 'Executivo'] }),
      opt('months', 'Por quanto tempo', 'select', { req: true, opts: ['1 a 3 meses', '6 meses', '12 meses', '24 meses', '36 meses ou mais'] }),
      opt('city', 'Cidade onde os veículos vão rodar', 'text', { req: true, max: 120 }), opt('start', 'Quando precisa começar', 'date'),
      opt('details', 'Detalhes (km por mês, motoristas, rastreamento...)', 'textarea', { max: 2000 })],
  },
  reclamacao: {
    audience: 'cliente', label: 'Reclamação, elogio ou sugestão', icon: '💬', priority: 'normal', sla: 48,
    desc: 'Conte como foi a sua experiência. Toda mensagem é lida pela gerência.',
    fields: [opt('kind', 'Tipo', 'select', { req: true, opts: ['Reclamação', 'Elogio', 'Sugestão'] }), CONTRATO,
      opt('details', 'Sua mensagem', 'textarea', { req: true, max: 3000 }), FOTOS('Anexos (opcional)')],
  },
  lgpd: {
    audience: 'cliente', label: 'Meus dados pessoais (LGPD)', icon: '🔒', priority: 'alta', sla: 15 * 24,
    desc: 'Peça acesso, correção ou exclusão dos seus dados, ou retire uma autorização.',
    note: 'Para sua segurança, podemos pedir uma confirmação de identidade antes de atender.',
    fields: [opt('kind', 'O que deseja', 'select', { req: true, opts: ['Saber quais dados vocês têm sobre mim', 'Corrigir meus dados', 'Excluir ou anonimizar meus dados', 'Não receber mais mensagens de marketing', 'Outro'] }),
      opt('details', 'Detalhes', 'textarea', { max: 2000 })],
    docRequired: true,
  },
  outro: {
    audience: 'cliente', label: 'Outro assunto', icon: '✉️', priority: 'normal', sla: 48,
    desc: 'Qualquer outro pedido ou dúvida.',
    fields: [CONTRATO, opt('subject', 'Assunto', 'text', { req: true, max: 120 }), opt('details', 'Mensagem', 'textarea', { req: true, max: 3000 }), FOTOS('Anexos (opcional)')],
  },
  // ---------------- fornecedores
  credenciamento: {
    audience: 'fornecedor', label: 'Quero ser fornecedor', icon: '🤝', priority: 'normal', sla: 5 * 24,
    desc: 'Cadastre sua empresa para atender a frota da SAL. Já é cadastrado? Envie de novo para atualizar.',
    fields: [opt('trade_name', 'Nome fantasia', 'text', { max: 160 }),
      opt('categories', 'O que sua empresa oferece', 'multi', { req: true, opts: SUPPLIER_CATEGORIES }),
      opt('cities', 'Cidades atendidas', 'text', { req: true, max: 300, help: 'Ex.: Cuiabá, Várzea Grande' }),
      opt('address', 'Endereço', 'text', { max: 300 }), opt('website', 'Site ou Instagram', 'text', { max: 200 }),
      opt('hours', 'Horário de atendimento', 'text', { max: 120 }), opt('emergency', 'Atende 24h / emergências?', 'yesno'),
      opt('payment', 'Condições de pagamento', 'text', { max: 200, help: 'Ex.: boleto 28 dias, PIX' }),
      opt('details', 'Apresente sua empresa', 'textarea', { req: true, max: 3000 }), FOTOS('Cartão CNPJ, certidões, tabela de preços')],
  },
  proposta: {
    audience: 'fornecedor', label: 'Enviar proposta ou orçamento', icon: '💼', priority: 'normal', sla: 72,
    desc: 'Mande uma proposta comercial, tabela de preços ou orçamento pedido pela SAL.',
    fields: [opt('category', 'Área', 'select', { req: true, opts: SUPPLIER_CATEGORIES }),
      opt('reference', 'Referência (placa, nº do pedido ou da cotação)', 'text', { max: 80 }),
      opt('value', 'Valor total (R$)', 'text', { max: 30 }), opt('valid_until', 'Validade da proposta', 'date'),
      opt('details', 'Descrição da proposta', 'textarea', { req: true, max: 3000 }), FOTOS('Proposta, tabela ou orçamento (PDF ou foto)')],
  },
  fornecedor_contato: {
    audience: 'fornecedor', label: 'Falar com Compras / financeiro', icon: '📨', priority: 'normal', sla: 48,
    desc: 'Dúvidas sobre pagamento, nota fiscal, cadastro ou serviços prestados.',
    fields: [opt('subject', 'Assunto', 'select', { req: true, opts: ['Pagamento', 'Nota fiscal', 'Atualizar cadastro', 'Serviço prestado', 'Outro'] }),
      opt('reference', 'Nº da nota ou do pedido', 'text', { max: 60 }), opt('details', 'Mensagem', 'textarea', { req: true, max: 3000 }), FOTOS('Anexos (opcional)')],
  },
};

const CONTACT = {
  cliente: [opt('name', 'Seu nome completo', 'text', { req: true, max: 160 }), opt('phone', 'WhatsApp com DDD', 'phone', { req: true }),
    opt('email', 'E-mail', 'email'), opt('doc', 'CPF ou CNPJ', 'doc', { req: true, help: 'É com ele que você entra em "Minha conta" no site.' })],
  fornecedor: [opt('name', 'Razão social', 'text', { req: true, max: 160 }), opt('doc', 'CNPJ', 'doc', { req: true, cnpj: true }),
    opt('contact_name', 'Nome de quem preenche', 'text', { req: true, max: 120 }), opt('phone', 'WhatsApp com DDD', 'phone', { req: true }), opt('email', 'E-mail', 'email', { req: true })],
};

export const MAX_FILES = 6;
export const MAX_FILE_BYTES = 10 * 1024 * 1024;

/** Configuração pública dos formulários (lida pelo site). */
export function publicTypes() {
  const forms = Object.entries(TYPES).map(([id, t]) => {
    const contact = CONTACT[t.audience].map((f) => (f.k === 'doc' && t.docRequired ? { ...f, req: true } : f));
    return { id, audience: t.audience, label: t.label, icon: t.icon, desc: t.desc, note: t.note || null, fields: [...contact, ...t.fields] };
  });
  return { enabled: settings().enabled, forms, statuses: STATUSES, max_files: MAX_FILES, max_file_mb: MAX_FILE_BYTES / 1024 / 1024 };
}

// ---------------------------------------------------------------- ajustes

const DEFAULTS = {
  portal_enabled: '1',
  portal_notify_whatsapp: '1',
  // 214 (P-211c): endereço de partida = site da empresa (Dados da empresa › site) + /acompanhar; sem site, o de sempre
  get portal_track_url() { return enderecoDoSite(1, '/acompanhar'); },
  portal_login_enabled: '1',
  portal_docs_enabled: '1',
  portal_docs_root: '/Portal SAL',
};
const setting = (k) => getSetting(k) ?? DEFAULTS[k];
export function settings() {
  return {
    enabled: setting('portal_enabled') === '1', notify_whatsapp: setting('portal_notify_whatsapp') === '1', track_url: setting('portal_track_url'),
    login_enabled: setting('portal_login_enabled') === '1', docs_enabled: setting('portal_docs_enabled') === '1', docs_root: setting('portal_docs_root') || DEFAULTS.portal_docs_root,
    // pastas da empresa no Dropbox (conexão separada, ver ./dropbox.js)
    docs_root_clientes: getSetting('portal_docs_root_clientes') || DEFAULT_ROOTS.clientes,
    docs_root_fornecedores: getSetting('portal_docs_root_fornecedores') || DEFAULT_ROOTS.fornecedores,
    docs_show: getSetting('portal_docs_show') === 'tudo' ? 'tudo' : 'portal', // portal = só "Documentos da SAL" e "Enviados pelo..."
  };
}
/** Pasta-raiz no Dropbox: começa com "/", sem "..", sem caracteres que o Dropbox recusa. */
export function normFolder(v) {
  const parts = String(v || '').split('/').map((x) => x.replace(/[\\<>:"|?*\u0000-\u001f]/g, '').trim().replace(/[. ]+$/, '')).filter((x) => x && x !== '.' && x !== '..');
  return parts.length ? `/${parts.join('/')}`.slice(0, 200) : null;
}
export function saveSettings(b = {}) {
  if (b.enabled !== undefined) setSetting('portal_enabled', b.enabled ? '1' : '0');
  if (b.notify_whatsapp !== undefined) setSetting('portal_notify_whatsapp', b.notify_whatsapp ? '1' : '0');
  if (b.login_enabled !== undefined) setSetting('portal_login_enabled', b.login_enabled ? '1' : '0');
  if (b.docs_enabled !== undefined) setSetting('portal_docs_enabled', b.docs_enabled ? '1' : '0');
  if (b.docs_root !== undefined) {
    const f = normFolder(b.docs_root);
    if (!f) throw new ValidationError('PASTA_INVALIDA', 'Pasta do Dropbox inválida. Exemplo: /Portal SAL');
    setSetting('portal_docs_root', f);
  }
  for (const [k, key, ex] of [['docs_root_clientes', 'portal_docs_root_clientes', '/3-DEPARTAMENTOS/3-COMERCIAL/7-CLIENTES'], ['docs_root_fornecedores', 'portal_docs_root_fornecedores', '/3-departamentos/2-frota/1-COMPRAS/5-FORNECEDORES']]) {
    if (b[k] === undefined) continue;
    const f = normFolder(b[k]);
    if (!f) throw new ValidationError('PASTA_INVALIDA', `Pasta do Dropbox inválida. Exemplo: ${ex}`);
    setSetting(key, f);
  }
  if (b.docs_show !== undefined) setSetting('portal_docs_show', b.docs_show === 'tudo' ? 'tudo' : 'portal');
  if (b.track_url !== undefined) {
    const u = String(b.track_url || '').trim();
    if (u && !/^https?:\/\/[^\s]+$/i.test(u)) throw new ValidationError('URL_INVALIDA', 'Endereço da página de acompanhamento inválido');
    setSetting('portal_track_url', u);
  }
  return settings();
}

// ---------------------------------------------------------------- utilidades

const txt = (v, max) => { const s = String(v ?? '').replace(/\u0000/g, '').trim(); return s ? s.slice(0, max) : null; };
export const normPlate = (v) => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
export const isPlate = (v) => /^[A-Z]{3}\d[A-Z0-9]\d{2}$/.test(normPlate(v));
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const KEY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sem 0/O e 1/I
export function newAccessKey() {
  const b = crypto.randomBytes(8);
  let k = '';
  for (let i = 0; i < 8; i++) k += KEY_ALPHABET[b[i] % KEY_ALPHABET.length];
  return `${k.slice(0, 4)}-${k.slice(4)}`;
}
const normKey = (k) => String(k || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const keyHash = (k) => sha(`portal:${normKey(k)}`);
export const protocolOf = (audience, id) => `${audience === 'fornecedor' ? 'FOR' : 'SOL'}-${String(id).padStart(6, '0')}`;
const fmtDate = (s) => new Date(s * 1000).toLocaleString('pt-BR', { timeZone: 'America/Cuiaba', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

class PortalError extends ValidationError {}
export const fail = (code, msg, status = 400) => { const e = new PortalError(code, msg); e.status = status; return e; };

/** Confere o arquivo pelo conteúdo: só foto (JPG, PNG, WEBP, HEIC) e PDF. */
export function fileKind(buf) {
  const m = sniffMime(buf);
  if (m) return m;
  if (buf.length >= 12 && buf.subarray(4, 8).toString() === 'ftyp' && /^(heic|heix|mif1|msf1|hevc)$/.test(buf.subarray(8, 12).toString())) return 'image/heic';
  return null;
}

// ---------------------------------------------------------------- validação do formulário

function validateField(f, raw, out, errors) {
  const empty = raw === undefined || raw === null || (Array.isArray(raw) ? raw.length === 0 : String(raw).trim() === '');
  if (f.type === 'file') return;
  if (empty) { if (f.req) errors.push(`Preencha: ${f.label}`); return; }
  const s = Array.isArray(raw) ? raw : String(raw).trim();
  switch (f.type) {
    case 'phone': { const p = normPhone(s); if (!p) errors.push(`${f.label}: número inválido (use DDD + número)`); else out[f.k] = p; break; }
    case 'email': if (!isEmail(s)) errors.push(`${f.label}: e-mail inválido`); else out[f.k] = String(s).toLowerCase().slice(0, 160); break;
    case 'doc': {
      const d = digits(s);
      const ok = f.cnpj ? isCnpj(d) : (isCpf(d) || isCnpj(d));
      if (!ok) errors.push(`${f.label}: número inválido`); else out[f.k] = d;
      break;
    }
    case 'plate': if (!isPlate(s)) errors.push(`${f.label}: placa inválida (ex.: ABC1D23)`); else out[f.k] = normPlate(s); break;
    case 'number': { const n = Number(String(s).replace(/\./g, '').replace(',', '.')); if (!Number.isFinite(n) || n < 0 || n > (f.max || 1e9)) errors.push(`${f.label}: número inválido`); else out[f.k] = Math.round(n); break; }
    case 'date': { const d = isoDate(s); if (!d) errors.push(`${f.label}: data inválida`); else out[f.k] = d; break; }
    case 'datetime': {
      const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})/.exec(String(s));
      if (!m || !isoDate(m[1]) || Number(m[2]) > 23 || Number(m[3]) > 59) errors.push(`${f.label}: data e hora inválidas`); else out[f.k] = `${m[1]} ${m[2]}:${m[3]}`;
      break;
    }
    case 'select': if (!f.opts.includes(String(s))) errors.push(`${f.label}: escolha uma opção da lista`); else out[f.k] = String(s); break;
    case 'multi': {
      const list = (Array.isArray(s) ? s : String(s).split('|')).map((x) => String(x).trim()).filter((x) => f.opts.includes(x));
      if (!list.length) { if (f.req) errors.push(`Escolha ao menos uma opção: ${f.label}`); } else out[f.k] = [...new Set(list)];
      break;
    }
    case 'yesno': { const v = String(s).toLowerCase(); if (!['sim', 'nao', 'não', 'true', 'false', '1', '0'].includes(v)) errors.push(`${f.label}: responda sim ou não`); else out[f.k] = ['sim', 'true', '1'].includes(v) ? 'Sim' : 'Não'; break; }
    default: {
      const t = txt(s, f.max || 300);
      if (f.cnpj) { if (!isCnpj(t)) errors.push(`${f.label}: CNPJ inválido`); else out[f.k] = digits(t); } else out[f.k] = t;
    }
  }
}

/** Valida as respostas de um formulário. Devolve { contact, data } ou lança ValidationError com todos os erros. */
export function validateForm(typeId, body = {}, { staff = false } = {}) {
  const t = TYPES[typeId];
  if (!t) throw fail('TIPO_INVALIDO', 'Tipo de solicitação inválido');
  const fields = staffFields(publicTypes().forms.find((f) => f.id === typeId).fields, staff);
  const out = {};
  const errors = [];
  for (const f of fields) validateField(f, body[f.k], out, errors);
  if (errors.length) { const e = fail('DADOS_INVALIDOS', errors.join(' · ')); e.errors = errors; throw e; }
  const contactKeys = ['name', 'phone', 'email', 'doc', 'plate'];
  const contact = Object.fromEntries(contactKeys.map((k) => [k, out[k] ?? null]));
  const data = Object.fromEntries(Object.entries(out).filter(([k]) => !contactKeys.includes(k) || k === 'plate'));
  return { type: t, contact, data, fields };
}

/**
 * Pela equipe: fornecedor pode ser pessoa física (CPF), e e-mail e "quem preenche" são opcionais
 * (a equipe nem sempre tem esses dados na hora); os rótulos falam do cliente, não de "você".
 */
function staffFields(fields, staff) {
  if (!staff) return fields;
  const labels = { name: 'Nome completo / razão social', phone: 'WhatsApp com DDD', contact_name: 'Pessoa de contato' };
  return fields.map((f) => {
    const g = { ...f, label: labels[f.k] || f.label };
    if (f.k === 'doc') { delete g.cnpj; g.label = 'CPF ou CNPJ'; g.help = null; }
    if (['email', 'contact_name'].includes(f.k)) g.req = false;
    return g;
  });
}

/** Formulários para a equipe abrir solicitações (mesmos campos do site, com as regras acima). */
export function staffForms() {
  return publicTypes().forms.map((f) => ({ ...f, fields: staffFields(f.fields, true).filter((x) => x.type !== 'file') }));
}

function summaryOf(typeId, data) {
  const t = TYPES[typeId];
  const pick = data.problem || data.kind || data.action || data.doc_kind || data.subject || data.category || (Array.isArray(data.categories) ? data.categories.join(', ') : null) || data.company;
  const tail = data.details ? ` — ${String(data.details).slice(0, 90)}` : '';
  return `${t.label}${pick ? `: ${pick}` : ''}${tail}`.slice(0, 200);
}

// ---------------------------------------------------------------- anexos

function saveFiles(requestId, eventId, author, internal, files = []) {
  if (!files.length) return [];
  fs.mkdirSync(PORTAL_DIR, { recursive: true, mode: 0o700 });
  const saved = [];
  for (const f of files) {
    const mime = fileKind(f.buffer);
    if (!mime) throw fail('ARQUIVO_INVALIDO', `"${String(f.originalname || 'arquivo').slice(0, 60)}": envie foto (JPG, PNG, WEBP, HEIC) ou PDF`);
    const file = `${crypto.randomBytes(16).toString('hex')}.bin`;
    fs.writeFileSync(path.join(PORTAL_DIR, file), encrypt(f.buffer, `portal:${file}`), { mode: 0o600 });
    const name = String(f.originalname || 'arquivo').replace(/[\\/\r\n"]/g, '_').slice(0, 120);
    const id = Number(db.prepare('INSERT INTO portal_attachments (request_id, event_id, author, internal, name, mime, size, file, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(requestId, eventId, author, internal ? 1 : 0, name, mime, f.buffer.length, file, now()).lastInsertRowid);
    saved.push({ id, name, mime, size: f.buffer.length });
  }
  return saved;
}

function checkFiles(files = []) {
  if (files.length > MAX_FILES) throw fail('MUITOS_ARQUIVOS', `Envie no máximo ${MAX_FILES} arquivos`);
  for (const f of files) {
    if (f.buffer.length > MAX_FILE_BYTES) throw fail('ARQUIVO_GRANDE', `"${String(f.originalname).slice(0, 60)}" passa de ${MAX_FILE_BYTES / 1024 / 1024} MB`);
    if (!fileKind(f.buffer)) throw fail('ARQUIVO_INVALIDO', `"${String(f.originalname || 'arquivo').slice(0, 60)}": envie foto (JPG, PNG, WEBP, HEIC) ou PDF`);
  }
}

function readAttachment(att) {
  if (!att?.file) throw fail('ARQUIVO_APAGADO', 'Este arquivo foi apagado', 404);
  const full = path.join(PORTAL_DIR, path.basename(att.file));
  if (!fs.existsSync(full)) throw fail('ARQUIVO_APAGADO', 'Arquivo não encontrado', 404);
  return { buffer: decrypt(fs.readFileSync(full), `portal:${att.file}`), name: att.name, mime: att.mime };
}

function deleteAttachmentFiles(requestId) {
  for (const a of db.prepare('SELECT id, file FROM portal_attachments WHERE request_id = ? AND file IS NOT NULL').all(requestId)) {
    try { fs.rmSync(path.join(PORTAL_DIR, path.basename(a.file)), { force: true }); } catch { /* segue */ }
  }
  db.prepare('UPDATE portal_attachments SET file = NULL WHERE request_id = ?').run(requestId);
}

// ---------------------------------------------------------------- eventos e avisos

let notifier = { staff: () => {}, whatsapp: async () => {} };
/** O servidor liga os avisos: staff(evento) para a equipe (tempo real e celular) e whatsapp(telefone, texto) para o cliente. */
export function setNotifier(n) { notifier = { ...notifier, ...n }; }
export const notifyStaff = (e) => notifier.staff(e);
export const sendWhatsapp = (phone, text) => notifier.whatsapp(phone, text);

function addEvent(requestId, { kind, author, userId = null, internal = false, text = null }) {
  const at = now();
  const id = Number(db.prepare('INSERT INTO portal_events (request_id, kind, author, user_id, internal, text, at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(requestId, kind, author, userId, internal ? 1 : 0, text, at).lastInsertRowid);
  const sets = ['updated_at = ?'];
  const args = [at];
  if (!internal && author !== 'sistema') { sets.push('last_public_at = ?'); args.push(at); }
  db.prepare(`UPDATE portal_requests SET ${sets.join(', ')} WHERE id = ?`).run(...args, requestId);
  return id;
}

async function tellCustomer(req, text) {
  if (!settings().notify_whatsapp || !req.phone) return false;
  try {
    await notifier.whatsapp(req.phone, text);
    return true;
  } catch (err) {
    addEvent(req.id, { kind: 'sistema', author: 'sistema', internal: true, text: `Aviso por WhatsApp não enviado: ${String(err.message || err).slice(0, 160)}` });
    return false;
  }
}

const trackLine = (req) => { const u = settings().track_url; return u ? `\nAcompanhe em: ${u}?p=${req.protocol}` : ''; };

// ---------------------------------------------------------------- vínculos (CRM e fornecedores)

export function findCustomer(companyId, { phone, email, doc }) {
  const hasTable = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'customer_identities'").get();
  if (!hasTable) return null;
  const byId = (ch, v) => (v ? db.prepare('SELECT customer_id FROM customer_identities WHERE company_id = ? AND channel = ? AND value = ?').get(companyId, ch, v)?.customer_id : null);
  const [p1, p2] = phoneVariants(phone);
  return byId('whatsapp', p1) || (p2 !== p1 ? byId('whatsapp', p2) : null)
    || (doc ? db.prepare('SELECT id FROM customers WHERE company_id = ? AND doc = ? AND anonymized_at IS NULL').get(companyId, doc)?.id : null)
    || byId('email', email) || null;
}

function upsertSupplier(companyId, contact, data) {
  const cur = db.prepare('SELECT * FROM suppliers WHERE company_id = ? AND cnpj = ?').get(companyId, contact.doc);
  const t = now();
  if (!cur) {
    return Number(db.prepare(`INSERT INTO suppliers (company_id, cnpj, name, contact_name, phone, email, categories, cities, address, website, description, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'em_analise', ?, ?)`)
      .run(companyId, contact.doc, contact.name, data.contact_name || null, contact.phone, contact.email, JSON.stringify(data.categories || []),
        data.cities || null, data.address || null, data.website || null, data.details || null, t, t).lastInsertRowid);
  }
  // reenvio do cadastro: atualiza os dados de contato; quem foi reprovado volta para análise (bloqueado continua bloqueado)
  db.prepare(`UPDATE suppliers SET name = ?, contact_name = COALESCE(?, contact_name), phone = ?, email = ?, categories = CASE WHEN ? = '[]' THEN categories ELSE ? END,
    cities = COALESCE(?, cities), address = COALESCE(?, address), website = COALESCE(?, website), description = COALESCE(?, description),
    status = CASE WHEN status = 'reprovado' THEN 'em_analise' ELSE status END, updated_at = ? WHERE id = ?`)
    .run(contact.name, data.contact_name || null, contact.phone, contact.email, JSON.stringify(data.categories || []), JSON.stringify(data.categories || []),
      data.cities || null, data.address || null, data.website || null, data.details || null, t, cur.id);
  return cur.id;
}

// ---------------------------------------------------------------- criar (público)

/**
 * Nova solicitação vinda do site.
 * body: campos do formulário + type, consent ("1"), nao_preencha (armadilha para robôs: tem de vir vazio).
 * Devolve { protocol, key } — a chave só aparece aqui e na mensagem de WhatsApp.
 */
export async function createRequest(body = {}, files = [], meta = {}) {
  if (!settings().enabled) throw fail('PORTAL_DESLIGADO', 'O envio pelo site está desligado no momento. Fale conosco pelo WhatsApp.', 503);
  // armadilha: campo escondido "nao_preencha" preenchido = robô (não usar "website": é um campo do cadastro de fornecedor)
  if ([].concat(body.nao_preencha ?? []).some((v) => String(v).trim())) throw fail('BLOQUEADO', 'Envio bloqueado', 400);
  const typeId = String(body.type || '');
  const { type, contact, data } = validateForm(typeId, body);
  if (!['1', 'true', 'on', 'sim'].includes(String(body.consent || '').toLowerCase())) {
    throw fail('SEM_CONSENTIMENTO', 'Para enviar, marque que concorda com o uso dos seus dados para atender esta solicitação.');
  }
  checkFiles(files);
  const companyId = COMPANY;
  const key = newAccessKey();
  const t = now();
  const req = db.transaction(() => {
    const supplierId = type.audience === 'fornecedor' ? upsertSupplier(companyId, contact, data) : null;
    const customerId = type.audience === 'cliente' ? findCustomer(companyId, contact) : null;
    // quem está logado no site fica dono da solicitação; sem login, vale o CPF/CNPJ informado (ou o WhatsApp), se já tem acesso
    const logged = meta.account && meta.account.audience === type.audience ? meta.account.id : null;
    const accountId = logged
      || (contact.doc ? db.prepare('SELECT id FROM portal_accounts WHERE company_id = ? AND audience = ? AND doc = ? AND active = 1').get(companyId, type.audience, contact.doc)?.id : null)
      || db.prepare('SELECT id FROM portal_accounts WHERE company_id = ? AND audience = ? AND doc IS NULL AND phone IN (?, ?) AND active = 1').get(companyId, type.audience, ...phoneVariants(contact.phone))?.id || null;
    const id = Number(db.prepare(`INSERT INTO portal_requests (company_id, audience, type, status, priority, name, phone, email, doc, plate, summary, data,
        customer_id, supplier_id, account_id, due_at, access_key_hash, consent_at, ip, ua, page, created_at, updated_at)
      VALUES (?, ?, ?, 'nova', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(companyId, type.audience, typeId, type.priority, contact.name, contact.phone, contact.email, contact.doc, contact.plate,
        summaryOf(typeId, data), JSON.stringify(data), customerId, supplierId, accountId, t + type.sla * H, keyHash(key), t,
        txt(meta.ip, 64), txt(meta.ua, 300), txt(body.page || meta.page, 300), t, t).lastInsertRowid);
    const protocol = protocolOf(type.audience, id);
    db.prepare('UPDATE portal_requests SET protocol = ? WHERE id = ?').run(protocol, id);
    const ev = addEvent(id, { kind: 'criada', author: 'cliente', text: data.details || null });
    saveFiles(id, ev, 'cliente', false, files);
    audit(companyId, { type: 'system' }, 'portal.solicitacao_criada', 'portal_request', id, { type: typeId });
    return getRaw(id);
  })();
  notifier.staff({ event: 'nova', request: listRow(req) });
  const first = String(req.name || '').split(' ')[0];
  tellCustomer(req, `Olá${first ? `, ${first}` : ''}! Recebemos sua solicitação de *${type.label}* pelo site da SAL.\n\nProtocolo: *${req.protocol}*\nChave de acompanhamento: *${key}*${trackLine(req)}\n\nGuarde a chave: com ela você vê o andamento e responde à nossa equipe.`)
    .catch(() => {});
  return { protocol: req.protocol, key, type: typeId, label: type.label, status: STATUSES.nova, sla_hours: type.sla };
}

/**
 * Solicitação aberta pela equipe em nome do cliente ou do fornecedor (pelo telefone, no balcão, por e-mail...).
 * Mesmos formulários e validações do site, sem o aceite de uso de dados (quem registra é a equipe).
 * body: type + campos do formulário + assign_me (fica com quem abriu) + notify (manda protocolo e chave no WhatsApp do cliente).
 */
export async function staffCreateRequest(companyId, actor, body = {}, files = []) {
  pessoaComAlguma229(actor, ['solicitacoes.atender', 'frota.editar'], 'abre solicitação pela equipe'); // 229 (P-228a): antes só a rota conferia. 231 (P-230a): a rota das solicitações (atender) ou o aviso de multa da Frota (frota.editar)
  const typeId = String(body.type || '');
  const { type, contact, data } = validateForm(typeId, body, { staff: true });
  checkFiles(files);
  const yes = (v) => [true, 1, '1', 'true', 'on', 'sim'].includes(v);
  const assignMe = yes(body.assign_me);
  const notify = yes(body.notify);
  const user = actor?.user || {};
  const key = newAccessKey();
  const t = now();
  const req = db.transaction(() => {
    let supplierId = null;
    if (type.audience === 'fornecedor') {
      supplierId = contact.doc ? db.prepare('SELECT id FROM suppliers WHERE company_id = ? AND cnpj = ?').pluck().get(companyId, contact.doc) : null;
      // cadastro novo: cria; fornecedor que já existe só é vinculado (a equipe não sobrescreve o cadastro por aqui)
      if (!supplierId && typeId === 'credenciamento') supplierId = upsertSupplier(companyId, contact, data);
    }
    const customerId = type.audience === 'cliente' ? findCustomer(companyId, contact) : null;
    const accountId = (contact.doc ? db.prepare('SELECT id FROM portal_accounts WHERE company_id = ? AND audience = ? AND doc = ? AND active = 1').get(companyId, type.audience, contact.doc)?.id : null)
      || (contact.phone ? db.prepare('SELECT id FROM portal_accounts WHERE company_id = ? AND audience = ? AND doc IS NULL AND phone IN (?, ?) AND active = 1').get(companyId, type.audience, ...phoneVariants(contact.phone))?.id : null) || null;
    const id = Number(db.prepare(`INSERT INTO portal_requests (company_id, audience, type, status, priority, name, phone, email, doc, plate, summary, data,
        customer_id, supplier_id, account_id, assigned_user_id, due_at, access_key_hash, consent_at, page, unread, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'equipe', 0, ?, ?)`)
      .run(companyId, type.audience, typeId, assignMe ? 'em_andamento' : 'nova', type.priority, contact.name, contact.phone, contact.email, contact.doc, contact.plate,
        summaryOf(typeId, data), JSON.stringify(data), customerId, supplierId, accountId, assignMe ? user.id || null : null, t + type.sla * H, keyHash(key), null, t, t).lastInsertRowid);
    const protocol = protocolOf(type.audience, id);
    db.prepare('UPDATE portal_requests SET protocol = ? WHERE id = ?').run(protocol, id);
    addEvent(id, { kind: 'sistema', author: 'sistema', internal: true, text: `Aberta pela equipe (${user.name || 'atendente'}) em nome do ${type.audience === 'fornecedor' ? 'fornecedor' : 'cliente'}.` });
    const ev = addEvent(id, { kind: 'criada', author: 'equipe', userId: user.id || null, text: data.details || null });
    saveFiles(id, ev, 'equipe', false, files);
    audit(companyId, { type: 'user', id: user.id }, 'portal.solicitacao_aberta_equipe', 'portal_request', id, { type: typeId });
    return getRaw(id);
  })();
  notifier.staff({ event: 'nova', request: listRow(req) });
  let notified = false;
  if (notify) {
    const first = String(req.name || '').split(' ')[0];
    notified = await tellCustomer(req, `Olá${first ? `, ${first}` : ''}! A equipe da SAL abriu para você a solicitação de *${type.label}*.\n\nProtocolo: *${req.protocol}*\nChave de acompanhamento: *${key}*${trackLine(req)}\n\nCom a chave você vê o andamento e responde à nossa equipe.`);
  }
  return { id: req.id, protocol: req.protocol, key, notified };
}

// ---------------------------------------------------------------- acompanhar (público)

export const getRaw = (id) => db.prepare('SELECT * FROM portal_requests WHERE id = ?').get(id);

/** Confere protocolo + chave. Mensagem igual para protocolo inexistente e chave errada (não revela o que existe). */
export function authRequest(protocol, key) {
  const m = /^(SOL|FOR)-?(\d{1,9})$/.exec(String(protocol || '').toUpperCase().replace(/\s/g, ''));
  const r = m ? db.prepare('SELECT * FROM portal_requests WHERE protocol = ?').get(`${m[1]}-${m[2].padStart(6, '0')}`) : null;
  const ok = r && crypto.timingSafeEqual(Buffer.from(r.access_key_hash, 'hex'), Buffer.from(keyHash(key), 'hex'));
  if (!ok) throw fail('NAO_ENCONTRADA', 'Protocolo ou chave não conferem. Confira os dados enviados no WhatsApp.', 404);
  return r;
}

export function publicView(r) {
  const t = TYPES[r.type];
  const events = db.prepare('SELECT id, kind, author, text, at FROM portal_events WHERE request_id = ? AND internal = 0 ORDER BY at, id').all(r.id);
  const atts = db.prepare('SELECT id, event_id, author, name, mime, size, file IS NOT NULL AS available, created_at FROM portal_attachments WHERE request_id = ? AND internal = 0 ORDER BY id').all(r.id);
  return {
    protocol: r.protocol, type: r.type, label: t?.label || r.type, audience: r.audience,
    status: r.status, status_label: STATUSES[r.status], open: OPEN_STATUSES.includes(r.status),
    name: r.name ? String(r.name).split(' ')[0] : null, plate: r.plate, created_at: r.created_at, updated_at: r.updated_at,
    events: events.map((e) => ({ ...e, attachments: atts.filter((a) => a.event_id === e.id).map(({ event_id: _e, ...a }) => ({ ...a, available: !!a.available })) })),
  };
}

export function trackRequest(protocol, key) { return publicView(authRequest(protocol, key)); }

/** O cliente responde pelo site (texto e/ou arquivos). Se estava "aguardando o cliente", volta para "em andamento". */
export function customerReply(protocol, key, text, files = []) { return replyAs(authRequest(protocol, key), text, files); }

/** Resposta do cliente a uma solicitação já conferida (pela chave ou pelo login). */
export function replyAs(r, text, files = []) {
  if (!OPEN_STATUSES.includes(r.status)) throw fail('ENCERRADA', 'Esta solicitação já foi encerrada. Se precisar, abra uma nova.');
  const body = txt(text, 3000);
  if (!body && !files.length) throw fail('VAZIA', 'Escreva uma mensagem ou anexe um arquivo');
  checkFiles(files);
  db.transaction(() => {
    const ev = addEvent(r.id, { kind: 'mensagem', author: 'cliente', text: body });
    saveFiles(r.id, ev, 'cliente', false, files);
    db.prepare("UPDATE portal_requests SET unread = 1, status = CASE WHEN status = 'aguardando_cliente' THEN 'em_andamento' ELSE status END WHERE id = ?").run(r.id);
  })();
  const fresh = getRaw(r.id);
  notifier.staff({ event: 'resposta', request: listRow(fresh) });
  return publicView(fresh);
}

export function publicAttachment(protocol, key, attId) { return attachmentOf(authRequest(protocol, key), attId); }

export function attachmentOf(r, attId) {
  const a = db.prepare('SELECT * FROM portal_attachments WHERE id = ? AND request_id = ? AND internal = 0').get(Number(attId), r.id);
  if (!a) throw fail('NAO_ENCONTRADO', 'Arquivo não encontrado', 404);
  return readAttachment(a);
}

// ---------------------------------------------------------------- equipe

const userName = (id) => (id ? db.prepare('SELECT name FROM users WHERE id = ?').get(id)?.name || null : null);

export function listRow(r) {
  const t = now();
  return {
    id: r.id, protocol: r.protocol, audience: r.audience, type: r.type, type_label: TYPES[r.type]?.label || r.type, icon: TYPES[r.type]?.icon || '•',
    status: r.status, priority: r.priority, name: r.name, phone: r.phone, plate: r.plate, summary: r.summary,
    assigned_user_id: r.assigned_user_id, assigned_name: userName(r.assigned_user_id),
    due_at: r.due_at, overdue: !!(r.due_at && r.due_at < t && OPEN_STATUSES.includes(r.status)),
    unread: !!r.unread, customer_id: r.customer_id, supplier_id: r.supplier_id, created_at: r.created_at, updated_at: r.updated_at,
  };
}

function getRequest(companyId, id) {
  const r = db.prepare('SELECT * FROM portal_requests WHERE id = ? AND company_id = ?').get(Number(id), companyId);
  if (!r) throw fail('NAO_ENCONTRADA', 'Solicitação não encontrada', 404);
  return r;
}

/** Lista para o painel. filtros: audience, status (aberta = todas em aberto), type, assigned (me | none | id), q, overdue. */
export function listRequests(companyId, userId, f = {}) {
  const where = ['company_id = ?'];
  const args = [companyId];
  if (f.audience && ['cliente', 'fornecedor'].includes(f.audience)) { where.push('audience = ?'); args.push(f.audience); }
  if (f.status === 'abertas' || !f.status) where.push(`status IN ('${OPEN_STATUSES.join("','")}')`);
  else if (STATUSES[f.status]) { where.push('status = ?'); args.push(f.status); }
  if (f.type && TYPES[f.type]) { where.push('type = ?'); args.push(f.type); }
  if (f.assigned === 'me') { where.push('assigned_user_id = ?'); args.push(userId); } else if (f.assigned === 'none') where.push('assigned_user_id IS NULL');
  else if (Number(f.assigned)) { where.push('assigned_user_id = ?'); args.push(Number(f.assigned)); }
  if (f.overdue === '1') { where.push(`due_at < ? AND status IN ('${OPEN_STATUSES.join("','")}')`); args.push(now()); }
  if (f.q) {
    const q = `%${String(f.q).trim().slice(0, 60)}%`;
    const d = digits(f.q);
    where.push(`(protocol LIKE ? OR name LIKE ? OR plate LIKE ? OR summary LIKE ? OR email LIKE ?${d.length >= 4 ? ' OR phone LIKE ? OR doc LIKE ?' : ''})`);
    args.push(q, q, `%${normPlate(f.q)}%`, q, q, ...(d.length >= 4 ? [`%${d}%`, `%${d}%`] : []));
  }
  const order = "CASE priority WHEN 'urgente' THEN 0 WHEN 'alta' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END";
  return ((brutas) => levarTeto(brutas, brutas.map(listRow)))(comTeto(`SELECT * FROM portal_requests WHERE ${where.join(' AND ')} ORDER BY CASE WHEN status IN ('resolvida','cancelada') THEN 1 ELSE 0 END, ${order}, COALESCE(due_at, created_at)`, args, 300));
}

/** Contadores para o painel e o selo do botão. */
export function summary(companyId, userId) {
  const open = `status IN ('${OPEN_STATUSES.join("','")}')`;
  const c = (sql, ...a) => db.prepare(`SELECT COUNT(*) AS n FROM portal_requests WHERE company_id = ? AND ${sql}`).get(companyId, ...a).n;
  return {
    abertas: c(open), novas: c("status = 'nova'"), minhas: c(`${open} AND assigned_user_id = ?`, userId), sem_responsavel: c(`${open} AND assigned_user_id IS NULL`),
    atrasadas: c(`${open} AND due_at < ?`, now()), nao_lidas: c(`${open} AND unread = 1`),
    fornecedores_em_analise: db.prepare("SELECT COUNT(*) AS n FROM suppliers WHERE company_id = ? AND status = 'em_analise'").get(companyId).n,
  };
}

// Datas no formato brasileiro na tela da equipe (gravadas como AAAA-MM-DD)
function showValue(f, v) {
  if (Array.isArray(v)) return v.join(', ');
  if ((f.type === 'date' || f.type === 'datetime') && /^\d{4}-\d{2}-\d{2}/.test(String(v))) return `${String(v).slice(0, 10).split('-').reverse().join('/')}${String(v).slice(10)}`;
  return v;
}

export function requestDetail(companyId, id, { markRead = true } = {}) {
  const r = getRequest(companyId, id);
  if (markRead && r.unread) db.prepare('UPDATE portal_requests SET unread = 0 WHERE id = ?').run(r.id);
  const t = TYPES[r.type];
  let data = {};
  try { data = JSON.parse(r.data || '{}'); } catch { data = {}; }
  const fields = t ? t.fields.filter((f) => f.type !== 'file' && f.k !== 'plate' && data[f.k] !== undefined).map((f) => ({ label: f.label, value: showValue(f, data[f.k]) })) : [];
  if (data.contact_name) fields.unshift({ label: 'Quem preencheu', value: data.contact_name });
  const events = db.prepare('SELECT e.*, u.name AS user_name FROM portal_events e LEFT JOIN users u ON u.id = e.user_id WHERE e.request_id = ? ORDER BY e.at, e.id').all(r.id);
  const atts = db.prepare('SELECT id, event_id, author, internal, name, mime, size, file IS NOT NULL AS available, created_at FROM portal_attachments WHERE request_id = ? ORDER BY id').all(r.id);
  const customer = r.customer_id ? db.prepare('SELECT id, name, stage, phone, doc FROM customers WHERE id = ? AND company_id = ?').get(r.customer_id, companyId) || null : null;
  const supplier = r.supplier_id ? supplierRow(db.prepare('SELECT * FROM suppliers WHERE id = ?').get(r.supplier_id)) : null;
  const history = db.prepare(`SELECT id, protocol, type, status, created_at FROM portal_requests WHERE company_id = ? AND id != ? AND (
      (phone IS NOT NULL AND phone = ?) OR (doc IS NOT NULL AND doc = ?) OR (customer_id IS NOT NULL AND customer_id = ?)) ORDER BY created_at DESC LIMIT 20`)
    .all(companyId, r.id, r.phone, r.doc, r.customer_id).map((h) => ({ ...h, type_label: TYPES[h.type]?.label || h.type }));
  return {
    ...listRow({ ...r, unread: 0 }), email: r.email, doc: r.doc, page: r.page, consent_at: r.consent_at, closed_at: r.closed_at,
    fields, note: t?.note || null, customer, supplier, history,
    events: events.map((e) => ({ id: e.id, kind: e.kind, author: e.author, user_name: e.user_name, internal: !!e.internal, text: e.text, at: e.at,
      attachments: atts.filter((a) => a.event_id === e.id).map((a) => ({ ...a, internal: !!a.internal, available: !!a.available })) })),
  };
}

const STATUS_MSG = {
  em_andamento: 'Nossa equipe já está cuidando do seu pedido.',
  aguardando_cliente: 'Precisamos de uma informação sua para continuar.',
  resolvida: 'Seu pedido foi concluído. Obrigado por falar com a SAL!',
  cancelada: 'Seu pedido foi cancelado.',
};

/**
 * Altera status, prioridade, responsável e/ou prazo. Cada mudança vira um evento (histórico).
 * Status muda → o cliente é avisado por WhatsApp (a não ser que notify=false).
 */
export async function updateRequest(companyId, actor, id, b = {}) {
  pessoaCom229(actor, 'solicitacoes.atender', 'altera solicitação'); // 229 (P-228a): antes só a rota conferia. 231 (P-230a): a rota e a resposta com mudança de situação exigem "atender solicitações"; a Assistência 24h nunca muda a situação por aqui
  const r = getRequest(companyId, id);
  const uid = actor.user.id;
  const who = actor.user.name || 'Equipe';
  const sets = {};
  const evs = [];
  if (b.status !== undefined && b.status !== r.status) {
    if (!STATUSES[b.status]) throw fail('STATUS_INVALIDO', 'Status inválido');
    sets.status = b.status;
    sets.closed_at = OPEN_STATUSES.includes(b.status) ? null : now();
    evs.push({ kind: 'status', text: `${STATUSES[r.status]} → ${STATUSES[b.status]}`, internal: false });
  }
  if (b.priority !== undefined && b.priority !== r.priority) {
    if (!PRIORITIES[b.priority]) throw fail('PRIORIDADE_INVALIDA', 'Prioridade inválida');
    sets.priority = b.priority;
    evs.push({ kind: 'prioridade', text: `Prioridade: ${PRIORITIES[r.priority]} → ${PRIORITIES[b.priority]}`, internal: true });
  }
  if (b.assigned_user_id !== undefined) {
    const to = b.assigned_user_id === null || b.assigned_user_id === '' ? null : Number(b.assigned_user_id);
    if (to !== r.assigned_user_id) {
      if (to && !db.prepare('SELECT 1 FROM users WHERE id = ? AND active = 1').get(to)) throw fail('USUARIO_INVALIDO', 'Atendente não encontrado');
      sets.assigned_user_id = to;
      evs.push({ kind: 'responsavel', text: to ? `Responsável: ${userName(to)}${to === uid ? ' (assumiu)' : ` (por ${who})`}` : 'Sem responsável', internal: true });
    }
  }
  if (b.due_at !== undefined) {
    const due = b.due_at === null || b.due_at === '' ? null : Number(b.due_at);
    if (due !== null && !(due > 1e9)) throw fail('PRAZO_INVALIDO', 'Prazo inválido');
    if (due !== r.due_at) { sets.due_at = due; evs.push({ kind: 'prazo', text: due ? `Prazo: ${fmtDate(due)}` : 'Sem prazo', internal: true }); }
  }
  if (!Object.keys(sets).length) return requestDetail(companyId, r.id, { markRead: false });
  db.transaction(() => {
    db.prepare(`UPDATE portal_requests SET ${Object.keys(sets).map((k) => `${k} = @${k}`).join(', ')} WHERE id = @id`).run({ ...sets, id: r.id });
    for (const e of evs) addEvent(r.id, { ...e, author: 'equipe', userId: uid });
  })();
  audit(companyId, { type: 'user', id: uid }, 'portal.solicitacao_alterada', 'portal_request', r.id, Object.keys(sets));
  const fresh = getRaw(r.id);
  if (sets.status && b.notify !== false) {
    await tellCustomer(fresh, `SAL — protocolo *${fresh.protocol}*\nSituação: *${STATUSES[sets.status]}*\n${STATUS_MSG[sets.status] || ''}${trackLine(fresh)}`);
  }
  if (sets.assigned_user_id && sets.assigned_user_id !== uid) notifier.staff({ event: 'atribuida', request: listRow(fresh), to: [sets.assigned_user_id], by: who });
  else notifier.staff({ event: 'alterada', request: listRow(fresh) });
  return requestDetail(companyId, r.id, { markRead: false });
}

/** Nota interna (só a equipe vê) ou resposta ao cliente (aparece no site e vai por WhatsApp). */
export async function staffMessage(companyId, actor, id, { text, internal, status } = {}, files = []) {
  pessoaComAlguma229(actor, ['solicitacoes.atender', 'assistencia.atender'], 'responde solicitação'); // 229 (P-228a): antes só a rota conferia. 231 (P-230a): a rota das solicitações (atender) ou a Assistência 24h (nota interna ao abrir o chamado)
  const r = getRequest(companyId, id);
  const body = txt(text, 4000);
  if (!body && !files.length) throw fail('VAZIA', 'Escreva a mensagem ou anexe um arquivo');
  const isInternal = internal === true || internal === '1' || internal === 'true';
  if (!isInternal && !OPEN_STATUSES.includes(r.status) && !status) throw fail('ENCERRADA', 'Solicitação encerrada: reabra (mude o status) antes de responder ao cliente');
  checkFiles(files);
  db.transaction(() => {
    const ev = addEvent(r.id, { kind: isInternal ? 'nota' : 'mensagem', author: 'equipe', userId: actor.user.id, internal: isInternal, text: body });
    saveFiles(r.id, ev, 'equipe', isInternal, files);
    if (!isInternal && r.status === 'nova') db.prepare("UPDATE portal_requests SET status = 'em_andamento' WHERE id = ?").run(r.id);
    if (!isInternal && !r.assigned_user_id) db.prepare('UPDATE portal_requests SET assigned_user_id = ? WHERE id = ?').run(actor.user.id, r.id);
  })();
  audit(companyId, { type: 'user', id: actor.user.id }, isInternal ? 'portal.nota' : 'portal.resposta', 'portal_request', r.id);
  if (status && status !== getRaw(r.id).status) await updateRequest(companyId, actor, r.id, { status, notify: false });
  const fresh = getRaw(r.id);
  if (!isInternal) {
    const extra = files.length ? `\n(${files.length} arquivo${files.length > 1 ? 's' : ''} anexado${files.length > 1 ? 's' : ''} — veja no site)` : '';
    const st = status && STATUSES[status] ? `\nSituação: *${STATUSES[status]}*` : '';
    await tellCustomer(fresh, `SAL — protocolo *${fresh.protocol}*\n\n${body || ''}${extra}${st}${trackLine(fresh)}\n\nPara responder, use a página de acompanhamento com a sua chave.`);
  }
  notifier.staff({ event: 'alterada', request: listRow(fresh) });
  return requestDetail(companyId, r.id, { markRead: false });
}

export function staffAttachment(companyId, attId) {
  const a = db.prepare('SELECT a.* FROM portal_attachments a JOIN portal_requests r ON r.id = a.request_id WHERE a.id = ? AND r.company_id = ?').get(Number(attId), companyId);
  if (!a) throw fail('NAO_ENCONTRADO', 'Arquivo não encontrado', 404);
  return readAttachment(a);
}

/** Nova chave de acompanhamento (o cliente perdeu a antiga). Vai por WhatsApp; a equipe também vê para passar por telefone. */
export async function regenerateKey(companyId, actor, id) {
  pessoaCom229(actor, 'solicitacoes.atender', 'gera nova chave de acompanhamento'); // 229 (P-228a): antes só a rota conferia
  const r = getRequest(companyId, id);
  const key = newAccessKey();
  db.prepare('UPDATE portal_requests SET access_key_hash = ? WHERE id = ?').run(keyHash(key), r.id);
  addEvent(r.id, { kind: 'sistema', author: 'equipe', userId: actor.user.id, internal: true, text: 'Nova chave de acompanhamento gerada (a anterior deixou de valer)' });
  audit(companyId, { type: 'user', id: actor.user.id }, 'portal.nova_chave', 'portal_request', r.id);
  const sent = await tellCustomer(r, `SAL — protocolo *${r.protocol}*\nSua nova chave de acompanhamento: *${key}*${trackLine(r)}`);
  return { key, sent };
}

/** Liga a solicitação a um cliente do CRM (acha pelo WhatsApp, documento ou e-mail; se não achar, cadastra). */
export async function linkCustomer(companyId, actor, id) {
  pessoaCom229(actor, ['solicitacoes.atender', 'crm.editar'], 'liga a solicitação ao cadastro do cliente'); // 229 (P-228a): antes só a rota conferia
  const r = getRequest(companyId, id);
  if (r.audience !== 'cliente') throw fail('NAO_E_CLIENTE', 'Só solicitações de clientes vão para o CRM');
  let cid = r.customer_id || findCustomer(companyId, r);
  if (!cid) {
    const crm = await import('../crm/customers.js');
    const type = r.doc?.length === 14 ? 'pj' : 'pf';
    const c = crm.createCustomer(companyId, actor, { type, name: r.name || 'Cliente do site', phone: r.phone, email: r.email, doc: r.doc, source: 'site', notes: `Criado pela solicitação ${r.protocol}` });
    cid = c.id;
  }
  db.prepare('UPDATE portal_requests SET customer_id = ? WHERE id = ?').run(cid, r.id);
  addEvent(r.id, { kind: 'sistema', author: 'equipe', userId: actor.user.id, internal: true, text: 'Ligada ao cadastro do cliente no CRM' });
  return requestDetail(companyId, r.id, { markRead: false });
}

// ---------------------------------------------------------------- fornecedores

function supplierRow(s) {
  if (!s) return null;
  let cats = [];
  try { cats = JSON.parse(s.categories || '[]'); } catch { cats = []; }
  return { ...s, categories: cats, status_label: SUPPLIER_STATUSES[s.status] || s.status, reviewed_name: userName(s.reviewed_by) };
}

export function listSuppliers(companyId, f = {}) {
  const where = ['company_id = ?'];
  const args = [companyId];
  if (f.status && SUPPLIER_STATUSES[f.status]) { where.push('status = ?'); args.push(f.status); }
  if (f.category) { where.push('categories LIKE ?'); args.push(`%${JSON.stringify(String(f.category)).slice(1, -1)}%`); }
  if (f.q) { const q = `%${String(f.q).trim().slice(0, 60)}%`; where.push('(name LIKE ? OR cnpj LIKE ? OR cities LIKE ? OR contact_name LIKE ?)'); args.push(q, `%${digits(f.q) || '#'}%`, q, q); }
  return ((brutas) => levarTeto(brutas, brutas.map(supplierRow)))(comTeto(`SELECT s.*, (SELECT COUNT(*) FROM portal_requests r WHERE r.supplier_id = s.id) AS requests FROM suppliers s WHERE ${where.join(' AND ')}
    ORDER BY CASE status WHEN 'em_analise' THEN 0 WHEN 'aprovado' THEN 1 ELSE 2 END, name`, args, 500));
}

export function supplierDetail(companyId, id) {
  const s = supplierRow(db.prepare('SELECT * FROM suppliers WHERE id = ? AND company_id = ?').get(Number(id), companyId));
  if (!s) throw fail('NAO_ENCONTRADO', 'Fornecedor não encontrado', 404);
  s.requests = db.prepare('SELECT id, protocol, type, status, summary, created_at FROM portal_requests WHERE supplier_id = ? ORDER BY created_at DESC LIMIT 50').all(s.id)
    .map((r) => ({ ...r, type_label: TYPES[r.type]?.label || r.type, status_label: STATUSES[r.status] }));
  return s;
}

/** Aprovar, reprovar ou bloquear (exige permissão fornecedores.aprovar) e editar observação/categorias. */
export async function updateSupplier(companyId, actor, id, b = {}, { canApprove = false } = {}) {
  pessoaCom229(actor, 'solicitacoes.atender', 'altera fornecedor'); // 229 (P-228a): antes só a rota conferia
  const s = supplierDetail(companyId, id);
  const sets = {};
  if (b.notes !== undefined) sets.notes = txt(b.notes, 4000);
  if (Array.isArray(b.categories)) sets.categories = JSON.stringify(b.categories.filter((c) => SUPPLIER_CATEGORIES.includes(c)));
  if (b.cities !== undefined) sets.cities = txt(b.cities, 300);
  if (b.status !== undefined && b.status !== s.status) {
    if (!SUPPLIER_STATUSES[b.status]) throw fail('STATUS_INVALIDO', 'Situação inválida');
    if (!canApprove) { const e = fail('SEM_PERMISSAO', 'Sem permissão: aprovar ou bloquear fornecedores', 403); throw e; }
    sets.status = b.status; sets.reviewed_by = actor.user.id; sets.reviewed_at = now();
  }
  if (!Object.keys(sets).length) return s;
  sets.updated_at = now();
  db.prepare(`UPDATE suppliers SET ${Object.keys(sets).map((k) => `${k} = @${k}`).join(', ')} WHERE id = @id`).run({ ...sets, id: s.id });
  audit(companyId, { type: 'user', id: actor.user.id }, 'portal.fornecedor_alterado', 'supplier', s.id, Object.keys(sets));
  if (sets.status && s.phone && ['aprovado', 'reprovado'].includes(sets.status) && settings().notify_whatsapp) {
    const msg = sets.status === 'aprovado'
      ? `Olá! O cadastro da *${s.name}* como fornecedor da SAL foi *aprovado*. Em breve nossa equipe de Compras entra em contato.`
      : `Olá! Analisamos o cadastro da *${s.name}* e, no momento, ele não foi aprovado. Obrigado pelo interesse — você pode reenviar o cadastro pelo site quando quiser.`;
    try { await notifier.whatsapp(s.phone, msg); } catch (err) { console.error('Portal: aviso ao fornecedor:', err.message); }
  }
  return supplierDetail(companyId, s.id);
}

// ---------------------------------------------------------------- LGPD

// Ao anonimizar o cliente no CRM, as solicitações dele perdem os dados pessoais e os anexos.
// Ficam protocolo, tipo, datas, status e placa (histórico do veículo).
anonymizeHooks.push((_companyId, customerId) => {
  const rows = db.prepare('SELECT id FROM portal_requests WHERE customer_id = ?').all(customerId);
  for (const r of rows) {
    deleteAttachmentFiles(r.id);
    db.prepare("UPDATE portal_requests SET name = ?, phone = NULL, email = NULL, doc = NULL, data = '{}', summary = ?, ip = NULL, ua = NULL WHERE id = ?")
      .run(`Titular anonimizado #${customerId}`, 'Dados anonimizados (LGPD)', r.id);
    db.prepare("UPDATE portal_events SET text = CASE WHEN kind IN ('status','responsavel','prioridade','prazo') THEN text ELSE NULL END WHERE request_id = ?").run(r.id);
  }
});

/** Usado pelo prazo de guarda (src/crm/lgpd.js): última atividade e se há solicitação em aberto. */
export function customerActivity(customerId) {
  const r = db.prepare(`SELECT MAX(updated_at) AS t, SUM(status IN ('${OPEN_STATUSES.join("','")}')) AS open FROM portal_requests WHERE customer_id = ?`).get(customerId);
  return { last: r.t || 0, open: !!r.open };
}

export { readAttachment as _readAttachment, PORTAL_DIR };
