// ---------------------------------------------------------------------------
// 213 — TESTE AUTOMÁTICO DE RESTAURAÇÃO do backup do banco.
//  Um backup só vale se restaura. Até a 212 o sistema conferia que a cópia do dia ABRE (verificação rápida do SQLite),
//  mas ninguém testava o caminho de volta. Agora, logo depois de cada backup diário (e pelo botão "Testar restauração
//  agora", em Ajustes › Backup), o sistema:
//    1. anota o RETRATO da cópia (de cada tabela: quantas linhas e a soma das colunas) e o SHA-256 do arquivo, num
//       arquivo ao lado da cópia (zapdesk-AAAA-MM-DD.db.retrato.json);
//    2. RESTAURA a cópia numa pasta temporária (data/backups/ensaio-restauracao) com a MESMA ferramenta que o técnico
//       usa numa restauração de verdade (src/tools/restaurar-banco.mjs) — e, quando a cifra do banco está ligada, passando
//       antes pela cifra, exatamente como a cópia que sobe ao Dropbox (prova que a chave 1 abre a cópia);
//    3. roda a verificação COMPLETA do SQLite no banco restaurado e compara o retrato com o anotado no passo 1;
//    4. apaga a pasta temporária, guarda o resultado e, se falhar ou ficar velho, acende o alerta na Saúde do sistema
//       (com notificação para os administradores, como as outras checagens).
//  Tudo LOCAL: sem serviço externo, sem custo, sem mexer no servidor. O trabalho pesado roda em PROCESSO FILHO
//  (node src/tools/...), para o sistema não travar enquanto confere um banco grande.
//  Também confere a CHAVE DOS DOCUMENTOS: a identificação da chave com que o banco foi gravado fica no próprio banco;
//  se o servidor subir com outra chave (restauração sem gravar a chave 1), a Saúde do sistema avisa na hora.
// Documentação: docs/RESTAURACAO.md e docs/BACKUP.md.
// ---------------------------------------------------------------------------
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { db, DATA_DIR, getSetting, setSetting } from './db.js';
import * as backup from './backup.js';
import { docsKey, encryptFile } from './core/docs-crypto.js';
import { audit } from './core/tenancy.js';
import { compararRetratos } from './tools/retrato-banco.mjs';

const BACKUP_DIR = path.join(DATA_DIR, 'backups');
export const ENSAIO_DIR = path.join(BACKUP_DIR, 'ensaio-restauracao');
const TOOLS = path.join(path.dirname(fileURLToPath(import.meta.url)), 'tools');
const HISTORICO = 30;                 // quantos resultados ficam guardados
export const VELHO_H = 72;            // sem teste há mais que isso → aviso
// 216 (P-213e): a cifra e a restauração passaram a trabalhar EM FLUXO (um pedaço de 1 MB por vez), então o tamanho do
// banco não pesa mais na memória e o teste passa pela cifra em qualquer tamanho prático. O único teto que sobra é o da
// própria cifra (AES-GCM: 64 GiB por arquivo); acima de 60 GiB o teste restaura SEM a cifra e DIZ isso no resultado.
export const CIFRA_MAX = 60 * 1024 ** 3;
const now = () => Math.floor(Date.now() / 1000);

/** Roda uma ferramenta de src/tools em processo filho. Devolve { ok, saida, erro }. */
function ferramenta(nome, args, env = {}) {
  return new Promise((resolve) => {
    execFile(process.execPath, [path.join(TOOLS, nome), ...args], { env: { ...process.env, ...env }, maxBuffer: 64 * 1024 * 1024, timeout: 30 * 60 * 1000 }, (err, stdout, stderr) => {
      resolve({ ok: !err, saida: String(stdout || ''), erro: String(stderr || err?.message || '').trim().slice(0, 400) });
    });
  });
}

const sha256 = (file) => new Promise((resolve, reject) => {
  const h = crypto.createHash('sha256');
  fs.createReadStream(file).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
});

/** A cópia local mais recente (data/backups/zapdesk-AAAA-MM-DD.db), ou null. */
export function ultimaCopiaLocal() {
  let nomes = [];
  try { nomes = fs.readdirSync(BACKUP_DIR).filter((f) => /^zapdesk-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort(); } catch { /* pasta ainda não existe */ }
  const nome = nomes.at(-1);
  return nome ? { arquivo: path.join(BACKUP_DIR, nome), nome, data: nome.slice(8, 18) } : null;
}
const retratoDe = (arquivo) => `${arquivo}.retrato.json`;

/** Anota o retrato e o SHA-256 da cópia, ao lado dela. Apaga as anotações cuja cópia já saiu da pasta (rotação dos 14 dias). */
export async function anotarRetrato(arquivo) {
  const r = await ferramenta('retrato-banco.mjs', [arquivo, '--json']);
  if (!r.ok) throw new Error(`não foi possível ler a cópia para anotar o retrato (${r.erro || 'erro'})`);
  const nota = { arquivo: path.basename(arquivo), sha256: await sha256(arquivo), feito_em: new Date().toISOString(), retrato: JSON.parse(r.saida) };
  fs.writeFileSync(retratoDe(arquivo), JSON.stringify(nota), { mode: 0o600 });
  for (const f of fs.readdirSync(BACKUP_DIR)) {
    if (f.endsWith('.db.retrato.json') && !fs.existsSync(path.join(BACKUP_DIR, f.slice(0, -'.retrato.json'.length)))) fs.rmSync(path.join(BACKUP_DIR, f), { force: true });
  }
  return nota;
}

let _cifraMax = CIFRA_MAX;
/** Só para os testes: baixa o teto da cifra para exercitar o aviso de "etapa da cifra pulada" sem um banco de 60 GB. */
export function _definirCifraMax(n) { _cifraMax = n || CIFRA_MAX; }
let rodando = false;
export const emAndamento = () => rodando;

/**
 * Restaura a última cópia local numa pasta temporária e confere. Nunca lança: devolve o resultado
 * { ok: true|false|null (null = não deu para testar), etapa, detalhe, ... } e o guarda (último + histórico).
 * `origem`: 'rotina' (depois do backup diário) ou 'manual' (botão; registra na auditoria com quem pediu).
 */
export async function testarRestauracao({ origem = 'rotina', actor = null, companyId = 1, _dentro = false } = {}) {
  // pelo botão só administrador (a rota já confere; aqui fica a segunda conferência, para quem chamar a função por outro caminho)
  if (origem === 'manual' && !(actor?.type === 'user' && (actor.user?.role === 'admin' || actor.user?.is_superadmin))) throw Object.assign(new Error('Só o administrador pode testar a restauração do backup'), { status: 403, code: 'SEM_PERMISSAO' });
  if ((rodando && !_dentro) || backup.backupEmAndamento()) return { ok: null, etapa: 'ocupado', detalhe: 'Um backup ou outro teste de restauração está em andamento: tente de novo em instantes' };
  rodando = true;
  const t0 = Date.now();
  const res = { ok: false, origem, at: new Date().toISOString(), etapa: 'copia', detalhe: '' };
  const tmp = path.join(ENSAIO_DIR, `t-${process.pid}-${crypto.randomBytes(4).toString('hex')}`);
  let copia = null;
  try {
    fs.rmSync(ENSAIO_DIR, { recursive: true, force: true }); // sobra de um teste interrompido (só a pasta do próprio teste)
    const c = ultimaCopiaLocal();
    if (!c) { res.ok = null; res.detalhe = 'Ainda não existe cópia no servidor para testar (o backup roda todo dia a partir das 3h)'; return res; }
    const tamanho = fs.statSync(c.arquivo).size;
    copia = { arquivo: c.arquivo, mtime: fs.statSync(c.arquivo).mtimeMs };
    Object.assign(res, { arquivo: c.nome, data_copia: c.data, bytes: tamanho, idade_h: Math.round((Date.now() - fs.statSync(c.arquivo).mtimeMs) / 36e5) });
    let livre = null; try { const s = fs.statfsSync(BACKUP_DIR); livre = s.bavail * s.bsize; } catch { /* sem suporte */ }
    if (livre != null && livre < tamanho * 3 + 50 * 1024 * 1024) { res.ok = null; res.etapa = 'espaco'; res.detalhe = 'Sem espaço livre no servidor para restaurar a cópia numa pasta temporária (é preciso 3 vezes o tamanho do banco)'; return res; }

    // 1) a cópia é a mesma que foi anotada na hora do backup?
    let nota = null;
    try { nota = JSON.parse(fs.readFileSync(retratoDe(c.arquivo), 'utf8')); } catch { nota = null; }
    // anotação mais velha que a cópia = sobrou de um backup anterior do mesmo dia (a cópia foi refeita): não vale para comparar
    if (nota && fs.statSync(retratoDe(c.arquivo)).mtimeMs < fs.statSync(c.arquivo).mtimeMs) nota = null;
    if (nota && nota.sha256 !== await sha256(c.arquivo)) { res.etapa = 'arquivo'; res.detalhe = `A cópia ${c.nome} mudou depois de feita (o arquivo no servidor está danificado)`; return res; }

    // 2) restaura com a ferramenta do técnico — pela cifra quando ela está ligada (como a cópia do Dropbox)
    fs.mkdirSync(tmp, { recursive: true, mode: 0o700 });
    const destino = path.join(tmp, 'zapdesk.db');
    let origemArq = c.arquivo; let env = {};
    const cifraLigada = backup.cifraBancoLigada() && backup.chaveBackupConfigurada();
    res.cifrado = cifraLigada && tamanho <= _cifraMax;
    // a cifra está ligada mas o teste não passa por ela: fica ESCRITO no resultado (tela, Saúde do sistema, histórico)
    if (cifraLigada && !res.cifrado) res.cifra_pulada = `a cópia tem ${(tamanho / 1024 ** 3).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} GB e passa do limite da cifra (${Math.round(_cifraMax / 1024 ** 3)} GB por arquivo)`;
    if (res.cifrado) {
      origemArq = path.join(tmp, 'copia.db.zde');
      await encryptFile(c.arquivo, origemArq, backup.BANCO_AAD); // em fluxo: o mesmo arquivo .db.zde que sobe ao Dropbox
      env = { DOCS_ENCRYPTION_KEY: docsKey().key.toString('hex') };
    }
    res.etapa = 'restaurar';
    const r1 = await ferramenta('restaurar-banco.mjs', [origemArq, destino], env);
    if (!r1.ok) { res.detalhe = `A cópia ${c.nome} NÃO restaurou: ${r1.erro || 'erro'}`; return res; }

    // 3) verificação completa + retrato do banco restaurado
    res.etapa = 'conferir';
    const r2 = await ferramenta('retrato-banco.mjs', [destino, '--json']);
    let retrato = null; try { retrato = JSON.parse(r2.saida); } catch { retrato = null; }
    if (!retrato) { res.detalhe = `O banco restaurado da cópia ${c.nome} não pôde ser lido: ${r2.erro || 'erro'}`; return res; }
    Object.assign(res, { tabelas: retrato.n_tabelas, linhas: retrato.linhas });
    if (retrato.integridade !== 'ok') { res.detalhe = `O banco restaurado da cópia ${c.nome} não passou na verificação do SQLite (${retrato.integridade})`; return res; }
    for (const t of ['users', 'settings', 'schema_migrations']) {
      if (!(Number(String(retrato.tabelas[t] || '0').split('|')[0]) > 0)) { res.detalhe = `O banco restaurado da cópia ${c.nome} está sem a tabela essencial "${t}"`; return res; }
    }
    res.comparado = !!nota;
    if (nota) {
      const dif = compararRetratos(nota.retrato, retrato);
      if (dif.length) { res.detalhe = `O banco restaurado é DIFERENTE da cópia anotada na hora do backup em ${dif.length} tabela(s): ${dif.slice(0, 5).map((d) => d.tabela).join(', ')}`; return res; }
    }
    res.ok = true; res.etapa = 'fim';
    res.detalhe = `Cópia ${c.nome} restaurada${res.cifrado ? ' (passando pela cifra)' : ''} e conferida: ${retrato.n_tabelas} tabelas, ${retrato.linhas} linhas${nota ? ', iguais às anotadas na hora do backup' : ' (sem anotação da hora do backup para comparar)'}${res.cifra_pulada ? `. ATENÇÃO: a etapa da CIFRA foi pulada — ${res.cifra_pulada}; a cópia que sobe ao Dropbox não foi testada com a chave` : ''}`;
    return res;
  } catch (err) {
    res.ok = false; res.detalhe = `O teste de restauração parou na etapa "${res.etapa}": ${String(err.message).slice(0, 300)}`;
    return res;
  } finally {
    try { fs.rmSync(ENSAIO_DIR, { recursive: true, force: true }); } catch { /* fica para o próximo teste */ }
    res.ms = Date.now() - t0;
    rodando = false;
    // um backup refez a cópia enquanto o teste lia o arquivo: a falha não é da cópia
    try { if (res.ok === false && copia && fs.statSync(copia.arquivo).mtimeMs !== copia.mtime) { res.ok = null; res.detalhe = 'A cópia foi refeita por um backup durante o teste: teste de novo'; } } catch { /* a cópia saiu da pasta */ }
    try {
      setSetting('backup_teste_restauracao', JSON.stringify(res));
      let h = []; try { h = JSON.parse(getSetting('backup_teste_restauracao_historico') || '[]'); } catch { h = []; }
      h.unshift({ at: res.at, origem: res.origem, ok: res.ok, arquivo: res.arquivo || null, linhas: res.linhas ?? null, ms: res.ms, detalhe: res.ok && !res.cifra_pulada ? null : res.detalhe });
      setSetting('backup_teste_restauracao_historico', JSON.stringify(h.slice(0, HISTORICO)));
      if (origem === 'manual' && actor) audit(companyId, actor, 'backup.restauracao_testada', 'backup', null, { ok: res.ok, arquivo: res.arquivo || null, etapa: res.etapa, linhas: res.linhas ?? null, ms: res.ms });
      if (res.ok === false) console.error('Teste de restauração do backup:', res.detalhe);
    } catch (err) { console.error('Teste de restauração do backup (registro):', err.message); }
  }
}

/** Depois do backup diário: anota o retrato da cópia nova e testa a restauração. Nunca derruba o backup. */
export async function depoisDoBackup(result) {
  if (!result?.local) return null; // sem cópia local não há o que testar (o alerta do próprio backup já avisa)
  if (rodando) return null;
  rodando = true; // a anotação e o teste formam um bloco só: um teste pelo botão não entra no meio
  try {
    const c = ultimaCopiaLocal();
    if (c) await anotarRetrato(c.arquivo);
  } catch (err) { console.error('Teste de restauração do backup (retrato):', err.message); }
  return testarRestauracao({ origem: 'rotina', _dentro: true });
}

const lerJson = (chave, padrao) => { try { return JSON.parse(getSetting(chave) || 'null') ?? padrao; } catch { return padrao; } };

/** Situação para a tela e para a Saúde do sistema: { status: ok|aviso|erro, detalhe }. */
export function situacaoTeste(nowS = now()) {
  const u = lerJson('backup_teste_restauracao', null);
  if (!u) {
    const temCopia = !!ultimaCopiaLocal();
    return { status: temCopia ? 'aviso' : 'ok', detalhe: temCopia ? 'A cópia do servidor ainda não foi testada (o teste roda sozinho depois do próximo backup, ou clique em "Testar restauração agora" em Ajustes › Backup)' : 'Ainda sem cópia para testar' };
  }
  const quando = new Date(u.at).toLocaleString('pt-BR', { timeZone: 'America/Cuiaba', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  if (u.ok === false) return { status: 'erro', detalhe: `FALHOU em ${quando}: ${u.detalhe}. Faça um backup novo (Ajustes › Backup › Fazer backup agora) e teste de novo; se repetir, avise o desenvolvimento` };
  if (u.ok == null) return { status: 'aviso', detalhe: `Não foi possível testar em ${quando}: ${u.detalhe}` };
  const horas = (nowS - Math.floor(Date.parse(u.at) / 1000)) / 3600;
  if (horas > VELHO_H) return { status: 'aviso', detalhe: `Último teste há ${Math.round(horas / 24)} dias (${quando}): o teste roda depois de cada backup — confira se o backup está rodando` };
  // 216 (P-213e): a cópia restaurou, mas a etapa da cifra foi pulada — vira AVISO (o texto já diz o motivo), não "tudo certo"
  if (u.cifra_pulada) return { status: 'aviso', detalhe: `${u.detalhe} (${quando})` };
  return { status: 'ok', detalhe: `${u.detalhe} (${quando}, ${(u.ms / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} s)` };
}

/** O que a tela de Backup mostra. */
export function statusTeste() {
  return { ultimo: lerJson('backup_teste_restauracao', null), historico: lerJson('backup_teste_restauracao_historico', []), situacao: situacaoTeste(), rodando };
}

/**
 * A chave dos documentos deste servidor é a mesma com que o banco foi gravado? A identificação (12 caracteres, a mesma
 * do arquivo de chaves de recuperação) fica no banco; numa restauração feita sem gravar a chave 1, o servidor nasce com
 * outra chave e documentos, 2FA por aplicativo e credenciais do cofre deixam de abrir — sem aviso nenhum até a 212.
 */
export function situacaoChave() {
  if (!backup.chaveBackupConfigurada()) return null; // nenhuma chave ainda (instalação que nunca cifrou nada): nada a conferir
  let id;
  try { id = docsKey().id; } catch (err) { return { status: 'erro', detalhe: `A chave dos documentos configurada é inválida (${err.message})` }; }
  // bancos anteriores à 213 não têm a identificação nos ajustes: vale a do último documento de cliente guardado
  let gravada = getSetting('docs_key_id');
  if (!gravada) { try { gravada = db.prepare('SELECT key_id FROM customer_documents ORDER BY id DESC LIMIT 1').pluck().get() || null; } catch { gravada = null; } }
  if (!gravada) { setSetting('docs_key_id', id); return { status: 'ok', detalhe: `Identificação ${id}` }; }
  if (gravada === id) return { status: 'ok', detalhe: `Identificação ${id} (a mesma do banco)` };
  return { status: 'erro', detalhe: `A chave deste servidor (identificação ${id}) NÃO é a do banco (identificação ${gravada}): documentos, fotos, código do aplicativo de 2 etapas e credenciais guardadas não abrem. Pare o sistema, grave a chave 1 do arquivo de chaves de recuperação em data/docs.key e ligue de novo (docs/RESTAURACAO.md, passo 6)` };
}

/** Checagens para a Saúde do sistema (src/system.js). */
export function checagens(nowS = now()) {
  const out = [];
  try { const t = situacaoTeste(nowS); out.push({ key: 'restauracao', label: 'Teste de restauração do backup', status: t.status, detail: t.detalhe }); } catch { /* ajustes ainda não criados */ }
  try { const k = situacaoChave(); if (k) out.push({ key: 'chave_documentos', label: 'Chave dos documentos', status: k.status, detail: k.detalhe }); } catch { /* idem */ }
  return out;
}

try { situacaoChave(); } catch { /* ajustes ainda não criados */ } // anota a identificação da chave no banco já na subida (ela vai em todo backup)
backup.aoTerminarBackup((result) => { depoisDoBackup(result).catch((err) => console.error('Teste de restauração do backup:', err.message)); });
