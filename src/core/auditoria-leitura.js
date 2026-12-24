// Frente 201 (P-200b) — LEITURA COMUM DA AUDITORIA. Só apresentação: nada aqui grava nem muda a trilha (audit_log).
// O registro guarda a ação como código ("frota.vistoria_assinada"), a entidade como nome de tabela ("fleet_inspection") e o
// detalhe em JSON. Para quem atende, isso vira: "Frota · Vistoria assinada", "Vistoria" e uma lista "Campo: valor" com
// data em dd/mm/aaaa hh:mm (Cuiabá), dinheiro em R$ e sim/não. O texto técnico continua disponível (tela: "Ver detalhe
// técnico"; exportação: colunas técnicas no fim).
// Ordem de busca do nome: dicionário exato → nome do módulo + palavras do código com acento → nunca o código cru.

import { ACOES_202 } from './auditoria-acoes-202.js';
import { MODULOS_214, ACOES_214, PALAVRAS_214, ENTIDADES_214, CAMPOS_214, VALORES_214, VOCABULARIO_PT } from './auditoria-rotulos-214.js';
import { AJUSTES_218 } from './auditoria-rotulos-218.js';

const TZ = 'America/Cuiaba';

/** Nome de tela de cada módulo (o trecho antes do primeiro ponto da ação). */
export const MODULOS = {
  alcadas: 'Alçadas', alienacao: 'Financiamentos da frota', assistencia: 'Assistência 24h', atd: 'Atendimento', atendimento: 'Atendimento',
  backup: 'Cópia de segurança', bi: 'Indicadores', caixa: 'Caixa e bancos', cartoes: 'Cartões', caucao: 'Caução', compliance: 'Compliance',
  compras: 'Compras', contabil: 'Contabilidade', contrato: 'Contratos', contrato_publico: 'Contratos públicos', crm: 'Clientes (CRM)',
  desmob: 'Venda de veículos', despesas: 'Despesas', diretoria: 'Diretoria', docs: 'Documentos', email: 'E-mail', empresa: 'Empresa',
  empresa_ativa: 'Empresa em uso', estoque: 'Estoque', etica: 'Canal de ética', faturamento: 'Faturamento', financeiro: 'Financeiro',
  fiscal: 'Fiscal', fleet: 'Gestão de frotas (Fleet)', flow: 'Fluxos de atendimento', frota: 'Frota', ged: 'Arquivo de documentos',
  governanca: 'Governança', horas_uteis: 'Horário de funcionamento', integracoes: 'Integrações', integridade: 'Integridade',
  juridico: 'Jurídico', lgpd: 'LGPD', licenciamento: 'Licenciamento', licitacao: 'Licitações', lion: 'Lion (IA)', locacao: 'Locações',
  locavia186: 'Cadastros LOCAVIA', locavia187: 'Cadastros LOCAVIA', logistica: 'Logística', manutencao: 'Manutenção', marketing: 'Marketing',
  migracao: 'Migração de dados', multa: 'Multas', nf_entrada: 'Notas de entrada', nps: 'Pesquisa de satisfação', orcamento: 'Orçamento',
  p170: 'Patrimônio da frota', pagamento: 'Pagamentos', pagamentos: 'Pagamentos', painel: 'Painel', patrimonio: 'Patrimônio',
  portal: 'Portal do cliente', precificacao: 'Preços', precos: 'Preços', qualidade: 'Qualidade', rac: 'Locação diária', regional: 'Regionais',
  relatorios: 'Relatórios', reserva: 'Reservas', reservas: 'Reservas', rh: 'Pessoas (RH)', seguranca: 'Segurança', setor: 'Setores',
  sinistros: 'Sinistros', tarefa: 'Tarefas', tarefas: 'Tarefas', tarifa_calendario: 'Calendário de tarifas', unidade: 'Unidades',
  usuario: 'Usuários', venda_veiculo: 'Venda de veículos', webhook: 'Avisos automáticos (webhook)',
};

/** Ações com nome próprio de tela (as mais vistas). O que não está aqui é derivado do código — ver acaoLegivel(). */
export const ACOES = {
  'seguranca.auditoria_exportada': 'Segurança · Auditoria exportada',
  'seguranca.aparelho_novo': 'Segurança · Acesso por aparelho novo',
  'seguranca.perfil_aplicado': 'Segurança · Perfil de permissões aplicado',
  'seguranca.2fa_regra': 'Segurança · Regra da verificação em duas etapas alterada',
  'seguranca.2fa_exigencia_suspensa': 'Segurança · Exigência da verificação em duas etapas suspensa',
  'lgpd.dados_acessados': 'LGPD · Dados pessoais consultados',
  'usuario.criado': 'Usuários · Pessoa cadastrada',
  'empresa.alterada': 'Empresa · Dados alterados',
  'unidade.criada': 'Unidades · Unidade criada',
  'crm.cliente_criado': 'Clientes (CRM) · Cliente cadastrado',
  'reserva.criado': 'Reservas · Reserva criada',
  'reserva.cancelado': 'Reservas · Reserva cancelada',
  'reserva.decisao_aprovar': 'Reservas · Reserva aprovada',
  'contrato.emitido': 'Contratos · Contrato emitido',
  'contrato.dados_empresa': 'Contratos · Dados da empresa no contrato alterados',
  'locacao.fechamento': 'Locações · Fechamento calculado',
  'locacao.locacao_fechada': 'Locações · Locação fechada',
  'locacao.regras': 'Locações · Regras alteradas',
  'frota.saida': 'Frota · Saída do carro',
  'frota.saida_reserva': 'Frota · Saída do carro com reserva',
  'frota.saida_sem_reserva': 'Frota · Saída do carro sem reserva',
  'frota.devolucao': 'Frota · Devolução do carro',
  'frota.vistoria': 'Frota · Vistoria registrada',
  'frota.vistoria_assinada': 'Frota · Vistoria assinada',
  'frota.vistoria_cobranca_rascunho': 'Frota · Rascunho de cobrança da vistoria',
  'frota.multa_lancada': 'Frota · Multa lançada',
  'frota.veiculo_criado': 'Frota · Veículo cadastrado',
  'precos.veiculo': 'Preços · Preço do veículo alterado',
  'financeiro.lancamento': 'Financeiro · Lançamento criado',
  'financeiro.regua_etapa_criada': 'Financeiro · Etapa da régua de cobrança criada',
  'faturamento.fatura_emitida': 'Faturamento · Fatura emitida',
  'caixa.conta_criada': 'Caixa e bancos · Conta criada',
  'estoque.entrada': 'Estoque · Entrada',
  'estoque.item_criado': 'Estoque · Item cadastrado',
  'estoque.local_criado': 'Estoque · Local criado',
  'compras.requisicao': 'Compras · Requisição criada',
  'compras.pedido': 'Compras · Pedido de compra criado',
  'compras.aprovada': 'Compras · Requisição aprovada',
  'compras.enviada': 'Compras · Pedido enviado ao fornecedor',
  'compras.cotacao': 'Compras · Cotação registrada',
  'compras.cotacao_escolhida': 'Compras · Cotação escolhida',
  'alcadas.autoaprovada': 'Alçadas · Aprovada automaticamente (dentro da alçada)',
  'manutencao.os_aberta': 'Manutenção · Ordem de serviço aberta',
  'manutencao.os_execucao': 'Manutenção · Ordem de serviço em execução',
  'manutencao.orcamento': 'Manutenção · Orçamento registrado',
  'manutencao.orcamento_enviado': 'Manutenção · Orçamento enviado',
  'manutencao.orcamento_aprovado': 'Manutenção · Orçamento aprovado',
  'tarifa_calendario.config': 'Calendário de tarifas · Opções alteradas',
  'tarifa_calendario.data_criada': 'Calendário de tarifas · Data criada',
  'tarifa_calendario.padrao_dono': 'Calendário de tarifas · Padrão definido pelo dono',
  'locavia186.ocorrencia_negativa': 'Cadastros LOCAVIA · Ocorrência negativa registrada',
  'locavia186.tabela_criada': 'Cadastros LOCAVIA · Item de tabela criado',
  'alienacao.contrato_criado': 'Financiamentos da frota · Contrato criado',
  'alienacao.tipo_criado': 'Financiamentos da frota · Tipo criado',
  'alienacao.pagamentos_gerados': 'Financiamentos da frota · Parcelas geradas',
  'p170.rascunhos_gerados': 'Patrimônio da frota · Rascunhos de lançamento gerados',
  'fleet.master_criado': 'Gestão de frotas (Fleet) · Contrato-mestre criado',
  'fleet.contratos_gerados': 'Gestão de frotas (Fleet) · Contratos gerados',
  'fleet.pagamentos_incluido': 'Gestão de frotas (Fleet) · Pagamento incluído no contrato',
  'fleet.veiculos_incluido': 'Gestão de frotas (Fleet) · Veículo incluído no contrato',
  'fleet.servicos_incluido': 'Gestão de frotas (Fleet) · Serviço incluído no contrato',
  'fleet.itens_incluido': 'Gestão de frotas (Fleet) · Item incluído no contrato',
  'integracoes.credencial_gravada': 'Integrações · Credencial gravada',
  'integracoes.credencial_rotacionada': 'Integrações · Credencial substituída',
  'integracoes.credencial_revogada': 'Integrações · Credencial revogada',
};

// Frente 202 (P-201d): mais nomes próprios (src/core/auditoria-acoes-202.js traz só o texto; o módulo entra aqui).
for (const [codigo, texto] of Object.entries(ACOES_202)) {
  const mod = codigo.slice(0, codigo.indexOf('.'));
  if (!ACOES[codigo]) ACOES[codigo] = `${MODULOS[mod] || mod} · ${texto}`;
}
// Frente 214 (P-211d): o que ainda saía em inglês ou no infinitivo (src/core/auditoria-rotulos-214.js). O que já tinha nome continua valendo.
for (const [m, nome] of Object.entries(MODULOS_214)) if (!MODULOS[m]) MODULOS[m] = nome;
for (const [codigo, texto] of Object.entries(ACOES_214)) {
  const mod = codigo.slice(0, codigo.indexOf('.'));
  if (!ACOES[codigo]) ACOES[codigo] = `${MODULOS[mod] || mod} · ${texto}`;
}

// palavras dos códigos que precisam de acento ou são sigla (o resto sai como está escrito)
const PALAVRAS = {
  '2fa': 'verificação em duas etapas', acao: 'ação', alcada: 'alçada', alcadas: 'alçadas', anuncio: 'anúncio', apolice: 'apólice', aprovacao: 'aprovação',
  apuracao: 'apuração', aso: 'ASO', audiencia: 'audiência', autoaprovacao: 'aprovação automática', autoaprovada: 'aprovada automaticamente',
  autorizacao: 'autorização', avaliacao: 'avaliação', baloes: 'balões', beneficio: 'benefício', calendario: 'calendário', ciencia: 'ciência',
  classificacao: 'classificação', cnh: 'CNH', cnpj: 'CNPJ', cobranca: 'cobrança', codigo: 'código', codigos: 'códigos', combustivel: 'combustível',
  conciliacao: 'conciliação', concluida: 'concluída', concluido: 'concluído', conexao: 'conexão', conferencia: 'conferência', config: 'opções',
  contabil: 'contábil', cotacao: 'cotação', cpf: 'CPF', csv: 'CSV', decisao: 'decisão', depreciacao: 'depreciação', desmobilizacao: 'venda de veículo',
  devolucao: 'devolução', divergencia: 'divergência', eficacia: 'eficácia', email: 'e-mail', escritorio: 'escritório', excecao: 'exceção',
  excluida: 'excluída', excluido: 'excluído', execucao: 'execução', exigencia: 'exigência', exportacao: 'exportação', ferias: 'férias',
  formulario: 'formulário', importacao: 'importação', incluida: 'incluída', incluido: 'incluído', indicacao: 'indicação', indice: 'índice',
  infracao: 'infração', inventario: 'inventário', km: 'km', lancada: 'lançada', lancado: 'lançado', lancamento: 'lançamento', lancamentos: 'lançamentos',
  liberacao: 'liberação', locacao: 'locação', manutencao: 'manutenção', medicao: 'medição', medicoes: 'medições', mes: 'mês', movimentacao: 'movimentação',
  nc: 'não conformidade', nf: 'nota fiscal', nivel: 'nível', notificacao: 'notificação', nps: 'pesquisa de satisfação', numeracao: 'numeração',
  obrigacao: 'obrigação', obrigatorio: 'obrigatório', observacao: 'observação', oc: 'ordem de compra', ocorrencia: 'ocorrência', opcao: 'opção',
  opcoes: 'opções', orcamento: 'orçamento', orgao: 'órgão', os: 'ordem de serviço', padrao: 'padrão', parametros: 'parâmetros', pdf: 'PDF',
  pedagio: 'pedágio', periodo: 'período', permissoes: 'permissões', plantao: 'plantão', politica: 'política', pop: 'procedimento', preco: 'preço',
  precos: 'preços', prestacao: 'prestação', provisao: 'provisão', provisoes: 'provisões', quitacao: 'quitação', reclassificacao: 'reclassificação',
  referencia: 'referência', regua: 'régua', relatorio: 'relatório', renovacao: 'renovação', reposicao: 'reposição', requisicao: 'requisição',
  retencao: 'retenção', retencoes: 'retenções', reuniao: 'reunião', revisao: 'revisão', rodizio: 'rodízio', saida: 'saída', servico: 'serviço',
  servicos: 'serviços', simulacao: 'simulação', situacao: 'situação', sla: 'prazo de atendimento', sobreposicoes: 'sobreposições', socio: 'sócio',
  solicitacao: 'solicitação', substituicao: 'substituição', substituida: 'substituída', substituido: 'substituído', sugestoes: 'sugestões',
  tecnico: 'técnico', territorio: 'território', transferencia: 'transferência', uf: 'UF', usuario: 'usuário', usuarios: 'usuários', veiculo: 'veículo',
  veiculos: 'veículos', versao: 'versão', whatsapp: 'WhatsApp', xml: 'XML', qr: 'QR', ait: 'auto de infração', ip: 'IP', nao: 'não', numero: 'número',
  unica: 'única', unico: 'único', automatico: 'automático', automatica: 'automática', debito: 'débito', credito: 'crédito', endereco: 'endereço',
  proprietario: 'proprietário', restricao: 'restrição', sessao: 'sessão', sessoes: 'sessões', maximo: 'máximo', minimo: 'mínimo', historico: 'histórico',
  documentacao: 'documentação', desistencia: 'desistência', inicio: 'início', comemorativas: 'datas comemorativas', fds: 'fim de semana', movel: 'móvel',
  ate: 'até', mes_ref: 'mês', competencia: 'competência', vigencia: 'vigência', pendencia: 'pendência', analise: 'análise', aguardando: 'aguardando',
  responsavel: 'responsável', agencia: 'agência', bancaria: 'bancária', cartao: 'cartão', caucao: 'caução', juridico: 'jurídico', publico: 'público',
};
for (const [p, t] of Object.entries(PALAVRAS_214)) if (!(p in PALAVRAS)) PALAVRAS[p] = t; // 214
const maiuscula = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
/** "vistoria_assinada" → "vistoria assinada" (com acento nas palavras conhecidas). Nunca devolve sublinhado. */
export function palavras(codigo) {
  return String(codigo ?? '').split(/[_.\s]+/).filter(Boolean).map((p) => PALAVRAS[p.toLowerCase()] ?? p).join(' ');
}

/** Nome de tela da ação. Dicionário → "Módulo · Frase derivada". Nunca o código cru. */
export function acaoLegivel(action) {
  const a = String(action ?? '').trim();
  if (!a) return '—';
  if (ACOES[a]) return ACOES[a];
  const i = a.indexOf('.');
  const mod = i > 0 ? a.slice(0, i) : '';
  const resto = i > 0 ? a.slice(i + 1) : a;
  const frase = maiuscula(palavras(resto));
  if (!mod) return frase || '—';
  return `${MODULOS[mod] || maiuscula(palavras(mod))} · ${frase || 'Registro'}`;
}
/** Nome do módulo para o filtro "Ação contém" (lista de sugestões). */
export const moduloLegivel = (m) => MODULOS[m] || maiuscula(palavras(m));

/** Entidade (nome de tabela) → nome comum. */
const ENTIDADES = {
  audit_log: 'Auditoria', user: 'Pessoa da equipe', users: 'Pessoa da equipe', company: 'Empresa', legal_entity: 'Empresa (CNPJ)', unit: 'Unidade',
  customer: 'Cliente', customers: 'Cliente', reservation: 'Reserva', contract: 'Contrato', rent_closing: 'Fechamento da locação', invoice: 'Fatura',
  fin_entry: 'Lançamento financeiro', fin_account: 'Conta (caixa ou banco)', fin_dunning_step: 'Etapa da régua de cobrança', vehicle_category: 'Categoria de veículo',
  model: 'Modelo de veículo', fleet_vehicle: 'Veículo', vehicle: 'Veículo', fleet_use: 'Saída do carro', fleet_inspection: 'Vistoria', fleet_fine: 'Multa',
  fleet_work_order: 'Ordem de serviço', os: 'Ordem de serviço', stock_item: 'Item do estoque', stock_movement: 'Movimento do estoque', stock_location: 'Local do estoque',
  purchase: 'Pedido de compra', compra: 'Requisição de compra', tarifa_calendario: 'Calendário de tarifas', tarifa_calendario_data: 'Data do calendário de tarifas',
  lv186_occurrence: 'Ocorrência do cliente', lv186_lookup: 'Tabela de apoio', p170_alien_contracts: 'Financiamento de veículo', p170_alien_types: 'Tipo de financiamento',
  p170_fin_drafts: 'Rascunho de lançamento', fm_master: 'Contrato-mestre (Fleet)', fm_payments: 'Pagamento do contrato (Fleet)', fm_items: 'Item do contrato (Fleet)',
  fm_item_vehicles: 'Veículo do contrato (Fleet)', fm_item_services: 'Serviço do contrato (Fleet)', integration: 'Integração', lgpd_request: 'Pedido LGPD',
  bi_saved_report: 'Relatório salvo', saved_report: 'Relatório salvo', rent_extension: 'Prorrogação da locação', rent_swap: 'Troca de categoria',
  conversation: 'Conversa', message: 'Mensagem', task: 'Tarefa', document: 'Documento', supplier: 'Fornecedor', employee: 'Colaborador', session: 'Sessão',
  // 204: documentos enviados por e-mail (frente 203)
  ass_call: 'Chamado da Assistência 24h',
  doc_os: 'Ordem de serviço (e-mail)', doc_fechamento: 'Fechamento da locação (e-mail)', doc_contrato: 'Contrato (e-mail)', doc_multa: 'Carta de multa (e-mail)', doc_requisicao: 'Requisição ou pedido de compra (e-mail)',
};
for (const [e, nome] of Object.entries(ENTIDADES_214)) if (!ENTIDADES[e]) ENTIDADES[e] = nome; // 214
const PALAVRAS_EN = { vehicle: 'veículo', vehicles: 'veículos', customer: 'cliente', contract: 'contrato', contracts: 'contratos', payment: 'pagamento',
  payments: 'pagamentos', item: 'item', items: 'itens', service: 'serviço', services: 'serviços', entry: 'lançamento', account: 'conta', order: 'pedido',
  request: 'pedido', log: 'registro', rule: 'regra', rules: 'regras', type: 'tipo', types: 'tipos', user: 'pessoa', unit: 'unidade', stock: 'estoque',
  fine: 'multa', inspection: 'vistoria', closing: 'fechamento', draft: 'rascunho', drafts: 'rascunhos', lookup: 'tabela de apoio', occurrence: 'ocorrência',
  step: 'etapa', category: 'categoria', location: 'local', movement: 'movimento', work: 'serviço', supplier: 'fornecedor', quote: 'cotação', setting: 'opção', settings: 'opções' };
export function entidadeLegivel(entity) {
  const e = String(entity ?? '').trim();
  if (!e) return '';
  if (ENTIDADES[e]) return ENTIDADES[e];
  // sem nome próprio: tira o prefixo técnico do módulo (lv186_, p170_, fm_, fin_, rent_…) e traduz as palavras conhecidas
  const partes = e.split('_').filter(Boolean);
  if (partes.length > 1 && /^(lv\d+|p\d+|fm|fin|rent|fleet|crm|rh|lion|acc|ged|mkt|nf|gov|jur|bi)$/.test(partes[0])) partes.shift();
  return maiuscula(partes.map((p) => PALAVRAS_EN[p] ?? PALAVRAS[p] ?? p).join(' '));
}

// Frente 211: registro cujo "número" é um nome interno (os ajustes gravam a ÁREA: geral, chat_do_site, encaminhamento:3…).
// Devolve o nome comum da área; null quando o registro tem número de verdade (a tela escreve "nº N").
const AREAS_DE_AJUSTE = { geral: 'gerais', fiscalizacao: 'fiscalização', avisos: 'avisos automáticos', chat_do_site: 'chat do site', encaminhamento: 'encaminhamento' };
export function registroLegivel(entity, entityId) {
  const id = String(entityId ?? '').trim();
  if (!id || /^\d+$/.test(id)) return null;
  if (String(entity) === 'settings') {
    const [area, n] = id.split(':');
    const nome = AREAS_DE_AJUSTE[area] ?? palavras(area);
    return n && /^\d+$/.test(n) ? `${nome} (setor nº ${n})` : nome;
  }
  return null;
}

// ------------------------------------------------------------------ detalhe: "Campo: valor"
const CAMPOS = {
  name: 'Nome', nome: 'Nome', title: 'Título', titulo: 'Título', description: 'Descrição', descricao: 'Descrição', reason: 'Motivo', motivo: 'Motivo',
  justificativa: 'Justificativa', note: 'Observação', notes: 'Observações', obs: 'Observação', observacao: 'Observação', status: 'Situação', situacao: 'Situação',
  from: 'De', to: 'Para', de: 'De', para: 'Para', antes: 'Antes', depois: 'Depois', before: 'Antes', after: 'Depois', old: 'Antes', new: 'Depois',
  campos: 'Campos alterados', fields: 'Campos alterados', changed: 'Campos alterados', filtros: 'Filtros usados', linhas: 'Linhas', qtd: 'Quantidade',
  quantidade: 'Quantidade', qty: 'Quantidade', qty_milli: 'Quantidade', total: 'Total', total_cents: 'Valor total', amount_cents: 'Valor', valor_cents: 'Valor',
  value_cents: 'Valor', net_cents: 'Valor líquido', gross_cents: 'Valor bruto', price_cents: 'Preço', unit_cost_cents: 'Custo unitário', saldo_inicial_cents: 'Saldo inicial',
  discount_cents: 'Desconto', fee_cents: 'Taxa', wash_cents: 'Lavagem', wash_special_cents: 'Lavagem especial', fuel_eighth_cents: 'Combustível (por 1/8 de tanque)',
  late_tolerance_min: 'Tolerância de atraso (minutos)', due_date: 'Vencimento', vencimento: 'Vencimento', data: 'Data', date: 'Data', data_inicio: 'Data inicial',
  data_fim: 'Data final', start: 'Início', end: 'Fim', inicio: 'Início', fim: 'Fim', number: 'Número', numero: 'Número', code: 'Código', codigo: 'Código',
  tipo: 'Tipo', type: 'Tipo', kind: 'Tipo', modo: 'Modo', mode: 'Modo', origin: 'Origem', origem: 'Origem', channel: 'Canal', canal: 'Canal', audience: 'Para quem',
  plate: 'Placa', placa: 'Placa', vehicle_id: 'Veículo (nº)', customer_id: 'Cliente (nº)', user_id: 'Pessoa (nº)', unit_id: 'Unidade (nº)', unidade: 'Unidade (nº)',
  entity_id: 'Empresa (nº)', item_id: 'Item (nº)', quote_id: 'Cotação (nº)', reservation_id: 'Reserva (nº)', reserva: 'Reserva', contract_id: 'Contrato (nº)',
  contrato: 'Contrato', contratos: 'Contratos', invoice_id: 'Fatura (nº)', fin_entry: 'Lançamento financeiro (nº)', inspection: 'Vistoria (nº)', po_number: 'Pedido de compra (nº)',
  supplier: 'Fornecedor', fornecedor: 'Fornecedor', username: 'Usuário', perfil: 'Perfil', role: 'Papel', ip: 'Endereço de rede (IP)', aparelho: 'Aparelho',
  active: 'Ativo', ativo: 'Ativo', enabled: 'Ligado', ligado: 'Ligado', ligada: 'Ligada', cobranca: 'Gera cobrança', rascunho: 'Rascunho', fotos: 'Fotos',
  itens: 'Itens', cotacoes: 'Cotações', decisao: 'Decisão', regra: 'Regra', version: 'Versão', versao: 'Versão', master: 'Contrato-mestre (nº)', use: 'Saída do carro (nº)',
  ait: 'Auto de infração', sha256: 'Código de conferência do arquivo', largura: 'Largura', altura: 'Altura', com_documento: 'Com documento',
  depois_de_recusa: 'Depois de uma recusa', offset_days: 'Dias em relação ao vencimento', weekend_friday: 'Sexta conta como fim de semana', plate_optional: 'Placa opcional',
  nature_principal: 'Natureza do principal', nature_interest: 'Natureza dos juros', pct: 'Percentual', fds_pct: 'Acréscimo de fim de semana', feriados_pct: 'Acréscimo de feriado',
  comemorativas_pct: 'Acréscimo de data comemorativa', dias_semana: 'Dias da semana', datas: 'Datas', repetir: 'Repete todo ano', movel_de: 'Data móvel de', movel_ate: 'Data móvel até',
  exigir: 'Exigir de', tabela: 'Tabela', o_que: 'O que foi consultado', campo: 'Campo', email: 'E-mail', phone: 'Telefone', telefone: 'Telefone', doc: 'CPF/CNPJ',
  cpf: 'CPF', cnpj: 'CNPJ', km: 'Quilometragem', fuel: 'Combustível', formato: 'Formato', acao: 'Ação', entidade: 'Entidade', entidade_id: 'Nº do registro',
  actor_type: 'Quem fez', razao: 'Razão social', fantasia: 'Nome fantasia', cep: 'CEP', cidade: 'Cidade', city: 'Cidade', endereco: 'Endereço', address: 'Endereço', uf: 'UF', state: 'UF', ate: 'Até', competencia: 'Competência', period: 'Período', periodo: 'Período', mes: 'Mês', year: 'Ano', ano: 'Ano', count: 'Quantidade',
  created: 'Criados', updated: 'Atualizados', skipped: 'Ignorados', errors: 'Erros', error: 'Erro', erro: 'Erro', file: 'Arquivo', arquivo: 'Arquivo', size: 'Tamanho',
};
for (const [c, nome] of Object.entries(CAMPOS_214)) if (!CAMPOS[c]) CAMPOS[c] = nome; // 214
CAMPOS.chaves = 'Ajustes alterados'; // 218 (P-217c): "Chaves" é o nome técnico; na locadora, chave é a do carro
/** 218: nome de tela de um ajuste salvo ("hours_enabled" → "Avisar quem escreve fora do horário"). Mantém o "(trocada)" das chaves de acesso. */
export function ajusteLegivel(chave) {
  const m = /^(.*?)( \(trocada\))?$/.exec(String(chave ?? ''));
  return (AJUSTES_218[m[1]] ?? campoLegivel(m[1])) + (m[2] || '');
}
const CAMPOS_EN = { ...PALAVRAS_EN, amount: 'valor', value: 'valor', date: 'data', due: 'vencimento', days: 'dias', day: 'dia', id: 'nº', count: 'quantidade', total: 'total',
  name: 'nome', number: 'número', cost: 'custo', price: 'preço', net: 'líquido', gross: 'bruto', paid: 'pago', late: 'atraso', fee: 'taxa', discount: 'desconto', start: 'início',
  end: 'fim', at: 'em', by: 'por', status: 'situação', reason: 'motivo', plate: 'placa', phone: 'telefone', active: 'ativo', limit: 'limite', min: 'mínimo', max: 'máximo',
  ids: 'números', new: 'novo', old: 'anterior', notes: 'observações', kind: 'tipo', fuel: 'combustível', deposit: 'caução', daily: 'diária', rate: 'tarifa', month: 'mês' };
/** Nome do campo: dicionário → palavras do nome (sem sufixo técnico), em português quando conhecidas. */
export function campoLegivel(chave) {
  const k = String(chave ?? '');
  if (CAMPOS[k]) return CAMPOS[k];
  const base = k.replace(/_(cents|milli|pct)$/, '');
  const partes = base.split(/[_\s]+/).filter(Boolean);
  const id = partes.length > 1 && partes.at(-1) === 'id';
  if (id) partes.pop();
  const txt = partes.map((p) => PALAVRAS[p.toLowerCase()] ?? CAMPOS_EN[p.toLowerCase()] ?? p).join(' ');
  return maiuscula(txt || k) + (id ? ' (nº)' : '');
}

// códigos de situação/tipo que aparecem como valor (o resto é derivado: sublinhado vira espaço, com acento)
const VALORES = {
  agent: 'Atendente', admin: 'Administrador', admins: 'Administradores', user: 'Pessoa', lion: 'Lion (IA)', system: 'Sistema', gateway: 'Gateway',
  conta_corrente: 'Conta corrente', whatsapp: 'WhatsApp', email: 'E-mail', csv: 'CSV', xlsx: 'Excel', pdf: 'PDF', fixa: 'Fixa', movel: 'Móvel',
  locacao: 'Locação', alienacao: 'Financiamento', fleet: 'Gestão de frotas (Fleet)', saida: 'Saída', devolucao: 'Devolução', desistencia: 'Desistência', ocorrencia_negativa: 'Ocorrência negativa', aguardando_qr: 'Aguardando leitura do QR Code',
};
for (const [v, nome] of Object.entries(VALORES_214)) if (!VALORES[v]) VALORES[v] = nome; // 214
const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const BOOL = new Set(['active', 'ativo', 'enabled', 'ligado', 'ligada', 'weekend_friday', 'plate_optional', 'cobranca', 'rascunho', 'repetir', 'obrigatorio', 'obrigatoria']);
// 216 (P-212e): os formatadores são criados UMA vez. `valor.toLocaleString('pt-BR', opções)` monta um formatador novo a
// cada chamada (era 80% do tempo da exportação da Auditoria: 10 mil linhas, 1,9 s); `formatador.format(valor)` devolve
// exatamente o mesmo texto (é a definição de toLocaleString com as mesmas opções).
const FMT_DINHEIRO = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const FMT_NUMERO = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 3 });
const FMT_DATA_HORA = new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const dinheiro = (c) => FMT_DINHEIRO.format(Number(c) / 100);
const numero = (n) => FMT_NUMERO.format(Number(n));
const dataHora = (d) => FMT_DATA_HORA.format(d).replace(',', '');
/** Momento gravado em segundos → "dd/mm/aaaa hh:mm" no horário de Cuiabá. */
export const quandoLegivel = (seg) => (seg ? dataHora(new Date(Number(seg) * 1000)) : '');

// campos cujo texto é um nome próprio/identificador digitado: não ganham maiúscula nem acento
const LITERAL = new Set(['username', 'usuario', 'login', 'email', 'code', 'codigo', 'name', 'nome', 'file', 'arquivo', 'sha256', 'ip', 'plate', 'placa']);
function textoLegivel(s, k = '') {
  let m;
  if ((m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s))) return `${m[3]}/${m[2]}/${m[1]}`;
  if ((m = /^(\d{4})-(\d{2})$/.exec(s)) && Number(m[2]) >= 1 && Number(m[2]) <= 12) return `${m[2]}/${m[1]}`;
  if ((m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/.exec(s))) {
    if (!m[6]) return `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]}`; // sem fuso: é hora local digitada
    const d = new Date(s.replace(' ', 'T')); if (!isNaN(d)) return dataHora(d);
  }
  if (LITERAL.has(k)) return s;
  if (VALORES[s]) return VALORES[s];
  if (/^[a-z]{3,24}$/.test(s)) return maiuscula(PALAVRAS[s] ?? s); // situação/tipo de uma palavra só: "solicitada" → "Solicitada"
  if (/^[a-z0-9]+(_[a-z0-9]+)+$/.test(s) && !/^[0-9a-f_]{24,}$/.test(s)) return maiuscula(palavras(s)); // código interno → frase
  return s;
}
/** Valor de um campo do detalhe, em leitura comum. `chave` decide dinheiro, percentual, sim/não e momento. */
export function valorLegivel(chave, v, nivel = 0) {
  const k = String(chave ?? '');
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'Sim' : 'Não';
  if (typeof v === 'number' || (typeof v === 'string' && /^-?\d+$/.test(v) && /_(cents|milli)$/.test(k))) {
    const n = Number(v);
    if (/(^|_)cents$/.test(k)) return dinheiro(n);
    if (/_milli$/.test(k)) return numero(n / 1000);
    if (/(^|_)pct$/.test(k)) return `${numero(n)}%`;
    if (BOOL.has(k) && (n === 0 || n === 1)) return n ? 'Sim' : 'Não';
    if (/(^|_)(at|em|ts|until|expires)$/.test(k) && n > 1e9 && n < 1e11) return dataHora(new Date(n * 1000));
    if (/(^|_)(at|em|ts)$/.test(k) && n >= 1e11 && n < 1e14) return dataHora(new Date(n));
    return /(^|_)(id|ids|numero|number|ano|year)$/.test(k) || !Number.isFinite(n) ? String(v) : numero(n);
  }
  if (typeof v === 'string') return textoLegivel(v.length > 400 ? `${v.slice(0, 400)}…` : v, k);
  if (Array.isArray(v)) {
    if (!v.length) return '—';
    if (k === 'dias_semana' && v.every((x) => Number.isInteger(x) && x >= 0 && x <= 6)) return v.map((x) => DIAS[x]).join(', ');
    if (k === 'chaves') return v.map((x) => (typeof x === 'string' ? ajusteLegivel(x) : valorLegivel('', x, nivel + 1))).join(', '); // 218
    if (/^(campos|fields|changed)$/.test(k)) return v.map((x) => (typeof x === 'string' ? campoLegivel(x) : valorLegivel('', x, nivel + 1))).join(', ');
    return v.slice(0, 30).map((x) => valorLegivel(k.replace(/s$/, ''), x, nivel + 1)).join(v.some((x) => x && typeof x === 'object') ? ' | ' : ', ') + (v.length > 30 ? ` … (mais ${v.length - 30})` : '');
  }
  if (typeof v === 'object') {
    const pares = Object.entries(v);
    if (!pares.length) return '—';
    if (nivel >= 3) return `${pares.length} campo(s)`;
    return pares.slice(0, 30).map(([c, x]) => `${campoLegivel(c)}: ${valorLegivel(c, x, nivel + 1)}`).join('; ');
  }
  return String(v);
}

/** Detalhe gravado (JSON ou texto) → lista [{ rotulo, valor }] para a tela. Texto solto vira um item só. */
export function detalheItens(detail) {
  if (detail === null || detail === undefined || detail === '') return [];
  let d = detail;
  if (typeof d === 'string') {
    const t = d.trim();
    if (/^[{[]/.test(t)) { try { d = JSON.parse(t); } catch { return [{ rotulo: 'Detalhe', valor: textoLegivel(t.slice(0, 400)) }]; } } else return [{ rotulo: 'Detalhe', valor: textoLegivel(t.slice(0, 400)) }];
  }
  if (d === null) return [];
  if (typeof d !== 'object') return [{ rotulo: 'Detalhe', valor: valorLegivel('', d) }];
  if (Array.isArray(d)) return d.length ? [{ rotulo: 'Itens', valor: valorLegivel('itens', d) }] : [];
  return Object.entries(d).map(([k, v]) => ({ rotulo: campoLegivel(k), valor: valorLegivel(k, v) }));
}
/** O mesmo detalhe numa linha só (exportação): "Campo: valor; Campo: valor". */
export const detalheTexto = (detail) => detalheItens(detail).map((i) => `${i.rotulo}: ${i.valor}`).join('; ');

// ------------------------------------------------------------------ 214 (P-211d): conferência dos nomes
// Devolvem as palavras do código que a tela mostraria sem tradução conhecida ([] = tudo em português).
// Servem ao teste test/214-e-auditoria-rotulos.test.js, que falha quando o código passa a gravar algo sem nome.
const conhecida = (p) => /^\d+$/.test(p) || p in PALAVRAS || VOCABULARIO_PT.has(p);
export function acaoSemNome(action) {
  const a = String(action ?? '').trim();
  if (!a || ACOES[a]) return [];
  const i = a.indexOf('.');
  const mod = i > 0 ? a.slice(0, i) : '';
  const faltam = (i > 0 ? a.slice(i + 1) : a).toLowerCase().split(/[_.\s]+/).filter(Boolean).filter((p) => !conhecida(p));
  if (mod && !MODULOS[mod]) faltam.unshift(`módulo ${mod}`);
  return faltam;
}
export const entidadeSemNome = (entity) => (!entity || ENTIDADES[String(entity)] ? [] : [String(entity)]);
export function campoSemNome(chave) {
  const k = String(chave ?? '');
  if (!k || CAMPOS[k]) return [];
  const partes = k.replace(/_(cents|milli|pct)$/, '').toLowerCase().split(/[_\s]+/).filter(Boolean);
  if (partes.length > 1 && partes.at(-1) === 'id') partes.pop();
  return partes.filter((p) => !conhecida(p) && !(p in CAMPOS_EN));
}
