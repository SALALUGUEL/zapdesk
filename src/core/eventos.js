// ---------------------------------------------------------------------------
// Publicação de eventos de negócio para os webhooks de saída (SAL CONNECT, migração 106).
//
// Os módulos (reservas, contratos, faturamento, financeiro, frota) chamam publicar(); este arquivo NÃO importa
// nada, para não mudar a ordem de carga dos módulos nem das migrações. src/webhooks-saida.js se registra aqui
// (setPublicador) quando é carregado. Sem publicador registrado (ex.: um teste que carrega só um módulo), não faz nada.
//
// Regras:
//  - Nunca lança e nunca espera a entrega: a operação principal (emitir fatura, aprovar reserva…) não pode
//    atrasar nem falhar por causa de webhook. O montador dos dados roda dentro do try.
//  - Chame DEPOIS da transação principal (ou dentro de uma transação externa que, se desfeita, desfaz o evento).
//  - `dados` sem dado pessoal (nada de CPF/CNPJ, telefone, e-mail, endereço). Nome e telefone do cliente vão só
//    em `contato`, que o webhooks-saida.js só entrega a destinos com "incluir contato" ligado.
// ---------------------------------------------------------------------------
let publicador = null;
let inscrito = null;

/** Registrado por src/webhooks-saida.js (`temInscrito` evita montar os dados quando nenhum destino quer o evento). */
export function setPublicador(fn, temInscrito = null) {
  publicador = typeof fn === 'function' ? fn : null;
  inscrito = typeof temInscrito === 'function' ? temInscrito : null;
}

/**
 * Publica um evento. `montar` é uma função que devolve { dados, contato? } (ou só os dados).
 * Devolve quantas entregas foram enfileiradas (0 em qualquer erro).
 */
export function publicar(companyId, evento, montar) {
  if (!publicador) return 0;
  try {
    if (inscrito && !inscrito(companyId, evento)) return 0;
    const r = typeof montar === 'function' ? montar() : montar;
    if (!r) return 0;
    const temDados = r && typeof r === 'object' && Object.hasOwn(r, 'dados');
    const dados = temDados ? r.dados : r;
    const contato = temDados ? r.contato || null : null;
    return publicador(companyId, evento, dados, contato ? { contato } : {}) || 0;
  } catch (err) {
    try { console.error(`Webhooks de saída (${evento}):`, err?.message || err); } catch { /* nada */ }
    return 0;
  }
}

/** Data ISO 8601 de um timestamp em segundos (ou null). */
export const isoS = (t) => (Number(t) > 0 ? new Date(Number(t) * 1000).toISOString() : null);
/** Contato do cliente só com o que existir (nome e telefone). */
export function contatoDe(nome, telefone) {
  const c = {};
  if (nome) c.nome = String(nome).slice(0, 160);
  const tel = String(telefone || '').replace(/\D/g, '');
  if (tel) c.telefone = tel.slice(0, 15);
  return Object.keys(c).length ? c : null;
}
