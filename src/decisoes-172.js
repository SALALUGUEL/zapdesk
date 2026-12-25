// ---------------------------------------------------------------------------
// FRENTE 172 — decisões delegadas de 21/12/2026 aplicadas como CONFIGURAÇÃO PADRÃO (docs/DECISOES-2026-12-21.md,
// seções 2 e 3). Migração 172_decisoes_padrao.
//
// REGRAS
//  - Cada padrão só é gravado se a empresa AINDA NÃO configurou aquela opção: nada que uma pessoa já salvou é
//    sobrescrito (company_settings existente, linha de configuração existente = "já configurado").
//  - A migração só grava os padrões num banco que JÁ ESTAVA EM USO (produção). Num banco novo (instalação nova, testes),
//    em que todas as migrações rodam de uma vez, nada é gravado: o administrador aplica com
//    POST /api/decisoes-172/aplicar (mesma função, mesmas regras). Assim os testes antigos continuam valendo.
//  - Empresa de licenciado não recebe os padrões da SAL (ela decide os dela).
//  - Nenhum padrão aprova operação financeira, contratual, fiscal, contábil ou jurídica: aplicar reajuste, aprovar
//    acordo, lançar benefício, emitir/enviar pedido continuam sendo atos de pessoas; o Lion não faz nada daqui.
//  - Itens que dependem de dado importado do LOCAVIA (P-31, P-41, P-46 temporada, P-71) ficam com a chave pronta
//    (desligada) e uma TAREFA "ligar após a migração" registrada em ✅ Tarefas (link_type 'decisao_172').
//
// O QUE MUDA NO ESQUEMA (aditivo): departments.company_id (P-67), gov_contracts.daily_cents (P-61),
// fin_late_rules.pendente_juridico/vigente_desde (P-25), invoices.em_acordo_id (P-53) e dois gatilhos que copiam a
// placa da saída para o lançamento da reserva paga online (P-54, só com a opção ligada).
//
// ROTAS (/api/decisoes-172): GET / (situação de cada decisão, administrador), POST /aplicar (administrador),
// GET|POST /setores (setores próprios da empresa, P-67), POST /compras/:id/enviar-fornecedor (P-68).
// ---------------------------------------------------------------------------
import express from 'express';
import { db } from './db.js';
import { migration, hasColumn } from './core/migrate.js';
import { audit, companyOf, companySetting, setCompanySetting } from './core/tenancy.js';
import { PermissionError, can, nomeDaPermissao } from './core/permissions.js';
import { empresaDeLicenciado, setoresDaEmpresa } from './core/setores-empresa.js';
import { sendMail, mailConfigured, mailSettings } from './core/mailer.js';
import { isEmail } from './core/validate.js';
import { p55Ligado, MSG_SO_GESTOR } from './core/escopo-p55.js';
import { scopeOf } from './core/escopo.js';
import { SCORE_SUGGESTED } from './crm/relacionamento.js';
import { SUGERIDA } from './cobranca.js';
import { purchaseDetail } from './compras.js';
// módulos cujas tabelas a 172 usa (garantem que as migrações deles estão registradas antes desta)
import './fin-reajuste.js';
import './marketing-beneficios.js';
import './governanca-avisos.js';
import './atendimento-avancado.js';
import './horas-uteis.js';
import './rent/locacoes.js';
import './estoque-avancado.js';
import './licitacoes/reserva.js';
import './fin-reserva-online.js';
import './frota/checkout.js';
import './tarefas.js';

const BOOT = Math.floor(Date.now() / 1000) - 5; // migrações aplicadas a partir daqui = banco novo nesta execução
const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const tableOk = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);

/** Expediente padrão (P-44): seg–sex 08h–18h, sáb 08h–12h; feriados nacionais fixos e os municipais de Cuiabá (com lei). */
export const EXPEDIENTE_PADRAO = {
  dias: { 0: [], 1: [['08:00', '18:00']], 2: [['08:00', '18:00']], 3: [['08:00', '18:00']], 4: [['08:00', '18:00']], 5: [['08:00', '18:00']], 6: [['08:00', '12:00']] },
  feriados_nacionais: true, feriados_cuiaba: true,
};
export const MOTIVOS_PADRAO = ['Resolvido', 'Sem resposta do cliente', 'Duplicado', 'Encaminhado', 'Venda realizada', 'Sem interesse'];
export const REGUA_D30 = { offset_days: 30, channel: 'whatsapp', label: 'Vencida há 30 dias', message: 'Olá, {nome}. *{descricao}* (vencimento {data}) continua em aberto há {dias} dias. Valor atualizado: {valor_atualizado}.\nPrecisamos regularizar: responda esta mensagem para combinarmos o pagamento ou um acordo.' };
export const INDICACAO_CONDICOES = 'Quem indica ganha 10% de desconto na próxima locação, depois de o indicado concluir a primeira locação paga; o desconto é limitado ao valor de uma diária da categoria (decisão do dono de 21/12/2026). O benefício passa pela aprovação das alçadas.';
export const FONTE_ENCARGOS = 'Padrão decidido pelo dono em 21/12/2026: multa de 2% e juros de 1% ao mês — aguarda o jurídico conferir a cláusula do contrato';

/** Situação e chave de cada decisão aplicada (para a tela/rota de conferência e para os testes). */
export const DECISOES = [
  { p: 'P-24', chave: 'rent_rules.late_tolerance_min', o_que: 'Tolerância de atraso na devolução: 60 min (padrão da empresa; o resto "a informar" até importar as taxas do LOCAVIA)' },
  { p: 'P-25', chave: 'fin_late_rules + fin_dunning_config', o_que: 'Multa 2% e juros 1% a.m. gravados AGUARDANDO o jurídico (nada é calculado até alguém confirmar); régua ligada com D-3, D0, D+3, D+10 e D+30' },
  { p: 'P-26', chave: 'perfis de permissão (Segurança)', o_que: 'Modelos Gerente financeiro, Gerente comercial, Balcão e Diretoria; frota.vender só administrador; ninguém recebe nada sozinho' },
  { p: 'P-27', chave: 'crm_settings.score_json', o_que: 'Classificação sugerida validada como está; fidelidade continua desligada (tarefa para 3 meses de dados)' },
  { p: 'P-35', chave: 'compras_justificativa_cotacao', o_que: 'Cotação mais cara sem justificativa não vai para aprovação (alçada do inventário: frente 171)' },
  { p: 'P-37', chave: 'mkt_referral_program + mkt_nps_ligar_com_oficial', o_que: 'Indicação 10% com teto de uma diária; NPS liga sozinho quando o WhatsApp oficial estiver ativo' },
  { p: 'P-38', chave: 'atd_queue_rules + atd.sla_fora_expediente_min + atd_close_reasons', o_que: 'SLA de 1ª resposta 15 min no expediente e 2 h fora; rodízio por fila; 6 motivos de encerramento' },
  { p: 'P-44', chave: 'horas_uteis_expediente', o_que: 'Seg–sex 08–18, sáb 08–12; feriados nacionais fixos e de Cuiabá (Leis Municipais 1.077/1968 e 5.576/2012); horas úteis no SLA do atendimento e das aprovações' },
  { p: 'P-45', chave: 'mkt_beneficio_pct_teto + governanca.avisos', o_que: 'Benefício em % com teto de uma diária da categoria; avisos ativos da Governança ligados (push)' },
  { p: 'P-46', chave: 'estoque_custo_por_local + stock_abc_settings', o_que: 'Custo médio por local ligado; contagem da curva ABC mensal (30 dias); temporada fica para depois da migração' },
  { p: 'P-48', chave: 'fin_reajuste_indice + fin_reajuste_indice_padrao', o_que: 'Reajuste anual pelo IPCA na data-base: o sistema lista e calcula; uma pessoa aplica' },
  { p: 'P-49', chave: '(comportamento) src/core/canal-empresa.js', o_que: 'Avisos de outras empresas não saem pelo WhatsApp da SAL nem ficam nas conversas da matriz' },
  { p: 'P-53', chave: 'cobranca_acordo_fatura = em_acordo', o_que: 'Fatura "em acordo": não é cancelada; volta a vencer se o acordo for quebrado' },
  { p: 'P-54', chave: 'fin_reserva_online_placa', o_que: 'Placa da saída copiada para o lançamento da reserva paga online (rentabilidade do carro)' },
  { p: 'P-55', chave: 'escopo_unidade_p55', o_que: 'Contabilidade, orçamento, jurídico e cupons/NPS filtrados por unidade para o restrito; sem unidade só gestor' },
  { p: 'P-59', chave: 'perfil Diretoria', o_que: 'compliance.ver: administrador e o modelo Diretoria' },
  { p: 'P-60', chave: 'perfil "CRM: somente ver"', o_que: 'Perfil que tira o "CRM: editar" padrão' },
  { p: 'P-61', chave: 'licitacoes_reserva_valor = contratado', o_que: 'Reserva de contrato público cotada pela diária contratada (gov_contracts.daily_cents)' },
  { p: 'P-67', chave: 'departments.company_id', o_que: 'Setores por empresa: o licenciado tem os próprios; os do grupo seguem no robô da matriz' },
  { p: 'P-68', chave: 'compras_remetente_nome + compras_email_setor', o_que: 'Pedido de compra enviado ao fornecedor como "Compras — SAL", com resposta/cópia no e-mail do setor (o e-mail do setor é cadastrado pelo dono)' },
];

/** Tarefas "ligar após a migração do LOCAVIA" e afins (só na empresa principal). `ref` é interna (não aparece em tela); título e descrição são lidos pela pessoa: sem código interno. */
export const TAREFAS = [
  { ref: 'P-41-tarifa', title: 'Ligar a tarifa semanal/mensal na cotação (após importar as tarifas do LOCAVIA)', desc: 'Decisão de 21/12/2026: depois de importar as Tarifas RAC do LOCAVIA (manual "Tarifas RAC"), ligar Comercial › Locações › Opções › "tarifa semanal/mensal". Até lá a cotação segue pela diária.' },
  { ref: 'P-46-temporada', title: 'Ligar as temporadas na cotação (junto com a tarifa por período)', desc: 'Decisão de 21/12/2026: ligar as temporadas na cotação junto com a tarifa semanal/mensal, depois da importação das tarifas do LOCAVIA. Peça ao administrador do sistema para ligar a opção.' },
  { ref: 'P-71-frota', title: 'Ligar a disponibilidade pela frota real (após importar a frota do LOCAVIA)', desc: 'Decisão de 21/12/2026: quando a frota estiver completa (importada do LOCAVIA), ligar Comercial › Locações › Opções › "Mapa de disponibilidade pela Frota". Hoje a Tabela de preços diz 100 carros por modelo.' },
  { ref: 'P-27-fidelidade', title: 'Definir os níveis da fidelidade (3 meses de dados na SAL)', desc: 'Decisão de 21/12/2026: a fidelidade continua desligada até haver 3 meses de dados na plataforma. Revisar os níveis em Clientes › Relacionamento.', due: '2027-03-22' },
  { ref: 'P-68-email', title: 'Cadastrar o e-mail do setor de compras', desc: 'Decisão de 21/12/2026: o pedido de compra vai ao fornecedor pelo e-mail do setor de compras (remetente "Compras — SAL"). Cadastre o endereço em Compras › Requisições › ⚙️ Opções de compras › "E-mail do setor de compras" (administrador ou quem aprova compras).' },
  { ref: 'P-44-mt', title: 'Conferir feriado estadual de Mato Grosso com fonte oficial', desc: 'Decisão de 21/12/2026: os feriados de Cuiabá foram cadastrados com as leis municipais. Feriado ESTADUAL conferido em 22/12/2026: o único é o 20 de novembro (Lei Estadual nº 7.879/2002), que desde 2024 também é feriado nacional (Lei nº 14.759/2023) e já está no calendário. Não há mais nada a cadastrar: pode concluir esta tarefa.' },
];
/** 199 (P-195c): textos como foram gravados pela 172 (tinham código interno de pendência e nome técnico de opção). Só para a migração 199 achar a tarefa que ninguém editou. */
export const TAREFAS_TEXTO_ANTIGO = {
  'P-41-tarifa': 'Decisões P-31 e P-41 de 21/12/2026: depois de importar as Tarifas RAC do LOCAVIA (manual "Tarifas RAC"), ligar Comercial › Locações › Opções › "tarifa semanal/mensal" (chave rent_tarifa_periodo). Até lá a cotação segue pela diária.',
  'P-46-temporada': 'Decisão P-46: ligar a opção rent_temporada_cotacao junto com a P-41, depois da importação das tarifas do LOCAVIA.',
  'P-71-frota': 'Decisões P-41 e P-71: quando a frota estiver completa (importada do LOCAVIA), ligar Comercial › Locações › Opções › "Mapa de disponibilidade pela Frota" (chave rent_capacidade_frota). Hoje a Tabela de preços diz 100 carros por modelo.',
  'P-27-fidelidade': 'Decisão P-27: a fidelidade continua desligada até haver 3 meses de dados na plataforma. Revisar os níveis em Clientes › Relacionamento.',
  'P-68-email': 'Decisão P-68: o pedido de compra vai ao fornecedor pelo e-mail do setor de compras (remetente "Compras — SAL"). Cadastre o endereço na configuração compras_email_setor (POST /api/decisoes-172/compras-email).',
  'P-44-mt': 'Decisão P-44: os feriados de Cuiabá foram cadastrados com as leis municipais. Nenhum feriado ESTADUAL foi cadastrado porque não houve ato oficial do Estado conferido; se houver, cadastre em Empresas › Horas úteis com a fonte.',
};

/** 200 (P-199d e P-196e): textos como a 199 deixou nestas duas tarefas (mandava "informar ao administrador do sistema"; dizia que o feriado estadual não tinha sido conferido). Só para a migração 200 achar a tarefa que ninguém editou. */
export const TAREFAS_TEXTO_199 = {
  'P-68-email': 'Decisão de 21/12/2026: o pedido de compra vai ao fornecedor pelo e-mail do setor de compras (remetente "Compras — SAL"). Informe o endereço ao administrador do sistema, que faz o cadastro.',
  'P-44-mt': 'Decisão de 21/12/2026: os feriados de Cuiabá foram cadastrados com as leis municipais. Nenhum feriado ESTADUAL foi cadastrado porque não houve ato oficial do Estado conferido; se houver, cadastre em Empresas › Horas úteis com a fonte.',
};

// ===================================================================== migração
migration('172_decisoes_padrao', (d) => {
  if (!hasColumn('departments', 'company_id')) d.exec('ALTER TABLE departments ADD COLUMN company_id INTEGER'); // P-67 (NULL = setor do grupo)
  if (tableOk('gov_contracts') && !hasColumn('gov_contracts', 'daily_cents')) d.exec('ALTER TABLE gov_contracts ADD COLUMN daily_cents INTEGER'); // P-61
  if (tableOk('fin_late_rules')) {
    if (!hasColumn('fin_late_rules', 'pendente_juridico')) d.exec('ALTER TABLE fin_late_rules ADD COLUMN pendente_juridico INTEGER NOT NULL DEFAULT 0'); // P-25
    if (!hasColumn('fin_late_rules', 'vigente_desde')) d.exec('ALTER TABLE fin_late_rules ADD COLUMN vigente_desde INTEGER');
  }
  if (tableOk('invoices') && !hasColumn('invoices', 'em_acordo_id')) d.exec('ALTER TABLE invoices ADD COLUMN em_acordo_id INTEGER'); // P-53
  criarGatilhosPlaca(d);
  const min = d.prepare('SELECT MIN(applied_at) FROM schema_migrations').pluck().get();
  const bancoEmUso = (min != null && min < BOOT) || process.env.SAL_PADROES_172 === '1';
  if (!bancoEmUso) return; // banco novo: o administrador aplica pela rota (docs/DECISOES-2026-12-21.md)
  for (const c of d.prepare('SELECT id FROM companies ORDER BY id').all()) aplicarPadroes(c.id);
});

// 199 (P-195c): as tarefas que a 172 gravou em ✅ Tarefas traziam código interno de pendência e nome técnico de opção na
// descrição. Troca o texto SÓ na tarefa cuja descrição ainda é exatamente a gravada pela 172 (o que alguém editou fica
// como está); o texto anterior fica guardado na auditoria. Não apaga nem cria nada.
migration('199_tarefas_decisao_texto', (d) => {
  if (!tableOk('tasks')) return;
  for (const t of TAREFAS) {
    const antigo = TAREFAS_TEXTO_ANTIGO[t.ref];
    if (!antigo || antigo === t.desc) continue;
    for (const row of d.prepare("SELECT id, company_id FROM tasks WHERE link_type = 'decisao_172' AND link_ref = ? AND description = ?").all(t.ref, antigo)) {
      d.prepare('UPDATE tasks SET description = ? WHERE id = ?').run(t.desc, row.id);
      audit(row.company_id, { type: 'system' }, 'tarefas.texto_ajustado', 'task', row.id, { motivo: 'texto de tela sem código interno (199)', descricao_anterior: antigo });
    }
  }
});

// 200 (P-199d e P-196e): o e-mail do setor de compras ganhou tela (Compras › Requisições › ⚙️ Opções de compras) e o feriado
// estadual de MT foi conferido na lei. Troca o texto das duas tarefas SÓ onde ele ainda é exatamente o da 172 ou o da 199
// (o que alguém editou fica como está); o texto anterior fica na auditoria. Não apaga, não cria nem conclui tarefa.
migration('200_tarefas_decisao_texto', (d) => {
  if (!tableOk('tasks')) return;
  for (const t of TAREFAS) {
    for (const antigo of [TAREFAS_TEXTO_199[t.ref], TAREFAS_TEXTO_199[t.ref] && TAREFAS_TEXTO_ANTIGO[t.ref]]) {
      if (!antigo || antigo === t.desc) continue;
      for (const row of d.prepare("SELECT id, company_id FROM tasks WHERE link_type = 'decisao_172' AND link_ref = ? AND description = ?").all(t.ref, antigo)) {
        d.prepare('UPDATE tasks SET description = ? WHERE id = ?').run(t.desc, row.id);
        audit(row.company_id, { type: 'system' }, 'tarefas.texto_ajustado', 'task', row.id, { motivo: 'e-mail de compras com tela; feriado estadual conferido (200)', descricao_anterior: antigo });
      }
    }
  }
});

/** P-54: gatilhos que copiam a placa da SAÍDA (fleet_uses) para o lançamento da reserva paga online, só com a opção ligada. */
export function criarGatilhosPlaca(d = db) {
  if (!tableOk('fleet_uses') || !tableOk('fin_entries') || !tableOk('payments') || !hasColumn('fleet_uses', 'reservation_id')) return;
  const opt = (c) => `(SELECT value FROM company_settings WHERE company_id = ${c} AND key = 'fin_reserva_online_placa') = '1'`;
  d.exec(`CREATE TRIGGER IF NOT EXISTS trg172_placa_saida AFTER INSERT ON fleet_uses
    WHEN NEW.reservation_id IS NOT NULL AND NEW.kind = 'locacao' AND ${opt('NEW.company_id')}
    BEGIN
      UPDATE fin_entries SET plate = (SELECT plate FROM fleet_vehicles WHERE id = NEW.vehicle_id)
      WHERE company_id = NEW.company_id AND source = 'reserva_online' AND COALESCE(plate, '') = ''
        AND source_ref IN (SELECT 'pagamento:' || p.id FROM payments p WHERE p.request_id = NEW.reservation_id AND p.company_id = NEW.company_id);
    END`);
  d.exec(`CREATE TRIGGER IF NOT EXISTS trg172_placa_lancamento AFTER INSERT ON fin_entries
    WHEN NEW.source = 'reserva_online' AND COALESCE(NEW.plate, '') = '' AND ${opt('NEW.company_id')}
    BEGIN
      UPDATE fin_entries SET plate = COALESCE((SELECT v.plate FROM payments p JOIN fleet_uses u ON u.reservation_id = p.request_id AND u.company_id = p.company_id AND u.kind = 'locacao'
        JOIN fleet_vehicles v ON v.id = u.vehicle_id WHERE p.company_id = NEW.company_id AND 'pagamento:' || p.id = NEW.source_ref ORDER BY u.id LIMIT 1), plate)
      WHERE id = NEW.id;
    END`);
}
/** P-54: lançamentos antigos (sem placa) cuja reserva já teve saída. */
export function preencherPlacasAntigas(cid) {
  if (!tableOk('fleet_uses') || !tableOk('payments')) return 0;
  return db.prepare(`UPDATE fin_entries SET plate = (SELECT v.plate FROM payments p JOIN fleet_uses u ON u.reservation_id = p.request_id AND u.company_id = p.company_id AND u.kind = 'locacao'
      JOIN fleet_vehicles v ON v.id = u.vehicle_id WHERE p.company_id = fin_entries.company_id AND 'pagamento:' || p.id = fin_entries.source_ref ORDER BY u.id LIMIT 1)
    WHERE company_id = ? AND source = 'reserva_online' AND COALESCE(plate, '') = ''
      AND EXISTS (SELECT 1 FROM payments p JOIN fleet_uses u ON u.reservation_id = p.request_id AND u.company_id = p.company_id AND u.kind = 'locacao'
        WHERE p.company_id = fin_entries.company_id AND 'pagamento:' || p.id = fin_entries.source_ref)`).run(cid).changes;
}

// ===================================================================== aplicação dos padrões
function registrarTarefa(cid, t) {
  if (!tableOk('tasks')) return false;
  if (db.prepare("SELECT 1 FROM tasks WHERE company_id = ? AND link_type = 'decisao_172' AND link_ref = ?").get(cid, t.ref)) return false;
  const by = db.prepare("SELECT MIN(id) FROM users WHERE role = 'admin' AND COALESCE(company_id, 1) = ?").pluck().get(cid) || 0;
  const ts = now();
  db.prepare("INSERT INTO tasks (company_id, title, description, priority, status, due_date, link_type, link_ref, created_by, created_at, updated_at) VALUES (?, ?, ?, 'normal', 'aberta', ?, 'decisao_172', ?, ?, ?, ?)")
    .run(cid, t.title, t.desc, t.due || null, t.ref, by, ts, ts);
  return true;
}

/**
 * Grava os padrões das decisões de 21/12/2026 na empresa, SÓ onde ainda não há configuração.
 * Devolve [{ p, chave, resultado: 'gravado' | 'ja_configurado' | 'nao_se_aplica', valor? }].
 */
export function aplicarPadroes(cid) {
  cid = Number(cid);
  const R = [];
  if (empresaDeLicenciado(cid)) return [{ p: '—', chave: '—', resultado: 'nao_se_aplica', valor: 'empresa de licenciado: decide os próprios padrões' }];
  const put = (p, chave, valor) => {
    const cur = companySetting(cid, chave, null);
    if (cur != null) { R.push({ p, chave, resultado: 'ja_configurado', valor: cur }); return false; }
    setCompanySetting(cid, chave, valor);
    R.push({ p, chave, resultado: 'gravado', valor });
    return true;
  };
  const linha = (p, chave, existe, gravar) => {
    if (existe) { R.push({ p, chave, resultado: 'ja_configurado' }); return false; }
    gravar(); R.push({ p, chave, resultado: 'gravado' }); return true;
  };
  const t = now();
  // P-35 · P-48 · P-53 · P-61 · P-54 · P-55 · P-45 · P-37 · P-46 · P-68 (opções simples)
  put('P-35', 'compras_justificativa_cotacao', '1');
  put('P-48', 'fin_reajuste_indice', '1');
  put('P-48', 'fin_reajuste_indice_padrao', 'ipca');
  put('P-53', 'cobranca_acordo_fatura', 'em_acordo');
  put('P-61', 'licitacoes_reserva_valor', 'contratado');
  put('P-54', 'fin_reserva_online_placa', '1');
  if (companySetting(cid, 'fin_reserva_online_placa') === '1') preencherPlacasAntigas(cid);
  put('P-55', 'escopo_unidade_p55', '1');
  put('P-45', 'mkt_beneficio_pct_teto', 'diaria_categoria');
  put('P-45', 'governanca.avisos', JSON.stringify({ ativo: true, obrigacoes: true, acoes: true, dias_acoes: 3, whatsapp: false, origem: 'padrao_172' }));
  put('P-37', 'mkt_nps_ligar_com_oficial', '1');
  put('P-46', 'estoque_custo_por_local', '1');
  put('P-68', 'compras_remetente_nome', 'Compras — SAL');
  // P-37 indicação
  if (tableOk('mkt_referral_program')) {
    linha('P-37', 'mkt_referral_program', db.prepare('SELECT 1 FROM mkt_referral_program WHERE company_id = ?').get(cid), () => db.prepare(
      "INSERT INTO mkt_referral_program (company_id, active, benefit_kind, benefit_pct, benefit_cents, benefit_text, conditions, updated_by, updated_at) VALUES (?, 1, 'pct', 10, NULL, NULL, ?, NULL, ?)").run(cid, INDICACAO_CONDICOES, t));
  }
  // P-27 classificação validada
  if (tableOk('crm_settings')) {
    const row = db.prepare('SELECT score_json FROM crm_settings WHERE company_id = ?').get(cid);
    linha('P-27', 'crm_settings.score_json', row?.score_json, () => db.prepare(`INSERT INTO crm_settings (company_id, score_json, updated_by, updated_at) VALUES (?, ?, NULL, ?)
      ON CONFLICT(company_id) DO UPDATE SET score_json = excluded.score_json, updated_at = excluded.updated_at`).run(cid, JSON.stringify(SCORE_SUGGESTED), t));
  }
  // P-25 encargos (aguardando o jurídico) e régua
  if (tableOk('fin_late_rules')) {
    linha('P-25', 'fin_late_rules', db.prepare('SELECT 1 FROM fin_late_rules WHERE company_id = ?').get(cid), () => db.prepare(
      'INSERT INTO fin_late_rules (company_id, multa_bp, juros_mes_bp, carencia_dias, fonte, pendente_juridico, updated_by, updated_at) VALUES (?, 200, 100, 0, ?, 1, NULL, ?)').run(cid, FONTE_ENCARGOS, t));
  }
  if (tableOk('fin_dunning_config')) {
    const temConfig = db.prepare('SELECT 1 FROM fin_dunning_config WHERE company_id = ?').get(cid) || db.prepare('SELECT 1 FROM fin_dunning_steps WHERE company_id = ?').get(cid);
    linha('P-25', 'fin_dunning_config (régua)', temConfig, () => {
      const ins = db.prepare('INSERT INTO fin_dunning_steps (company_id, offset_days, channel, label, subject, message, active, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, NULL, ?, 1, NULL, ?, ?)');
      for (const s of [...SUGERIDA, REGUA_D30]) ins.run(cid, s.offset_days, s.channel, s.label, s.message, t, t);
      db.prepare('INSERT INTO fin_dunning_config (company_id, enabled, hour_start, hour_end, updated_by, updated_at) VALUES (?, 1, 9, 18, NULL, ?)').run(cid, t);
    });
  }
  // P-44 expediente e horas úteis
  put('P-44', 'horas_uteis_expediente', JSON.stringify(EXPEDIENTE_PADRAO));
  put('P-44', 'horas_uteis_atendimento_sla', '1');
  put('P-44', 'horas_uteis_governanca_sla', '1');
  // P-38 atendimento (só a empresa do WhatsApp/atendimento)
  if (cid === 1 && tableOk('atd_queue_rules')) {
    put('P-38', 'atd.sla_fora_expediente_min', '120');
    const deps = db.prepare('SELECT id FROM departments WHERE active = 1 AND (company_id IS NULL OR company_id = 1)').pluck().all();
    let n = 0;
    for (const dep of deps) {
      if (db.prepare('SELECT 1 FROM atd_queue_rules WHERE company_id = 1 AND department_id = ?').get(dep)) continue;
      db.prepare("INSERT INTO atd_queue_rules (company_id, department_id, sla_first_min, sla_resolve_min, dist_mode, dist_max, updated_by, updated_at) VALUES (1, ?, 15, 0, 'rodizio', 0, NULL, ?)").run(dep, t);
      n++;
    }
    R.push({ p: 'P-38', chave: 'atd_queue_rules', resultado: n ? 'gravado' : 'ja_configurado', valor: `${n} fila(s) com SLA 15 min e rodízio` });
    if (tableOk('atd_close_reasons')) {
      linha('P-38', 'atd_close_reasons', db.prepare('SELECT 1 FROM atd_close_reasons WHERE company_id = 1').get(), () => {
        MOTIVOS_PADRAO.forEach((name, i) => db.prepare('INSERT INTO atd_close_reasons (company_id, name, active, position, created_by, created_at) VALUES (1, ?, 1, ?, NULL, ?)').run(name, i + 1, t));
      });
    }
  }
  // P-24 tolerância de atraso
  if (tableOk('rent_rules')) {
    const r = db.prepare('SELECT * FROM rent_rules WHERE company_id = ? AND category_id = 0').get(cid);
    linha('P-24', 'rent_rules.late_tolerance_min', r && r.late_tolerance_min != null, () => (r
      ? db.prepare('UPDATE rent_rules SET late_tolerance_min = 60, updated_at = ? WHERE company_id = ? AND category_id = 0 AND late_tolerance_min IS NULL').run(t, cid)
      : db.prepare('INSERT INTO rent_rules (company_id, category_id, late_tolerance_min, updated_by, updated_at) VALUES (?, 0, 60, NULL, ?)').run(cid, t)));
  }
  // P-46 curva ABC mensal
  if (tableOk('stock_abc_settings')) {
    linha('P-46', 'stock_abc_settings', db.prepare('SELECT 1 FROM stock_abc_settings WHERE company_id = ?').get(cid), () => db.prepare(
      'INSERT INTO stock_abc_settings (company_id, window_days, pct_a, pct_b, freq_a_days, freq_b_days, freq_c_days, expiry_alert_days, updated_by, updated_at) VALUES (?, 180, 80, 95, 30, 30, 30, 30, NULL, ?)').run(cid, t));
  }
  // tarefas "ligar depois"
  if (cid === 1) for (const x of TAREFAS) if (registrarTarefa(cid, x)) R.push({ p: x.ref.split('-').slice(0, 2).join('-'), chave: `tarefa ${x.ref}`, resultado: 'gravado', valor: x.title });
  return R;
}

// ===================================================================== situação (conferência)
export function situacao(cid) {
  const v = (k) => companySetting(cid, k, null);
  const tarefas = tableOk('tasks') ? db.prepare("SELECT id, title, status, due_date, link_ref FROM tasks WHERE company_id = ? AND link_type = 'decisao_172' ORDER BY id").all(cid) : [];
  return {
    decisoes: DECISOES,
    valores: {
      compras_justificativa_cotacao: v('compras_justificativa_cotacao'), fin_reajuste_indice: v('fin_reajuste_indice'), fin_reajuste_indice_padrao: v('fin_reajuste_indice_padrao'),
      cobranca_acordo_fatura: v('cobranca_acordo_fatura'), licitacoes_reserva_valor: v('licitacoes_reserva_valor'), fin_reserva_online_placa: v('fin_reserva_online_placa'),
      escopo_unidade_p55: v('escopo_unidade_p55'), mkt_beneficio_pct_teto: v('mkt_beneficio_pct_teto'), mkt_nps_ligar_com_oficial: v('mkt_nps_ligar_com_oficial'),
      estoque_custo_por_local: v('estoque_custo_por_local'), compras_remetente_nome: v('compras_remetente_nome'), compras_email_setor: v('compras_email_setor'),
      horas_uteis_expediente: v('horas_uteis_expediente') ? JSON.parse(v('horas_uteis_expediente')) : null, atd_sla_fora_expediente_min: v('atd.sla_fora_expediente_min'),
      rent_tarifa_periodo: v('rent_tarifa_periodo'), rent_temporada_cotacao: v('rent_temporada_cotacao'), rent_capacidade_frota: v('rent_capacidade_frota'),
    },
    tarefas,
    pendentes: [...(v('compras_email_setor') ? [] : ['P-68: e-mail do setor de compras (cadastre em Compras › Requisições › Opções de compras)']), /* 200: P-44 (feriado estadual de MT) conferido — Lei Estadual 7.879/2002, já nacional */ 'P-09: WhatsApp oficial (liga o NPS e a cópia do pedido de compra)', 'P-25: jurídico conferir a cláusula de multa/juros', 'P-35 (alçada do inventário): frente 171'],
  };
}

// ===================================================================== P-68 envio do pedido de compra
/** Envia o pedido de compra EMITIDO ao fornecedor por e-mail (remetente "Compras — SAL", resposta/cópia no e-mail do setor). Ato de pessoa. */
export async function enviarPedidoFornecedor(cid, actor, id, b = {}) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só uma pessoa envia o pedido de compra ao fornecedor. O Lion não.');
  if (!can(actor, 'compras.gerenciar')) throw new PermissionError('Sem permissão: enviar o pedido de compra (precisa de "Compras: gerenciar")');
  const p = purchaseDetail(cid, actor, id);
  if (!['pedido', 'parcial'].includes(p.status)) throw fail('SITUACAO', 'Só o pedido de compra EMITIDO vai ao fornecedor', 409);
  // 178 (decisão delegada de 22/12/2026, P-172a): sem e-mail próprio do setor, a resposta/cópia vai para o endereço de
  // envio já configurado no sistema (SMTP "from"). Nenhum endereço é inventado: sem os dois, o envio é recusado.
  let setor = String(companySetting(cid, 'compras_email_setor', '') || '').trim().toLowerCase();
  let setorOrigem = 'compras_email_setor';
  if (!isEmail(setor)) {
    const from = mailConfigured() ? String(mailSettings().from || '').trim().toLowerCase() : '';
    if (!isEmail(from)) throw fail('SEM_EMAIL_SETOR', 'Cadastre o e-mail do setor de compras ou configure o e-mail de envio do sistema (Ajustes › Portal do site › E-mail): o pedido sai com resposta e cópia para um deles. Nada foi enviado.', 409);
    setor = from; setorOrigem = 'email_de_envio_do_sistema';
  }
  if (!mailConfigured()) throw fail('EMAIL_DESLIGADO', 'O envio de e-mail do sistema não está configurado (Ajustes › Portal do site › E-mail). Nada foi enviado.', 503);
  let to = String(b.to || '').trim().toLowerCase();
  if (!to && p.supplier_id && tableOk('suppliers')) to = String(db.prepare('SELECT email FROM suppliers WHERE id = ? AND company_id = ?').pluck().get(p.supplier_id, cid) || '').trim().toLowerCase();
  if (!isEmail(to)) throw fail('SEM_EMAIL_FORNECEDOR', 'O fornecedor não tem e-mail no cadastro: informe o e-mail.');
  const nome = companySetting(cid, 'compras_remetente_nome', 'Compras — SAL') || 'Compras — SAL';
  const brl = (c) => (Number(c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const linhas = p.items.map((i) => `• ${i.description} — ${String(i.qty).replace('.', ',')} ${i.unit || ''} × ${brl(i.unit_cents)} = ${brl(i.total_cents)}`);
  const text = [`Pedido de compra ${p.po_code}`, `Fornecedor: ${p.supplier_name || ''}${p.supplier_doc ? ` — ${p.supplier_doc}` : ''}`, '', ...linhas, '', `Total: ${brl(p.total_cents)}`,
    p.expected_date ? `Entrega prevista: ${p.expected_date.split('-').reverse().join('/')}` : null, '', `Dúvidas: responda este e-mail (${setor}).`, nome].filter((x) => x != null).join('\n');
  await sendMail({ to, subject: `Pedido de compra ${p.po_code} — ${nome}`, text, fromName: nome, replyTo: setor, cc: setor, companyId: cid }); // 179: a marca do e-mail é a da empresa que envia
  db.prepare('INSERT INTO purchase_events (purchase_id, user_id, body, at) VALUES (?, ?, ?, ?)').run(p.id, actor.user.id, `📧 Pedido ${p.po_code} enviado ao fornecedor (${to}) por e-mail, remetente "${nome}", cópia para ${setor}`, now());
  audit(cid, { type: 'user', id: actor.user.id }, 'compras.pedido_enviado_fornecedor', 'purchase', p.id, { po: p.po_code, para: to, copia: setor, copia_origem: setorOrigem, canal: 'email' });
  return { ok: true, enviado_para: to, copia: setor, copia_origem: setorOrigem, remetente: nome };
}
const podeEmailCompras = (actor) => actor?.type === 'user' && !!actor.user?.id && (actor.user.role === 'admin' || !!actor.user.is_superadmin || can(actor, 'compras.aprovar'));
/** 200 (P-199d): o e-mail do setor de compras para a tela (Compras › Requisições › ⚙️ Opções de compras). Mesma permissão de quem grava. */
export function emailCompras(cid, actor) {
  if (!podeEmailCompras(actor)) throw new PermissionError('Sem permissão: administrador ou "Compras: aprovar"');
  return { compras_email_setor: String(companySetting(cid, 'compras_email_setor', '') || '').trim() || null, remetente: companySetting(cid, 'compras_remetente_nome', 'Compras — SAL') || 'Compras — SAL' /* o mesmo nome que enviarPedidoFornecedor usa */ };
}
export function salvarEmailCompras(cid, actor, email) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só uma pessoa muda o e-mail do setor de compras.');
  if (!(actor.user.role === 'admin' || actor.user.is_superadmin || can(actor, 'compras.aprovar'))) throw new PermissionError('Sem permissão: administrador ou "Compras: aprovar"');
  const e = String(email || '').trim().toLowerCase();
  if (e && !isEmail(e)) throw fail('EMAIL_INVALIDO', 'E-mail inválido');
  const antes = companySetting(cid, 'compras_email_setor', null);
  setCompanySetting(cid, 'compras_email_setor', e || null);
  audit(cid, { type: 'user', id: actor.user.id }, 'compras.email_setor', 'company_setting', null, { de: antes, para: e || null });
  return { compras_email_setor: e || null };
}

// ===================================================================== P-67 setores próprios
export function criarSetor(cid, actor, name) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só uma pessoa cria setores.');
  if (!(actor.user.role === 'admin' || actor.user.is_superadmin || can(actor, 'empresas.gerenciar'))) throw new PermissionError('Sem permissão: administrador da empresa');
  const n = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  if (n.length < 2) throw fail('NOME_OBRIGATORIO', 'Informe o nome do setor');
  if (setoresDaEmpresa(cid).some((x) => x.name.toLowerCase() === n.toLowerCase())) throw fail('SETOR_REPETIDO', 'Já existe um setor com esse nome', 409);
  const pos = (db.prepare('SELECT MAX(position) FROM departments').pluck().get() || 0) + 1;
  const id = Number(db.prepare('INSERT INTO departments (name, position, company_id) VALUES (?, ?, ?)').run(n, pos, Number(cid)).lastInsertRowid);
  audit(cid, { type: 'user', id: actor.user.id }, 'setor.criado', 'department', id, { nome: n, empresa: cid });
  return { id, name: n, setores: setoresDaEmpresa(cid) };
}

// ===================================================================== P-55 guarda do Jurídico
/** 225 (P-224b): por que quem é restrito a unidades não abre o Jurídico mesmo tendo a permissão — e quem resolve. */
export const msgJuridicoRestrito = () => `O Jurídico não é separado por unidade (processos, contratos e notificações de cobrança não têm unidade). Por regra da empresa, quem é restrito às suas unidades não vê o Jurídico, mesmo com a permissão "${nomeDaPermissao('juridico.ver')}". Para liberar, um administrador desmarca "só as suas unidades" desta pessoa em Ajustes › Empresas e unidades, quadro "Restritos às suas unidades".`;
/** Middleware: com a P-55 ligada, o funcionário restrito às unidades não vê o Jurídico (registros sem unidade = só gestor). */
export function guardaJuridicoP55(req, res, next) {
  const cid = companyOf(req.user);
  if (p55Ligado(cid) && scopeOf({ type: 'user', user: req.user }, cid)) {
    // 225 (P-224b): a recusa é regra da empresa (decisão P-55 de 21/12/2026, docs/DECISOES-2026-12-21.md), não falta de
    // permissão. A resposta passa a dizer isso, com o nome da permissão como aparece em Perfis e acessos, e informa se a
    // pessoa TEM a permissão (a tela então mostra o botão do Jurídico e explica, em vez de escondê-lo sem dizer por quê).
    const ator = { type: 'user', user: req.user };
    const tem = can(ator, 'juridico.ver') || can(ator, 'juridico.gerenciar');
    return res.status(403).json({ error: tem ? msgJuridicoRestrito() : MSG_SO_GESTOR, code: 'SO_GESTOR', motivo: 'restrito_a_unidades', tem_permissao: tem });
  }
  next();
}

// ===================================================================== rotas
export function decisoesRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req)); } catch (err) { res.status(err.status || 400).json({ error: err.message || 'Erro', code: err.code }); }
  };
  const adminOnly = (req) => { if (!(req.user.role === 'admin' || req.user.is_superadmin)) throw new PermissionError('Apenas administradores'); };
  r.get('/', auth, wrap((req) => { adminOnly(req); return situacao(cid(req)); }));
  r.post('/aplicar', auth, wrap((req) => {
    adminOnly(req);
    const out = aplicarPadroes(cid(req));
    audit(cid(req), { type: 'user', id: req.user.id }, 'decisoes172.aplicadas', 'company', cid(req), { gravados: out.filter((x) => x.resultado === 'gravado').map((x) => x.chave) });
    return { resultado: out, ...situacao(cid(req)) };
  }));
  r.get('/setores', auth, wrap((req) => ({ setores: setoresDaEmpresa(cid(req)) })));
  r.post('/setores', auth, wrap((req) => criarSetor(cid(req), actor(req), req.body?.name)));
  r.get('/compras-email', auth, wrap((req) => emailCompras(cid(req), actor(req))));
  r.post('/compras-email', auth, wrap((req) => salvarEmailCompras(cid(req), actor(req), req.body?.email)));
  r.post('/compras/:id/enviar-fornecedor', auth, wrap((req) => enviarPedidoFornecedor(cid(req), actor(req), req.params.id, req.body || {})));
  return r;
}
