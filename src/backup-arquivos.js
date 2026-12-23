// ---------------------------------------------------------------------------
// Backup dos ARQUIVOS (complementa o backup diário do banco, em ./backup.js):
// fotos de vistoria, certidões, boletos e notas do financeiro, documentos de clientes, anexos das
// solicitações do site e as fotos/áudios/documentos das conversas do WhatsApp.
//
// Vai para o mesmo Dropbox do backup (Ajustes › Backup), na pasta /arquivos, de forma incremental:
// só sobe o que é novo ou mudou desde a última vez. Nada é apagado no Dropbox quando some do servidor.
// Tudo chega lá CIFRADO (AES-256-GCM): o que já é guardado cifrado vai como está; as mídias das conversas
// são cifradas antes de subir. Para abrir numa restauração é preciso a chave de recuperação
// (Ajustes › Backup › Baixar chaves de recuperação), que NÃO vai para o Dropbox.
// Restaurar: src/tools/restaurar-arquivos.mjs. Documentação: docs/BACKUP.md
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, DATA_DIR, getSetting, setSetting } from './db.js';
import { migration } from './core/migrate.js';
import { encrypt } from './crm/documents.js';
import { logIntegration } from './core/integracoes-log.js';

migration('036_backup_arquivos', (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS backup_files (
    rel TEXT PRIMARY KEY,          -- pasta/arquivo dentro de DATA_DIR
    size INTEGER NOT NULL, mtime INTEGER NOT NULL,
    uploaded_at INTEGER NOT NULL
  )`);
});

/** Pastas copiadas. cifrado = o sistema já grava o arquivo cifrado com a chave dos documentos. */
export const FOLDERS = [
  { dir: 'docs', label: 'Documentos dos clientes (LION DOCS)', cifrado: true },
  { dir: 'portal', label: 'Anexos das solicitações e pedidos de acesso do site', cifrado: true },
  { dir: 'vistorias', label: 'Fotos das vistorias', cifrado: true },
  { dir: 'licitacoes', label: 'Certidões e arquivos das licitações', cifrado: true },
  { dir: 'financeiro', label: 'Boletos, notas e recibos do financeiro', cifrado: true },
  { dir: 'despesas', label: 'Comprovantes de reembolsos, prestações de contas e cartões corporativos (103)', cifrado: true },
  { dir: 'tarefas', label: 'Anexos das tarefas da equipe', cifrado: true },
  { dir: 'empresas', label: 'Documentos societários e licenças das empresas do grupo', cifrado: true },
  { dir: 'faturamento', label: 'Notas fiscais (PDF/XML) registradas no faturamento', cifrado: true },
  { dir: 'manutencao', label: 'Orçamentos, notas e fotos das ordens de serviço de manutenção', cifrado: true },
  { dir: 'frota-documentos', label: 'Documentos dos veículos (CRLV, IPVA, seguro, laudos)', cifrado: true },
  { dir: 'frota-fotos', label: 'Fotos próprias dos veículos (cadastro da frota, 141)', cifrado: true },
  { dir: 'modelos-fotos', label: 'Fotos dos modelos de veículo da tabela de preços (Comercial, 148)', cifrado: true },
  { dir: 'sinistros', label: 'Fotos, B.O., laudos dos sinistros e PDFs das apólices de seguro', cifrado: true },
  { dir: 'compras', label: 'Cotações, notas fiscais (PDF/XML) e anexos de compras e estoque', cifrado: true },
  { dir: 'rh', label: 'Documentos dos colaboradores (ASO, CNH, contratos) e anexos de atestados e afastamentos', cifrado: true },
  { dir: 'juridico', label: 'Peças, decisões, procurações e comprovantes dos processos do Jurídico', cifrado: true },
  { dir: 'portais', label: 'CNH dos motoristas enviadas pelos clientes de frota no site (Portais)', cifrado: true },
  { dir: 'qualidade', label: 'Materiais de treinamento (PDF e vídeos), certificados de treinamentos externos e PDFs dos POPs (Qualidade)', cifrado: true },
  { dir: 'licenciamento', label: 'Contratos e documentos dos licenciados/franqueados (Licenciamento)', cifrado: true },
  { dir: 'patrimonio', label: 'Fotos, notas fiscais, termos assinados e comprovantes de baixa/venda dos bens (Patrimônio)', cifrado: true },
  { dir: 'fiscal', label: 'Comprovantes das guias de tributos pagas (Fiscal)', cifrado: true },
  { dir: 'ged', label: 'Documentos da empresa e todas as versões, inclusive os PDFs gerados dos modelos (🗂️ Documentos · SAL DOCS)', cifrado: true },
  { dir: 'email', label: 'Anexos dos e-mails de cada pessoa da equipe (📧 E-mail)', cifrado: true },
  { dir: 'fleet-master', label: 'Anexos dos contratos master Fleet/CaaS (167)', cifrado: true }, // 180
  { dir: 'patrimonio-170', label: 'Anexos de desmobilização, venda de veículo, NF de entrada e ordem de compra (170)', cifrado: true }, // 180
  { dir: 'alienacao', label: 'Contratos e documentos de alienação/financiamento dos veículos (170)', cifrado: true }, // 180
  { dir: 'migracao-anexos', label: 'Anexos importados na migração do LOCAVIA (171)', cifrado: true }, // 180
  { dir: 'media', label: 'Fotos, áudios e documentos das conversas do WhatsApp', cifrado: false },
];
const MAX_FILE = 140 * 1024 * 1024;            // limite de um envio simples ao Dropbox (150 MB)
const RUN_LIMIT = { files: 3000, bytes: 1500 * 1024 * 1024, ms: 25 * 60 * 1000 }; // por rodada; o resto vai na próxima
const DBX_UPLOAD = 'https://content.dropboxapi.com/2/files/upload';
const now = () => Math.floor(Date.now() / 1000);

let deps = { token: null, connected: () => false, fetch: (...a) => fetch(...a) };
/** ./backup.js passa a conexão do Dropbox (evita importação circular). Testes trocam o fetch. */
export function setDropbox(d) { deps = { ...deps, ...d }; }

function* walk(folder) {
  const base = path.join(DATA_DIR, folder.dir);
  if (!fs.existsSync(base)) return;
  const stack = [''];
  while (stack.length) {
    const sub = stack.pop();
    for (const e of fs.readdirSync(path.join(base, sub), { withFileTypes: true })) {
      const rel = path.join(sub, e.name);
      if (e.isDirectory()) stack.push(rel);
      else if (e.isFile() && !e.name.startsWith('.')) {
        const st = fs.statSync(path.join(base, rel));
        yield { rel: `${folder.dir}/${rel.split(path.sep).join('/')}`, full: path.join(base, rel), size: st.size, mtime: Math.floor(st.mtimeMs / 1000), folder };
      }
    }
  }
}

/** O que falta subir (novo ou alterado) e o tamanho de cada pasta. */
export function pendingFiles() {
  const known = new Map(db.prepare('SELECT rel, size, mtime FROM backup_files').all().map((r) => [r.rel, r]));
  const pending = [];
  const folders = FOLDERS.map((f) => ({ dir: f.dir, label: f.label, files: 0, bytes: 0, pending: 0 }));
  for (const f of FOLDERS) {
    const info = folders.find((x) => x.dir === f.dir);
    for (const x of walk(f)) {
      info.files += 1; info.bytes += x.size;
      const k = known.get(x.rel);
      if (!k || k.size !== x.size || k.mtime !== x.mtime) { pending.push(x); info.pending += 1; }
    }
  }
  return { pending, folders };
}

async function upload(dbxPath, body) {
  const token = await deps.token();
  const arg = JSON.stringify({ path: dbxPath, mode: 'overwrite', mute: true }).replace(/[^\x00-\x7f]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
  const r = await deps.fetch(DBX_UPLOAD, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream', 'Dropbox-API-Arg': arg }, body });
  if (r.status === 429) { const e = new Error('O Dropbox pediu para esperar (muitos envios)'); e.retry = true; throw e; }
  if (!r.ok) throw new Error(`Dropbox ${r.status}: ${(await r.text()).slice(0, 160)}`);
}

let running = false;
export const isRunning = () => running;

/** Sobe os arquivos novos/alterados. Devolve o resumo e guarda em last_files_backup. */
export async function syncFiles({ limit = RUN_LIMIT } = {}) {
  if (!deps.connected()) return { skipped: 'Dropbox não conectado' };
  if (running) return { skipped: 'já em andamento' };
  running = true;
  const t0 = Date.now();
  const res = { started_at: new Date().toISOString(), sent: 0, bytes: 0, skipped_big: [], errors: 0, remaining: 0 };
  try {
    const { pending } = pendingFiles();
    const mark = db.prepare('INSERT INTO backup_files (rel, size, mtime, uploaded_at) VALUES (?, ?, ?, ?) ON CONFLICT(rel) DO UPDATE SET size = excluded.size, mtime = excluded.mtime, uploaded_at = excluded.uploaded_at');
    for (let i = 0; i < pending.length; i++) {
      const x = pending[i];
      if (res.sent >= limit.files || res.bytes >= limit.bytes || Date.now() - t0 > limit.ms) { res.remaining = pending.length - i; break; }
      if (x.size > MAX_FILE) { if (res.skipped_big.length < 20) res.skipped_big.push(x.rel); mark.run(x.rel, x.size, x.mtime, now()); continue; }
      try {
        const raw = fs.readFileSync(x.full);
        const body = x.folder.cifrado ? raw : encrypt(raw, `backup:${x.rel}`);
        const dest = `/arquivos/${x.rel}${x.folder.cifrado ? '' : '.zde'}`;
        try { await upload(dest, body); } catch (e) { if (!e.retry) throw e; await new Promise((r) => setTimeout(r, 30000)); await upload(dest, body); }
        mark.run(x.rel, x.size, x.mtime, now());
        res.sent += 1; res.bytes += x.size;
      } catch (err) {
        res.errors += 1;
        res.last_error = err.message;
        if (res.errors >= 10) { res.remaining = pending.length - i - 1; break; } // Dropbox fora do ar ou cheio: tenta amanhã
      }
    }
  } catch (err) {
    res.errors += 1; res.last_error = err.message;
  } finally {
    running = false;
  }
  res.finished_at = new Date().toISOString();
  res.ok = res.errors === 0;
  setSetting('last_files_backup', JSON.stringify(res));
  if (res.errors) console.error('Backup dos arquivos:', res.errors, 'erro(s);', res.last_error);
  // M23: Central de integrações (nunca derruba o backup)
  logIntegration(1, 'dropbox_backup', res.ok, res.ok ? `Arquivos: ${res.sent} enviado(s)${res.remaining ? `, ${res.remaining} ficam para a próxima rodada` : ''}` : `Arquivos: ${res.errors} erro(s) — ${res.last_error || 'erro'}`);
  return res;
}

export function filesStatus() {
  let last = null;
  try { last = JSON.parse(getSetting('last_files_backup') || 'null'); } catch { /* nenhum */ }
  const { folders, pending } = pendingFiles();
  const sent = db.prepare('SELECT COUNT(*) n FROM backup_files').get().n;
  return { last, running, folders, pending: pending.length, pending_bytes: pending.reduce((s, x) => s + x.size, 0), sent };
}

// ---------- chaves de recuperação ----------
const keyHex = (env, file, kind) => {
  const v = process.env[env];
  // 213: a chave 2 vinda da variável é usada pelo sistema como SHA-256 do texto (src/core/segredos.js); o arquivo de chaves
  // mostrava o texto cru com o rótulo "_HEX" e, gravado em data/.secret-key como manda o roteiro, não abria os segredos.
  if (v) return { origem: `variável ${env} do servidor`, valor: kind === 'docs' ? (!/^[0-9a-f]{64}$/i.test(v) ? Buffer.from(v, 'base64').toString('hex') : v) : crypto.createHash('sha256').update(v).digest('hex') };
  const f = path.join(DATA_DIR, file);
  return fs.existsSync(f) ? { origem: `arquivo data/${file}`, valor: fs.readFileSync(f, 'utf8').trim() } : null;
};

/** Texto com as chaves que abrem a cópia (guardar FORA do Dropbox: gerenciador de senhas, pen drive no cofre). */
export function recoveryKit() {
  const docs = keyHex('DOCS_ENCRYPTION_KEY', 'docs.key', 'docs');
  const sec = keyHex('ZAPDESK_SECRET_KEY', '.secret-key', 'secret');
  const id = docs ? crypto.createHash('sha256').update(Buffer.from(docs.valor, 'hex')).digest('hex').slice(0, 12) : '—';
  return [
    'ZapDesk SAL — CHAVES DE RECUPERAÇÃO DO BACKUP',
    `Gerado em ${new Date().toLocaleString('pt-BR', { timeZone: 'America/Cuiaba' })}`,
    '',
    'GUARDE ESTE ARQUIVO EM LUGAR SEGURO E SEPARADO DO DROPBOX (gerenciador de senhas, pen drive no cofre).',
    'Quem tiver este arquivo e a cópia do Dropbox consegue abrir os documentos dos clientes. Não envie por WhatsApp ou e-mail.',
    '',
    `1) Chave dos documentos (abre docs, fotos de vistoria, anexos, boletos, as mídias da pasta /arquivos e a cópia do banco zapdesk-dia-DD.db.zde) — identificação ${id}`,
    docs ? `   origem: ${docs.origem}` : '   (não encontrada)',
    docs ? `   DOCS_ENCRYPTION_KEY=${docs.valor}` : '',
    '',
    '2) Chave dos segredos do painel (credenciais do WhatsApp oficial guardadas no banco)',
    sec ? `   origem: ${sec.origem}` : '   (não encontrada)',
    sec ? `   ZAPDESK_SECRET_KEY_HEX=${sec.valor}` : '',
    '',
    'Para restaurar: siga o roteiro docs/RESTAURACAO.md do repositório, passo a passo (ferramentas src/tools/restaurar-banco.mjs e src/tools/restaurar-arquivos.mjs).',
    'Na restauração, grave a linha da chave 1 (só os 64 caracteres depois do "=") em data/docs.key e a da chave 2 em data/.secret-key ANTES de ligar o sistema.',
    '',
  ].join('\n');
}
