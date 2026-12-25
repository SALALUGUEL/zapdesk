// Frente 213 — ENSAIO DE DESASTRE: provar que a cópia de segurança RESTAURA. Parte de uma base viva (a do ensaio
// geral: scripts/ensaio-mes.mjs --manter --parte2), acrescenta anexos, mídia de conversa, 2FA e credenciais cifradas
// (tudo FICTÍCIO), faz o backup pelos caminhos do administrador (botão/rota, rotina das 3h e envio ao Dropbox — aqui o
// SIMULADO LOCAL, test/apoio-dropbox-falso.js), DESTRÓI o ambiente (pasta de dados nova e vazia) e RESTAURA seguindo
// só o roteiro de docs/RESTAURACAO.md, com os mesmos comandos. No fim escreve a tabela "invariante → conta → fecha?"
// (docs/ENSAIO-DESASTRE-213.md).
//
// Como rodar (fora do `npm test` e da imagem — é ferramenta de quem desenvolve):
//     TMPDIR=/algum/lugar node scripts/ensaio-desastre.mjs --base=<pasta mantida do ensaio-mes> [--relatorio=arquivo.md]
//                                    [--json=arquivo.json] [--grande=400] [--sem-rotina] [--manter]
// --grande=N: tamanho (MB) da base grande usada para medir tempo (0 = não mede).  --sem-rotina: pula a espera de 15 min
// da rotina agendada.  Nada sai para a internet; os servidores são encerrados pelo PID que este roteiro subiu.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { ambiente, caderno } from './ensaio-mes-apoio.mjs';
import { RAIZ, UA } from './ambiente-local.mjs';
import { retratoBanco, compararRetratos } from '../src/tools/retrato-banco.mjs';

const arg = (nome) => process.argv.find((a) => a === `--${nome}` || a.startsWith(`--${nome}=`));
const valor = (nome) => { const a = arg(nome); return a && a.includes('=') ? a.slice(a.indexOf('=') + 1) : null; };
const log = (...a) => console.log(...a);
const base = valor('base');
if (!base || !fs.existsSync(path.join(base, 'zapdesk.db'))) { console.error('Informe --base=<pasta mantida do ensaio-mes (com zapdesk.db)>'); process.exit(1); }
const W = fs.mkdtempSync(path.join(os.tmpdir(), 'ensaio-desastre-'));
const C = caderno(log);
const T = { tempos: [], achados: C.achados, dados: {} };
const tempo = (o_que, ms, extra = '') => { T.tempos.push({ o_que, ms, extra }); log(`   ⏱ ${o_que}: ${ms} ms${extra ? ` (${extra})` : ''}`); };
const Database = createRequire(path.join(RAIZ, 'package.json'))('better-sqlite3');
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));
const SENHA = 'Ensaio@Mes2026';
const dropbox = path.join(W, 'dropbox-falso', 'Aplicativos', 'ZapDesk Backup SAL');
const chaves = path.join(W, 'cofre-do-dono', 'zapdesk-sal-chaves-de-recuperacao.txt');
fs.mkdirSync(path.dirname(chaves), { recursive: true });
const REDE_LOG = path.join(W, 'chamadas-externas-bloqueadas.txt');
// os servidores (e os processos de apoio) do ensaio sobem com o fetch vigiado: Dropbox → simulado local; resto bloqueado
process.env.ENSAIO213_DROPBOX = dropbox; process.env.ENSAIO213_REDE_LOG = REDE_LOG;
process.env.NODE_OPTIONS = `${process.env.NODE_OPTIONS || ''} --import ${JSON.stringify(new URL('./ensaio-desastre-rede.mjs', import.meta.url).href)}`.trim();
const DIA = '2027-02-03'; // o "dia do desastre" (a base do ensaio geral termina em janeiro/2027)
let codigo = 0;
const ambientes = [];

// ---------------------------------------------------------------- apoio
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function totp(segredo, ms = Date.now()) { // RFC 6238 (o mesmo do aplicativo autenticador)
  let bits = 0; let v = 0; const out = [];
  for (const ch of segredo.replace(/\s|=/g, '').toUpperCase()) { v = (v << 5) | B32.indexOf(ch); bits += 5; if (bits >= 8) { out.push((v >>> (bits - 8)) & 255); bits -= 8; } }
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(Math.floor(ms / 1000 / 30)));
  const h = crypto.createHmac('sha1', Buffer.from(out)).update(msg).digest();
  const off = h[h.length - 1] & 0x0f;
  return String((((h[off] & 0x7f) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3]) % 1e6).padStart(6, '0');
}
const PDF = (texto) => Buffer.from(`%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\n% ${texto}\n${crypto.randomBytes(3000).toString('hex')}\ntrailer<</Root 1 0 R>>\n%%EOF\n`);
const PNG = () => Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex'), crypto.randomBytes(2048)]);
const JPG = () => Buffer.concat([Buffer.from('ffd8ffe000104a46494600010100000100010000', 'hex'), crypto.randomBytes(4096), Buffer.from('ffd9', 'hex')]);
const form = (campos, arquivos) => { const f = new FormData(); for (const [k, v] of Object.entries(campos || {})) f.append(k, String(v)); for (const [campo, nome, buf, mime] of arquivos) f.append(campo, new Blob([buf], { type: mime }), nome); return f; };

/** Todos os arquivos de uma pasta de dados (menos o banco, as cópias locais e a sessão do WhatsApp): caminho → sha256. */
function arquivosDe(dir) {
  const out = {};
  const anda = (rel) => {
    for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const r = path.join(rel, e.name);
      if (e.isDirectory()) { if (rel === '' && ['backups', 'whatsapp-auth'].includes(e.name)) continue; anda(r); continue; }
      if (rel === '' && /^zapdesk\.db|^ensaio-x\.json$/.test(e.name)) continue;
      out[r.split(path.sep).join('/')] = sha(fs.readFileSync(path.join(dir, r)));
    }
  };
  anda('');
  return out;
}
function interno(...args) {
  const r = spawnSync(process.execPath, ['scripts/ensaio-desastre-interno.mjs', ...args], { cwd: RAIZ, encoding: 'utf8', maxBuffer: 1 << 28 });
  const linha = r.stdout.split('\n').find((l) => l.startsWith('RESULTADO '));
  if (!linha) throw new Error(`ensaio-desastre-interno ${args[0]} falhou: ${(r.stderr || r.stdout).slice(-800)}`);
  return JSON.parse(linha.slice(10));
}
/** Roda uma ferramenta do roteiro, como o técnico: devolve { codigo, saida }. */
function ferramenta(nome, args, env = {}) {
  const limpo = { ...process.env }; delete limpo.DOCS_ENCRYPTION_KEY;
  const r = spawnSync(process.execPath, [`src/tools/${nome}`, ...args], { cwd: RAIZ, encoding: 'utf8', env: { ...limpo, ...env } });
  return { codigo: r.status, saida: `${r.stdout}${r.stderr}`.trim() };
}
async function subir(dir, iso) { const E = await ambiente(dir, { senha: SENHA, log }); ambientes.push(E); await E.irPara(iso); return E; }
async function entrar(E, usuario, senha, extra = {}) {
  const r = await fetch(`${E.S.base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': UA }, body: JSON.stringify({ username: usuario, password: senha, adiar: true, ...extra }) });
  return { status: r.status, cookie: (r.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; '), body: await r.json().catch(() => ({})) };
}
const VOLATIL = /(^|_)(at|em|ts)$|gerad|agora|^now$|conferido|server_time|atualizado|elapsed|^ms$/i;
// "pendencias" do painel da diretoria é a situação AO VIVO do servidor (ex.: "WhatsApp com erro nas últimas 24 h"), não um número de relatório
const limpar = (v) => (Array.isArray(v) ? v.map(limpar) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k]) => !VOLATIL.test(k) && k !== 'pendencias').map(([k, x]) => [k, limpar(x)])) : v);
const RELATORIOS = [
  '/api/diretoria/painel?periodo=mes&mes=2026-12', '/api/diretoria/painel?periodo=mes&mes=2027-01', '/api/bi/indicadores?from=2026-12-01&to=2026-12-31',
  '/api/contabil/balancete?from=2026-12-01&to=2026-12-31', '/api/contabil/dre?from=2027-01-01&to=2027-01-31', '/api/frota/rentabilidade?de=2026-12-01&ate=2026-12-31',
  '/api/frota/rentabilidade?de=2027-01-01&ate=2027-01-31', '/api/faturamento/numeracao', '/api/caixa/contas', '/api/financeiro/recorrentes',
];
const CORPOS = {};
async function relatorios(adm, rotulo = 'antes') { const out = {}; CORPOS[rotulo] = {}; for (const u of RELATORIOS) { const r = await adm.tenta('GET', u); CORPOS[rotulo][u] = limpar(r.body); out[u] = r.status === 200 ? sha(JSON.stringify(limpar(r.body))) : `status ${r.status}`; } return out; }
/** Caminhos em que dois JSON diferem (para explicar uma diferença de relatório). */
function ondeDifere(a, b, pre = '', out = []) {
  if (out.length > 12) return out;
  if (a && b && typeof a === 'object' && typeof b === 'object') { for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) ondeDifere(a[k], b[k], `${pre}.${k}`, out); return out; }
  if (JSON.stringify(a) !== JSON.stringify(b)) out.push(`${pre}: ${JSON.stringify(a)?.slice(0, 400)} → ${JSON.stringify(b)?.slice(0, 80)}`);
  return out;
}
const integridadeDe = async (adm) => { const r = await adm.get('/api/integridade'); return Object.fromEntries(r.itens.map((i) => [i.key, i.total ?? `erro: ${i.erro}`])); };

try {
  // ================================================================ 1. base viva
  log(`\n== 1. Base viva (cópia de ${base}) em ${W}`);
  const viva = path.join(W, 'viva');
  fs.cpSync(base, viva, { recursive: true });
  fs.rmSync(path.join(viva, 'backups'), { recursive: true, force: true });
  let E = await subir(viva, `${DIA}T10:00:00-04:00`);
  let adm = E.de('admin');
  const X = {};
  const feito = [];
  const tenta = async (rotulo, fn) => { try { const r = await fn(); if (r && r.status >= 400) throw new Error(`${r.status} ${JSON.stringify(r.body).slice(0, 200)}`); feito.push(rotulo); return r; } catch (e) { C.achado('roteiro', `não consegui montar "${rotulo}" pela API: ${String(e.message).slice(0, 220)}`); return null; } };

  const tarefa = await adm.post('/api/tarefas', { title: 'Tarefa fictícia 213 com anexos' });
  X.tarefa = tarefa.id ?? tarefa.task?.id;
  X.pdfTarefa = PDF('anexo da tarefa 213');
  await tenta('anexo PDF numa tarefa', () => adm.tenta('POST', `/api/tarefas/${X.tarefa}/anexos`, form({}, [['file', 'orcamento-ficticio-213.pdf', X.pdfTarefa, 'application/pdf']])));
  await tenta('anexo PNG numa tarefa', () => adm.tenta('POST', `/api/tarefas/${X.tarefa}/anexos`, form({}, [['file', 'foto-ficticia-213.png', PNG(), 'image/png']])));
  const canais = await adm.get('/api/team');
  const canal = (Array.isArray(canais) ? canais : canais.channels || canais.list || [])[0];
  if (canal) {
    await tenta('foto numa conversa interna (mídia)', () => adm.tenta('POST', `/api/team/${encodeURIComponent(canal.id ?? canal.key ?? canal.channel)}`, form({ text: 'foto fictícia do ensaio 213' }, [['file', 'conversa-213.jpg', JPG(), 'image/jpeg']])));
    await tenta('PDF numa conversa interna (mídia)', () => adm.tenta('POST', `/api/team/${encodeURIComponent(canal.id ?? canal.key ?? canal.channel)}`, form({ text: 'PDF fictício do ensaio 213' }, [['file', 'conversa-213.pdf', PDF('conversa 213'), 'application/pdf']])));
  } else C.achado('roteiro', 'nenhum canal de conversa interna para anexar mídia');
  const cliente = E.um('SELECT id FROM customers ORDER BY id LIMIT 1')?.id;
  await tenta('documento de cliente (CNH fictícia)', () => adm.tenta('POST', `/api/crm/customers/${cliente}/documents`, form({ type: 'cnh' }, [['file', 'cnh-ficticia-213.pdf', PDF('CNH fictícia 213'), 'application/pdf']])));
  const vistoria = E.um('SELECT id FROM fleet_inspections ORDER BY id LIMIT 1')?.id;
  if (vistoria) await tenta('fotos de vistoria', () => adm.tenta('POST', `/api/frota/vistorias/${vistoria}/fotos`, form({}, [['photos', 'vistoria-213-a.jpg', JPG(), 'image/jpeg'], ['photos', 'vistoria-213-b.jpg', JPG(), 'image/jpeg']])));
  else C.achado('roteiro', 'a base não tem vistoria para receber foto');
  const ged = await tenta('documento no SAL DOCS (PDF)', () => adm.tenta('POST', '/api/ged/documentos', form({ title: 'Contrato social fictício 213', category: 'outro' }, [['file', 'contrato-social-213.pdf', PDF('GED 213'), 'application/pdf']])));
  X.gedNumero = ged?.body?.number ?? ged?.body?.document?.number ?? null;
  await tenta('credencial cifrada (Clicksign fictícia)', () => adm.tenta('PUT', '/api/integracoes/clicksign/credenciais/access_token', { value: 'token-ficticio-213-clicksign-nao-vale-nada' }));
  // 2FA por aplicativo para uma pessoa da equipe
  const diego = E.de('diego.financeiro');
  const ini = await tenta('2FA por aplicativo (diego.financeiro)', () => diego.tenta('POST', '/api/compliance/2fa/iniciar', { password: SENHA }));
  if (ini?.body?.secret) {
    X.segredo2fa = ini.body.secret;
    const conf = await diego.tenta('POST', '/api/compliance/2fa/confirmar', { code: totp(X.segredo2fa) });
    X.recuperacao = conf.body?.recovery_codes || conf.body?.codes || [];
    if (conf.status >= 400) C.achado('roteiro', `2FA não confirmou: ${JSON.stringify(conf.body).slice(0, 200)}`);
  }
  log(`   montado pela API: ${feito.join('; ')}`);
  X.semCodigo = (await entrar(E, 'diego.financeiro', SENHA)).status;
  await pausa(31000); // o código do aplicativo vale uma vez por passo de 30 s
  X.comCodigo = (await entrar(E, 'diego.financeiro', SENHA, { code: totp(X.segredo2fa || 'AAAA') })).status;
  C.confere('B-0. Antes do desastre: quem tem 2FA só entra com o código', `diego.financeiro sem código → ${X.semCodigo}; com o código do aplicativo → ${X.comCodigo}`, X.semCodigo !== 200 && X.comCodigo === 200);

  // ================================================================ 2. backup pelos caminhos do administrador
  log('\n== 2. Backup');
  // 2a) pelo botão "Fazer backup agora" (rota) e "Baixar cópia agora", com o sistema no ar e SEM Dropbox (só no servidor)
  let t0 = Date.now();
  let run = await adm.post('/api/backup/run');
  tempo('POST /api/backup/run (botão "Fazer backup agora", só no servidor)', Date.now() - t0);
  const baixada = await adm.cru('/api/backup/download');
  let st = null;
  for (let i = 0; i < 100; i++) { st = await adm.get('/api/backup'); if (st.teste_restauracao?.ultimo && !st.teste_restauracao.rodando) break; await pausa(200); }
  C.confere('A-1. Backup pelo botão (rota do administrador), com o sistema no ar, sem Dropbox', `resultado ${JSON.stringify({ local: run.local, dropbox: run.dropbox, erro: run.error || null, conferido: run.verified })}; "Baixar cópia agora" devolveu ${baixada.bytes.length} bytes (status ${baixada.status}); teste de restauração automático: ${st.teste_restauracao?.situacao?.status} (${st.teste_restauracao?.ultimo?.origem})`,
    run.local && !run.error && run.dropbox == null && baixada.status === 200 && baixada.bytes.subarray(0, 15).toString() === 'SQLite format 3' && st.teste_restauracao?.situacao?.status === 'ok' && st.teste_restauracao?.ultimo?.origem === 'rotina');
  const manual = await adm.post('/api/backup/teste-restauracao');
  tempo('botão "Testar restauração agora"', manual.ms, manual.detalhe);
  const saude = await adm.get('/api/system/health');
  C.confere('A-2. Saúde do sistema mostra o backup, o teste de restauração e a chave', saude.checks.filter((c) => ['backup', 'restauracao', 'chave_documentos'].includes(c.key)).map((c) => `${c.label}: ${c.status}`).join(' · '),
    manual.ok === true && manual.comparado === true && saude.checks.find((c) => c.key === 'restauracao')?.status === 'ok' && saude.checks.find((c) => c.key === 'chave_documentos')?.status === 'ok',
    'Backup fica em "aviso" enquanto não há Dropbox (cópia só no servidor)');
  await E.parar();

  // 2b) o administrador conecta o Dropbox (simulado) — cópia SEM cifra (o padrão, antes de guardar as chaves)
  interno('segredos', viva, '--plantar');
  const envio1 = interno('envio', viva, dropbox, chaves, '0');
  tempo('backup do banco + envio ao Dropbox simulado, sem cifra', envio1.ms_banco, `${envio1.backup.verified.size} bytes`);
  tempo('envio dos arquivos ao Dropbox simulado', envio1.ms_arquivos, `${envio1.arquivos.enviados} arquivo(s)`);
  C.confere('A-3. Backup sem cifra: cópia local, conferida e enviada ao Dropbox', `local ${envio1.backup.local}; verificação ${JSON.stringify(envio1.backup.verified)}; Dropbox ${envio1.backup.dropbox} (${envio1.backup.dropbox_arquivo}); ${envio1.arquivos.enviados} arquivo(s) na pasta /arquivos, ${envio1.arquivos.pendentes} pendente(s)`, envio1.backup.local && envio1.backup.dropbox === 'ok' && !envio1.backup.error && envio1.backup.dropbox_cifrado === false && envio1.arquivos.pendentes === 0);
  const R0 = envio1.antes; // retrato do instante do backup
  const H0 = arquivosDe(viva);
  C.confere('A-4. Teste automático de restauração depois do backup (novo, 213)', `${envio1.teste?.detalhe} — ${envio1.teste?.ms} ms`, envio1.teste?.ok === true && envio1.teste?.comparado === true);
  const copiaSemCifra = path.join(W, 'baixado-sem-cifra'); fs.cpSync(dropbox, copiaSemCifra, { recursive: true }); // o que estava no Dropbox neste instante

  // 2c) o mesmo botão, agora com o Dropbox conectado e o sistema no ar (o servidor de verdade fala com o Dropbox simulado)
  E = await subir(viva, `${DIA}T11:00:00-04:00`); adm = E.de('admin');
  t0 = Date.now();
  run = await adm.post('/api/backup/run');
  tempo('POST /api/backup/run (botão, com Dropbox simulado)', Date.now() - t0);
  await adm.post('/api/backup/arquivos/run');
  for (let i = 0; i < 100; i++) { st = await adm.get('/api/backup'); if (!st.files?.running && !st.teste_restauracao?.rodando) break; await pausa(200); }
  C.confere('A-5. Backup pelo botão com o Dropbox conectado (rota → Dropbox simulado)', `resultado ${JSON.stringify({ local: run.local, dropbox: run.dropbox, arquivo: run.dropbox_arquivo, erro: run.error || null })}; arquivos: ${st.files?.sent} no Dropbox, ${st.files?.pending} pendentes; aviso na tela: "${st.cifra_banco?.aviso || ''}"`,
    run.local && run.dropbox === 'ok' && !run.error && st.files?.pending === 0 && /sem cifra/.test(st.cifra_banco?.aviso || ''));
  X.relatorios = await relatorios(adm);
  X.integridade = await integridadeDe(adm);
  X.numeracao = (await adm.get('/api/faturamento/numeracao'));
  X.cookieAntigo = E.S.pessoas.admin.cookie;
  X.anexoTarefa = E.um('SELECT id FROM task_files WHERE task_id = ? ORDER BY id LIMIT 1', X.tarefa)?.id ?? null;
  await E.parar();

  // 2d) o administrador guarda as chaves e LIGA a cifra — esta é a cópia que vai ser restaurada
  X.segredos = interno('segredos', viva);
  const envio2 = interno('envio', viva, dropbox, chaves, '1');
  tempo('backup do banco + envio ao Dropbox simulado, com cifra', envio2.ms_banco, `${envio2.backup.verified.size} bytes`);
  C.confere('A-6. Backup com cifra: sobe .db.zde e o teste de restauração passa pela cifra', `Dropbox ${envio2.backup.dropbox} (${envio2.backup.dropbox_arquivo}, cifrado ${envio2.backup.dropbox_cifrado}); teste: ${envio2.teste?.detalhe}`,
    envio2.backup.dropbox === 'ok' && envio2.backup.dropbox_cifrado === true && /\.db\.zde$/.test(envio2.backup.dropbox_arquivo) && envio2.teste?.ok === true && envio2.teste?.cifrado === true);
  const R1 = envio2.antes; const H1 = arquivosDe(viva);
  X.maximos = Object.fromEntries(['invoices', 'contracts', 'ged_documents', 'tasks', 'fin_entries', 'audit_log', 'customers'].map((t) => [t, Number(String(R1.tabelas[t] || '0').split('|')[0])]));
  { const d = new Database(path.join(viva, 'zapdesk.db'), { readonly: true }); X.maxTarefa = d.prepare('SELECT MAX(id) FROM tasks').pluck().get(); X.maxGed = d.prepare('SELECT MAX(number) FROM ged_documents').pluck().get(); d.close(); }
  const noDropbox = fs.readdirSync(dropbox).sort();
  log(`   no Dropbox simulado: ${noDropbox.join(', ')}`);
  C.confere('A-7. Nenhuma chamada saiu para a internet', `${envio1.chamadas_dropbox + envio2.chamadas_dropbox} chamadas ao Dropbox simulado local nos envios; tentativas bloqueadas para fora: ${envio1.chamadas_externas_bloqueadas.length + envio2.chamadas_externas_bloqueadas.length} nos envios e ${fs.existsSync(REDE_LOG) ? fs.readFileSync(REDE_LOG, 'utf8').split('\n').filter(Boolean).length : 0} nos servidores do ensaio`,
    envio1.chamadas_externas_bloqueadas.length + envio2.chamadas_externas_bloqueadas.length === 0, 'os servidores do ensaio rodam com o fetch vigiado (scripts/ensaio-desastre-rede.mjs): Dropbox → simulado local; o resto é bloqueado e anotado');

  // 2e) o que foi lançado DEPOIS do backup (vai se perder)
  E = await subir(viva, `${DIA}T12:00:00-04:00`); adm = E.de('admin');
  const depois = await adm.post('/api/tarefas', { title: 'LANÇADA DEPOIS DO BACKUP 213' });
  X.tarefaDepois = depois.id ?? depois.task?.id;
  await E.parar();

  // 2f) rotina agendada (a das 3h): o servidor sobe às 02:50 e o relógio passa das 3h — espera o verificador de 15 min
  if (!arg('sem-rotina')) {
    E = await subir(viva, '2027-02-04T02:50:00-04:00'); adm = E.de('admin');
    const antesRotina = (await adm.get('/api/backup')).last;
    log('   esperando a rotina agendada (o sistema confere a cada 15 minutos)…');
    let ultimo = null; const tr = Date.now();
    for (let i = 0; i < 68; i++) { await pausa(15000); ultimo = (await adm.get('/api/backup')); if (ultimo.last?.date === '2027-02-04') break; }
    await pausa(3000); ultimo = await adm.get('/api/backup');
    C.confere('A-7. Rotina agendada: às 3h (hora de Cuiabá) o backup roda sozinho e o teste de restauração vem atrás', `último antes: ${antesRotina?.date}; depois de ${Math.round((Date.now() - tr) / 60000)} min de espera: backup de ${ultimo.last?.date} (local ${ultimo.last?.local}, Dropbox ${ultimo.last?.dropbox}); teste: ${ultimo.teste_restauracao?.ultimo?.origem} → ${ultimo.teste_restauracao?.situacao?.status}`,
      ultimo.last?.date === '2027-02-04' && ultimo.last?.local && !ultimo.last?.error && ultimo.teste_restauracao?.ultimo?.origem === 'rotina' && ultimo.teste_restauracao?.ultimo?.ok === true);
    await E.parar();
  }

  // ================================================================ 3. DESASTRE e restauração pelo roteiro
  log('\n== 3. Desastre: pasta de dados nova e vazia; restauração pelos comandos de docs/RESTAURACAO.md');
  const kit = fs.readFileSync(chaves, 'utf8');
  const chave1 = kit.match(/DOCS_ENCRYPTION_KEY=([0-9a-f]{64})/)[1];
  const chave2 = (kit.match(/ZAPDESK_SECRET_KEY_HEX=([0-9a-f]+)/) || [])[1] || null;
  const dia = envio2.backup.dropbox_arquivo.match(/dia-(\d\d)/)[1];
  async function restaurar(rotulo, pastaBaixada, arquivoBanco, esperado, arquivosEsperados) {
    const novo = path.join(W, `servidor-novo-${rotulo}`);
    fs.mkdirSync(novo, { recursive: true });
    const t1 = Date.now();
    const b = ferramenta('restaurar-banco.mjs', [path.join(pastaBaixada, arquivoBanco), path.join(novo, 'zapdesk.db')], { DOCS_ENCRYPTION_KEY: chave1 });
    tempo(`restaurar o banco (${rotulo})`, Date.now() - t1, b.saida.slice(0, 160));
    const t2 = Date.now();
    const a = ferramenta('restaurar-arquivos.mjs', [path.join(pastaBaixada, 'arquivos'), novo], { DOCS_ENCRYPTION_KEY: chave1 });
    tempo(`restaurar os arquivos (${rotulo})`, Date.now() - t2, a.saida.replace(/\s+/g, ' ').slice(0, 200));
    fs.writeFileSync(path.join(novo, 'docs.key'), chave1, { mode: 0o600 });
    if (chave2) fs.writeFileSync(path.join(novo, '.secret-key'), chave2, { mode: 0o600 });
    C.confere(`R-1 (${rotulo}). As duas ferramentas terminam sem erro`, `banco: código ${b.codigo}; arquivos: código ${a.codigo}`, b.codigo === 0 && a.codigo === 0);
    const r = await retratoBanco(path.join(novo, 'zapdesk.db'));
    const dif = compararRetratos(esperado, r);
    C.confere(`R-2 (${rotulo}). Contagem e soma de TODAS as tabelas iguais às do instante do backup`, `${r.n_tabelas} tabelas, ${r.linhas} linhas no restaurado × ${esperado.n_tabelas} tabelas, ${esperado.linhas} linhas no instante do backup; tabelas diferentes: ${dif.length}${dif.length ? ` (${dif.slice(0, 6).map((d) => `${d.tabela} ${d.a}×${d.b}`).join('; ')})` : ''}; verificação do SQLite: ${r.integridade}; chaves estrangeiras quebradas: ${r.chaves_estrangeiras} (antes ${esperado.chaves_estrangeiras})`,
      dif.length === 0 && r.integridade === 'ok' && r.chaves_estrangeiras === esperado.chaves_estrangeiras);
    const H = arquivosDe(novo);
    const faltam = Object.keys(arquivosEsperados).filter((f) => !(f in H));
    const diferentes = Object.keys(arquivosEsperados).filter((f) => f in H && H[f] !== arquivosEsperados[f]);
    const sobram = Object.keys(H).filter((f) => !(f in arquivosEsperados));
    C.confere(`R-3 (${rotulo}). Todos os arquivos presentes e com o mesmo hash`, `${Object.keys(arquivosEsperados).length} arquivos no instante do backup; faltam ${faltam.length}${faltam.length ? ` (${faltam.slice(0, 5).join(', ')})` : ''}; com hash diferente ${diferentes.length}; a mais ${sobram.length}`, faltam.length === 0 && diferentes.length === 0, Object.keys(arquivosEsperados).length ? '' : 'a base não tinha arquivos');
    return novo;
  }
  const novoA = await restaurar('sem cifra', copiaSemCifra, envio1.backup.dropbox_arquivo, R0, H0);
  const novoB = await restaurar('com cifra', dropbox, `zapdesk-dia-${dia}.db.zde`, R1, H1);

  // ================================================================ 4. invariantes com o sistema religado (cópia cifrada)
  log('\n== 4. Sistema religado sobre a base restaurada');
  const seg = interno('segredos', novoB);
  const iguais = JSON.stringify(seg.cofre) === JSON.stringify(X.segredos.cofre) && seg.cofre.every((c) => c.estado === 'ok');
  C.confere('S-1. Chaves cifradas legíveis com a chave de recuperação certa', `${seg.cofre.length} credencial(is) do cofre (${seg.cofre.map((c) => c.onde.split(':').slice(1).join('.')).join(', ')}): todas abrem e têm o mesmo valor de antes (comparado por SHA-256); credencial antiga do canal oficial (chave 2): ${seg.credencial_antiga_sha === X.segredos.credencial_antiga_sha ? 'igual' : 'DIFERENTE'}; identificação da chave ${seg.id_chave_documentos} = a gravada no banco ${seg.id_chave_no_banco}`,
    iguais && seg.cofre.length > 0 && seg.credencial_antiga_sha && seg.credencial_antiga_sha === X.segredos.credencial_antiga_sha && seg.id_chave_documentos === seg.id_chave_no_banco);
  E = await subir(novoB, `${DIA}T14:00:00-04:00`); adm = E.de('admin');
  const loginAdm = await entrar(E, 'admin', 'admin123');
  const semCod = await entrar(E, 'diego.financeiro', SENHA);
  const comCod = await entrar(E, 'diego.financeiro', SENHA, { code: totp(X.segredo2fa || 'AAAA') });
  const errada = await entrar(E, 'admin', 'senha-errada-213');
  C.confere('L-1. Login funciona: senhas e 2FA', `admin com a senha de antes → ${loginAdm.status}; senha errada → ${errada.status}; diego.financeiro (2FA) sem código → ${semCod.status}, com o código do MESMO aplicativo → ${comCod.status}`, loginAdm.status === 200 && errada.status !== 200 && semCod.status !== 200 && comCod.status === 200);
  const antiga = await fetch(`${E.S.base}/api/me`, { headers: { cookie: X.cookieAntigo, 'user-agent': UA } });
  C.confere('L-2. Sessões antigas (quem estava logado na hora do backup)', `GET /api/me com o cookie de antes do desastre → ${antiga.status}`, antiga.status === 200 || antiga.status === 401, antiga.status === 200 ? 'CONTINUAM valendo: a sessão está no banco (só o hash) e volta com ele; quem estava logado no momento do backup segue logado' : 'foram invalidadas');
  const rel = await relatorios(adm, 'depois');
  const relDif = RELATORIOS.filter((u) => rel[u] !== X.relatorios[u]);
  for (const u of relDif) log(`   diferença em ${u}: ${ondeDifere(CORPOS.antes[u], CORPOS.depois[u]).join(' | ')}`);
  C.confere('N-1. Relatórios dão os mesmos números', `${RELATORIOS.length} relatórios (diretoria dez/jan, indicadores, balancete, DRE, rentabilidade dez/jan, numeração, caixa, recorrentes) comparados campo a campo: ${RELATORIOS.length - relDif.length} iguais${relDif.length ? `; diferentes: ${relDif.join(', ')}` : ''}`, relDif.length === 0);
  const integ = await integridadeDe(adm);
  const novos = Object.keys(integ).filter((k) => integ[k] !== X.integridade[k]);
  C.confere('N-2. Integridade sem alerta novo', `${Object.keys(integ).length} verificações; ${Object.values(integ).reduce((s, n) => s + (Number(n) || 0), 0)} apontamentos antes e depois; diferenças: ${novos.length ? novos.map((k) => `${k} ${X.integridade[k]}→${integ[k]}`).join('; ') : 'nenhuma'}`, novos.length === 0);
  const num = await adm.get('/api/faturamento/numeracao');
  const gedNovo = await adm.tenta('POST', '/api/ged/documentos', form({ title: 'Documento fictício 213 depois da restauração', category: 'outro' }, [['file', 'depois-213.pdf', PDF('depois'), 'application/pdf']]));
  const numGed = gedNovo.body?.number ?? gedNovo.body?.document?.number ?? null;
  const tarefaNova = await adm.post('/api/tarefas', { title: 'Tarefa fictícia 213 depois da restauração' });
  const idNova = tarefaNova.id ?? tarefaNova.task?.id;
  C.confere('N-3. Numeração continua de onde parou', `próximos números do faturamento iguais aos de antes (${sha(JSON.stringify(limpar(num))) === sha(JSON.stringify(limpar(X.numeracao))) ? 'sim' : 'NÃO'}); documento novo no SAL DOCS recebeu o nº ${numGed} (o último do backup era ${X.maxGed}); tarefa nova recebeu o id ${idNova} (a última do backup era ${X.maxTarefa})`,
    sha(JSON.stringify(limpar(num))) === sha(JSON.stringify(limpar(X.numeracao))) && numGed === (X.maxGed || 0) + 1 && idNova === X.maxTarefa + 1, idNova === X.tarefaDepois ? `atenção: o id ${idNova} é o MESMO da tarefa lançada depois do backup e perdida — quem anotou "tarefa ${idNova}" naquele intervalo vai achar outra` : '');
  const perdida = E.um('SELECT COUNT(*) AS n FROM tasks WHERE title = ?', 'LANÇADA DEPOIS DO BACKUP 213').n;
  C.confere('P-1. O que foi lançado DEPOIS do backup se perde', `tarefa criada depois do backup (id ${X.tarefaDepois} na base viva): ${perdida} na base restaurada`, perdida === 0, 'perda máxima = intervalo entre backups: 24 horas (o backup é diário, a partir das 3h de Cuiabá)');
  if (X.anexoTarefa) {
    const an = await adm.cru(`/api/tarefas/anexos/${X.anexoTarefa}`);
    const an2 = an.status === 200 ? an : await adm.cru(`/api/tarefas/${X.tarefa}/anexos/${X.anexoTarefa}`);
    C.confere('F-1. Um anexo cifrado abre pela tela e é byte a byte o que foi enviado', `anexo ${X.anexoTarefa} da tarefa ${X.tarefa}: status ${an2.status}, ${an2.bytes.length} bytes, SHA-256 ${sha(an2.bytes) === sha(X.pdfTarefa) ? 'igual ao do PDF enviado' : 'DIFERENTE'}`, an2.status === 200 && sha(an2.bytes) === sha(X.pdfTarefa));
  }
  const manualAntes = sha(JSON.stringify(limpar((await adm.tenta('GET', '/api/manual/indice')).body)));
  const saude2 = await adm.get('/api/system/health');
  C.confere('S-2. Saúde do sistema depois de restaurar', saude2.checks.map((c) => `${c.label}: ${c.status}`).join(' · '), saude2.checks.find((c) => c.key === 'chave_documentos')?.status === 'ok' && saude2.checks.find((c) => c.key === 'banco')?.status === 'ok', 'WhatsApp desconectado e backup "ainda não feito" são esperados num servidor novo (reconectar pelo QR Code; clicar em Fazer backup agora)');
  const bk = await adm.post('/api/backup/run');
  C.confere('S-3. O primeiro backup no servidor novo funciona', `local ${bk.local}; erro ${bk.error || 'nenhum'}; Dropbox ${bk.dropbox} (${bk.dropbox_arquivo})`, bk.local === true && !bk.error && bk.dropbox === 'ok', 'a conexão do Dropbox e a cifra ligada vêm no banco restaurado: o backup volta a subir sem refazer a conexão');
  await E.parar();
  T.dados.manual = manualAntes;

  // chave ERRADA: o servidor sobe com outra chave dos documentos
  const errado = path.join(W, 'servidor-novo-chave-errada');
  fs.cpSync(novoA, errado, { recursive: true });
  fs.writeFileSync(path.join(errado, 'docs.key'), crypto.randomBytes(32).toString('hex'));
  if (chave2) fs.writeFileSync(path.join(errado, '.secret-key'), crypto.randomBytes(32).toString('hex'));
  const segErr = interno('segredos', errado);
  E = await subir(errado, `${DIA}T15:00:00-04:00`); adm = E.de('admin');
  const comCodErr = await entrar(E, 'diego.financeiro', SENHA, { code: totp(X.segredo2fa || 'AAAA') });
  const rec = X.recuperacao?.[0] ? await entrar(E, 'diego.financeiro', SENHA, { code: X.recuperacao[0] }) : { status: 'sem código de recuperação' };
  const saudeErr = await adm.get('/api/system/health');
  const chk = saudeErr.checks.find((c) => c.key === 'chave_documentos');
  C.confere('S-4. Com a chave ERRADA nada cifrado abre — e o sistema AVISA', `cofre: ${segErr.cofre.filter((c) => c.estado === 'ilegivel').length} de ${segErr.cofre.length} credenciais ilegíveis; credencial antiga (chave 2 errada): ${segErr.credencial_antiga_sha ? 'abriu (!)' : 'não abre'}; 2FA de diego com o código certo → ${comCodErr.status}; com um código de recuperação → ${rec.status}; Saúde do sistema › Chave dos documentos: ${chk?.status} — "${String(chk?.detail).slice(0, 110)}…"`,
    segErr.cofre.length > 0 && segErr.cofre.every((c) => c.estado === 'ilegivel') && !segErr.credencial_antiga_sha && comCodErr.status !== 200 && chk?.status === 'erro', 'o administrador sem 2FA entra normalmente e vê o alerta vermelho; o código de recuperação (guardado só como hash) não depende da chave');
  await E.parar();

  // ================================================================ 5. cópias ruins são recusadas, sem destruir nada
  log('\n== 5. Cópia corrompida, truncada, chave errada, destino existente');
  const ruim = path.join(W, 'ruins'); fs.mkdirSync(ruim);
  const zde = fs.readFileSync(path.join(dropbox, `zapdesk-dia-${dia}.db.zde`));
  const claro = fs.readFileSync(path.join(copiaSemCifra, envio1.backup.dropbox_arquivo));
  const casos = [];
  const caso = (nome, arquivo, conteudo, chave) => {
    fs.writeFileSync(path.join(ruim, arquivo), conteudo);
    const destino = path.join(ruim, `${arquivo}.restaurado.db`);
    const r = ferramenta('restaurar-banco.mjs', [path.join(ruim, arquivo), destino], chave ? { DOCS_ENCRYPTION_KEY: chave } : {});
    const sobra = fs.readdirSync(ruim).filter((f) => f.startsWith(`${arquivo}.restaurado`));
    casos.push({ nome, recusado: r.codigo !== 0, mensagem: r.saida.split('\n').pop().slice(0, 150), sobra });
    return r;
  };
  caso('cópia cifrada truncada (60% do arquivo)', 'truncada.db.zde', zde.subarray(0, Math.floor(zde.length * 0.6)), chave1);
  const virado = Buffer.from(zde); virado[Math.floor(virado.length / 2)] ^= 0xff;
  caso('cópia cifrada com 1 byte trocado', 'byte.db.zde', virado, chave1);
  caso('cópia cifrada com a chave ERRADA', 'chave-errada.db.zde', zde, crypto.randomBytes(32).toString('hex'));
  caso('cópia cifrada sem informar a chave', 'sem-chave.db.zde', zde, null);
  caso('cópia sem cifra truncada (60% do arquivo)', 'truncada.db', claro.subarray(0, Math.floor(claro.length * 0.6)), null);
  const estragado = Buffer.from(claro); crypto.randomBytes(8192).copy(estragado, Math.floor(estragado.length / 2 / 4096) * 4096);
  const rEstr = caso('cópia sem cifra com 2 páginas sobrescritas por lixo', 'paginas.db', estragado, null);
  caso('arquivo que não é cópia do sistema', 'qualquer.db.zde', Buffer.from('isto não é um backup'), chave1);
  const todosRecusados = casos.every((c) => c.recusado && c.sobra.length === 0);
  C.confere('X-1. Cópia corrompida, truncada ou com chave errada é RECUSADA com mensagem clara e não deixa nada gravado', casos.map((c) => `${c.nome} → ${c.recusado ? 'recusada' : 'ACEITA'} ("${c.mensagem}")${c.sobra.length ? ` SOBROU ${c.sobra.join(',')}` : ''}`).join(' | '), todosRecusados,
    rEstr.codigo !== 0 ? '' : 'cópia SEM cifra com dados trocados dentro de uma página pode passar (o SQLite não tem soma de verificação por página): por isso a cifra deve ficar ligada');
  const existente = path.join(novoA, 'zapdesk.db'); const hAntes = sha(fs.readFileSync(existente));
  const porCima = ferramenta('restaurar-banco.mjs', [path.join(dropbox, `zapdesk-dia-${dia}.db.zde`), existente], { DOCS_ENCRYPTION_KEY: chave1 });
  fs.writeFileSync(path.join(ruim, 'velho.db-wal'), 'sobra de um banco anterior');
  const comWal = ferramenta('restaurar-banco.mjs', [path.join(dropbox, `zapdesk-dia-${dia}.db.zde`), path.join(ruim, 'velho.db')], { DOCS_ENCRYPTION_KEY: chave1 });
  const arqPorCima = ferramenta('restaurar-arquivos.mjs', [path.join(dropbox, 'arquivos'), novoA], { DOCS_ENCRYPTION_KEY: chave1 });
  const HdepoisA = arquivosDe(novoA);
  C.confere('X-2. Restaurar por cima de uma base existente NÃO acontece sem a pessoa mover a base antiga', `banco existente: código ${porCima.codigo} ("${porCima.saida.slice(0, 110)}"), arquivo intacto (${sha(fs.readFileSync(existente)) === hAntes ? 'mesmo hash' : 'MUDOU'}); sobra de -wal ao lado do destino: código ${comWal.codigo} ("${comWal.saida.slice(0, 100)}"); arquivos por cima: ${arqPorCima.saida.replace(/\s+/g, ' ').slice(0, 90)} — nenhum sobrescrito (${Object.keys(H0).every((f) => HdepoisA[f] === H0[f]) ? 'hashes iguais' : 'HASH MUDOU'})`,
    porCima.codigo !== 0 && sha(fs.readFileSync(existente)) === hAntes && comWal.codigo !== 0 && !fs.existsSync(path.join(ruim, 'velho.db')) && Object.keys(H0).every((f) => HdepoisA[f] === H0[f]),
    'a ferramenta é mais dura que "pedir confirmação": recusa. O roteiro manda renomear a base antiga antes (ela fica guardada)');
  const novoC = path.join(W, 'servidor-novo-arquivos-chave-errada');
  const arqErr = ferramenta('restaurar-arquivos.mjs', [path.join(dropbox, 'arquivos'), novoC], { DOCS_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex') });
  C.confere('X-3. Arquivos com a chave errada: o comando termina com ERRO', `código ${arqErr.codigo}; "${arqErr.saida.split('\n').pop().slice(0, 140)}"`, arqErr.codigo !== 0, 'só as mídias das conversas (.zde) provam a chave neste passo; os demais arquivos já são guardados cifrados e são copiados como estão — a prova deles é o alerta "Chave dos documentos" (S-4)');

  // ================================================================ 6. backup DURANTE o uso
  log('\n== 6. Backup durante o uso (escritas acontecendo)');
  E = await subir(viva, `${DIA}T16:00:00-04:00`); adm = E.de('admin');
  const contas = (await adm.get('/api/contabil/contas')).list.filter((c) => c.analytic && c.active !== 0 && c.active !== false).slice(0, 2);
  let escritas = 0; let recusas = 0; let parar = false; let primeiraRecusa = null;
  const escritor = async (n) => {
    for (let i = 0; !parar; i++) {
      const r = await adm.tenta('POST', '/api/contabil/lancamentos', { date: DIA, history: `ENSAIO213 escrita ${n}-${i}`, lines: [{ account_id: contas[0].id, debit_cents: 1000 + i }, { account_id: contas[1].id, credit_cents: 1000 + i }] });
      if (r.status < 300) escritas++; else { recusas++; primeiraRecusa ||= `${r.status} ${JSON.stringify(r.body).slice(0, 160)}`; if (recusas > 5 && !escritas) return; }
    }
  };
  await adm.get('/api/contabil/contas'); // sessão pronta antes de disparar
  const escritores = [1, 2, 3, 4].map((n) => escritor(n));
  const fotos = [];
  for (let i = 0; i < 6; i++) {
    await pausa(250);
    const d = await adm.cru('/api/backup/download');
    const arq = path.join(W, `durante-uso-${i}.db`); fs.writeFileSync(arq, d.bytes);
    if (i === 2) await adm.tenta('POST', '/api/backup/run');
    fotos.push(arq);
  }
  parar = true; await Promise.all(escritores);
  await E.parar();
  if (!escritas) C.achado('roteiro', `as escritas concorrentes foram recusadas (${primeiraRecusa}); o teste automático test/213-b cobre a consistência com escritas em transação`);
  const resumo = [];
  for (const arq of fotos) {
    const r = await retratoBanco(arq);
    const d = new Database(arq, { readonly: true });
    const n = d.prepare("SELECT COUNT(*) FROM acc_entries WHERE history LIKE 'ENSAIO213 escrita %'").pluck().get();
    const meias = d.prepare("SELECT COUNT(*) FROM acc_entries e WHERE e.history LIKE 'ENSAIO213 escrita %' AND (SELECT COUNT(*) FROM acc_lines l WHERE l.entry_id = e.id) != 2").pluck().get();
    const deseq = d.prepare("SELECT COUNT(*) FROM (SELECT e.id FROM acc_entries e JOIN acc_lines l ON l.entry_id = e.id WHERE e.history LIKE 'ENSAIO213 escrita %' GROUP BY e.id HAVING SUM(l.debit_cents) != SUM(l.credit_cents))").pluck().get();
    const aud = d.prepare("SELECT COUNT(*) FROM audit_log a JOIN acc_entries e ON a.entity = 'acc_entry' AND a.entity_id = CAST(e.id AS TEXT) WHERE e.history LIKE 'ENSAIO213 escrita %' AND a.action IN ('contabil.rascunho_criado','contabil.lancado')").pluck().get();
    d.close();
    const rest = ferramenta('restaurar-banco.mjs', [arq, `${arq}.restaurado`]);
    resumo.push({ lancamentos: n, meias, deseq, auditoria: aud, integridade: r.integridade, fk: r.chaves_estrangeiras, restaura: rest.codigo === 0 });
  }
  C.confere('U-1. Backup feito DURANTE o uso restaura consistente (nenhuma tabela pela metade)', `${escritas} lançamentos contábeis gravados por 4 sessões em paralelo enquanto 6 cópias eram tiradas; lançamentos em cada cópia: ${resumo.map((x) => x.lancamentos).join(', ')}; lançamento sem as 2 partidas: ${resumo.map((x) => x.meias).join(', ')}; débito ≠ crédito: ${resumo.map((x) => x.deseq).join(', ')}; registros de auditoria do mesmo lançamento: ${resumo.map((x) => x.auditoria).join(', ')}; verificação do SQLite: ${resumo.map((x) => x.integridade).join(', ')}; todas restauram: ${resumo.every((x) => x.restaura) ? 'sim' : 'NÃO'}`,
    escritas > 0 && resumo.every((x) => x.meias === 0 && x.deseq === 0 && x.auditoria === x.lancamentos && x.integridade === 'ok' && x.restaura) && new Set(resumo.map((x) => x.lancamentos)).size > 1,
    'cada cópia pegou um instante diferente (contagens crescentes) e, em todas, lançamento + partidas + auditoria estão inteiros');

  // ================================================================ 7. rotação das cópias
  log('\n== 7. Retenção e rotação');
  const rot = interno('rotacao', viva);
  // 231 (P-230a): a conferência não depende mais da data em que o ensaio roda nem de a cópia "de hoje" ser a mais nova
  // (a pasta tem a cópia da rotina agendada, de 04/02/2027): compara com as 14 de nome mais novo, calculadas do que havia
  // na pasta, e exige que a cópia feita agora esteja entre elas.
  const copiaDeAgora = `zapdesk-${rot.backup.date}.db`;
  C.confere('T-1. Retenção: ficam as 14 cópias mais novas no servidor', `${rot.antes} cópia(s) + 20 fictícias dos 20 dias seguidos anteriores + o backup de agora (${rot.backup.date}) → ficaram ${rot.ficaram.length}: de ${rot.ficaram[0]} a ${rot.ficaram.at(-1)} (${rot.ficticias_que_ficaram} fictícias, as mais novas); são as 14 de data mais nova: ${JSON.stringify(rot.ficaram) === JSON.stringify(rot.esperado) ? 'sim' : 'NÃO'}; a cópia de agora ficou: ${rot.ficaram.includes(copiaDeAgora) ? 'sim' : 'NÃO'}; anotações (retratos) órfãs apagadas: ${rot.anotacoes.every((n) => rot.ficaram.includes(n.replace('.retrato.json', ''))) ? 'sim' : 'NÃO'}; cópia local do backup: ${rot.backup.local ? 'feita e conferida' : 'NÃO feita'}`,
    rot.ficaram.length === 14 && JSON.stringify(rot.ficaram) === JSON.stringify(rot.esperado) && rot.ficaram.includes(copiaDeAgora) && rot.backup.local === true && rot.anotacoes.every((n) => rot.ficaram.includes(n.replace('.retrato.json', ''))));
  C.confere('T-2. No Dropbox fica uma cópia por dia do mês', `arquivos na pasta do app (simulada): ${noDropbox.join(', ')}`, noDropbox.includes(`zapdesk-dia-${dia}.db.zde`) && noDropbox.includes('arquivos'),
    `o nome leva só o dia do mês (zapdesk-dia-DD): a do mesmo dia do mês seguinte substitui a anterior → 28 a 31 dias de cópias. A cópia sem cifra do mesmo dia (zapdesk-dia-${dia}.db) continua lá ao ligar a cifra: o técnico deve preferir a .db.zde e olhar a data de modificação`);

  // ================================================================ 8. base grande
  const mb = Number(valor('grande') ?? 400);
  if (mb > 0) {
    log(`\n== 8. Base grande (${mb} MB)`);
    const grande = path.join(W, 'grande'); fs.cpSync(viva, grande, { recursive: true });
    fs.rmSync(path.join(grande, 'backups'), { recursive: true, force: true });
    const eng = interno('engordar', grande, String(mb));
    const dbxG = path.join(W, 'dropbox-grande');
    const g = interno('envio', grande, dbxG, path.join(W, 'chaves-grande.txt'), '1');
    tempo(`base grande: backup completo (cópia + conferência + cifra + envio ao Dropbox simulado em partes)`, g.ms_banco, `${(g.backup.verified.size / 1048576).toFixed(0)} MB, ${eng.mensagens_criadas} mensagens fictícias, ${g.envios_em_partes} chamadas de envio em partes`);
    tempo('base grande: teste automático de restauração', g.teste?.ms, g.teste?.detalhe);
    const ng = path.join(W, 'grande-restaurada'); fs.mkdirSync(ng);
    const t3 = Date.now();
    const rg = ferramenta('restaurar-banco.mjs', [path.join(dbxG, g.backup.dropbox_arquivo), path.join(ng, 'zapdesk.db')], { DOCS_ENCRYPTION_KEY: fs.readFileSync(path.join(W, 'chaves-grande.txt'), 'utf8').match(/DOCS_ENCRYPTION_KEY=([0-9a-f]{64})/)[1] });
    tempo('base grande: restaurar o banco com a ferramenta', Date.now() - t3, rg.saida.slice(0, 200));
    const difG = compararRetratos(g.antes, await retratoBanco(path.join(ng, 'zapdesk.db')));
    C.confere('G-1. Base grande: backup acima de 150 MB sobe em partes e restaura igual', `banco de ${(g.backup.verified.size / 1048576).toFixed(0)} MB: Dropbox ${g.backup.dropbox}${g.backup.error ? ` (${g.backup.error})` : ''}, ${g.envios_em_partes} chamadas de envio em partes; restauração: código ${rg.codigo}; tabelas diferentes do instante do backup: ${difG.length}; teste automático: ${g.teste?.ok}`,
      g.backup.dropbox === 'ok' && g.envios_em_partes > 2 && rg.codigo === 0 && difG.length === 0 && g.teste?.ok === true, 'o envio simples do Dropbox recusa mais de 150 MB (o simulado também): antes da 213 este backup falhava todo dia');
    for (const p of [grande, dbxG, ng]) fs.rmSync(p, { recursive: true, force: true });
  }
  T.dados = { ...T.dados, montado: feito, arquivos: Object.keys(H0).length, tabelas: R0.n_tabelas, linhas: R0.linhas, pastas: [...new Set(Object.keys(H0).map((f) => f.split('/')[0]))] };
} catch (e) {
  codigo = 1;
  log(`\n✘ O roteiro parou: ${e.stack || e.message}`);
} finally {
  for (const E of ambientes) await E.parar().catch(() => {});
  const naoFecham = C.linhas.filter((l) => !l.fecha).length;
  log(`\n=== ${C.linhas.length} conferências, ${naoFecham} que não fecham, ${C.achados.length} achados ===`);
  const rel = valor('relatorio');
  if (rel) fs.writeFileSync(rel, `${C.relatorio()}\n\nTempos:\n\n| O quê | Tempo | Detalhe |\n|---|---|---|\n${T.tempos.map((t) => `| ${t.o_que} | ${t.ms} ms | ${t.extra} |`).join('\n')}\n`);
  const js = valor('json');
  if (js) fs.writeFileSync(js, JSON.stringify({ linhas: C.linhas, ...T }, null, 1));
  if (arg('manter')) log(`Pasta mantida: ${W}`); else fs.rmSync(W, { recursive: true, force: true });
  process.exit(codigo || (naoFecham ? 2 : 0));
}
