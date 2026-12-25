// Frente 213 — apoio do ENSAIO DE DESASTRE (scripts/ensaio-desastre.mjs): o que precisa rodar DENTRO do sistema, num
// processo próprio com o DATA_DIR da base (o servidor parado). Ferramenta de quem desenvolve: não entra em `npm test`
// nem na imagem. Dados fictícios; o Dropbox é o simulado local (test/apoio-dropbox-falso.js) e qualquer chamada para
// fora de 127.0.0.1 é BLOQUEADA e contada.
//
//   node scripts/ensaio-desastre-interno.mjs envio    <data> <pastaDropbox> <arquivoChaves> <cifra 0|1>
//   node scripts/ensaio-desastre-interno.mjs segredos <data> [--plantar]
//   node scripts/ensaio-desastre-interno.mjs rotacao  <data>
//   node scripts/ensaio-desastre-interno.mjs engordar <data> <megabytes>
// Cada comando escreve UMA linha JSON no fim (prefixo "RESULTADO ").
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const [comando, dataDir, ...resto] = process.argv.slice(2);
if (!comando || !dataDir) { console.error('uso: ensaio-desastre-interno.mjs <envio|segredos|rotacao|engordar> <data> ...'); process.exit(1); }
process.env.DATA_DIR = path.resolve(dataDir);
delete process.env.DOCS_ENCRYPTION_KEY; delete process.env.ZAPDESK_SECRET_KEY; // as chaves são as da pasta (docs.key, .secret-key)

// nada sai para a internet: o fetch global só aceita 127.0.0.1
const fora = [];
const fetchReal = globalThis.fetch;
globalThis.fetch = async (url, ...a) => {
  if (/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(String(url))) return fetchReal(url, ...a);
  fora.push(String(url));
  throw new Error(`chamada externa bloqueada no ensaio: ${url}`);
};

const { db, getSetting, setSetting } = await import('../src/db.js');
await import('../src/lion/index.js');
const backup = await import('../src/backup.js');
const { retratoBanco } = await import('../src/tools/retrato-banco.mjs');
const fim = (obj) => { console.log(`RESULTADO ${JSON.stringify({ ...obj, chamadas_externas_bloqueadas: fora })}`); process.exit(0); };
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

if (comando === 'envio') {
  const [pastaDropbox, arquivoChaves, cifra] = resto;
  const { dropboxFalso } = await import('../test/apoio-dropbox-falso.js');
  const D = dropboxFalso(pastaDropbox);
  backup.setDropboxFetch(D.fetch);
  backup.arquivos.setDropbox({ fetch: D.fetch });
  const ensaio = await import('../src/backup-ensaio.js');
  // o administrador conecta o Dropbox (aqui: o simulado) e baixa as chaves de recuperação
  setSetting('dropbox_app_key', 'appfalso213');
  setSetting('dropbox_refresh_token', 'refresh-falso-213');
  const admin = db.prepare("SELECT * FROM users WHERE role = 'admin' AND active = 1 ORDER BY id LIMIT 1").get();
  const { audit } = await import('../src/core/tenancy.js');
  fs.writeFileSync(arquivoChaves, backup.arquivos.recoveryKit(), { mode: 0o600 });
  audit(1, { type: 'user', id: admin.id }, 'backup.chaves_baixadas', 'backup', null, {});
  if (cifra === '1' && !backup.cifraBancoLigada()) backup.definirCifraBanco({ type: 'user', user: admin }, { ligar: true, confirmo: true }, 1);
  if (cifra !== '1' && backup.cifraBancoLigada()) backup.definirCifraBanco({ type: 'user', user: admin }, { ligar: false }, 1);
  db.pragma('wal_checkpoint(TRUNCATE)');
  // o retrato do INSTANTE do backup (nada mais escreve neste processo entre esta linha e a cópia)
  const antes = await retratoBanco(path.join(process.env.DATA_DIR, 'zapdesk.db'));
  const t0 = Date.now();
  const r = await backup.runBackup();
  const msBanco = Date.now() - t0;
  // os arquivos sobem em segundo plano logo depois do banco; aqui espera terminar (e repete enquanto sobrar)
  const t1 = Date.now();
  let arquivos = null;
  for (let i = 0; i < 2000; i++) {
    if (backup.arquivos.isRunning()) { await esperar(50); continue; }
    const st = backup.arquivos.filesStatus();
    arquivos = st;
    if (!st.pending) break;
    await backup.arquivos.syncFiles();
  }
  for (let i = 0; i < 6000 && (ensaio.emAndamento() || !ensaio.statusTeste().ultimo || ensaio.statusTeste().ultimo.at < new Date(t0).toISOString()); i++) await esperar(50);
  fim({ backup: r, ms_banco: msBanco, ms_arquivos: Date.now() - t1, antes, arquivos: { enviados: arquivos?.sent, pendentes: arquivos?.pending, ultimo: arquivos?.last }, teste: ensaio.statusTeste().ultimo,
    chamadas_dropbox: D.chamadas.length, envios_em_partes: D.chamadas.filter((c) => c.url.includes('upload_session')).length });
}

if (comando === 'segredos') {
  // Lê TUDO o que o sistema guarda cifrado e diz se abre: cofre das integrações (chave 1), credencial antiga do canal
  // oficial (chave 2) e o segredo do aplicativo de 2 etapas (chave 1). Nunca mostra o valor: só o SHA-256 dele.
  const docs = await import('../src/core/docs-crypto.js');
  const seg = await import('../src/core/segredos.js');
  if (resto.includes('--plantar')) setSetting('cred_WA_D360_API_KEY', seg.encrypt('chave-ficticia-213-canal-oficial-antiga'));
  const cofre = [];
  for (const r of db.prepare('SELECT company_id, integration_key, field, value_enc FROM integration_credentials WHERE value_enc IS NOT NULL ORDER BY company_id, integration_key, field').all()) {
    let estado = 'ok'; let h = null;
    try { h = sha(docs.decrypt(Buffer.from(r.value_enc, 'base64'), `integracao:${r.company_id}:${r.integration_key}:${r.field}`)); } catch { estado = 'ilegivel'; }
    cofre.push({ onde: `${r.company_id}:${r.integration_key}:${r.field}`, estado, sha: h });
  }
  const antiga = seg.legacyCred('WA_D360_API_KEY');
  const twofa = await import('../src/core/twofa.js');
  const dois = db.prepare('SELECT user_id FROM user_2fa WHERE enabled = 1').all().map((r) => {
    let st; try { st = twofa.status({ type: 'user', user: db.prepare('SELECT * FROM users WHERE id = ?').get(r.user_id) }); } catch (e) { st = { erro: e.message }; }
    return { user_id: r.user_id, ligada: !!st?.enabled };
  });
  let idChave = null; try { idChave = docs.docsKey().id; } catch { idChave = null; }
  fim({ cofre, credencial_antiga_sha: antiga ? sha(antiga) : null, dois_fatores: dois, id_chave_documentos: idChave, id_chave_no_banco: getSetting('docs_key_id') || null });
}

if (comando === 'rotacao') {
  // 20 cópias de dias seguidos (arquivos mínimos) + o backup de hoje: têm de ficar as 14 mais novas.
  // 231 (P-230a): determinístico em qualquer data. Antes as fictícias eram de novembro/2026 e a conferência esperava que
  // a cópia "de hoje" fosse a mais nova da pasta — mas a pasta já tem cópias feitas em outros instantes do relógio do
  // ensaio (a da rotina agendada é de 04/02/2027, um dia DEPOIS do "hoje" desta etapa), e, rodando em outra data, as
  // fictícias podiam ficar mais novas que as de verdade. Agora as 20 fictícias são os 20 dias seguidos ANTERIORES à cópia
  // mais antiga da pasta (ou a hoje), e o resultado esperado é calculado do que há na pasta: as 14 de nome mais novo.
  const dir = path.join(process.env.DATA_DIR, 'backups');
  const RE = /^zapdesk-(\d{4}-\d{2}-\d{2})\.db$/;
  const copias = () => fs.readdirSync(dir).filter((f) => RE.test(f)).sort();
  const antes = copias();
  const hoje = new Intl.DateTimeFormat('en-CA', { timeZone: getSetting('timezone') || 'America/Cuiaba', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); // o mesmo relógio do backup
  const maisAntiga = [hoje, ...antes.map((f) => RE.exec(f)[1])].sort()[0];
  const ficticias = [];
  for (let d = 1; d <= 20; d++) {
    const nome = `zapdesk-${new Date(Date.parse(`${maisAntiga}T12:00:00Z`) - d * 86400000).toISOString().slice(0, 10)}.db`;
    fs.writeFileSync(path.join(dir, nome), 'cópia antiga fictícia do ensaio 213');
    fs.writeFileSync(path.join(dir, `${nome}.retrato.json`), '{}');
    ficticias.push(nome);
  }
  const ensaio = await import('../src/backup-ensaio.js');
  const antesAt = ensaio.statusTeste().ultimo?.at;
  const r = await backup.runBackup();
  for (let i = 0; i < 6000 && (ensaio.emAndamento() || ensaio.statusTeste().ultimo?.at === antesAt); i++) await esperar(50);
  const depois = copias();
  const notas = fs.readdirSync(dir).filter((f) => f.endsWith('.retrato.json')).sort();
  const esperado = [...new Set([...antes, ...ficticias, `zapdesk-${r.date}.db`])].sort().slice(-14);
  for (const nome of ficticias) for (const f of [nome, `${nome}.retrato.json`]) fs.rmSync(path.join(dir, f), { force: true }); // tira as fictícias
  fim({ antes: antes.length, criadas: 20, ficaram: depois, esperado, ficticias_que_ficaram: depois.filter((f) => ficticias.includes(f)).length, anotacoes: notas, backup: r });
}

if (comando === 'engordar') {
  // Base GRANDE para medir tempo: enche a tabela de mensagens (fictícias) até o banco passar de <megabytes>.
  const alvo = Number(resto[0] || 300) * 1024 * 1024;
  const arquivo = path.join(process.env.DATA_DIR, 'zapdesk.db');
  const chat = '5565900000213@s.whatsapp.net';
  db.prepare("INSERT OR IGNORE INTO chats (id, phone, name, status, last_at, unread) VALUES (?, '5565900000213', 'Conversa fictícia 213', 'fechada', 0, 0)").run(chat);
  const lote = crypto.randomBytes(4).toString('hex');
  const ins = db.prepare("INSERT INTO messages (id, chat_id, from_me, type, body, ts) VALUES (?, ?, ?, 'text', ?, ?)");
  const campos = ['id', 'chat', 'from_me', 'body', 'ts'];
  const valor = (c, i) => (c === 'id' ? `ENSAIO213-${lote}-${i}` : c === 'chat' ? chat : c === 'from_me' ? i % 2 : c === 'body' ? `Mensagem fictícia ${i} do ensaio de desastre 213 — ${'texto de enchimento '.repeat(12)}` : 1798000000 + i);
  let i = 0; const t0 = Date.now();
  while (fs.statSync(arquivo).size + (fs.existsSync(`${arquivo}-wal`) ? fs.statSync(`${arquivo}-wal`).size : 0) < alvo) {
    db.transaction(() => { for (let k = 0; k < 50000; k++, i++) ins.run(...campos.map((c) => valor(c, i))); })();
    db.pragma('wal_checkpoint(TRUNCATE)');
  }
  fim({ mensagens_criadas: i, bytes: fs.statSync(arquivo).size, ms: Date.now() - t0 });
}

console.error(`comando desconhecido: ${comando}`);
process.exit(1);
