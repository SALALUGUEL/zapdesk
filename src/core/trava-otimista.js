// ---------------------------------------------------------------------------
// Frente 212 (ensaio de uso simultâneo) — AVISO DE "ALTERADO POR OUTRA PESSOA" nas fichas críticas.
//
// As fichas de cliente, carro, reserva e OS são gravadas com o formulário INTEIRO: se duas pessoas abrem a mesma ficha,
// quem salva por último apagava em silêncio o que a outra tinha gravado (limite de crédito, CNH, km, datas…).
// Aqui a ficha ganha uma "versão": um resumo (hash) da linha no banco, devolvido no cabeçalho X-Versao de quem LÊ e de
// quem GRAVA. A tela devolve a versão que leu em X-Versao-Lida ao salvar; se a ficha mudou nesse meio-tempo, a gravação
// é recusada com 409 (ALTERADO_POR_OUTRA_PESSOA) dizendo quem mexeu por último e quando — nada é gravado.
//  • Sem migração: a versão é calculada da própria linha (nenhuma coluna nova, vale para qualquer caminho que altere a
//    ficha — outra tela, rotina, importação).
//  • Compatível: pedido SEM o cabeçalho (API, MCP, telas antigas, testes existentes) grava como sempre.
//  • Colunas que o sistema recalcula sozinho (ex.: dias em débito do cliente) ficam fora da versão, para não acusar
//    mudança que ninguém fez.
//  • A tela avisa UMA vez: depois do aviso a pessoa pode reabrir a ficha (recomendado) ou salvar de novo — aí grava por
//    cima, de caso pensado (public/app.js, função api).
// ---------------------------------------------------------------------------
import crypto from 'node:crypto';
import { db } from '../db.js';
import { companyOf } from './tenancy.js';
import { can } from './permissions.js';

export const CODIGO_ALTERADO = 'ALTERADO_POR_OUTRA_PESSOA';

const colunas = new Map(); // tabela → colunas que entram na versão
function colsDe(tabela, ignorar) {
  let c = colunas.get(tabela);
  if (!c || !c.length) { // (colunas novas de migrações só aparecem na subida: o cache é por processo)
    c = db.prepare(`PRAGMA table_info(${tabela})`).all().map((x) => x.name).filter((n) => n !== 'updated_at' && !ignorar.includes(n));
    colunas.set(tabela, c);
  }
  return c;
}

/** Versão (hash curto) da linha `id` de `tabela` na empresa; null se a linha não existe. */
export function versaoDe(tabela, cid, id, ignorar = []) {
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) return null;
  const cols = colsDe(tabela, ignorar);
  if (!cols.length) return null;
  const row = db.prepare(`SELECT ${cols.map((c) => `"${c}"`).join(', ')} FROM ${tabela} WHERE id = ? AND company_id = ?`).raw().get(n, cid);
  if (!row) return null;
  return crypto.createHash('sha1').update(JSON.stringify(row, (k, v) => (typeof v === 'bigint' ? String(v) : Buffer.isBuffer(v) ? v.toString('base64') : v))).digest('base64url').slice(0, 20);
}

const hora = (ts) => new Date((ts - 4 * 3600) * 1000).toISOString().slice(0, 16).replace(/^(\d+)-(\d+)-(\d+)T(.+)$/, '$3/$2/$1 às $4'); // Cuiabá

/** Quem mexeu por último (trilha de auditoria): "por Maria, em 28/12/2026 às 09:31"; '' se não achar. */
function ultimoQueMexeu(cid, entidades, id, eu) {
  try {
    const a = db.prepare(`SELECT a.actor_type, a.actor_id, a.at, u.name FROM audit_log a LEFT JOIN users u ON a.actor_type = 'user' AND u.id = CAST(a.actor_id AS INTEGER)
      WHERE a.company_id = ? AND a.entity IN (${entidades.map(() => '?').join(',')}) AND a.entity_id = ? ORDER BY a.id DESC LIMIT 1`).get(cid, ...entidades, String(Number(id)));
    if (!a) return '';
    const quem = a.actor_type === 'user' ? (Number(a.actor_id) === Number(eu) ? 'você mesmo (em outra aba ou tela)' : a.name || 'outra pessoa') : 'uma rotina do sistema';
    return ` A última alteração registrada foi de ${quem}, em ${hora(a.at)}.`;
  } catch { return ''; }
}

/**
 * Middleware para `r.use('/coisas/:id', fichaVersionada(auth, {...}))` — age só no GET e no PUT da ficha em si
 * (não nas sub-rotas). opts: tabela, rotulo ("a ficha do cliente"), entidades (nomes na auditoria), ignorar (colunas
 * recalculadas pelo sistema), perms (permissões de quem grava) e confere(req) (lança se a pessoa não enxerga a ficha):
 * quem não poderia gravar NÃO recebe o aviso (que diz quem mexeu) — segue para a rota, que recusa como sempre.
 */
export function fichaVersionada(auth, { tabela, rotulo, entidades = [], ignorar = [], perms = [], confere = null }) {
  return (req, res, next) => {
    if ((req.method !== 'GET' && req.method !== 'PUT') || (req.path !== '/' && req.path !== '')) return next();
    return auth(req, res, () => {
      let cid; try { cid = companyOf(req.user); } catch { return next(); }
      const id = req.params.id;
      const lida = req.method === 'PUT' ? String(req.get('X-Versao-Lida') || '').trim() : '';
      if (lida) {
        const atual = versaoDe(tabela, cid, id, ignorar);
        let pode = perms.every((p) => can({ type: 'user', user: req.user }, p));
        if (pode && confere) { try { confere(req, cid); } catch { pode = false; } }
        if (pode && atual && atual !== lida) {
          res.set('X-Versao', atual);
          return res.status(409).json({ code: CODIGO_ALTERADO, versao: atual,
            error: `Atenção: ${rotulo} foi alterada por outra pessoa depois que você abriu.${ultimoQueMexeu(cid, entidades, id, req.user?.id)} Nada foi gravado. Feche e abra de novo para ver o que mudou e refazer a sua alteração; se salvar outra vez sem reabrir, o que você preencheu substitui o que a outra pessoa gravou.` });
        }
      }
      const json = res.json.bind(res);
      res.json = (corpo) => {
        try { if (res.statusCode < 400 && !res.headersSent) { const v = versaoDe(tabela, cid, id, ignorar); if (v) res.set('X-Versao', v); } } catch { /* a versão é só um aviso: nunca derruba a resposta */ }
        return json(corpo);
      };
      return next();
    });
  };
}
