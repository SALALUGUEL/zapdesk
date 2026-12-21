// Apoio de test/157-e2e-login-2fa.test.js (não é teste: não termina em .test.js).
// Sobe o servidor de verdade (src/server.js) NESTE processo e troca o envio do código da verificação em duas etapas
// pelo WhatsApp por um envio FALSO (injeção prevista em src/core/twofa.js: setWhatsappSender), sem rede:
//   - cada mensagem "enviada" vira uma linha JSON em $DATA_DIR/wa-enviadas.jsonl ({ phone, text });
//   - se existir o arquivo $DATA_DIR/wa-desligado, o WhatsApp aparece como desconectado.
// Uso (pelo test/e2e-servidor.js): subir('prefixo', { script: 'test/157-servidor-wa-falso.mjs', emergencia2fa: false })
import fs from 'node:fs';
import path from 'node:path';

const dir = process.env.DATA_DIR;
await import('../src/server.js');
const twofa = await import('../src/core/twofa.js');
twofa.setWhatsappSender({
  connected: () => !fs.existsSync(path.join(dir, 'wa-desligado')),
  send: async (phone, text) => { fs.appendFileSync(path.join(dir, 'wa-enviadas.jsonl'), `${JSON.stringify({ phone, text })}\n`); },
});
