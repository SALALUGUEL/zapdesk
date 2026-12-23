// ---------------------------------------------------------------------------
// Procura SEM ACENTO e sem diferença de maiúsculas (frente 209 em Clientes; frente 219 — P-215c — nas demais listas).
// O LIKE do SQLite só ignora maiúsculas de letras SEM acento: "joao" não acha "João" e "JOÃO" não acha "joão".
// `crm_norm` é a função registrada no banco pela frente 209 (nasceu em src/crm/customers.js e passou para cá, igual, para
// as outras listas usarem a MESMA função sem importar o módulo de Clientes): tira os acentos e passa para minúsculas.
// Uso na consulta:  instr(crm_norm(coluna), ?) > 0   com o termo já passado por semAcento().
// Não registra migração nem grava nada; só é preciso importar este arquivo antes de preparar a consulta.
// ---------------------------------------------------------------------------
import { db } from '../db.js';

export const semAcento = (x) => String(x ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
db.function('crm_norm', { deterministic: true }, (x) => (x == null ? '' : semAcento(x)));
