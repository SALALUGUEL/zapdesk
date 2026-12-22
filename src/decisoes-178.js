// ---------------------------------------------------------------------------
// FRENTE 178 — decisões delegadas de 22/12/2026 ("Decida isso por mim") aplicadas como PADRÕES CONFIGURÁVEIS
// (docs/DECISOES-2026-12-21.md, seções 7 e 8). Migração 178_decisoes_padrao. Mesmo modelo da frente 172:
//  - cada padrão só é gravado onde a empresa AINDA NÃO escolheu (nada que alguém salvou é sobrescrito);
//  - a migração só grava num banco que JÁ ESTAVA EM USO; em banco novo (instalação nova, testes) o administrador
//    aplica com POST /api/decisoes-178/aplicar (mesma função, mesmas regras);
//  - empresa de licenciado não recebe os padrões da SAL;
//  - nenhum padrão concede desconto, fatura ou envia nada: continuam atos de pessoas; o Lion não faz nada daqui.
//
// O QUE É APLICADO
//  P-167a  Atraso após o término do contrato master: HORA EXTRA. Já era o padrão do código (CFG_DEFAULT.late_hours_rule
//          em src/fleet-master/store.js); a decisão só confirma. Nada é gravado; a opção "diária" segue em Configuração.
//  P-167b  Franquia de km no período cobrado pró-rata (mês quebrado/devolução antecipada): PROPORCIONAL aos dias
//          cobrados (fleet_master_config.km_franchise_partial). Vale para os cálculos feitos a partir daí; ciclo já
//          fechado/faturado não é recalculado (src/fleet-master/calc.js, franchiseForPeriod).
//  P-171c  Tolerância de inadimplência: 3 DIAS. Já era o padrão (TOLERANCIA_PADRAO em src/core/inadimplencia.js); a
//          decisão só confirma. Nada é gravado.
//  P-171b  Alçadas do desconto comercial, por PERFIL (os perfis-modelo de Segurança; não existem papéis "gerente" e
//          "diretoria" no sistema — papel é só administrador × funcionário):
//            até a base (10%)            quem atende (qualquer pessoa com a permissão da operação)
//            acima de 10% até 15%        perfis "Gerente comercial" e "Gerente financeiro"   (rac_discount_limits)
//            acima de 15% até 20%        perfil "Diretoria"                                  (rac_discount_limits)
//            acima de 20%                só o administrador     (desconto_alcada_superior = 'admin')
//          Só grava se a empresa não tem regra do tipo desconto_comercial em Governança › Alçadas, nem limite por
//          perfil cadastrado, nem a chave da alçada superior. O Lion nunca concede desconto (src/desconto-alcada.js).
//  P-172a  E-mail do setor de compras: compras@aluguenasal.com.br, informado pelo dono em 22/12/2026 — só na empresa
//          SAL (empresa 1) e só com o ajuste vazio. Nas demais, com o ajuste vazio, o envio ao fornecedor usa o e-mail
//          de envio do sistema (SMTP) como resposta/cópia (src/decisoes-172.js, enviarPedidoFornecedor).
//
// ROTAS (/api/decisoes-178, só administrador): GET / (situação de cada decisão) e POST /aplicar.
// ---------------------------------------------------------------------------
import express from 'express';
import { db } from './db.js';
import { migration } from './core/migrate.js';
import { audit, companyOf, companySetting, setCompanySetting } from './core/tenancy.js';
import { PermissionError } from './core/permissions.js';
import { empresaDeLicenciado } from './core/setores-empresa.js';
import { mailConfigured, mailSettings } from './core/mailer.js';
import { getConfig as fleetConfig, kmFranchisePartialSet, setKmFranchisePartialDefault, CFG_DEFAULT } from './fleet-master/store.js';
import { toleranciaDias, TOLERANCIA_PADRAO, TOLERANCIA_KEY } from './core/inadimplencia.js';
import { DESCONTO_TIPO, SUPERIOR_KEY, baseDescontoBp, superiorSoAdmin } from './desconto-alcada.js';
import './rent/rac-locavia.js'; // tabela rac_discount_limits (limite de desconto por perfil)
import './decisoes-172.js'; // ajustes de compras (compras_email_setor)

const BOOT = Math.floor(Date.now() / 1000) - 5; // migrações aplicadas a partir daqui = banco novo nesta execução
const now = () => Math.floor(Date.now() / 1000);
const tableOk = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);

/** Empresa SAL (matriz): a única que recebe o e-mail de compras informado pelo dono. */
export const EMPRESA_SAL = 1;
export const EMAIL_COMPRAS_SAL = 'compras@aluguenasal.com.br'; // informado pelo dono em 22/12/2026 (P-172a)
/** Faixas do desconto comercial por perfil-modelo (nomes de src/seguranca.js, gravados em users.perm_profile). */
export const FAIXAS_DESCONTO = [
  { perfil: 'Gerente comercial', max_pct: 15, faixa: 'gerente' },
  { perfil: 'Gerente financeiro', max_pct: 15, faixa: 'gerente' },
  { perfil: 'Diretoria', max_pct: 20, faixa: 'diretoria' },
];

export const DECISOES_178 = [
  { p: 'P-167a', assunto: 'Atraso depois do fim do contrato master', decisao: 'Hora extra (padrão confirmado; "diária" continua disponível em Fleet master › Configuração)' },
  { p: 'P-167b', assunto: 'Franquia de km em mês quebrado', decisao: 'Proporcional aos dias cobrados (arredonda para o km inteiro mais próximo)' },
  { p: 'P-171c', assunto: 'Tolerância para marcar inadimplente', decisao: '3 dias (padrão confirmado)' },
  { p: 'P-171b', assunto: 'Alçadas de desconto comercial', decisao: 'Até 10% quem atende; até 15% Gerente comercial/Gerente financeiro; até 20% Diretoria; acima de 20% só o administrador' },
  { p: 'P-172a', assunto: 'E-mail do setor de compras', decisao: `SAL: ${EMAIL_COMPRAS_SAL} (informado pelo dono); demais empresas sem e-mail próprio usam o e-mail de envio do sistema` },
];

const regrasDesconto = (cid) => (tableOk('alc_rules') ? db.prepare('SELECT COUNT(*) FROM alc_rules WHERE company_id = ? AND tipo = ?').pluck().get(cid, DESCONTO_TIPO) : 0);
const limitesPerfil = (cid) => (tableOk('rac_discount_limits') ? db.prepare('SELECT profile_name, max_pct FROM rac_discount_limits WHERE company_id = ? ORDER BY profile_name').all(cid) : []);

/**
 * Grava os padrões das decisões de 22/12/2026 na empresa, SÓ onde ainda não há escolha.
 * Devolve [{ p, chave, resultado: 'gravado' | 'ja_configurado' | 'confirmado' | 'nao_se_aplica', valor? }].
 */
export function aplicarPadroes178(cid) {
  cid = Number(cid);
  if (empresaDeLicenciado(cid)) return [{ p: '—', chave: '—', resultado: 'nao_se_aplica', valor: 'empresa de licenciado: decide os próprios padrões' }];
  const R = [];
  db.transaction(() => {
    // P-167a e P-171c: o padrão do código já é o decidido — só confirma (nada gravado)
    R.push({ p: 'P-167a', chave: 'fleet_master_config.late_hours_rule', resultado: 'confirmado', valor: fleetConfig(cid).late_hours_rule });
    R.push({ p: 'P-171c', chave: TOLERANCIA_KEY, resultado: 'confirmado', valor: toleranciaDias(cid) });
    // P-167b
    if (kmFranchisePartialSet(cid)) R.push({ p: 'P-167b', chave: 'fleet_master_config.km_franchise_partial', resultado: 'ja_configurado', valor: fleetConfig(cid).km_franchise_partial });
    else { setKmFranchisePartialDefault(cid, 'proporcional'); R.push({ p: 'P-167b', chave: 'fleet_master_config.km_franchise_partial', resultado: 'gravado', valor: 'proporcional' }); }
    // P-171b
    if (regrasDesconto(cid) > 0 || limitesPerfil(cid).length > 0 || companySetting(cid, SUPERIOR_KEY, null) != null || !tableOk('rac_discount_limits')) {
      R.push({ p: 'P-171b', chave: 'rac_discount_limits + desconto_alcada_superior', resultado: 'ja_configurado' });
    } else {
      const base = baseDescontoBp(cid) / 100;
      const ins = db.prepare('INSERT INTO rac_discount_limits (company_id, profile_name, max_pct, updated_by, updated_at) VALUES (?, ?, ?, NULL, ?)');
      const gravadas = FAIXAS_DESCONTO.filter((f) => f.max_pct > base); // nunca baixa o limite de quem já tem uma base maior
      for (const f of gravadas) ins.run(cid, f.perfil, f.max_pct, now());
      setCompanySetting(cid, SUPERIOR_KEY, 'admin');
      R.push({ p: 'P-171b', chave: 'rac_discount_limits + desconto_alcada_superior', resultado: 'gravado', valor: `${gravadas.map((f) => `${f.perfil} ${f.max_pct}%`).join('; ')}; acima disso só o administrador` });
    }
    // P-172a: só a empresa SAL recebe o endereço informado pelo dono
    if (cid === EMPRESA_SAL) {
      const cur = String(companySetting(cid, 'compras_email_setor', '') || '').trim();
      if (cur) R.push({ p: 'P-172a', chave: 'compras_email_setor', resultado: 'ja_configurado', valor: cur });
      else { setCompanySetting(cid, 'compras_email_setor', EMAIL_COMPRAS_SAL); R.push({ p: 'P-172a', chave: 'compras_email_setor', resultado: 'gravado', valor: EMAIL_COMPRAS_SAL }); }
    } else R.push({ p: 'P-172a', chave: 'compras_email_setor', resultado: 'nao_se_aplica', valor: 'sem e-mail próprio, usa o e-mail de envio do sistema' });
  })();
  return R;
}

migration('178_decisoes_padrao', (d) => {
  const min = d.prepare('SELECT MIN(applied_at) FROM schema_migrations').pluck().get();
  const bancoEmUso = (min != null && min < BOOT) || process.env.SAL_PADROES_178 === '1';
  if (!bancoEmUso) return; // banco novo: o administrador aplica pela rota
  for (const c of d.prepare('SELECT id FROM companies ORDER BY id').all()) aplicarPadroes178(c.id);
});

/** Situação de cada decisão na empresa (conferência depois da publicação). */
export function situacao178(cid) {
  cid = Number(cid);
  const cfg = fleetConfig(cid);
  const setor = String(companySetting(cid, 'compras_email_setor', '') || '').trim() || null;
  const from = mailConfigured() ? String(mailSettings().from || '').trim() || null : null;
  const limites = limitesPerfil(cid);
  return {
    decisoes: DECISOES_178,
    licenciado: empresaDeLicenciado(cid),
    valores: {
      'P-167a': { late_hours_rule: cfg.late_hours_rule, padrao: CFG_DEFAULT.late_hours_rule, conforme: cfg.late_hours_rule === 'hora_extra' },
      'P-167b': { km_franchise_partial: cfg.km_franchise_partial, gravado: kmFranchisePartialSet(cid), conforme: cfg.km_franchise_partial === 'proporcional' },
      'P-171c': { tolerancia_dias: toleranciaDias(cid), padrao: TOLERANCIA_PADRAO, conforme: toleranciaDias(cid) === 3 },
      'P-171b': {
        base_pct: baseDescontoBp(cid) / 100, limites_por_perfil: limites, acima_so_administrador: superiorSoAdmin(cid), regras_em_alcadas: regrasDesconto(cid),
        conforme: superiorSoAdmin(cid) && FAIXAS_DESCONTO.every((f) => limites.some((l) => l.profile_name === f.perfil && Number(l.max_pct) === f.max_pct)),
      },
      'P-172a': { compras_email_setor: setor, email_de_envio_do_sistema: from, resposta_do_pedido: setor || from, conforme: !!(setor || from) },
    },
  };
}

export function decisoes178Router({ auth }) {
  const r = express.Router();
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req)); } catch (err) { res.status(err.status || 400).json({ error: err.message || 'Erro', code: err.code }); }
  };
  const adminOnly = (req) => { if (!(req.user.role === 'admin' || req.user.is_superadmin)) throw new PermissionError('Apenas administradores'); };
  r.get('/', auth, wrap((req) => { adminOnly(req); return situacao178(cid(req)); }));
  r.post('/aplicar', auth, wrap((req) => {
    adminOnly(req);
    const out = aplicarPadroes178(cid(req));
    audit(cid(req), { type: 'user', id: req.user.id }, 'decisoes178.aplicadas', 'company', cid(req), { gravados: out.filter((x) => x.resultado === 'gravado').map((x) => x.chave) });
    return { resultado: out, ...situacao178(cid(req)) };
  }));
  return r;
}
