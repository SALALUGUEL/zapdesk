// Avaliação no Google: convite depois de nota alta, no máximo 1 a cada 90 dias por cliente.
// Rodar: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-aval-'));

let db, setSetting, av;

before(async () => {
  ({ db, setSetting } = await import('../src/db.js'));
  await import('../src/chats.js');
  await import('../src/bot.js');
  await import('../src/lion/index.js'); // aplica as migrações, como no servidor
  av = await import('../src/avaliacao.js');
});

test('link do Google: só https', () => {
  assert.equal(av.validReviewUrl(''), '');
  assert.equal(av.validReviewUrl('http://g.page/x'), null);
  assert.equal(av.validReviewUrl('javascript:alert(1)'), null);
  assert.equal(av.validReviewUrl('https://g.page/r/abc/review'), 'https://g.page/r/abc/review');
});

test('convite: desligado, sem link ou nota baixa não manda; nota alta manda uma vez a cada 90 dias', () => {
  assert.equal(av.reviewInvite('5565911110000@s.whatsapp.net', 5), null, 'desligado por padrão');
  setSetting('google_review_enabled', '1');
  assert.equal(av.reviewInvite('5565911110000@s.whatsapp.net', 5), null, 'sem link');
  setSetting('google_review_url', 'https://g.page/r/abc/review');
  assert.equal(av.reviewInvite('5565911110000@s.whatsapp.net', 3), null, 'nota 3');
  const msg = av.reviewInvite('5565911110000@s.whatsapp.net', 4, 10);
  assert.match(msg, /https:\/\/g\.page\/r\/abc\/review/);
  assert.equal(av.reviewInvite('5565911110000@s.whatsapp.net', 5), null, 'já convidado');
  setSetting('google_review_min', '5');
  assert.equal(av.reviewInvite('5565922220000@s.whatsapp.net', 4), null, 'só nota 5');
  setSetting('msg_google_review', 'Avalie a gente!');
  assert.equal(av.reviewInvite('5565922220000@s.whatsapp.net', 5), 'Avalie a gente!\nhttps://g.page/r/abc/review', 'mensagem sem {link} ganha o link no fim');
  // depois de 90 dias pode convidar de novo
  db.prepare("UPDATE google_review_invites SET sent_at = sent_at - 91 * 86400 WHERE chat_id = '5565911110000@s.whatsapp.net'").run();
  assert.ok(av.reviewInvite('5565911110000@s.whatsapp.net', 5));
  assert.equal(av.invitesSince(0), 3);
});
