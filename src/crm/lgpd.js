// ---------------------------------------------------------------------------
// LGPD (Missão 014):
//  1. Relatório do titular (art. 18, I e II): tudo o que a empresa guarda sobre
//     um cliente, para entregar quando ele pedir. Só administradores.
//  2. Prazo de guarda: clientes sem NENHUMA atividade há X meses têm os dados
//     pessoais anonimizados automaticamente. Vem DESLIGADO; a empresa liga.
//     Nunca anonimiza quem tem reserva em andamento, contrato aguardando aceite,
//     pagamento pendente ou solicitação de manutenção com a conversa aberta.
// ---------------------------------------------------------------------------
import { db, getSetting } from '../db.js';
import { botaoImprimir } from '../core/csp.js'; // 147: botão Imprimir sem handler inline (CSP rígida)
import { audit, companySetting, setCompanySetting } from '../core/tenancy.js';
import { ValidationError } from '../core/validate.js';
import { getCustomer, customerDetail, anonymizeBySystem, customerForChat } from './customers.js';
import { listDocuments, DOC_TYPES, DOC_STATUS } from './documents.js';
import { STATUS as RES_STATUS } from '../lion/reservations.js';
import { contractCompany, CONTRACT_STATUS } from '../contracts/store.js';
import { aiEnabled } from '../ai.js';
import { ehMarcaSal, marcaHtml, MARCA_CSS } from '../core/marca.js'; // 163: logo oficial SAL no relatório ao titular

const now = () => Math.floor(Date.now() / 1000);
const DAY = 86400;
const MONTH = 30 * DAY;
export const RETENTION_MIN_MONTHS = 6;
export const RETENTION_MAX_MONTHS = 120;
export const RETENTION_SUGGESTED_MONTHS = 60;

const isAdmin = (actor) => actor?.type === 'user' && actor.user?.role === 'admin';
const needAdmin = (actor) => { if (!isAdmin(actor)) throw Object.assign(new ValidationError('SEM_PERMISSAO', 'Apenas administradores'), { status: 403 }); };

// ---------------------------------------------------------------- relatório

/** Conversas do WhatsApp ligadas ao cliente: quantidade de mensagens e período. */
function chatSummary(chats) {
  return chats.map((ch) => {
    const m = db.prepare("SELECT COUNT(*) AS n, MIN(ts) AS first, MAX(ts) AS last, SUM(media_file IS NOT NULL) AS media FROM messages WHERE chat_id = ? AND type != 'system'").get(ch.id);
    return { id: ch.id, name: ch.name, status: ch.status, messages: m.n, media: m.media || 0, first_at: m.first, last_at: m.last };
  });
}

/** Junta tudo o que existe sobre o titular. Registra na auditoria quem gerou. */
export function subjectReport(companyId, actor, customerId) {
  needAdmin(actor);
  const c = customerDetail(companyId, customerId);
  const docs = listDocuments(companyId, c.id).docs;
  const reservations = db.prepare(`SELECT id, code, status, origin, total_cents, approved_total_cents, created_at, input_json FROM reservation_requests
    WHERE customer_id = ? AND company_id = ? ORDER BY id`).all(c.id, companyId).map((r) => {
    let i = {}; try { i = JSON.parse(r.input_json || '{}'); } catch { i = {}; }
    return { code: r.code, status: RES_STATUS[r.status] || r.status, origin: r.origin, total_cents: r.approved_total_cents ?? r.total_cents, created_at: r.created_at, start_at: i.start_at || null, end_at: i.end_at || null };
  });
  const resIds = db.prepare('SELECT id FROM reservation_requests WHERE customer_id = ? AND company_id = ?').all(c.id, companyId).map((r) => r.id);
  const ph = resIds.map(() => '?').join(',');
  const payments = resIds.length ? db.prepare(`SELECT p.provider, p.amount_cents, p.status, p.created_at, p.paid_at, r.code FROM payments p JOIN reservation_requests r ON r.id = p.request_id
    WHERE p.request_id IN (${ph}) ORDER BY p.id`).all(...resIds) : [];
  const contracts = db.prepare(`SELECT number, status, total_cents, created_at, accepted_at, accepted_ip, signed_at, cancelled_at FROM contracts
    WHERE company_id = ? AND (customer_id = ? ${resIds.length ? `OR reservation_id IN (${ph})` : ''}) ORDER BY id`).all(companyId, c.id, ...resIds);
  const lgpdLog = db.prepare(`SELECT action, actor_type, at, detail FROM audit_log WHERE company_id = ? AND entity = 'customer' AND entity_id = ? AND action LIKE 'lgpd.%' ORDER BY at`)
    .all(companyId, String(c.id));

  // solicitações de manutenção ligadas ao cliente (a tabela só existe depois da migração do módulo)
  const manutencoes = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'maintenance_requests'").get()
    ? db.prepare(`SELECT protocol, created_at, category, problem, can_drive, plate, km, location, customer_name, contact_phone, forwarded_at
      FROM maintenance_requests WHERE customer_id = ? ORDER BY id`).all(c.id)
    : [];

  // quem recebe dados (operadores), conforme o que está ligado no sistema
  const operadores = [
    { nome: 'WhatsApp (Meta Platforms)', motivo: 'Troca de mensagens com o cliente pelo WhatsApp.' },
  ];
  if (aiEnabled()) operadores.push({ nome: 'Anthropic (IA Claude)', motivo: 'Sugestão de respostas, resumo de conversas e leitura de documentos enviados, quando o atendente usa esses recursos.' });
  if (getSetting('dropbox_refresh_token')) operadores.push({ nome: 'Dropbox', motivo: 'Cópia de segurança (backup) criptografada pelo serviço.' });
  const provider = companySetting(companyId, 'payment_provider', 'desativado');
  if (provider && provider !== 'desativado' && provider !== 'demo') operadores.push({ nome: `Gateway de pagamento (${provider})`, motivo: 'Processamento do pagamento. O sistema não guarda dados de cartão.' });
  if (manutencoes.some((m) => m.forwarded_at)) operadores.push({ nome: 'Equipe de manutenção (WhatsApp indicado pela empresa)', motivo: 'Recebe a solicitação de manutenção para agendar o serviço.' });

  const months = Number(companySetting(companyId, 'lgpd_retention_months', 0)) || 0;
  const report = {
    gerado_em: now(),
    controlador: contractCompany(companyId),
    titular: {
      id: c.id, tipo: c.type === 'pj' ? 'Pessoa jurídica' : 'Pessoa física', nome: c.name, nome_fantasia: c.trade_name, documento: c.doc,
      email: c.email, telefone: c.phone, nascimento: c.birth_date, cnh: c.cnh_number, cnh_categoria: c.cnh_category, cnh_validade: c.cnh_expires,
      representante: c.legal_rep_name, representante_doc: c.legal_rep_doc,
      endereco: [c.street && `${c.street}${c.number ? `, ${c.number}` : ''}`, c.complement, c.district, [c.city, c.state].filter(Boolean).join('/'), c.cep && `CEP ${c.cep}`].filter(Boolean).join(' · '),
      observacoes: c.notes, origem: c.source, cadastrado_em: c.created_at, atualizado_em: c.updated_at, anonimizado_em: c.anonymized_at,
      marketing: c.consent_marketing ? { autorizado: true, em: c.consent_at } : { autorizado: false },
    },
    contatos: c.identities.map((i) => ({ canal: i.channel, valor: i.value, desde: i.created_at })),
    condutores: c.drivers.map((d) => ({ nome: d.name, cpf: d.cpf, cnh: d.cnh_number, categoria: d.cnh_category, validade: d.cnh_expires, ativo: !!d.active })),
    documentos: docs.map((d) => ({ tipo: DOC_TYPES[d.type] || d.type, situacao: DOC_STATUS[d.status] || d.status, enviado_em: d.created_at, validade: d.expires_at || null, arquivo_guardado: !!d.has_file, origem: d.source })),
    reservas: reservations,
    pagamentos: payments.map((p) => ({ reserva: p.code, meio: p.provider, valor_cents: p.amount_cents, situacao: PAY_STATUS[p.status] || p.status, criado_em: p.created_at, pago_em: p.paid_at })),
    contratos: contracts.map((k) => ({ numero: k.number, situacao: CONTRACT_STATUS[k.status] || k.status, valor_cents: k.total_cents, emitido_em: k.created_at, aceito_em: k.accepted_at, aceito_ip: k.accepted_ip, assinado_em: k.signed_at, cancelado_em: k.cancelled_at })),
    conversas: chatSummary(c.chats),
    solicitacoes_manutencao: manutencoes.map((m) => ({
      protocolo: m.protocol, aberta_em: m.created_at, problema: m.category, descricao: m.problem,
      pode_rodar: m.can_drive == null ? null : !!m.can_drive, placa: m.plate, km: m.km, local: m.location,
      nome: m.customer_name, telefone: m.contact_phone, encaminhada_em: m.forwarded_at || null,
    })),
    oportunidades: c.opportunities.map((o) => ({ titulo: o.title, etapa: o.stage, valor_cents: o.value_cents, atualizado_em: o.updated_at })),
    anotacoes_internas: c.history.map((n) => ({ em: n.at, tipo: n.kind, texto: n.text })),
    // 092: restrições internas e avaliações (NPS) também são dados do titular (LGPD art. 18, II)
    restricoes_internas: hasTbl('crm_restrictions') ? db.prepare('SELECT category, reason, status, proposed_at, decided_at, lifted_at, lift_reason FROM crm_restrictions WHERE company_id = ? AND customer_id = ? ORDER BY id').all(companyId, c.id)
      .map((x) => ({ categoria: x.category, motivo: x.reason, situacao: x.status, proposta_em: x.proposed_at, decidida_em: x.decided_at, encerrada_em: x.lifted_at, motivo_encerramento: x.lift_reason })) : [],
    avaliacoes_nps: hasTbl('crm_nps') ? db.prepare('SELECT score, comment, channel, answered_at FROM crm_nps WHERE company_id = ? AND customer_id = ? ORDER BY id').all(companyId, c.id)
      .map((x) => ({ nota: x.score, comentario: x.comment, canal: x.channel, em: x.answered_at })) : [],
    // 138: cobranças, faturas e multas ligadas ao titular também são dados dele (art. 18, II). Continuam guardadas pela
    // obrigação legal/fiscal (art. 16, I) — a anonimização não apaga lançamentos financeiros nem documentos fiscais.
    cobrancas: hasTbl('fin_entries') ? db.prepare("SELECT description, amount_cents, due_date, status, paid_at FROM fin_entries WHERE company_id = ? AND customer_id = ? ORDER BY id").all(companyId, c.id)
      .map((x) => ({ descricao: x.description, valor_cents: x.amount_cents, vencimento: x.due_date, situacao: x.status, pago_em: x.paid_at })) : [],
    faturas: hasTbl('invoices') ? db.prepare('SELECT number, competence, issue_date, due_date, status, total_cents, paid_at FROM invoices WHERE company_id = ? AND customer_id = ? ORDER BY id').all(companyId, c.id)
      .map((x) => ({ numero: x.number, competencia: x.competence, emitida_em: x.issue_date, vencimento: x.due_date, situacao: x.status, valor_cents: x.total_cents, paga_em: x.paid_at })) : [],
    multas: hasTbl('fleet_fines') ? db.prepare('SELECT plate, infraction_date, description, amount_cents, status, indicated_at FROM fleet_fines WHERE company_id = ? AND customer_id = ? ORDER BY id').all(companyId, c.id)
      .map((x) => ({ placa: x.plate, data: x.infraction_date, infracao: x.description, valor_cents: x.amount_cents, situacao: x.status, indicado_em: x.indicated_at })) : [],
    operadores,
    retencao_meses: months,
    registro_lgpd: lgpdLog.map((l) => ({ acao: l.action, por: l.actor_type, em: l.at })),
  };
  audit(companyId, { type: 'user', id: actor.user.id }, 'lgpd.relatorio_titular', 'customer', c.id);
  return report;
}

// página para imprimir/salvar em PDF e entregar ao titular
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const dt = (s) => (s ? new Date(s * 1000).toLocaleString('pt-BR', { timeZone: 'America/Cuiaba', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
const dd = (s) => (s ? new Date(s * 1000).toLocaleDateString('pt-BR', { timeZone: 'America/Cuiaba' }) : '—');
const ymd = (v) => (v ? String(v).split('-').reverse().join('/') : '—');
const brl = (c) => (c == null ? '—' : (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const fmtDoc = (d) => { const x = String(d || '').replace(/\D/g, ''); if (x.length === 11) return x.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4'); if (x.length === 14) return x.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5'); return d || ''; };
const table = (head, rows) => (rows.length
  ? `<table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((x) => `<td>${x}</td>`).join('')}</tr>`).join('')}</tbody></table>`
  : '<p class="none">Nenhum registro.</p>');
const hasTbl = (n) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(n);
const PAY_STATUS = { pendente: 'Aguardando pagamento', pago: 'Pago', falhou: 'Falhou', cancelado: 'Cancelado', reembolsado: 'Reembolsado' };
const fmtPhone = (p) => { const x = String(p || '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, ''); if (x.length === 11) return x.replace(/(\d{2})(\d{5})(\d{4})/, '($1) $2-$3'); if (x.length === 10) return x.replace(/(\d{2})(\d{4})(\d{4})/, '($1) $2-$3'); return p || ''; };
const ACTIONS = { 'lgpd.relatorio_titular': 'Relatório do titular gerado', 'lgpd.cliente_anonimizado': 'Dados pessoais anonimizados', 'lgpd.dados_acessados': 'Ficha aberta pela equipe' }; // 138: registro de acesso

export function subjectReportHtml(r) {
  const t = r.titular; const co = r.controlador || {};
  const row = (k, v) => (v ? `<tr><th>${esc(k)}</th><td>${v}</td></tr>` : '');
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Relatório LGPD — ${esc(t.nome)}</title>
<style>
  body { font: 14px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #1f2933; background: #eef1f4; margin: 0; }
  .page { max-width: 860px; margin: 20px auto; background: #fff; padding: 32px 40px; border-radius: 8px; box-shadow: 0 1px 4px rgba(0,0,0,.08); }
  h1 { font-size: 20px; margin: 0 0 4px; } h2 { font-size: 15px; margin: 24px 0 8px; padding-bottom: 4px; border-bottom: 2px solid #e3e6ea; }
  .muted, .none { color: #6b7785; } table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { text-align: left; padding: 5px 8px; border-bottom: 1px solid #e3e6ea; vertical-align: top; } thead th { background: #f5f7f8; }
  table.kv th { width: 34%; font-weight: 600; color: #4a5562; }
  .bar { max-width: 860px; margin: 12px auto 0; display: flex; gap: 8px; justify-content: flex-end; padding: 0 16px; }
  .bar button, .bar .btn { font: inherit; color: inherit; text-decoration: none; padding: 6px 14px; border-radius: 6px; border: 1px solid #c9ced4; background: #fff; cursor: pointer; }
  ul { margin: 4px 0; padding-left: 20px; }
  @media (max-width: 640px) { .page { padding: 20px 16px; margin: 8px; } table { font-size: 12px; } }
  /* 148: no celular as tabelas de várias colunas rolam dentro da própria caixa e o texto longo quebra; a impressão (A4) não muda */
  @media screen and (max-width: 640px) { .page { overflow-wrap: anywhere; } th, td { padding: 4px 5px; } table:not(.kv) { display: block; max-width: 100%; overflow-x: auto; -webkit-overflow-scrolling: touch; } .bar { flex-wrap: wrap; justify-content: flex-start; } }
  @media print { body { background: #fff; } .bar { display: none; } .page { box-shadow: none; margin: 0; max-width: none; padding: 0; } }
  ${MARCA_CSS}
</style></head><body>
<div class="bar"><a class="btn" href="?format=json" download>⬇️ Baixar dados (arquivo)</a>${botaoImprimir()}</div>
<div class="page">
  ${ehMarcaSal(r.company_id, co.razao, co.fantasia) ? marcaHtml({ faixa: true }) : ''}
  <h1>Relatório de dados pessoais do titular</h1>
  <div class="muted">Lei Geral de Proteção de Dados (Lei 13.709/2018), art. 18 · gerado em ${dt(r.gerado_em)}</div>

  <h2>Controlador dos dados</h2>
  <table class="kv">${row('Empresa', esc(co.razao))}${row('CNPJ', esc(fmtDoc(co.cnpj)))}${row('Endereço', esc(co.endereco))}${row('Contato', esc([co.email, co.telefone].filter(Boolean).join(' · ')))}</table>

  <h2>Dados cadastrais</h2>
  <table class="kv">
    ${row('Tipo', esc(t.tipo))}${row('Nome', esc(t.nome))}${row('Nome fantasia', esc(t.nome_fantasia))}${row(t.tipo === 'Pessoa jurídica' ? 'CNPJ' : 'CPF', esc(fmtDoc(t.documento)))}
    ${row('E-mail', esc(t.email))}${row('Telefone', esc(fmtPhone(t.telefone)))}${row('Nascimento', t.nascimento ? ymd(t.nascimento) : '')}
    ${row('CNH', esc([t.cnh, t.cnh_categoria].filter(Boolean).join(' ')))}${row('Validade da CNH', t.cnh_validade ? ymd(t.cnh_validade) : '')}
    ${row('Representante legal', esc([t.representante, fmtDoc(t.representante_doc)].filter(Boolean).join(' · ')))}${row('Endereço', esc(t.endereco))}
    ${row('Observações', esc(t.observacoes))}${row('Como chegou até nós', esc(t.origem))}
    ${row('Cadastrado em', dt(t.cadastrado_em))}${row('Última atualização', dt(t.atualizado_em))}
    ${row('Dados anonimizados em', t.anonimizado_em ? dt(t.anonimizado_em) : '')}
    ${row('Mensagens de marketing', t.marketing.autorizado ? `Autorizadas em ${dt(t.marketing.em)}` : 'Não autorizadas')}
  </table>

  <h2>Contatos</h2>
  ${table(['Canal', 'Contato', 'Desde'], r.contatos.map((c) => [esc(c.canal === 'whatsapp' ? 'WhatsApp' : c.canal), esc(c.canal === 'whatsapp' ? fmtPhone(c.valor) : c.valor), dd(c.desde)]))}

  ${r.condutores.length ? `<h2>Condutores autorizados</h2>${table(['Nome', 'CPF', 'CNH', 'Validade', 'Ativo'], r.condutores.map((d) => [esc(d.nome), esc(fmtDoc(d.cpf)), esc([d.cnh, d.categoria].filter(Boolean).join(' ')), d.validade ? ymd(d.validade) : '—', d.ativo ? 'Sim' : 'Não']))}` : ''}

  <h2>Documentos enviados</h2>
  ${table(['Documento', 'Situação', 'Enviado em', 'Validade', 'Arquivo guardado'], r.documentos.map((d) => [esc(d.tipo), esc(d.situacao), dd(d.enviado_em), d.validade ? ymd(d.validade) : '—', d.arquivo_guardado ? 'Sim (criptografado)' : 'Não (apagado)']))}

  <h2>Reservas</h2>
  ${table(['Código', 'Período', 'Valor', 'Situação', 'Pedido em'], r.reservas.map((x) => [esc(x.code), x.start_at ? `${dd(x.start_at)} a ${dd(x.end_at)}` : '—', brl(x.total_cents), esc(x.situacao || x.status), dd(x.created_at)]))}

  <h2>Pagamentos</h2>
  ${table(['Reserva', 'Meio', 'Valor', 'Situação', 'Pago em'], r.pagamentos.map((p) => [esc(p.reserva), esc(p.meio), brl(p.valor_cents), esc(p.situacao), dd(p.pago_em)]))}
  <p class="muted">O sistema não guarda número de cartão nem outros dados de pagamento.</p>

  <h2>Contratos</h2>
  ${table(['Número', 'Valor', 'Situação', 'Emitido', 'Aceite eletrônico', 'Assinado em papel'], r.contratos.map((k) => [esc(k.numero), brl(k.valor_cents), esc(k.situacao), dd(k.emitido_em), k.aceito_em ? `${dt(k.aceito_em)}${k.aceito_ip ? ` · IP ${esc(k.aceito_ip)}` : ''}` : '—', dd(k.assinado_em)]))}

  <h2>Conversas pelo WhatsApp</h2>
  ${table(['Conversa', 'Mensagens', 'Arquivos', 'Primeira', 'Última'], r.conversas.map((c) => [esc(c.name || c.id.split('@')[0]), c.messages, c.media, dd(c.first_at), dd(c.last_at)]))}
  <p class="muted">O conteúdo completo das conversas pode ser entregue mediante pedido.</p>

  ${r.solicitacoes_manutencao.length ? `<h2>Solicitações de manutenção</h2>${table(['Protocolo', 'Aberta em', 'Problema', 'Veículo', 'Local', 'Contato', 'Encaminhada em'], r.solicitacoes_manutencao.map((m) => [
    esc(m.protocolo), dt(m.aberta_em),
    esc([m.problema, m.descricao, m.pode_rodar == null ? null : `pode rodar: ${m.pode_rodar ? 'sim' : 'não'}`].filter(Boolean).join(' · ')),
    esc([m.placa, m.km != null ? `${Number(m.km).toLocaleString('pt-BR')} km` : null].filter(Boolean).join(' · ')),
    esc(m.local), esc([m.nome, fmtPhone(m.telefone)].filter(Boolean).join(' · ')),
    m.encaminhada_em ? dt(m.encaminhada_em) : 'não',
  ]))}` : ''}

  ${r.oportunidades.length ? `<h2>Negociações</h2>${table(['Assunto', 'Etapa', 'Valor', 'Atualizado'], r.oportunidades.map((o) => [esc(o.titulo), esc(o.etapa), brl(o.valor_cents), dd(o.atualizado_em)]))}` : ''}

  ${r.anotacoes_internas.length ? `<h2>Anotações da equipe</h2>${table(['Data', 'Anotação'], r.anotacoes_internas.map((n) => [dt(n.em), esc(n.texto)]))}` : ''}
  ${r.restricoes_internas?.length ? `<h2>Restrições internas</h2>${table(['Categoria', 'Motivo', 'Situação', 'Proposta', 'Decidida', 'Encerrada'], r.restricoes_internas.map((x) => [esc(x.categoria), esc(x.motivo), esc(x.situacao), dd(x.proposta_em), dd(x.decidida_em), x.encerrada_em ? `${dd(x.encerrada_em)} — ${esc(x.motivo_encerramento)}` : '—']))}` : ''}
  ${r.avaliacoes_nps?.length ? `<h2>Avaliações (NPS)</h2>${table(['Data', 'Nota', 'Comentário'], r.avaliacoes_nps.map((x) => [dt(x.em), String(x.nota), esc(x.comentario || '')]))}` : ''}
  ${r.cobrancas?.length ? `<h2>Cobranças</h2>${table(['Descrição', 'Valor', 'Vencimento', 'Situação', 'Pago em'], r.cobrancas.map((x) => [esc(x.descricao), brl(x.valor_cents), x.vencimento ? ymd(x.vencimento) : '—', esc(x.situacao), dd(x.pago_em)]))}` : ''}
  ${r.faturas?.length ? `<h2>Faturas</h2>${table(['Número', 'Competência', 'Vencimento', 'Valor', 'Situação'], r.faturas.map((x) => [esc(x.numero), esc(x.competencia || '—'), x.vencimento ? ymd(x.vencimento) : '—', brl(x.valor_cents), esc(x.situacao)]))}` : ''}
  ${r.multas?.length ? `<h2>Multas de trânsito</h2>${table(['Placa', 'Data', 'Infração', 'Valor', 'Situação'], r.multas.map((x) => [esc(x.placa), x.data ? ymd(x.data) : '—', esc(x.infracao || ''), brl(x.valor_cents), esc(x.situacao)]))}` : ''}

  <h2>Para que usamos os dados</h2>
  <ul>
    <li><b>Atender, cotar e reservar</b> (procedimentos preliminares e execução do contrato, art. 7º, V): nome, contatos, conversas, reservas.</li>
    <li><b>Agendar a manutenção do veículo</b> (execução do contrato, art. 7º, V): problema, placa, quilometragem, local e contato.</li>
    <li><b>Conferir o condutor e emitir o contrato</b> (execução do contrato, art. 7º, V): documento, CNH, endereço, documentos enviados.</li>
    <li><b>Cumprir obrigações legais e fiscais e defender direitos</b> (art. 7º, II e VI): reservas, pagamentos e contratos são guardados pelo prazo legal, mesmo depois de apagados os demais dados.</li>
    <li><b>Enviar promoções</b> (consentimento, art. 7º, I): só se o titular autorizou, e a autorização pode ser retirada a qualquer momento.</li>
  </ul>

  <h2>Com quem compartilhamos</h2>
  ${table(['Empresa', 'Para quê'], r.operadores.map((o) => [esc(o.nome), esc(o.motivo)]))}

  <h2>Por quanto tempo guardamos</h2>
  <p>${r.retencao_meses ? `Os dados pessoais são anonimizados automaticamente depois de <b>${r.retencao_meses} meses</b> sem nenhum contato, reserva ou atendimento.` : 'Os dados ficam guardados enquanto houver relacionamento ou até o titular pedir a exclusão.'}
  Contratos aceitos ou assinados e registros financeiros são mantidos pelo prazo exigido em lei.</p>

  <h2>Seus direitos</h2>
  <p>Você pode pedir a qualquer momento: confirmação e acesso aos dados, correção, anonimização ou eliminação dos dados desnecessários,
  portabilidade, informação sobre compartilhamento e revogação do consentimento. Basta falar com a empresa pelos contatos acima.</p>

  ${r.registro_lgpd.length ? `<h2>Registro de pedidos LGPD</h2>${table(['Data', 'O que foi feito', 'Por'], r.registro_lgpd.map((l) => [dt(l.em), esc(ACTIONS[l.acao] || l.acao), l.por === 'system' ? 'Rotina automática' : 'Equipe']))}` : ''}
</div></body></html>`;
}

// ------------------------------------------------------------ prazo de guarda

export function retentionSettings(companyId) {
  return {
    months: Number(companySetting(companyId, 'lgpd_retention_months', 0)) || 0,
    docs_days: Number(companySetting(companyId, 'docs_retention_days', 180)) || 180,
    last_run: Number(companySetting(companyId, 'lgpd_retention_last_run', 0)) || null,
    last_count: Number(companySetting(companyId, 'lgpd_retention_last_count', 0)) || 0,
    suggested_months: RETENTION_SUGGESTED_MONTHS, min_months: RETENTION_MIN_MONTHS, max_months: RETENTION_MAX_MONTHS,
  };
}

export function saveRetentionSettings(companyId, actor, b = {}) {
  needAdmin(actor);
  if (b.months != null) {
    const m = Math.round(Number(b.months));
    if (m !== 0 && !(m >= RETENTION_MIN_MONTHS && m <= RETENTION_MAX_MONTHS)) throw new ValidationError('VALOR_INVALIDO', `Prazo de guarda: de ${RETENTION_MIN_MONTHS} a ${RETENTION_MAX_MONTHS} meses (ou 0 para desligar)`);
    setCompanySetting(companyId, 'lgpd_retention_months', m);
  }
  if (b.docs_days != null) {
    const d = Math.round(Number(b.docs_days));
    if (!(d >= 30 && d <= 3650)) throw new ValidationError('VALOR_INVALIDO', 'Guarda de documentos recusados: de 30 a 3650 dias');
    setCompanySetting(companyId, 'docs_retention_days', d);
  }
  audit(companyId, { type: 'user', id: actor.user.id }, 'lgpd.prazo_guarda', 'company', companyId, { months: b.months, docs_days: b.docs_days });
  return retentionSettings(companyId);
}

const OPEN_RES = "('solicitada','em_analise','docs_pendentes','correcao','aprovada','aguardando_pagamento')";

/** Clientes que passaram do prazo: sem atividade desde `cutoff` e sem nada em andamento. */
export function retentionCandidates(companyId, months, nowS = now()) {
  if (!months) return [];
  const cutoff = nowS - months * MONTH;
  const rows = db.prepare('SELECT id, name, stage, created_at, updated_at FROM customers WHERE company_id = ? AND anonymized_at IS NULL AND updated_at < ? AND created_at < ?')
    .all(companyId, cutoff, cutoff);
  const q = {
    res: db.prepare('SELECT MAX(MAX(created_at, updated_at)) AS t FROM reservation_requests WHERE customer_id = ? AND company_id = ?'),
    open: db.prepare(`SELECT 1 FROM reservation_requests WHERE customer_id = ? AND company_id = ? AND status IN ${OPEN_RES} LIMIT 1`),
    pay: db.prepare("SELECT 1 FROM payments p JOIN reservation_requests r ON r.id = p.request_id WHERE r.customer_id = ? AND r.company_id = ? AND p.status = 'pendente' LIMIT 1"),
    ct: db.prepare('SELECT MAX(updated_at) AS t, SUM(status = \'emitido\') AS waiting FROM contracts WHERE company_id = ? AND (customer_id = ? OR reservation_id IN (SELECT id FROM reservation_requests WHERE customer_id = ?))'),
    note: db.prepare('SELECT MAX(at) AS t FROM customer_notes WHERE customer_id = ?'),
    opp: db.prepare('SELECT MAX(updated_at) AS t FROM opportunities WHERE customer_id = ?'),
    doc: db.prepare('SELECT MAX(created_at) AS t FROM customer_documents WHERE customer_id = ?'),
    rem: db.prepare('SELECT MAX(due_at) AS t FROM crm_reminders WHERE customer_id = ? AND done_at IS NULL'),
    wa: db.prepare("SELECT value FROM customer_identities WHERE customer_id = ? AND channel = 'whatsapp'"),
    chat: db.prepare("SELECT MAX(last_at) AS t FROM chats WHERE (phone = ? OR id = ?) AND id NOT LIKE '%@g.us'"),
  };
  // Solicitações de manutenção do robô: contam como atividade e seguram a anonimização enquanto a conversa está aberta.
  // A tabela só existe depois da migração do módulo (por isso a checagem).
  const manut = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'maintenance_requests'").get() ? {
    ultima: db.prepare('SELECT MAX(created_at) AS t FROM maintenance_requests WHERE customer_id = ?'),
    aberta: db.prepare("SELECT 1 FROM maintenance_requests m JOIN chats ch ON ch.id = m.chat_id WHERE m.customer_id = ? AND ch.status != 'fechada' LIMIT 1"),
  } : null;
  // Solicitações do portal (site): contam como atividade; solicitação em aberto segura a anonimização.
  const portal = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'portal_requests'").get()
    ? db.prepare("SELECT MAX(updated_at) AS t, SUM(status IN ('nova','em_andamento','aguardando_cliente')) AS open FROM portal_requests WHERE customer_id = ?") : null;
  const out = [];
  for (const c of rows) {
    if (q.open.get(c.id, companyId) || q.pay.get(c.id, companyId)) continue;
    if (manut?.aberta.get(c.id)) continue;
    const pr = portal ? portal.get(c.id) : null;
    if (pr?.open) continue;
    const ct = q.ct.get(companyId, c.id, c.id);
    if (ct.waiting) continue;
    let last = Math.max(c.created_at, c.updated_at, q.res.get(c.id, companyId).t || 0, ct.t || 0, q.note.get(c.id).t || 0, q.opp.get(c.id).t || 0, q.doc.get(c.id).t || 0, q.rem.get(c.id).t || 0, manut?.ultima.get(c.id).t || 0, pr?.t || 0);
    for (const w of q.wa.all(c.id)) last = Math.max(last, q.chat.get(w.value, `${w.value}@s.whatsapp.net`).t || 0);
    if (last < cutoff) out.push({ id: c.id, name: c.name, stage: c.stage, last_activity: last });
  }
  return out;
}

/** Simulação (não altera nada): quantos e quais clientes seriam anonimizados com esse prazo. */
export function retentionPreview(companyId, actor, months) {
  needAdmin(actor);
  const m = Math.round(Number(months) || 0);
  if (!(m >= RETENTION_MIN_MONTHS && m <= RETENTION_MAX_MONTHS)) throw new ValidationError('VALOR_INVALIDO', `Escolha de ${RETENTION_MIN_MONTHS} a ${RETENTION_MAX_MONTHS} meses`);
  const list = retentionCandidates(companyId, m);
  return { months: m, total: list.length, sample: list.slice(0, 30) };
}

/** Rotina: aplica o prazo de guarda em todas as empresas que ligaram. Devolve quantos foram anonimizados. */
export function runRetention(nowS = now()) {
  let total = 0;
  for (const co of db.prepare("SELECT company_id, value FROM company_settings WHERE key = 'lgpd_retention_months' AND CAST(value AS INTEGER) > 0").all()) {
    const months = Math.max(RETENTION_MIN_MONTHS, Math.min(RETENTION_MAX_MONTHS, Number(co.value)));
    const list = retentionCandidates(co.company_id, months, nowS);
    for (const c of list) {
      try { anonymizeBySystem(co.company_id, c.id, `Prazo de guarda: ${months} meses sem atividade`); total++; } catch (err) { console.error('LGPD prazo de guarda:', c.id, err.message); }
    }
    setCompanySetting(co.company_id, 'lgpd_retention_last_run', nowS);
    setCompanySetting(co.company_id, 'lgpd_retention_last_count', list.length);
  }
  return total;
}

/**
 * Liga as solicitações de manutenção antigas (feitas antes de guardarem a ficha do cliente) ao cadastro da conversa.
 * Usa a mesma regra das novas: acha o cliente pelo telefone ou cria a ficha a partir da conversa. A ficha criada aqui
 * recebe a data do pedido, para que o prazo de guarda conte a partir do pedido e não de hoje. Só mexe no que ainda não
 * tem ficha, então rodar de novo não altera nada. O robô trabalha na empresa 1 (ver bot.js). Devolve quantas foram ligadas.
 */
export function ligarSolicitacoesManutencao(companyId = 1) {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'maintenance_requests'").get()) return 0;
  const pendentes = db.prepare(`SELECT id, chat_id, created_at FROM maintenance_requests
    WHERE customer_id IS NULL AND chat_id != 'anonimizado' AND chat_id NOT LIKE '%@g.us' ORDER BY id`).all();
  const contarFichas = () => db.prepare('SELECT COUNT(*) AS n FROM customers WHERE company_id = ?').get(companyId).n;
  const fichaDaConversa = new Map(); // a mesma conversa usa a mesma ficha (não uma ficha por pedido)
  let ligadas = 0;
  for (const r of pendentes) {
    try {
      let clienteId = fichaDaConversa.get(r.chat_id);
      if (!clienteId) {
        const chat = db.prepare('SELECT * FROM chats WHERE id = ?').get(r.chat_id);
        if (!chat) continue;
        const antes = contarFichas();
        clienteId = customerForChat(companyId, { type: 'system' }, chat).id;
        if (contarFichas() > antes) db.prepare('UPDATE customers SET created_at = ?, updated_at = ? WHERE id = ?').run(r.created_at, r.created_at, clienteId);
        fichaDaConversa.set(r.chat_id, clienteId);
      }
      db.prepare('UPDATE maintenance_requests SET customer_id = ? WHERE id = ?').run(clienteId, r.id);
      ligadas++;
    } catch (err) {
      console.error('LGPD: solicitação de manutenção não ligada ao cliente:', r.id, err.message);
    }
  }
  return ligadas;
}

/** Últimas ações de LGPD (para o administrador acompanhar). Sem dados pessoais. */
export function lgpdLog(companyId, actor, limit = 50) {
  needAdmin(actor);
  return db.prepare(`SELECT a.action, a.actor_type, a.actor_id, u.name AS user_name, a.entity_id, a.detail, a.at FROM audit_log a
    LEFT JOIN users u ON a.actor_type = 'user' AND u.id = CAST(a.actor_id AS INTEGER)
    WHERE a.company_id = ? AND a.action LIKE 'lgpd.%' ORDER BY a.at DESC, a.id DESC LIMIT ?`).all(companyId, limit)
    .map((l) => { let d = null; try { d = JSON.parse(l.detail || 'null'); } catch { d = null; } return { ...l, detail: d }; });
}

export { getCustomer };
