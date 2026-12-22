// Frente 187 — carrega todos os arquivos da frente (migrações 187_*) e devolve o roteador único /api/locavia-187.
// Documentação: docs/LOCAVIA-187.md
import './locavia-187.js';
import './locavia-187-frota.js';
import './locavia-187-compras.js';
import './locavia-187-docs.js';
import './locavia-187-tarifas.js';
import './locavia-187-portal.js';
export { locavia187Router } from './locavia-187.js';
export { osQuoteGuard } from './locavia-187-frota.js';
