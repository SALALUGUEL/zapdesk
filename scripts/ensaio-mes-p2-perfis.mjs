// Frente 208 — ENSAIO GERAL, 2ª parte: PERFIS PRONTOS (P-207k). Uma pessoa com cada perfil-modelo de Segurança tenta
// cada tarefa do dia a dia; sai a matriz "tarefa → quem consegue". NADA é mudado nas permissões (decisão do dono).
// As LEITURAS são feitas de verdade. As GRAVAÇÕES são tentadas com um pedido que não grava nada (número que não existe
// ou dados em branco): quem não tem a permissão recebe 403 "Sem permissão"; quem tem passa da porta e recebe a recusa
// dos dados (400/404/409) — é assim que se sabe quem pode sem sujar o ensaio. Dados 100% fictícios.
import { ts, DIA } from './ensaio-mes-apoio.mjs';

export const PERFIS = [
  // chave do perfil-modelo, usuário, nome da coluna
  ['atendente', 'ana.atendente', 'Atendente'],
  ['crm_somente_ver', 'caio.consulta', 'CRM: somente ver'],
  ['balcao', 'beto.balcao', 'Balcão'],
  ['comercial', 'cida.comercial', 'Comercial'],
  ['gerente_comercial', 'bruno.gerente', 'Gerente comercial'],
  ['financeiro', 'diego.financeiro', 'Financeiro'],
  ['gerente_financeiro', 'gina.gerfin', 'Gerente financeiro'],
  ['frota', 'carla.frota', 'Frota'],
  ['gestor', 'gil.gestor', 'Gestor'],
  ['diretoria', 'dora.diretoria', 'Diretoria'],
  ['admin', 'admin', 'Administrador'],
];

/** As tarefas do dia a dia. [grupo, tarefa, método, caminho, corpo]. */
export function tarefas(X, alheio) {
  const carro = X.carro.p1.id; const N = 999999;
  const fechada = X.loc.find((l) => l.fatura)?.resv || N; // locação já encerrada: pedir de novo não grava nada
  const os = X.os?.id || X.os?.[0]?.id || N;
  const q = { model_id: X.mod.popular.id, start_at: ts('2027-03-02', '09:00'), end_at: ts('2027-03-02', '09:00') + 2 * DIA, km_package: '300', protection: 'prata', customer_id: X.cli[1].id };
  return [
    ['Atendimento e vendas', 'Ver os pedidos de reserva', 'GET', '/api/lion/reservations'],
    ['Atendimento e vendas', 'Fazer uma cotação', 'POST', '/api/lion/quote', q],
    ['Atendimento e vendas', 'Abrir um pedido de reserva', 'POST', '/api/lion/reservations', {}],
    ['Atendimento e vendas', 'Aprovar um pedido de reserva', 'POST', `/api/lion/reservations/${N}/decision`, { decision: 'aprovar', justification: 'Conferido' }],
    ['Atendimento e vendas', 'Gerar o link de pagamento da reserva (Pix/cartão)', 'POST', `/api/lion/reservations/${N}/checkout`, {}],
    ['Atendimento e vendas', 'Cancelar um pedido de reserva aberto por outra pessoa', 'POST', `/api/lion/reservations/${alheio || fechada}/cancel`, {}],
    ['Atendimento e vendas', 'Ver o cadastro de clientes', 'GET', '/api/crm/customers'],
    ['Atendimento e vendas', 'Cadastrar ou corrigir um cliente', 'POST', '/api/crm/customers', {}],
    ['Atendimento e vendas', 'Ver os contratos', 'GET', '/api/contracts'],
    ['Atendimento e vendas', 'Emitir o contrato da locação', 'POST', '/api/contracts', { reservation_id: N }],
    ['Balcão e pátio', 'Ver a frota (onde está cada carro)', 'GET', '/api/frota/veiculos'],
    ['Balcão e pátio', 'Registrar a saída do carro (entrega ao cliente)', 'POST', `/api/frota/veiculos/${carro}/saida`, {}],
    ['Balcão e pátio', 'Registrar a devolução do carro', 'POST', `/api/frota/usos/${N}/devolucao`, {}],
    ['Balcão e pátio', 'Fazer a vistoria (saída ou devolução)', 'POST', `/api/frota/veiculos/${carro}/vistorias`, {}],
    ['Balcão e pátio', 'Ver a prévia do fechamento da locação', 'POST', `/api/rent/reservas/${fechada}/fechamento/simular`, { returned_at: ts('2027-01-31', '09:00'), lavagem: '', extras: [] }],
    ['Balcão e pátio', 'Fechar a locação (km, combustível, avarias)', 'POST', `/api/rent/reservas/${N}/fechamento`, {}],
    ['Balcão e pátio', 'Segurar a caução no cartão na retirada', 'POST', `/api/frota/caucao/saida/${N}/cartao`, { valor: '100,00' }],
    ['Balcão e pátio', 'Cobrar (capturar) parte da caução', 'POST', `/api/frota/caucao/${N}/capturar`, { valor: '10,00', motivo_tipo: 'avaria', motivo: 'Teste' }],
    ['Frota', 'Cadastrar um carro', 'POST', '/api/frota/veiculos', {}],
    ['Frota', 'Abrir uma ordem de serviço na oficina', 'POST', '/api/manutencao/os', {}],
    ['Frota', 'Lançar uma multa de trânsito', 'POST', '/api/frota/multas', {}],
    ['Frota', 'Aprovar o orçamento de uma ordem de serviço', 'POST', `/api/manutencao/os/${N}/aprovar`, {}],
    ['Frota', 'Pedir uma compra (peça, material)', 'POST', '/api/compras/pedidos', {}],
    ['Frota', 'Aprovar um pedido de compra', 'POST', `/api/compras/pedidos/${N}/aprovar`, {}],
    ['Frota', 'Ver os sinistros', 'GET', '/api/sinistros/resumo'],
    ['Frota', 'Ver o lucro por carro (rentabilidade)', 'GET', '/api/frota/rentabilidade?de=2027-01-01&ate=2027-01-31'],
    ['Financeiro', 'Ver as contas a receber e a pagar', 'GET', '/api/financeiro/lancamentos'],
    ['Financeiro', 'Dar baixa em um recebimento', 'POST', `/api/caixa/baixar/${N}`, {}],
    ['Financeiro', 'Ver as faturas', 'GET', '/api/faturamento/faturas'],
    ['Financeiro', 'Emitir fatura', 'POST', '/api/faturamento/lote', {}],
    ['Financeiro', 'Gerar Pix/boleto de uma fatura', 'POST', `/api/pagamentos/faturas/${N}/cobrancas`, { tipo: 'pix' }],
    ['Financeiro', 'Cancelar uma fatura', 'POST', `/api/faturamento/faturas/${N}/cancelar`, { reason: 'Teste de permissão' }],
    ['Financeiro', 'Estornar a baixa de uma fatura', 'POST', `/api/faturamento/faturas/${N}/estornar-baixa`, { reason: 'Teste de permissão' }],
    ['Financeiro', 'Lançar a conta a pagar da multa ao órgão', 'POST', `/api/faturamento/multas/${N}/conta-pagar`, {}],
    ['Financeiro', 'Ver os saldos das contas e do caixa', 'GET', '/api/caixa/contas'],
    ['Financeiro', 'Ver a fila de pagamentos online a conciliar', 'GET', '/api/lion/payments/conciliacao'],
    ['Financeiro', 'Ver a régua de cobrança', 'GET', '/api/cobranca/regua'],
    ['Financeiro', 'Fazer um acordo com cliente em atraso', 'POST', '/api/cobranca/acordos', {}],
    ['Financeiro', 'Gerar as contas fixas do mês (recorrentes)', 'POST', '/api/financeiro/recorrentes/gerar', { month: '2020-01' }],
    ['Financeiro', 'Aprovar o reajuste anual de uma conta fixa', 'POST', `/api/financeiro/reajustes/${N}/aprovar`, {}],
    ['Fleet (frota para empresas)', 'Ver os contratos de frota', 'GET', '/api/fleet-master/masters'],
    ['Fleet (frota para empresas)', 'Criar um contrato de frota', 'POST', '/api/fleet-master/masters', {}],
    ['Fleet (frota para empresas)', 'Calcular a medição do mês', 'POST', '/api/fleet-master/calcular', { contracts: [] }],
    ['Fleet (frota para empresas)', 'Fechar o mês do contrato', 'POST', '/api/fleet-master/fechar', { contracts: [] }],
    ['Fleet (frota para empresas)', 'Gerar o rascunho da fatura mensal', 'POST', '/api/fleet-master/faturar', { contracts: [] }],
    ['Fleet (frota para empresas)', 'Aprovar o rascunho (emite a fatura)', 'POST', `/api/fleet-master/faturas/${N}/aprovar`, {}],
    ['Gestão', 'Ver os indicadores (BI)', 'GET', '/api/bi/indicadores?from=2027-01-01&to=2027-01-31'],
    ['Gestão', 'Ver o painel da Diretoria', 'GET', '/api/diretoria/painel?periodo=mes&mes=2027-01'],
    ['Gestão', 'Ver a Contabilidade (balancete, DRE)', 'GET', '/api/contabil/balancete?from=2027-01-01&to=2027-01-31'],
    ['Gestão', 'Fechar o mês na Contabilidade', 'POST', '/api/contabil/periodos/fechar', {}],
    ['Gestão', 'Ver os alertas de integridade', 'GET', '/api/integridade'],
    ['Gestão', 'Ver quem tem acesso a quê (Segurança)', 'GET', '/api/seguranca/perfis'],
  ];
}

/** Cria as pessoas que faltam: uma por perfil-modelo (as cinco da 1ª parte já existem). */
export async function garantirPessoas(E) {
  const adm = E.de('admin');
  const existentes = new Set((await adm.get('/api/users')).map((u) => u.username));
  for (const [perfil, username, nome] of PERFIS) {
    if (existentes.has(username)) continue;
    await adm.post('/api/users', { name: `${nome} (ensaio)`, username, password: 'Ensaio@Mes2026', role: 'agent', phone: `65999990${100 + PERFIS.findIndex((p) => p[1] === username)}` });
    const id = (await adm.get('/api/users')).find((u) => u.username === username).id;
    await adm.post(`/api/seguranca/usuarios/${id}/aplicar-perfil`, { perfil });
  }
}

/** Devolve a matriz "tarefa → quem consegue". */
export async function matrizDePerfis(E, X, log = () => {}) {
  const adm = E.de('admin');
  const modelos = (await adm.get('/api/seguranca/perfis')).modelos;
  await garantirPessoas(E);
  // um pedido aberto pelo administrador (para a tarefa "cancelar o pedido de outra pessoa"); sai cancelado no fim
  const cli = X.cli[2];
  const alheio = (await adm.tenta('POST', '/api/lion/reservations', { model_id: X.mod.sedan.id, start_at: ts('2027-03-09', '09:00'), end_at: ts('2027-03-09', '09:00') + 2 * DIA, km_package: '300', protection: 'prata', fees: [], customer_id: cli.id, customer_name: cli.name, customer_doc: cli.doc, customer_phone: cli.phone, pickup_mode: 'loja', pickup_unit_id: X.un.cba, return_mode: 'loja', return_unit_id: X.un.cba })).body?.id;
  const T = tarefas(X, alheio);
  const linhas = [];
  for (const [grupo, tarefa, metodo, caminho, corpo] of T) {
    const linha = { grupo, tarefa, metodo, caminho, st: {} };
    for (const [perfil, username] of PERFIS) {
      const r = await E.de(username).tenta(metodo, caminho, corpo);
      linha.st[perfil] = r.status; if (r.body?._texto && /Cannot (GET|POST)/.test(r.body._texto)) linha.rotaErrada = true;
      if (perfil === 'admin') linha.adminCode = r.body?.code || null;
    }
    linha.pode = Object.fromEntries(PERFIS.map(([p]) => [p, linha.st[p] !== 403 && linha.st[p] !== 401]));
    linhas.push(linha);
    log(`  ${tarefa}: ${PERFIS.map(([p]) => `${p}=${linha.st[p]}`).join(' ')}`);
  }
  if (alheio) await adm.tenta('POST', `/api/lion/reservations/${alheio}/cancel`, { justification: 'Pedido de teste da matriz de perfis', reason: 'Pedido de teste da matriz de perfis' });
  return { perfis: PERFIS.map(([chave, username, nome]) => ({ chave, username, nome, permissoes: modelos.find((m) => m.key === chave)?.permissions?.length ?? null })), modelos: modelos.map((m) => m.key), linhas };
}

/** A matriz em Markdown (✔ consegue · — não consegue). */
export function matrizMd(M) {
  const cab = `| Tarefa do dia a dia | ${M.perfis.map((p) => p.nome).join(' | ')} |\n|---|${M.perfis.map(() => ':-:').join('|')}|`;
  let grupo = null; const out = [cab];
  for (const l of M.linhas) {
    if (l.grupo !== grupo) { grupo = l.grupo; out.push(`| **${grupo}** | ${M.perfis.map(() => '').join(' | ')} |`); }
    out.push(`| ${l.tarefa} | ${M.perfis.map((p) => (l.pode[p.chave] ? '✔' : '—')).join(' | ')} |`);
  }
  return out.join('\n');
}

/** Conferência dos perfis prontos: a matriz e o que ela mostra (nada é mudado nas permissões). */
export async function conferirPerfis(E, X, C, log) {
  log('\n== Conferência: perfis prontos de acesso (matriz tarefa → quem consegue)');
  const M = (X.p2.perfis = await matrizDePerfis(E, X));
  const col = (k) => M.linhas.filter((l) => l.pode[k]).length;
  const testados = M.perfis.filter((p) => p.chave !== 'admin').map((p) => p.chave);
  C.confere('PF-1. Todos os perfis prontos de Segurança foram testados',
    `perfis prontos na tela de Segurança: ${M.modelos.length} (${M.modelos.join(', ')}); testados: ${testados.length}, mais o administrador; ${M.linhas.length} tarefas do dia a dia`,
    M.modelos.every((k) => testados.includes(k)) && !M.linhas.some((l) => l.rotaErrada), M.linhas.filter((l) => l.rotaErrada).map((l) => l.caminho).join(', '));
  C.confere('PF-2. O administrador consegue todas as tarefas', `${col('admin')} de ${M.linhas.length}`, col('admin') === M.linhas.length);
  const soAdmin = M.linhas.filter((l) => testados.every((k) => !l.pode[k]));
  X.p2.soAdmin = soAdmin.map((l) => l.tarefa);
  C.confere('PF-3. Tarefas que nenhum perfil pronto consegue (só o administrador)', `${soAdmin.length}: ${soAdmin.map((l) => l.tarefa).join('; ')}`, true, 'informativo: vai para a proposta de ajuste dos perfis (P-207k); nada foi mudado');
  const grava = (l) => l.metodo !== 'GET' && !/prévia|cotação/.test(l.tarefa);
  const dir = M.linhas.filter((l) => grava(l) && l.pode.diretoria).map((l) => l.tarefa);
  const padrao = M.linhas.filter((l) => grava(l) && l.pode.atendente).map((l) => l.tarefa);
  C.confere('PF-4. Diretoria é só leitura: não grava nada além do que todo funcionário grava',
    `gravações que a Diretoria consegue: ${dir.join('; ') || 'nenhuma'}; as de todo atendente: ${padrao.join('; ')}`,
    dir.every((t) => padrao.includes(t)));
  const de = (k, t) => M.linhas.find((l) => l.tarefa.startsWith(t))?.pode[k];
  C.confere('PF-5. A matriz confirma o que o mês mostrou na prática',
    `Balcão fecha a locação (${de('balcao', 'Fechar a locação') ? 'sim' : 'não'}) mas não registra a saída do carro (${de('balcao', 'Registrar a saída') ? 'sim' : 'não'}); Frota registra a saída (${de('frota', 'Registrar a saída') ? 'sim' : 'não'}) mas não fecha a locação (${de('frota', 'Fechar a locação') ? 'sim' : 'não'}); Gerente comercial aprova o pedido (${de('gerente_comercial', 'Aprovar um pedido') ? 'sim' : 'não'}) mas não gera o link de pagamento (${de('gerente_comercial', 'Gerar o link') ? 'sim' : 'não'}); Financeiro gera o link (${de('financeiro', 'Gerar o link') ? 'sim' : 'não'}) mas não aprova o pedido (${de('financeiro', 'Aprovar um pedido') ? 'sim' : 'não'})`,
    de('balcao', 'Fechar a locação') && !de('balcao', 'Registrar a saída') && de('frota', 'Registrar a saída') && !de('frota', 'Fechar a locação') && de('gerente_comercial', 'Aprovar um pedido') && !de('gerente_comercial', 'Gerar o link') && de('financeiro', 'Gerar o link') && !de('financeiro', 'Aprovar um pedido'));
  log('\n' + matrizMd(M) + '\n');
  log(`Tarefas por perfil: ${M.perfis.map((p) => `${p.nome} ${col(p.chave)}/${M.linhas.length}`).join(' · ')}`);
}
