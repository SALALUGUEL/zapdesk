// Sessão do WhatsApp gravada em arquivos, de forma segura.
//
// A versão que vem com a biblioteca grava o arquivo direto por cima do antigo: se o servidor
// reinicia no meio da gravação (toda atualização reinicia), o creds.json fica pela metade, a
// biblioteca não consegue ler, cria uma sessão nova e pede o QR Code de novo.
// Aqui cada arquivo é gravado num temporário e só depois trocado (rename é atômico), e o
// creds.json tem uma cópia de segurança "boa" (salva quando a conexão abre) para recuperar.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { proto, initAuthCreds, BufferJSON } from '@whiskeysockets/baileys';

const fixName = (file) => file.replace(/\//g, '__').replace(/:/g, '-');

export async function useSafeAuthState(folder, logger) {
  fs.mkdirSync(folder, { recursive: true });
  const locks = new Map(); // uma gravação por arquivo de cada vez
  const pending = new Set(); // gravações em andamento (esperadas ao desligar)

  const withLock = (file, fn) => {
    const prev = locks.get(file) || Promise.resolve();
    const run = prev.catch(() => {}).then(fn);
    const tracked = run.finally(() => { pending.delete(tracked); if (locks.get(file) === tracked) locks.delete(file); });
    locks.set(file, tracked);
    pending.add(tracked);
    return run;
  };

  const writeData = (data, file) => {
    const full = path.join(folder, fixName(file));
    return withLock(full, async () => {
      const tmp = `${full}.tmp-${crypto.randomBytes(4).toString('hex')}`;
      const fh = await fsp.open(tmp, 'w');
      try {
        await fh.writeFile(JSON.stringify(data, BufferJSON.replacer));
        await fh.sync();
      } finally { await fh.close(); }
      await fsp.rename(tmp, full);
    });
  };
  const readFile = async (full) => {
    try { return JSON.parse(await fsp.readFile(full, 'utf8'), BufferJSON.reviver); } catch { return null; }
  };
  const readData = (file) => {
    const full = path.join(folder, fixName(file));
    return withLock(full, () => readFile(full));
  };
  const removeData = (file) => {
    const full = path.join(folder, fixName(file));
    return withLock(full, () => fsp.unlink(full).catch(() => {}));
  };

  // Sobras de gravações interrompidas
  for (const f of fs.readdirSync(folder)) if (f.includes('.tmp-')) fs.rmSync(path.join(folder, f), { force: true });

  const credsFile = path.join(folder, 'creds.json');
  const backupFile = path.join(folder, 'creds.backup.json');
  let creds = await readFile(credsFile);
  if (!creds && fs.existsSync(credsFile)) {
    // creds.json estragado: usa a cópia boa em vez de pedir QR Code
    creds = await readFile(backupFile);
    if (creds) logger?.warn('creds.json estava corrompido; sessão recuperada da cópia de segurança');
  }
  if (!creds && !fs.existsSync(credsFile)) creds = await readFile(backupFile); // creds.json sumiu
  creds ||= initAuthCreds();

  return {
    state: {
      creds,
      keys: {
        get: async (type, ids) => {
          const data = {};
          await Promise.all(ids.map(async (id) => {
            let value = await readData(`${type}-${id}.json`);
            if (type === 'app-state-sync-key' && value) value = proto.Message.AppStateSyncKeyData.fromObject(value);
            data[id] = value;
          }));
          return data;
        },
        set: async (data) => {
          const tasks = [];
          for (const category in data) {
            for (const id in data[category]) {
              const value = data[category][id];
              const file = `${category}-${id}.json`;
              tasks.push(value ? writeData(value, file) : removeData(file));
            }
          }
          await Promise.all(tasks);
        },
      },
    },
    saveCreds: () => writeData(creds, 'creds.json'),
    /** Guarda uma cópia do creds.json quando a conexão está funcionando. */
    backupCreds: () => (creds.registered || creds.me ? writeData(creds, 'creds.backup.json') : Promise.resolve()),
    /** Espera terminar o que está sendo gravado (antes de desligar). */
    flush: async () => { while (pending.size) await Promise.allSettled([...pending]); },
  };
}
