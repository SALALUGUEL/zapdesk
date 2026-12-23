// Frente 212 — carregado ANTES do servidor do ensaio (NODE_OPTIONS --import): bloqueia a rede externa no próprio
// processo. O ensaio de carga chama TODAS as rotas de consulta, inclusive as que procuram serviços de fora (PNCP, CNPJ,
// CEP, WhatsApp); com isto nada sai do computador. Mesmo bloqueio de test/210-servidor-sem-rede.js. Só existe em scripts/.
import net from 'node:net';

for (const k of Object.keys(process.env)) if (/^(https?|all|no)_proxy$/i.test(k)) delete process.env[k];
const LOCAL = new Set(['127.0.0.1', 'localhost', '::1', '::ffff:127.0.0.1', '0.0.0.0']);
const conectar = net.Socket.prototype.connect;
net.Socket.prototype.connect = function connectSemRede(...args) {
  const o = Array.isArray(args[0]) ? args[0][0] : args[0];
  const host = o && typeof o === 'object' ? (o.path ? 'localhost' : (o.host || o.hostname || 'localhost')) : 'localhost';
  if (!LOCAL.has(String(host).toLowerCase())) {
    process.nextTick(() => this.destroy(Object.assign(new Error(`connect ECONNREFUSED ${host} (rede bloqueada no ensaio)`), { code: 'ECONNREFUSED', syscall: 'connect', address: host })));
    return this;
  }
  return conectar.apply(this, args);
};
