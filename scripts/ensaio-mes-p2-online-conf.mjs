// Frente 208 — ENSAIO GERAL, 2ª parte: conferência do PAGAMENTO ONLINE (o que as histórias de
// scripts/ensaio-mes-p2-online.mjs anotaram, contra o Financeiro, o Caixa, a rentabilidade e o próprio gateway falso).
import { reais } from './ensaio-mes-apoio.mjs';
import { pessoas, soma } from './ensaio-mes-p2-apoio.mjs';

export async function conferirOnline(E, X, C, log, G) {
  const O = X.p2.online; const P = pessoas(E);
  const R = O.reservas; const F = O.faturas;
  log('\n== Conferência: pagamento online (gateway simulado local)');
  if (!R.R1?.webhook) { C.confere('ON. Pagamento online', 'a história R1 não chegou ao pagamento', false); return; }

  // ---------------------------------------------------------------------------------------------- token e duplicidade
  C.confere('ON-1. Webhook com token errado (ou sem token) é recusado e nada muda',
    `reserva R1: token errado → ${R.R1.tokenErrado.status}, sem token → ${R.R1.semToken.status}, pedido continuou "${R.R1.depoisDaRecusa}"; com o token da empresa → ${R.R1.webhook.status} ${R.R1.webhook.body.result}. Fatura F1: token errado → ${F.F1?.tokenErrado.status}`,
    R.R1.tokenErrado.status === 401 && R.R1.semToken.status === 401 && R.R1.depoisDaRecusa === 'aguardando_pagamento' && R.R1.webhook.body.result === 'reserva_confirmado' && F.F1?.tokenErrado.status === 401);
  const lancR1 = E.ler("SELECT id, amount_cents, status FROM fin_entries WHERE source = 'reserva_online' AND ref = ?", R.R1.code);
  const movR1 = O.movGateway ? E.ler('SELECT amount_cents FROM fin_movements WHERE gateway_ref = ?', `reserva:pagamento:${R.R1.pagamento.id}`) : [];
  C.confere('ON-2. Webhook repetido não baixa duas vezes (reserva)',
    `o mesmo evento de novo → duplicate ${R.R1.repetido.body.duplicate}; outro evento do mesmo pagamento → ${R.R1.outroEvento.body.result}; lançamentos no Financeiro ${lancR1.length} de ${reais(lancR1[0]?.amount_cents)}; entradas na conta do gateway ${movR1.length}`,
    R.R1.repetido.body.duplicate === true && R.R1.outroEvento.body.result === 'reserva_pagamento_pago' && lancR1.length === 1 && lancR1[0].amount_cents === R.R1.total && movR1.length === 1 && movR1[0].amount_cents === R.R1.total);
  if (F.F1?.webhook) {
    C.confere('ON-2b. Webhook repetido não baixa duas vezes (fatura)',
      `fatura nº ${F.F1.fatura.number} de ${reais(F.F1.fatura.total_cents)}: 1º aviso → ${F.F1.webhook.body.result}; repetido → duplicate ${F.F1.repetido.body.duplicate}; outro evento → ${F.F1.outroEvento.body.result}; recibos ${F.F1.recibos.length} (${reais(soma(F.F1.recibos, (r) => r.amount_cents))}); recebido no lançamento ${reais(F.F1.lanc.paid_cents)}; entradas na conta do gateway ${F.F1.mov.length}`,
      F.F1.webhook.body.result === 'baixa_registrada' && F.F1.repetido.body.duplicate && F.F1.outroEvento.body.result === 'ja_registrada' && F.F1.recibos.length === 1 && F.F1.lanc.paid_cents === F.F1.fatura.total_cents && F.F1.mov.length === 1 && F.F1.depois.status === 'paga');
  }

  // ------------------------------------------------------------------------ adiantamento → receita do carro (P-54)
  const fp = O.fotos.pago?.rent; const fr = O.fotos.retirado?.rent;
  const carroEm = (rent, placa) => (rent?.list || []).find((c) => c.plate === placa) || {};
  C.confere('ON-3. Reserva paga online ANTES da retirada = adiantamento de cliente (não é receita de carro nenhum)',
    `04/01: pago ${reais(R.R1.total)} por Pix; rentabilidade: adiantamento de clientes ${reais(fp?.totals.adiantamento_clientes_cents)} (${fp?.totals.adiantamento_clientes_n} reserva), receita de reserva online nos carros ${reais(fp?.totals.revenue_reserva_online_cents)}`,
    fp?.totals.adiantamento_clientes_cents === R.R1.total && fp?.totals.revenue_reserva_online_cents === 0 && !carroEm(fp, R.R1.veic.plate).revenue_reserva_online_cents);
  C.confere('ON-4. Na retirada o adiantamento vira receita do carro usado',
    `07/01, carro ${R.R1.veic.plate} saiu: receita de reserva online do carro ${reais(carroEm(fr, R.R1.veic.plate).revenue_reserva_online_cents)}; adiantamento da R1 ${reais(soma((fr?.adiantamentos || []).filter((a) => a.reserva === R.R1.code), (a) => a.amount_cents))}`,
    carroEm(fr, R.R1.veic.plate).revenue_reserva_online_cents === R.R1.total && !(fr?.adiantamentos || []).some((a) => a.reserva === R.R1.code));
  const fech = R.R1.fech?.net_cents ?? 0;
  C.confere('ON-5. Fatura de encerramento abate o que foi pago online',
    `contrato ${reais(R.R1.total)} + fechamento ${reais(fech)} (km excedente + taxa adm.) − pago online ${reais(R.R1.total)} = ${reais(fech)}; fatura nº ${R.R1.fatura?.number} ${reais(R.R1.fatura?.total_cents)}`,
    !!R.R1.fatura && R.R1.fatura.total_cents === fech && fech > 0);
  const rent = await P.adm.get(`/api/frota/rentabilidade?de=${X.p2.inicio}&ate=${X.p2.fim}`);
  X.p2.rent = rent;
  const p1 = carroEm(rent, R.R1.veic.plate);
  const comPlaca = soma(E.ler("SELECT amount_cents FROM fin_entries WHERE plate = ? AND audience = 'cliente' AND status != 'cancelado' AND source NOT IN ('reserva_online') AND COALESCE(due_date, '') BETWEEN ? AND ?", R.R1.veic.plate, X.p2.inicio, X.p2.fim), (x) => x.amount_cents);
  C.confere('ON-6. Receita do carro = pago online + fatura do fechamento (nada some nem dobra)',
    `${R.R1.veic.plate} em janeiro: reserva online ${reais(p1.revenue_reserva_online_cents)} + cobranças com a placa ${reais(comPlaca)} (a fatura do fechamento de ${reais(fech)} está aí) = ${reais((p1.revenue_reserva_online_cents || 0) + comPlaca)}; rentabilidade do carro ${reais(p1.revenue_cents)}`,
    p1.revenue_reserva_online_cents === R.R1.total && p1.revenue_cents === R.R1.total + comPlaca,
    'defeito 208-01 corrigido: a fatura do fechamento (que já abate o pagamento online) era descontada de novo do pagamento e o carro perdia a receita do fechamento');
  if (R.R1.baixaAuto) {
    C.confere('ON-7. Baixa automática da fatura paga por Pix gerado pela plataforma',
      `fatura nº ${R.R1.fatura.number} de ${reais(fech)}: webhook → ${R.R1.baixaAuto.body.result}; fatura "${R.R1.faturaDepois.status}", recebido ${reais(R.R1.faturaDepois.received_cents)}; entrou na conta do gateway ${reais(soma(R.R1.movFatura, (m) => m.amount_cents))}`,
      R.R1.baixaAuto.body.result === 'baixa_registrada' && R.R1.faturaDepois.status === 'paga' && R.R1.faturaDepois.received_cents === fech && soma(R.R1.movFatura, (m) => m.amount_cents) === fech);
  }

  // ------------------------------------------------------------------------------------ parcial, estorno, conciliação
  if (R.R2?.webhook) {
    C.confere('ON-8. Pagamento parcial da reserva: nada é confirmado nem baixado',
      `cobrança de ${reais(R.R2.total)}, chegou ${reais(R.R2.metade)} → ${R.R2.webhook.body.result}; pedido "${R.R2.depois}", cobrança "${R.R2.pagamento.status}", lançamento no Financeiro: ${R.R2.lanc ? 'criado' : 'nenhum'}, entrada no Caixa: ${R.R2.mov.length}`,
      R.R2.webhook.body.result === 'reserva_valor_divergente' && R.R2.depois === 'aguardando_pagamento' && !R.R2.lanc && R.R2.mov.length === 0,
      `os ${reais(R.R2.metade)} que chegaram ao gateway não aparecem em lugar nenhum do Financeiro/Caixa (só no aviso ao financeiro e na auditoria) e não entram na fila de conciliação (${R.R2.conciliacao?.length ?? '—'} itens) — regra a decidir`);
  }
  if (R.R3?.estorno) {
    C.confere('ON-9. Reserva paga não é cancelada pela equipe; o estorno no gateway cancela tudo',
      `cancelar pela atendente → ${R.R3.cancel.status} ${R.R3.cancel.body.code}; depois: pedido "${R.R3.depoisDoCancelamento.pedido}", lançamento "${R.R3.depoisDoCancelamento.lanc}". Estorno no gateway → ${R.R3.estorno.body.result}: pedido "${R.R3.depoisDoEstorno.pedido}", cobrança "${R.R3.depoisDoEstorno.pagamento}", lançamento "${R.R3.depoisDoEstorno.lanc.status}"; conta do gateway: ${R.R3.mov.map((m) => reais(m.amount_cents)).join(' e ')} = ${reais(soma(R.R3.mov, (m) => m.amount_cents))}`,
      R.R3.cancel.status === 400 && R.R3.depoisDoCancelamento.pedido === 'confirmada' && R.R3.depoisDoEstorno.pedido === 'cancelada' && R.R3.depoisDoEstorno.pagamento === 'reembolsado' && R.R3.depoisDoEstorno.lanc.status === 'cancelado' && R.R3.mov.length === 2 && soma(R.R3.mov, (m) => m.amount_cents) === 0,
      'não existe botão de devolver o pagamento dentro da plataforma: o estorno é feito no painel do gateway');
  }
  if (R.R4?.estorno) {
    C.confere('ON-9b. Estorno repetido não desfaz duas vezes',
      `R4 (${reais(R.R4.total)}): 1º estorno → ${R.R4.estorno.body.result}; outro aviso de estorno → ${R.R4.estornoRepetido.body.result}; conta do gateway ${R.R4.mov.map((m) => reais(m.amount_cents)).join(' e ')}`,
      R.R4.estorno.body.result === 'reserva_reembolsado' && R.R4.mov.length === 2 && soma(R.R4.mov, (m) => m.amount_cents) === 0 && R.R4.depois.pedido === 'cancelada');
  }
  if (R.R5?.webhook) {
    const adi = (rent.adiantamentos || []).filter((a) => a.reserva === R.R5.code);
    C.confere('ON-10. Pagamento que chega depois de a aprovação vencer vai para a conciliação',
      `pedido "${R.R5.antes}" (48 h vencidas); chegou ${reais(R.R5.total)} → ${R.R5.webhook.body.result}; pedido continua "${R.R5.depois}"; fila de conciliação ${R.R5.fila.length}; atendente concilia → ${R.R5.conciliarPelaAtendente}; financeiro concilia → "${R.R5.conciliado.status}"`,
      R.R5.antes === 'expirada' && R.R5.webhook.body.result === 'reserva_pago_a_conciliar' && R.R5.depois === 'expirada' && R.R5.fila.length === 1 && R.R5.conciliarPelaAtendente === 403 && R.R5.conciliado.status === 'conciliado',
      `depois de conciliado ("dinheiro devolvido ao cliente por fora") o lançamento continua "${R.R5.lancDepois?.status}" de ${reais(R.R5.lancDepois?.amount_cents)}, a conta do gateway continua com a entrada e a rentabilidade continua mostrando ${reais(soma(adi, (a) => a.amount_cents))} como adiantamento de cliente — regra a decidir`);
  }

  // ------------------------------------------------------------------------------------------- cobranças de fatura
  if (F.F1?.cobr) {
    const tarifa = F.F1.cobr.paid_cents - F.F1.cobr.net_cents;
    const lancTarifa = E.ler("SELECT COUNT(*) AS n FROM fin_entries WHERE audience = 'fornecedor' AND (description LIKE '%arifa%' OR description LIKE '%gateway%' OR description LIKE '%Asaas%')")[0].n;
    C.confere('ON-11. Tarifa do gateway',
      `F1: pago ${reais(F.F1.cobr.paid_cents)}, líquido informado ${reais(F.F1.cobr.net_cents)} → tarifa ${reais(tarifa)}; a conta do gateway recebeu o BRUTO ${reais(F.F1.mov[0]?.amount_cents)} com a anotação "${/tarifa[^)]*/.exec(F.F1.mov[0]?.description || '')?.[0] || ''}"; despesas de tarifa lançadas sozinhas: ${lancTarifa}`,
      tarifa > 0 && F.F1.mov[0]?.amount_cents === F.F1.cobr.paid_cents && /tarifa/.test(F.F1.mov[0]?.description || '') && lancTarifa === 0,
      'a tarifa não é lançada sozinha (fica anotada na movimentação para a pessoa lançar): o saldo da conta do gateway no Caixa fica maior que o saldo real do gateway pela soma das tarifas — é o comportamento documentado');
  }
  if (F.F2?.webhook) {
    C.confere('ON-12. Boleto vencido: continua cobrável, entra na régua e pagamento com juros não baixa sozinho',
      `fatura nº ${F.F2.fatura.number} ${reais(F.F2.fatura.total_cents)}: boleto com linha digitável ${F.F2.boleto.linha ? 'sim' : 'não'} e Pix ${F.F2.boleto.pix ? 'sim' : 'não'}; aviso de vencido → ${F.F2.vencida.body.result}, cobrança "${F.F2.cobrDepoisDeVencer}"; na régua de 12/01: ${(F.F2.regua.body?.list || []).filter((x) => x.entry_id === F.F2.fatura.fin_entry_id).length} mensagem; pago ${reais(F.F2.fatura.total_cents + F.F2.juros)} (com ${reais(F.F2.juros)} de juros) → ${F.F2.webhook.body.result}, cobrança "${F.F2.cobr.status}", lançamento "${F.F2.lancAntes.status}", entrada automática no Caixa ${F.F2.mov.length}; baixa à mão com os juros → ${F.F2.baixaManual.status}, fatura "${F.F2.fim.status}"`,
      F.F2.vencida.body.result === 'vencida_registrada' && F.F2.cobrDepoisDeVencer === 'pendente' && (F.F2.regua.body?.list || []).some((x) => x.entry_id === F.F2.fatura.fin_entry_id) && F.F2.webhook.body.result === 'valor_divergente' && F.F2.lancAntes.status === 'aberto' && F.F2.mov.length === 0 && F.F2.baixaManual.status === 200 && F.F2.fim.status === 'paga',
      'pagar boleto vencido com juros é o caso comum: a baixa fica sempre para a pessoa (valor diferente do da cobrança)');
  }
  if (F.F3?.estorno) {
    C.confere('ON-13. Estorno no gateway de fatura paga: Caixa devolvido uma vez; a baixa da fatura é desfeita por uma pessoa',
      `fatura nº ${F.F3.fatura.number} ${reais(F.F3.fatura.total_cents)} paga no cartão (→ ${F.F3.webhook.body.result}); estorno → ${F.F3.estorno.body.result}: cobrança "${F.F3.cobr.status}", fatura ainda "${F.F3.depoisDoEstorno.status}"; conta do gateway ${F.F3.mov.map((m) => reais(m.amount_cents)).join(' e ')}; "Estornar baixa" pelo financeiro → ${F.F3.estornarBaixa.status}${F.F3.estornarBaixaAdm ? ` (administrador → ${F.F3.estornarBaixaAdm.status})` : ''}: fatura "${F.F3.fim.status}", lançamento "${F.F3.lancFim.status}"; movimentos na conta do gateway depois: ${F.F3.movFim.length} (soma ${reais(soma(F.F3.movFim, (m) => m.amount_cents))})`,
      F.F3.estorno.body.result === 'estornada' && F.F3.cobr.status === 'estornada' && F.F3.depoisDoEstorno.status === 'paga' && F.F3.mov.length === 2 && soma(F.F3.mov, (m) => m.amount_cents) === 0 && F.F3.fim.status === 'emitida' && F.F3.lancFim.status === 'aberto' && F.F3.movFim.length === 2,
      'entre o estorno e a pessoa desfazer a baixa, a fatura fica "paga" sem o dinheiro (o aviso fica no histórico da fatura e no log de integrações)');
  }
  if (F.F4?.webhook) {
    C.confere('ON-14. Pagamento em duplicidade (baixa à mão + Pix): a fatura é baixada uma vez só',
      `fatura nº ${F.F4.fatura.number} ${reais(F.F4.fatura.total_cents)}: baixa à mão em 07/01 (o Pix continuou "${F.F4.cobrDepoisDaBaixa}"); o cliente pagou o Pix em 08/01 → ${F.F4.webhook.body.result}; recebido na fatura ${reais(F.F4.depois.received_cents)}; lançamento "${F.F4.lanc.status}" ${reais(F.F4.lanc.paid_cents)}; entrada automática no Caixa pelo 2º pagamento: ${F.F4.mov.length}`,
      F.F4.webhook.body.result === 'paga_a_conciliar' && F.F4.depois.status === 'paga' && F.F4.depois.received_cents === F.F4.fatura.total_cents && F.F4.lanc.paid_cents === F.F4.fatura.total_cents && F.F4.mov.length === 0,
      `a baixa à mão não cancela o Pix em aberto (o cliente ainda consegue pagar de novo); os ${reais(F.F4.fatura.total_cents)} do 2º pagamento ficam no gateway sem lançamento no Financeiro/Caixa até alguém devolver — regra a decidir`);
  }
  if (F.F5?.cancelada) {
    C.confere('ON-14b. Cobrança cancelada some do gateway',
      `boleto de ${reais(F.F5.fatura.total_cents)}: cancelar sem motivo → ${F.F5.semMotivo}; com motivo → cobrança "${F.F5.cobr.status}", removida no gateway: ${F.F5.noGateway.deleted}; fatura continua "${F.F5.fim.status}"`,
      F.F5.semMotivo === 400 && F.F5.cobr.status === 'cancelada' && F.F5.noGateway.deleted === true && F.F5.fim.status === 'emitida');
  }

  // --------------------------------------------------------------------------------------- conta do gateway no Caixa
  const conta = (await P.diego.get('/api/caixa/contas')).list.find((a) => a.id === X.contaGateway);
  const movs = E.ler('SELECT amount_cents, gateway_ref FROM fin_movements WHERE account_id = ?', X.contaGateway);
  const auto = movs.filter((m) => m.gateway_ref); const manual = movs.filter((m) => !m.gateway_ref);
  const gw = G.asaas.cobrancas().filter((c) => !c.authorizeOnly);
  const recebidoGw = soma(gw.filter((c) => ['RECEIVED', 'CONFIRMED'].includes(c.status)), (c) => c.valueCents);
  const liquidoGw = soma(gw.filter((c) => ['RECEIVED', 'CONFIRMED'].includes(c.status)), (c) => c.netCents);
  const foraDoCaixa = (R.R2?.metade || 0) + (F.F4?.webhook ? F.F4.fatura.total_cents : 0) + (F.F5?.pagaDepois?.body?.result === 'paga_a_conciliar' ? F.F5.fatura.total_cents : 0);
  C.confere('ON-15. Conta do gateway no Caixa = entradas automáticas − estornos + baixas à mão',
    `entradas e estornos automáticos ${reais(soma(auto, (m) => m.amount_cents))} (${auto.length} movimentos) + baixa à mão do boleto com juros ${reais(soma(manual, (m) => m.amount_cents))} = ${reais(soma(movs, (m) => m.amount_cents))}; saldo da conta ${reais(conta?.balance_cents)}`,
    conta?.balance_cents === soma(movs, (m) => m.amount_cents),
    `no gateway (falso) ficaram ${reais(recebidoGw)} recebidos (líquido ${reais(liquidoGw)}): a diferença para o Caixa é ${reais(recebidoGw - (conta?.balance_cents || 0))} = pagamentos que a plataforma não baixou (${reais(foraDoCaixa)}: parcial da R2, duplicado da F4 e boleto cancelado pago da F5); e as tarifas (${reais(recebidoGw - liquidoGw)}) não são lançadas`);
  X.p2.gatewayFora = recebidoGw - (conta?.balance_cents || 0);

  // -------------------------------------------------------------------------------------------- caução no cartão
  const c1 = O.caucao.R1; const c6 = O.caucao.R6;
  if (c1?.fim) {
    C.confere('ON-16. Caução no cartão: pré-autorização, captura parcial e liberação',
      `R1: R$ 1.000,00 pré-autorizados (capturar antes de o cliente autorizar → ${c1.capturaAntes}); webhook de autorização → ${c1.autorizacao.body.result}; captura pela frota → ${c1.capturaPelaFrota}; acima do valor → ${c1.capturaAcima}; financeiro captura R$ 100,00 → "${c1.fim.status}", capturado ${reais(c1.fim.captured_cents)}; no gateway: ${c1.noGateway.status}, estornado ${reais(c1.noGateway.refundedCents)}. R6: R$ 800,00, segunda caução na mesma saída → ${c6?.segunda}; liberar pela frota → ${c6?.liberarPelaFrota}; financeiro libera → "${c6?.fim?.status}", removida no gateway: ${c6?.noGateway?.deleted}; capturar depois de liberar → ${c6?.capturarDepois}`,
      c1.capturaAntes === 409 && c1.autorizacao.body.result === 'caucao_autorizada' && c1.capturaPelaFrota === 403 && c1.capturaAcima === 400 && c1.fim.status === 'capturada_parcial' && c1.fim.captured_cents === 10000 && c1.noGateway.refundedCents === 90000 && c6?.segunda === 409 && c6?.liberarPelaFrota === 403 && c6?.fim?.status === 'liberada' && c6?.noGateway?.deleted === true && c6?.capturarDepois === 409,
      `a captura (R$ 100,00 "km excedente") não gera lançamento no Financeiro (${c1.lancamentos}) nem movimento no Caixa (${c1.movimentos}) e NÃO abate a fatura de encerramento: a fatura nº ${R.R1.fatura?.number} cobrou os ${reais(R.R1.fatura?.total_cents)} inteiros do fechamento — o cliente pagou o km excedente na fatura e teve R$ 100,00 capturados no cartão; regra a decidir`);
  }

  // ------------------------------------------------------------------------------------------------- quem pode
  C.confere('ON-17. Quem libera pagamento, gera cobrança e guarda a chave do gateway',
    `liberar o pagamento da reserva: atendente ${R.R1.checkoutPelaAtendente}, gerente comercial ${R.R1.checkoutPeloGerente}, financeiro 200; gerar Pix da fatura: atendente ${F.F1?.pelaAtendente}, financeiro 200 (segunda cobrança em aberto → ${F.F1?.segunda}); guardar a chave do gateway: financeiro ${O.chavePeloFinanceiro}, administrador 200; sem a chave a integração estava "${O.semChave.estado}"`,
    R.R1.checkoutPelaAtendente === 403 && R.R1.checkoutPeloGerente === 403 && F.F1?.pelaAtendente === 403 && F.F1?.segunda === 409 && O.chavePeloFinanceiro === 403 && O.semChave.estado === 'bloqueada',
    'o Gerente comercial aprova a reserva mas não libera o pagamento (permissão "pagamentos.liberar" está só no perfil do financeiro) — ver a matriz de perfis');
}
