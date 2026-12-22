// Apoio dos testes que sobem o servidor de verdade (src/server.js) em outro processo. Não é um teste (não termina em
// .test.js).
//
// 189 (instabilidade da suíte): o jeito antigo era "achar uma porta livre (listen(0) + close) e mandar o servidor
// escutar nela". Entre fechar a porta e o servidor abrir (1 a 5 segundos, mais no servidor de produção) QUALQUER outro
// arquivo de teste rodando em paralelo pode ganhar a mesma porta do sistema — para um servidor dele (listen(0)) ou
// como porta de ORIGEM de uma conexão (fetch); no Linux as duas coisas impedem o listen (EADDRINUSE). Aí:
//   - o servidor deste teste morria na subida e o teste falhava com "servidor não subiu"; ou
//   - pior, quem respondia o "401 em /api/me" era o servidor de OUTRO teste, e este seguia conversando com o banco errado.
// Raro (depende de sorteio de porta), mas faz o build inteiro falhar sem nada errado no código.
//
// Aqui a subida é à prova disso:
//   1. só considera "no ar" quando ESTE processo avisou que está escutando na porta (linha ">> ZapDesk rodando em
//      http://localhost:<porta>" do src/server.js) e /api/me responde 401;
//   2. se o processo morreu com EADDRINUSE (porta tomada no intervalo), sorteia outra porta e sobe de novo. Isto é
//      pegar um recurso do sistema outra vez, não repetir o teste: nenhuma verificação roda antes de o servidor subir.
import net from 'node:net';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

/** Uma porta que estava livre agora há pouco (pode deixar de estar: por isso quem usa confere e troca). */
export const portaLivre = () => new Promise((r) => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); });

const pausa = (ms) => new Promise((r) => setTimeout(r, ms));
const vivo = (child) => child.exitCode == null && child.signalCode == null;
const morreu = (child) => (vivo(child) ? new Promise((r) => { child.once('exit', r); }) : Promise.resolve());

/**
 * Sobe `script` (padrão: src/server.js) em outro processo, numa porta livre, e espera ficar no ar.
 * @param {object} o
 * @param {string} [o.script]
 * @param {object} o.env          ambiente do processo (PORT é posto aqui)
 * @param {number} [o.esperaMs]   teto de espera de cada subida. A subida cria o banco do zero (todas as migrações): ~3 s de
 *                                processador numa máquina livre, e bem mais com o disco ou o processador ocupados (a suíte
 *                                roda vários arquivos ao mesmo tempo; o servidor de produção é mais lento). Os 20/30 s
 *                                antigos estouravam sob carga sem nada errado no código. Não se espera à toa: processo que
 *                                morre é percebido na hora; o teto só existe para um servidor travado não segurar o build.
 * @param {number} [o.tentativas] quantas portas tentar quando a porta é tomada no intervalo (EADDRINUSE)
 * @param {Function} [o.portas]   de onde vêm as portas (só o teste deste apoio troca)
 * @returns {Promise<{ child, port:number, base:string, out:{logs:string}, portasTomadas:number[] }>}
 */
export async function subirServidor({ script = 'src/server.js', env = process.env, esperaMs = 120000, tentativas = 5, portas = portaLivre } = {}) {
  const portasTomadas = [];
  for (let t = 1; ; t++) {
    const port = await portas();
    const base = `http://127.0.0.1:${port}`;
    const child = spawn(process.execPath, [script], { cwd: path.resolve('.'), env: { ...env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] });
    const out = { logs: '' };
    child.stdout.on('data', (d) => { out.logs += d; });
    child.stderr.on('data', (d) => { out.logs += d; });
    const fim = performance.now() + esperaMs; // relógio monotônico: não depende da data do sistema
    let up = false;
    while (vivo(child) && performance.now() < fim) {
      if (out.logs.includes(`rodando em http://localhost:${port}`)) {
        try { const r = await fetch(`${base}/api/me`); if (r.status === 401 && vivo(child)) { up = true; break; } } catch { /* subindo */ }
      }
      await pausa(100);
    }
    if (up) return { child, port, base, out, portasTomadas };
    if (vivo(child)) { child.kill('SIGTERM'); await morreu(child); }
    if (!/EADDRINUSE/.test(out.logs) || t >= tentativas) throw new Error(`servidor não subiu (porta ${port}, tentativa ${t}):\n${out.logs}`);
    portasTomadas.push(port);
  }
}

/**
 * Roda até o fim um script que sobe o servidor NELE MESMO na porta recebida como último argumento (ex.:
 * test/154-varredura-rotas.mjs). Se ele morrer com EADDRINUSE (porta tomada no intervalo), roda de novo em outra porta.
 */
export async function rodarComPorta(args, opts = {}, { tentativas = 5, portas = portaLivre } = {}) {
  for (let t = 1; ; t++) {
    const r = spawnSync(process.execPath, [...args, String(await portas())], opts);
    if (r.status === 0 || t >= tentativas || !/EADDRINUSE/.test(`${r.stderr || ''}`)) return r;
  }
}
