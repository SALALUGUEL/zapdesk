// Frente 210 — sobe o servidor de verdade (src/server.js) com a REDE EXTERNA BLOQUEADA no próprio processo: qualquer
// conexão que não seja para a própria máquina é recusada na hora (como se o destino estivesse fora do ar). A auditoria
// de acesso chama TODAS as rotas, inclusive as que consultam serviços de fora (PNCP, CNPJ, CEP, gateway, e-mail);
// com isto nenhuma delas sai do computador do teste. Não é um teste (não termina em .test.js).
import net from 'node:net';

// sem proxy de saída: toda conexão passa pela recusa abaixo
for (const k of Object.keys(process.env)) if (/^(https?|all|no)_proxy$/i.test(k)) delete process.env[k];

const LOCAL = new Set(['127.0.0.1', 'localhost', '::1', '::ffff:127.0.0.1', '0.0.0.0']);
const conectar = net.Socket.prototype.connect;
net.Socket.prototype.connect = function connectSemRede(...args) {
  const o = Array.isArray(args[0]) ? args[0][0] : args[0];
  const host = o && typeof o === 'object' ? (o.path ? 'localhost' : (o.host || o.hostname || 'localhost')) : 'localhost';
  if (!LOCAL.has(String(host).toLowerCase())) {
    process.nextTick(() => this.destroy(Object.assign(new Error(`connect ECONNREFUSED ${host} (rede bloqueada no teste)`), { code: 'ECONNREFUSED', syscall: 'connect', address: host })));
    return this;
  }
  return conectar.apply(this, args);
};
await import('../src/server.js');
