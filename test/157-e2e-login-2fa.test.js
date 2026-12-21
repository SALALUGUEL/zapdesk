// Frente 157 — teste de ponta a ponta do LOGIN (servidor de verdade, só HTTP), jornadas 5 e 6:
//  - verificação em duas etapas pelo WhatsApp com o envio INJETADO (test/157-servidor-wa-falso.mjs, sem rede): a regra
//    padrão exige 2FA do administrador → configuração na própria tela de login (código no WhatsApp) → sessão só depois do
//    código certo → próximo login pede o código, que vale uma vez; WhatsApp desconectado → código de recuperação;
//  - bloqueio por tentativas: 5 códigos errados bloqueiam a verificação (429) até o administrador zerar; 5 senhas
//    erradas bloqueiam o login (429) até o administrador desbloquear;
//  - sessão expirada: mais de 30 dias, inatividade da política da empresa e sair (o cookie antigo não vale mais);
//  - multiempresa: o administrador de outra empresa não zera a 2FA, não desbloqueia nem lista as pessoas da empresa 1.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { subir, ok, negado } from './e2e-servidor.js';

let S, admCookie, recovery, outraCookie;
const CEL = '5565999991570';
const enviadas = () => { const f = path.join(S.dataDir, 'wa-enviadas.jsonl'); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []; };
const ultimoCodigo = () => { const m = enviadas().at(-1); return m ? m.text.match(/\*(\d{6})\*/)[1] : null; };
const login = (username, password, extra = {}) => S.post('/api/login', { username, password, ...extra });
const sql = (q, ...a) => { const d = S.dbx(); try { return d.prepare(q).run(...a); } finally { d.close(); } };
const um = (q, ...a) => { const d = S.dbx(); try { return d.prepare(q).get(...a); } finally { d.close(); } };
/** O reenvio do código só vale a cada 60 s: "envelhece" o último código para o teste não esperar. */
const envelhecerCodigos = () => sql('UPDATE user_2fa_wa_codes SET created_at = created_at - 120');

before(async () => {
  S = await subir('157-login', { script: 'test/157-servidor-wa-falso.mjs', emergencia2fa: false });
  S.empresa(2, 'Outra Locadora 157');
  S.user('bia', { perms: ['frota.ver'] });
  S.user('outra', { role: 'admin', company: 2 });
});
after(() => S?.stop());

test('administrador sem 2FA: configuração obrigatória pelo WhatsApp na tela de login; sessão só com o código certo', async () => {
  const r0 = await login('admin', 'admin123');
  assert.equal(r0.status, 403); assert.equal(r0.body.need_2fa_setup, true); assert.equal(r0.cookie, '', 'sem sessão');
  const st = await login('admin', 'admin123', { setup: 'whatsapp', setup_phone: '(65) 99999-1570' });
  assert.equal(st.status, 200, JSON.stringify(st.body)); assert.equal(st.cookie, '', 'pedir o código não abre sessão');
  assert.equal(st.body.setup_wa.sent, true);
  assert.equal(st.body.setup_wa.phone_masked, '(65) •••••-1570', 'o número aparece mascarado');
  const msg = enviadas().at(-1);
  assert.equal(msg.phone, CEL, 'mandado para o celular informado');
  const code = ultimoCodigo();
  assert.ok(!JSON.stringify(st.body).includes(code), 'o código nunca volta na resposta');
  assert.ok(!JSON.stringify(um('SELECT * FROM user_2fa_wa_codes ORDER BY id DESC LIMIT 1')).includes(code), 'no banco só o hash do código');
  const errado = await login('admin', 'admin123', { setup_wa_code: code === '000000' ? '111111' : '000000' });
  assert.equal(errado.status, 401); assert.equal(errado.cookie, '');
  const senhaErrada = await login('admin', 'errada', { setup_wa_code: code });
  assert.equal(senhaErrada.status, 401, 'código certo com senha errada não entra'); assert.equal(senhaErrada.cookie, '');
  const okr = await login('admin', 'admin123', { setup_wa_code: code });
  assert.equal(okr.status, 200, JSON.stringify(okr.body));
  assert.ok(okr.cookie.includes('zapdesk_session='));
  assert.equal(okr.body.recovery_codes.length, 10);
  recovery = okr.body.recovery_codes;
  admCookie = okr.cookie;
  ok(await S.get('/api/me', admCookie));
  assert.equal(um('SELECT method, enabled FROM user_2fa WHERE user_id = 1').method, 'whatsapp');
});

test('próximo login: senha certa manda o código; o código vale uma vez; sem código não há sessão', async () => {
  ok(await S.post('/api/logout', {}, admCookie));
  assert.equal((await S.get('/api/me', admCookie)).status, 401, 'depois de sair o cookie antigo não vale');
  envelhecerCodigos();
  const antes = enviadas().length;
  const r1 = await login('admin', 'admin123');
  assert.equal(r1.status, 401); assert.equal(r1.body.code, 'CODIGO_WHATSAPP_ENVIADO'); assert.equal(r1.cookie, '');
  assert.equal(enviadas().length, antes + 1, 'um código enviado');
  const cedo = await login('admin', 'admin123', { reenviar: true });
  assert.equal(cedo.status, 429, 'reenvio só depois de 60 s'); assert.equal(enviadas().length, antes + 1);
  const code = ultimoCodigo();
  const r2 = await login('admin', 'admin123', { code });
  assert.equal(r2.status, 200, JSON.stringify(r2.body));
  admCookie = r2.cookie;
  const r3 = await login('admin', 'admin123', { code });
  assert.equal(r3.status, 401); assert.equal(r3.body.code, 'CODIGO_2FA_REUSADO', 'o mesmo código não entra de novo'); assert.equal(r3.cookie, '');
  // código vencido (5 min)
  envelhecerCodigos();
  await login('admin', 'admin123');
  sql('UPDATE user_2fa_wa_codes SET expires_at = created_at - 1 WHERE used_at IS NULL AND revoked_at IS NULL');
  const venc = await login('admin', 'admin123', { code: ultimoCodigo() });
  assert.equal(venc.status, 401); assert.equal(venc.body.code, 'CODIGO_2FA_VENCIDO');
});

test('WhatsApp desconectado: mensagem clara, nenhuma sessão; o código de recuperação entra (uma vez só)', async () => {
  fs.writeFileSync(path.join(S.dataDir, 'wa-desligado'), '1');
  try {
    envelhecerCodigos();
    const r = await login('admin', 'admin123');
    assert.equal(r.status, 503); assert.equal(r.body.code, '2FA_WHATSAPP_FALHOU'); assert.equal(r.cookie, '');
    const rc = await login('admin', 'admin123', { code: recovery[0] });
    assert.equal(rc.status, 200, JSON.stringify(rc.body));
    const de_novo = await login('admin', 'admin123', { code: recovery[0] });
    assert.equal(de_novo.status, 401, 'código de recuperação vale uma vez');
    assert.ok(um("SELECT COUNT(*) AS n FROM audit_log WHERE company_id = 1 AND action = 'seguranca.2fa_whatsapp_falhou'").n >= 1, 'falha do envio na auditoria');
  } finally { fs.rmSync(path.join(S.dataDir, 'wa-desligado'), { force: true }); }
});

test('bloqueio por tentativas: 5 códigos errados bloqueiam a 2FA (429) até o administrador zerar; outra empresa não zera', async () => {
  // a Bia passa a ter 2FA pelo WhatsApp (ligada pelo próprio perfil, já logada)
  const r0 = await login('bia', 'bia-senha-boa');
  assert.equal(r0.status, 200, 'quem a regra não alcança entra só com a senha');
  const bia = r0.cookie;
  const ini = ok(await S.post('/api/compliance/2fa/whatsapp/iniciar', { password: 'bia-senha-boa', phone: '65 98888-1570' }, bia));
  assert.equal(ini.sent, true);
  ok(await S.post('/api/compliance/2fa/whatsapp/confirmar', { code: ultimoCodigo() }, bia));
  envelhecerCodigos();
  const r = await login('bia', 'bia-senha-boa');
  assert.equal(r.body.code, 'CODIGO_WHATSAPP_ENVIADO');
  const certo = ultimoCodigo();
  const errado = certo === '123456' ? '654321' : '123456';
  const st = [];
  for (let i = 0; i < 5; i++) st.push((await login('bia', 'bia-senha-boa', { code: errado })).status);
  assert.deepEqual(st, [401, 401, 401, 401, 429], `5ª tentativa errada bloqueia: ${st}`);
  const bloqueada = await login('bia', 'bia-senha-boa', { code: certo });
  assert.equal(bloqueada.status, 429, 'bloqueada: nem o código certo entra'); assert.equal(bloqueada.cookie, '');
  const biaId = um("SELECT id FROM users WHERE username = 'bia'").id;
  // outra empresa não zera a 2FA de quem é da empresa 1
  outraCookie = (await login('outra', 'outra-senha-boa', { adiar: true })).cookie;
  assert.ok(outraCookie, 'o administrador da outra empresa entra (adiando a configuração)');
  negado(await S.post(`/api/compliance/equipe/${biaId}/zerar-2fa`, { password: 'outra-senha-boa', confirm: true, reason: 'tentativa' }, outraCookie), 'zerar 2FA de outra empresa', [404]);
  assert.ok(!JSON.stringify(ok(await S.get('/api/users', outraCookie))).includes('bia'), 'a outra empresa não lista a equipe da empresa 1');
  // o administrador da empresa 1 zera (com a própria senha) e a Bia entra só com a senha
  const semSenha = await S.post(`/api/compliance/equipe/${biaId}/zerar-2fa`, { password: 'errada', confirm: true }, admCookie);
  assert.ok([400, 401].includes(semSenha.status) && semSenha.body.code === 'SENHA_ERRADA', `zerar exige a senha do administrador: ${JSON.stringify(semSenha.body)}`);
  ok(await S.post(`/api/compliance/equipe/${biaId}/zerar-2fa`, { password: 'admin123', confirm: true, reason: 'Perdeu o celular' }, admCookie));
  assert.equal((await login('bia', 'bia-senha-boa')).status, 200);
});

test('bloqueio por senha errada: 5 erros → 429 até o administrador desbloquear; outra empresa não desbloqueia', async () => {
  const st = [];
  for (let i = 0; i < 5; i++) st.push(await login('bia', 'chute-errado'));
  assert.deepEqual(st.map((r) => r.status), [401, 401, 401, 401, 401]);
  assert.match(st[3].body.error, /Restam 1 tentativa/);
  const b = await login('bia', 'bia-senha-boa');
  assert.equal(b.status, 429, 'bloqueado mesmo com a senha certa'); assert.equal(b.cookie, '');
  const biaId = um("SELECT id FROM users WHERE username = 'bia'").id;
  negado(await S.post(`/api/seguranca/bloqueados/${biaId}/desbloquear`, {}, outraCookie), 'desbloquear pessoa de outra empresa', [403, 404]);
  assert.equal((await login('bia', 'bia-senha-boa')).status, 429, 'continua bloqueado');
  const lista = ok(await S.get('/api/seguranca/bloqueados', admCookie));
  assert.ok(JSON.stringify(lista).includes('bia'), 'aparece na lista de bloqueados do administrador');
  ok(await S.post(`/api/seguranca/bloqueados/${biaId}/desbloquear`, {}, admCookie));
  assert.equal((await login('bia', 'bia-senha-boa')).status, 200, 'desbloqueado pelo administrador');
  assert.ok(um("SELECT COUNT(*) AS n FROM audit_log WHERE company_id = 1 AND action = 'seguranca.login_desbloqueado'").n >= 1);
});

test('sessão expirada: mais de 30 dias e inatividade da política da empresa derrubam a sessão', async () => {
  const c1 = (await login('bia', 'bia-senha-boa')).cookie;
  ok(await S.get('/api/me', c1));
  sql('UPDATE sessions SET created_at = ? WHERE user_id = (SELECT id FROM users WHERE username = ?)', Date.now() - 31 * 864e5, 'bia');
  assert.equal((await S.get('/api/me', c1)).status, 401, 'sessão com mais de 30 dias não vale');
  // inatividade: a empresa liga 15 min; sessão parada há 16 min cai (e some do banco)
  negado(await S.put('/api/seguranca/politica', { inatividade_min: 15 }, (await login('bia', 'bia-senha-boa')).cookie), 'quem não é administrador não muda a política', [403]);
  ok(await S.put('/api/seguranca/politica', { inatividade_min: 15 }, admCookie));
  const c2 = (await login('bia', 'bia-senha-boa')).cookie;
  ok(await S.get('/api/me', c2));
  sql('UPDATE sessions SET last_seen = ? WHERE user_id = (SELECT id FROM users WHERE username = ?)', Date.now() - 16 * 60000, 'bia');
  const nSess = () => um("SELECT COUNT(*) AS n FROM sessions WHERE user_id = (SELECT id FROM users WHERE username = 'bia')").n;
  const n0 = nSess();
  assert.equal((await S.get('/api/me', c2)).status, 401, 'parada há mais de 15 min: sessão expirada');
  assert.equal(nSess(), n0 - 1, 'a sessão vencida por inatividade é apagada ao ser usada');
  assert.ok(um("SELECT COUNT(*) AS n FROM audit_log WHERE company_id = 1 AND action = 'seguranca.sessao_expirada_inatividade'").n >= 1);
  // a política de uma empresa não derruba a sessão da outra
  ok(await S.get('/api/me', outraCookie));
  sql("UPDATE sessions SET last_seen = ? WHERE user_id = (SELECT id FROM users WHERE username = 'outra')", Date.now() - 16 * 60000);
  ok(await S.get('/api/me', outraCookie), 200, 'a outra empresa não ligou a inatividade');
  // o administrador da outra empresa não muda a política da empresa 1 (grava só na dele)
  ok(await S.put('/api/seguranca/politica', { inatividade_min: 0 }, outraCookie));
  assert.equal(ok(await S.get('/api/seguranca/minhas-sessoes', admCookie)).inatividade_min, 15, 'a política da empresa 1 continua a dela');
});
