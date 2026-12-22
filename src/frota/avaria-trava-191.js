// ---------------------------------------------------------------------------
// Frente 191 — Trava contra cobrar a MESMA avaria duas vezes (pendência P-184d).
//
// A avaria de uma devolução pode ser cobrada por dois caminhos:
//   1) rascunho de cobrança de avaria da vistoria (src/frota/vistoria-184.js → cobranças avulsas no Faturamento);
//   2) fechamento da locação: "Avarias" no encerramento do contratinho do Fleet (src/fleet-master/store.js) ou as
//      linhas "Avaria: …" do fechamento da locação do balcão (src/rent/fechamento.js).
// A ligação entre os dois é a LOCAÇÃO DA FROTA (fleet_uses.id): o rascunho guarda use_id e o contratinho guarda
// fleet_use_id. Quando um caminho já tem a cobrança (ou o rascunho pendente), o outro recusa com 409 e diz onde ela
// está — mesmo modelo da trava do sinistro (P-180e). Nada aqui cobra, cancela ou altera valor: só consulta.
// Este arquivo só lê o banco (sem importar os módulos), para não criar dependência circular.
//
// Frente 195 (P-191a):
//   • CARRO SUBSTITUÍDO: a troca de carro do contratinho zera fleet_use_id e a saída do carro novo grava outro. A
//     devolução do carro que saiu (com a vistoria e o rascunho dela) fica na locação ANTIGA. A troca passa a guardar
//     essa locação (fm_substitutions.old_fleet_use_id) e a trava olha TODAS as locações do contratinho, nos dois sentidos.
//   • CONFIRMAÇÃO SIMULTÂNEA: quem grava (encerrar o contratinho, gerar/confirmar o rascunho, fechar a locação) refaz a
//     consulta DENTRO da própria transação de gravação, aberta com trava de escrita (BEGIN IMMEDIATE) — duas telas ou
//     dois processos confirmando ao mesmo tempo não passam os dois; e o UPDATE do encerramento só vale se o contratinho
//     ainda está aberto (condição no próprio UPDATE).
// ---------------------------------------------------------------------------
import { db } from '../db.js';

const fail = (code, message, status = 409) => Object.assign(new Error(message), { code, status });
const tem = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
const temColuna = (t, c) => tem(t) && db.prepare(`SELECT 1 FROM pragma_table_info('${t}') WHERE name = ?`).get(c) != null;
const temTroca = () => temColuna('fm_substitutions', 'old_fleet_use_id');

/**
 * 195 (P-191a): todas as locações da Frota de um contratinho do Fleet — a atual (fleet_use_id) e as dos carros que
 * foram substituídos nele (fm_substitutions.old_fleet_use_id). c: linha de fm_contracts ({ id, fleet_use_id }).
 */
export function locacoesDoContratinho(cid, c) {
  const ids = new Set();
  if (c?.fleet_use_id) ids.add(Number(c.fleet_use_id));
  if (c?.id && temTroca()) for (const u of db.prepare('SELECT old_fleet_use_id FROM fm_substitutions WHERE company_id = ? AND contract_id = ? AND old_fleet_use_id IS NOT NULL ORDER BY id').pluck().all(cid, Number(c.id))) ids.add(Number(u));
  return [...ids];
}
/** 195 (P-191a): encerramento do contratinho com avaria — recusa quando a vistoria de QUALQUER locação dele (carro atual ou substituído) já tem a cobrança. */
export function travarAvariaNoContratinho(cid, c, ondeEstou) {
  for (const useId of locacoesDoContratinho(cid, c)) travarAvariaNoFechamento(cid, useId, ondeEstou);
}

/**
 * Rascunho de avaria "vivo" da locação da Frota: pendente (aguardando o financeiro) ou confirmado com ao menos uma
 * cobrança avulsa não cancelada. Descartado, confirmado só com zeros ou com todas as cobranças canceladas não trava.
 */
export function rascunhoAvariaDaLocacao(cid, useId) {
  if (!useId || !tem('fleet_inspection_charge_drafts')) return null;
  const rows = db.prepare("SELECT id, inspection_id, plate, status FROM fleet_inspection_charge_drafts WHERE company_id = ? AND use_id = ? AND status IN ('rascunho', 'confirmado') ORDER BY id").all(cid, Number(useId));
  for (const d of rows) {
    if (d.status === 'rascunho') return { ...d, cobrancas: [] };
    const vivas = db.prepare(`SELECT c.id FROM fleet_inspection_charge_lines l JOIN billing_charges c ON c.id = l.charge_id
      WHERE l.draft_id = ? AND c.company_id = ? AND c.status <> 'cancelada' ORDER BY c.id`).pluck().all(d.id, cid);
    if (vivas.length) return { ...d, cobrancas: vivas };
  }
  return null;
}

/** Texto de onde está a cobrança feita pela vistoria (para a mensagem do 409). */
export function ondeEstaRascunho(d) {
  return d.status === 'rascunho'
    ? `rascunho de cobrança de avaria nº ${d.id} da vistoria nº ${d.inspection_id}${d.plate ? ` (${d.plate})` : ''}, aguardando o financeiro em Frota › Checklist › Rascunhos de cobrança de avaria`
    : `rascunho de cobrança de avaria nº ${d.id} da vistoria nº ${d.inspection_id}${d.plate ? ` (${d.plate})` : ''}, já confirmado — cobrança${d.cobrancas.length > 1 ? 's' : ''} avulsa${d.cobrancas.length > 1 ? 's' : ''} nº ${d.cobrancas.join(', ')} em Faturamento › A faturar`;
}

/** Fechamento (Fleet ou balcão) com avaria: recusa quando a vistoria desta locação já tem a cobrança. */
export function travarAvariaNoFechamento(cid, useId, ondeEstou) {
  const d = rascunhoAvariaDaLocacao(cid, useId);
  if (!d) return;
  throw Object.assign(fail('AVARIA_JA_COBRADA', `As avarias desta devolução já têm cobrança pela vistoria: ${ondeEstaRascunho(d)}. Para não cobrar duas vezes, ${ondeEstou} sem avaria, ou ${d.status === 'rascunho' ? 'descarte aquele rascunho' : 'cancele aquelas cobranças no Faturamento'} antes de lançar a avaria aqui.`),
    { onde: 'vistoria', draft_id: d.id, inspection_id: d.inspection_id });
}

/** Contratinho do Fleet já encerrado (ou faturado) COM avaria lançada para esta locação da Frota. */
export function avariaNoEncerramentoFleet(cid, useId) {
  if (!useId || !tem('fm_contracts')) return null;
  // 195 (P-191a): também o contratinho em que esta locação é a do carro SUBSTITUÍDO (a troca tirou o fleet_use_id dele)
  const rows = db.prepare(`SELECT c.id, c.seq, c.plate, c.status, c.close_json, m.number FROM fm_contracts c JOIN fm_masters m ON m.id = c.master_id
    WHERE c.company_id = ? AND (c.fleet_use_id = ?${temTroca() ? ' OR c.id IN (SELECT s.contract_id FROM fm_substitutions s WHERE s.company_id = c.company_id AND s.old_fleet_use_id = ?)' : ''})
      AND c.status IN ('fechado', 'faturado') AND c.close_json IS NOT NULL ORDER BY c.id`).all(...(temTroca() ? [cid, Number(useId), Number(useId)] : [cid, Number(useId)]));
  for (const c of rows) {
    let close = null;
    try { close = JSON.parse(c.close_json); } catch { close = null; }
    const damages = (close?.damages || []).filter((x) => Number(x?.cents) > 0);
    if (damages.length) return { id: c.id, seq: c.seq, plate: c.plate, status: c.status, number: c.number, total_cents: damages.reduce((s, x) => s + Number(x.cents), 0) };
  }
  return null;
}

/** Vistoria (gerar ou confirmar o rascunho): recusa quando o encerramento do Fleet já lançou a avaria desta locação. */
export function motivoAvariaNoFleet(cid, useId) {
  const c = avariaNoEncerramentoFleet(cid, useId);
  if (!c) return null;
  return { contrato: c, motivo: `As avarias desta devolução já foram lançadas no encerramento do contratinho ${c.number}/${c.seq}${c.plate ? ` (${c.plate})` : ''} do Fleet (Contrato master › contratinho › Encerrar contrato${c.status === 'faturado' ? ', já faturado' : ''}). Para não cobrar duas vezes, não gere outra cobrança pela vistoria${c.status === 'fechado' ? '; se a cobrança deve sair por aqui, reabra o contratinho e encerre sem a avaria' : ''}.` };
}
