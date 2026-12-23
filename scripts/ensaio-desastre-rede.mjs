// Frente 213 — apoio do ENSAIO DE DESASTRE: carregado ANTES de tudo (NODE_OPTIONS --import) nos servidores que o roteiro
// sobe, para NADA sair para a internet. As chamadas ao Dropbox (o backup do servidor de verdade usa o fetch global) são
// atendidas pelo Dropbox SIMULADO LOCAL (test/apoio-dropbox-falso.js), gravando na pasta ENSAIO213_DROPBOX; chamadas para
// 127.0.0.1 passam; qualquer outra é BLOQUEADA e anotada em ENSAIO213_REDE_LOG. Ferramenta de quem desenvolve: não entra
// em `npm test` nem na imagem.
import fs from 'node:fs';
import { dropboxFalso } from '../test/apoio-dropbox-falso.js';

const pasta = process.env.ENSAIO213_DROPBOX;
const registro = process.env.ENSAIO213_REDE_LOG;
if (pasta && !globalThis.__ensaio213Rede) {
  globalThis.__ensaio213Rede = true;
  const real = globalThis.fetch;
  const D = dropboxFalso(pasta);
  globalThis.fetch = async (url, opt) => {
    const u = String(url?.url || url);
    if (/^https?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(u)) return real(url, opt);
    if (/^https:\/\/(api|content)\.dropboxapi\.com\//.test(u)) return D.fetch(u, opt);
    if (registro) fs.appendFileSync(registro, `${u}\n`);
    throw new Error(`chamada externa bloqueada no ensaio: ${u.slice(0, 80)}`);
  };
}
