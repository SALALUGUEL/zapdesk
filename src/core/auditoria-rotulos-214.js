// Frente 214 (P-211d) — o que ainda aparecia em inglês ou sem acento na Auditoria ("Tag nº 6", "Department", "Origins",
// "Etiqueta criar", "Hr leave"…). Só apresentação: a trilha gravada (audit_log) não muda.
//
// A lista saiu de duas fontes: (1) todas as chamadas de registro do código (ação e entidade escritas no próprio código) e
// (2) tudo o que a suíte de testes grava de verdade — 1.228 ações, 272 entidades e 901 campos de detalhe
// (test/214-auditoria-gravado.json). O teste test/214-e-auditoria-rotulos.test.js falha quando aparece ação, entidade
// ou campo novo que não tem nome próprio nem é formado só por palavras conhecidas em português.
//
// src/core/auditoria-leitura.js junta estes dicionários aos dele (o que já tinha nome próprio lá continua valendo).

/** Módulos (o trecho antes do ponto da ação) que não tinham nome de tela. */
export const MODULOS_214 = {
  ajustes: 'Ajustes', decisoes172: 'Decisões do dono', decisoes178: 'Decisões do dono', descontos: 'Descontos', disparo: 'Disparos',
  documento: 'Documento', etiqueta: 'Etiquetas', respostas_rapidas: 'Respostas rápidas', desmob: 'Venda de veículos', docs: 'Documentos',
};

/** Ações cujo nome derivado ficava truncado ou no infinitivo ("Etiqueta criar"). Só o texto depois do módulo. */
export const ACOES_214 = {
  'backup.restauracao_testada': 'Teste de restauração do backup feito pelo botão',
  'atendimento.etiqueta_criar': 'Etiqueta criada',
  'atendimento.motivo_criar': 'Motivo de encerramento criado',
  'atendimento.motivo_alterar': 'Motivo de encerramento alterado',
  'compras.mapa_importar': 'Mapa de cotação importado',
  'email.compartilhada_criar': 'Caixa compartilhada criada',
  'email.compartilhada_enviar': 'E-mail enviado pela caixa compartilhada',
  'email.conta_criar': 'Caixa de e-mail cadastrada',
  'email.conta_alterar': 'Caixa de e-mail alterada',
  'email.conta_desligar': 'Caixa de e-mail desligada',
  'email.enviar': 'E-mail enviado',
  'fleet.calcular': 'Valores do contrato calculados',
  'frota.desmobilizacao_proposta_aceitar': 'Proposta de venda do veículo aceita',
  'precificacao.lote_proposto': 'Reajuste de tarifa em lote proposto (nenhum preço mudou)', // 226
  'frota.documento_conta_pagar': 'Conta a pagar do documento do veículo lançada',
  'frota.taxa_conta_pagar': 'Conta a pagar da taxa do veículo lançada',
  'frota.venda_conta_receber': 'Conta a receber da venda do veículo lançada',
  'sinistros.apolice_conta_pagar': 'Conta a pagar do prêmio da apólice lançada',
  'ged.aviso_vencimento_rodar': 'Avisos de vencimento de documentos conferidos',
  'governanca.avisos_rodar': 'Avisos da governança conferidos',
  'lgpd.relatorio_titular': 'Relatório dos dados do titular gerado',
  'pagamentos.webhook_paga_a_conciliar': 'Pagamento confirmado pelo gateway — falta conciliar',
  'pagamento.webhook_pago_a_conciliar': 'Pagamento confirmado pelo gateway — falta conciliar',
  'webhook.criar': 'Aviso automático criado',
  'webhook.alterar': 'Aviso automático alterado',
  'webhook.reenviar': 'Aviso automático reenviado',
  'webhook.testar': 'Aviso automático testado',
  'reserva.decisao_rejeitar': 'Reserva rejeitada',
  'reserva.decisao_devolver_revisao': 'Reserva devolvida para revisão',
  'reserva.decisao_pedir_correcao': 'Correção pedida na reserva',
  'reserva.decisao_pedir_documentos': 'Documentos pedidos na reserva',
  'rh.avaliacao_auto': 'Autoavaliação registrada',
  'frota.grupo_subdescricao': 'Descrição complementar do grupo de veículos alterada',
  'fleet.fechar_ciclo': 'Ciclo de faturamento fechado',
  'fleet.reabrir_ciclo': 'Ciclo de faturamento reaberto',
  'webhook.rotacionar_segredo': 'Segredo do aviso automático trocado',
  'crm.clientes_exportados': 'Lista de clientes exportada',
  'financeiro.lancamentos_exportados': 'Lista de lançamentos exportada',
  'faturamento.multa_pagar_rascunho': 'Rascunho da conta a pagar de multa criado',
  'faturamento.multa_pagar_confirmada': 'Conta a pagar de multa lançada no Financeiro',
  'faturamento.multa_pagar_descartada': 'Rascunho da conta a pagar de multa descartado',
};

/** Palavras dos códigos (ações, campos e entidades): acento, sigla ou termo em inglês → português. */
export const PALAVRAS_214 = {
  // acento
  anonimizacao: 'anonimização', balcao: 'balcão', cartoes: 'cartões', certidao: 'certidão', comite: 'comitê', composicao: 'composição',
  comunicacao: 'comunicação', configuracoes: 'configurações', correcao: 'correção', declaracao: 'declaração', etica: 'ética',
  habilitacao: 'habilitação', horario: 'horário', ja: 'já', logistica: 'logística', modulos: 'módulos',
  patrimonio: 'patrimônio', preferencias: 'preferências', prorrogacao: 'prorrogação', questionario: 'questionário', rapidas: 'rápidas',
  recuperacao: 'recuperação', seguranca: 'segurança', sugestao: 'sugestão', uteis: 'úteis', governanca: 'governança', licitacao: 'licitação',
  licitacoes: 'licitações', precificacao: 'precificação', integracoes: 'integrações', apos: 'após', acoes: 'ações', alocacao: 'alocação',
  alteracao: 'alteração', alteracoes: 'alterações', aprovacoes: 'aprovações', area: 'área', carencia: 'carência', cenarios: 'cenários',
  ciclico: 'cíclico', cobrancas: 'cobranças', copia: 'cópia', copias: 'cópias', criterios: 'critérios', destinatarios: 'destinatários',
  diferenca: 'diferença', direcao: 'direção', divergencias: 'divergências', exercicio: 'exercício', forcado: 'forçado', frequencia: 'frequência',
  incluidos: 'incluídos', instancia: 'instância', integro: 'íntegro', maiuscula: 'maiúscula', minuscula: 'minúscula', metodo: 'método',
  minima: 'mínima', mudanca: 'mudança', obrigacoes: 'obrigações', obrigatoria: 'obrigatória', obrigatorios: 'obrigatórios', participacao: 'participação',
  pendencias: 'pendências', permissao: 'permissão', previsao: 'previsão', propria: 'própria', provisorio: 'provisório', proxima: 'próxima',
  proximos: 'próximos', qualificacao: 'qualificação', reemissao: 'reemissão', remocao: 'remoção', requisicoes: 'requisições', resolucao: 'resolução',
  serie: 'série', series: 'séries', ultima: 'última', ultimo: 'último', util: 'útil', validas: 'válidas', valido: 'válido', vinculo: 'vínculo',
  acessorio: 'acessório', alvara: 'alvará', autonomo: 'autônomo', civel: 'cível', colisao: 'colisão', critico: 'crítico', diaria: 'diária', diario: 'diário',
  disponivel: 'disponível', economico: 'econômico', eliminacao: 'eliminação', estagio: 'estágio', fiscalizacao: 'fiscalização', honorarios: 'honorários',
  imovel: 'imóvel', impossivel: 'impossível', inadimplencia: 'inadimplência', juridicos: 'jurídicos', licenca: 'licença', media: 'média', medio: 'médio',
  ocupacao: 'ocupação', oposicao: 'oposição', peticao: 'petição', possivel: 'possível', preparacao: 'preparação', previa: 'prévia', procuracao: 'procuração',
  prospeccao: 'prospecção', provavel: 'provável', reclamacao: 'reclamação', reu: 'réu', sucumbencia: 'sucumbência', suspensao: 'suspensão', tacografo: 'tacógrafo',
  temporario: 'temporário', transito: 'trânsito', transferencias: 'transferências', movimentacoes: 'movimentações', manutencoes: 'manutenções',
  alienacoes: 'financiamentos', desmobilizacoes: 'vendas de veículo', enderecos: 'endereços', analises: 'análises', aplicacao: 'aplicação', atuacao: 'atuação',
  crlv: 'CRLV', ipva: 'IPVA', irpj: 'IRPJ', irrf: 'IRRF', pis: 'PIS', cofins: 'COFINS', fgts: 'FGTS', igpm: 'IGP-M', ipca: 'IPCA', gnv: 'GNV', epi: 'EPI',
  clt: 'CLT', dre: 'DRE', kpi: 'indicador', ofx: 'OFX', rg: 'RG', tco: 'custo total', headcount: 'quadro de pessoal', delta: 'diferença',
  admissao: 'admissão', descricao: 'descrição', cuiaba: 'Cuiabá', bonus: 'bônus', endereco: 'endereço', oque: 'o que',
  // siglas e nomes próprios
  ia: 'IA', lgpd: 'LGPD', crm: 'CRM', rh: 'RH', abc: 'ABC', fipe: 'FIPE', pncp: 'PNCP', asaas: 'Asaas', dropbox: 'Dropbox', lion: 'Lion',
  cfop: 'CFOP', nfse: 'nota fiscal de serviço', iss: 'ISS', utm: 'UTM', xlsx: 'Excel', ged: 'arquivo de documentos', rac: 'locação diária',
  fleet: 'Fleet', locavia: 'LOCAVIA', bp: '(centésimos de %)', e2: '(centésimos)', e4: '(décimos de milésimo)', ppm: '(partes por milhão)',
  wa: 'WhatsApp', po: 'pedido de compra', h: 'horas', ms: 'milissegundos', tol: 'tolerância', equip: 'equipamento', pend: 'pendência',
  conf: 'conferência', recup: 'recuperado', inad: 'inadimplência', dist: 'distribuição', q: 'busca',
  // inglês → português
  faq: 'perguntas frequentes', login: 'acesso', feedback: 'retorno', checkout: 'pagamento on-line', master: 'contrato-mestre',
  webhook: 'aviso automático', backup: 'cópia de segurança', online: 'on-line', gateway: 'gateway de pagamento', flow: 'fluxo',
  admin: 'administrador', tag: 'etiqueta', tags: 'etiquetas', department: 'setor', departments: 'setores', origins: 'sites autorizados',
  added: 'incluídos', removed: 'retirados', moved: 'movidos', changes: 'alterações', changed: 'alterados', allow: 'permite', self: 'a própria pessoa',
  arrived: 'chegada', asking: 'pedido', debt: 'débito', benefit: 'benefício', billing: 'faturamento', brand: 'marca', business: 'negócio',
  charge: 'cobrança', claim: 'sinistro', class: 'classe', company: 'empresa', competence: 'competência', basis: 'base', counterparty: 'contraparte',
  deadline: 'prazo', delinquency: 'inadimplência', direction: 'sentido', disposal: 'venda do veículo', driver: 'condutor', employee: 'colaborador',
  event: 'evento', events: 'eventos', expected: 'previsto', done: 'conclusão', expense: 'despesa', nature: 'natureza', expiry: 'vencimento',
  alert: 'alerta', file: 'arquivo', generate: 'gerar', payable: 'conta a pagar', measurement: 'medição', generated: 'gerado',
  finished: 'conclusão', format: 'formato', freq: 'frequência', hearing: 'audiência', host: 'servidor', hour: 'hora', hours: 'horas',
  identifier: 'identificador', implement: 'implemento', import: 'importação', include: 'incluir', contact: 'contato', index: 'índice',
  label: 'rótulo', installments: 'parcelas', interval: 'intervalo', is: 'é', theft: 'roubo ou furto', loss: 'perda', applies: 'incide',
  key: 'chave', franchise: 'franquia', partial: 'parcial', last4: 'quatro últimos dígitos', leave: 'afastamento',
  ref: 'referência', level: 'nível', level1: 'nível 1', level2: 'nível 2', levels: 'níveis', licensee: 'licenciado', liters: 'litros',
  message: 'mensagem', method: 'forma', mime: 'tipo de arquivo', rentals: 'locações', tax: 'imposto', model: 'modelo', modules: 'módulos',
  months: 'meses', next: 'próximo', invoice: 'fatura', receipt: 'recibo', offer: 'oferta', on: 'ligado', organ: 'órgão', requires: 'exige',
  approval: 'aprovação', owner: 'proprietário', percent: 'percentual', page: 'página', party: 'parte', path: 'caminho', pattern: 'padrão',
  payoff: 'quitação', per: 'por', perm: 'permissão', permissions: 'permissões', plan: 'plano', policy: 'apólice', position: 'posição',
  previous: 'anterior', priority: 'prioridade', protocol: 'protocolo', provider: 'fornecedor do serviço', purchase: 'compra', recent: 'recente',
  over: 'acima de', avg: 'média', repeat: 'repetição', reservation: 'reserva', reverses: 'estorna', review: 'avaliação', rows: 'linhas',
  sale: 'venda', codes: 'códigos', shortcut: 'atalho', since: 'desde', first: 'primeira resposta', resolve: 'solução', sort: 'ordem',
  source: 'origem', stack: 'acumula', progressive: 'progressivo', target: 'meta', template: 'modelo', tolls: 'pedágios', updated: 'atualizado',
  valid: 'válido', until: 'até', window: 'janela', yellow: 'amarelo', green: 'verde', check: 'conferência',
  draft168: 'rascunho', base: 'base', cents: 'valor', cost: 'custo', center: 'centro', discount: 'desconto', fine: 'multa',
  // entidades
  attachment: 'anexo', attachments: 'anexos', amendment: 'aditivo', batch: 'lote', budget: 'orçamento', campaign: 'campanha', card: 'cartão',
  certificate: 'certificado', channel: 'canal', close: 'encerramento', coupon: 'cupom', document: 'documento', endpoint: 'destino',
  delivery: 'entrega', export: 'exportação', folder: 'pasta', goal: 'meta', group: 'grupo', holiday: 'feriado', inventory: 'inventário',
  mapping: 'mapeamento', meeting: 'reunião', notice: 'notificação', obligation: 'obrigação', opportunity: 'oportunidade', profile: 'perfil',
  provision: 'provisão', rating: 'avaliação', recurring: 'recorrente', referral: 'indicação', report: 'relatório', retention: 'retenção',
  revenue: 'receita', risk: 'risco', schedule: 'agenda', scenarios: 'cenários', season: 'temporada', segment: 'segmento', shift: 'turno',
  statement: 'extrato', line: 'linha', survey: 'pesquisa', table: 'tabela', tariff: 'tarifa', territory: 'território', tire: 'pneu',
  toll: 'pedágio', track: 'trilha', vacation: 'férias', waitlist: 'lista de espera', warranty: 'garantia', block: 'bloqueio', sales: 'vendas',
};

/** Entidades (nome de tabela gravado no registro) → nome comum. */
export const ENTIDADES_214 = {
  // contabilidade
  acc_account: 'Conta contábil', acc_closing: 'Fechamento contábil', acc_entry: 'Lançamento contábil', acc_export_batch: 'Lote de exportação contábil',
  acc_mapping: 'Mapeamento contábil', acc_provision_model: 'Modelo de provisão', acc_report: 'Relatório contábil', acc_settings: 'Opções da contabilidade',
  acc_wh_accounts: 'Contas das retenções',
  // alçadas, atendimento
  alc_level: 'Nível de alçada', alc_rule: 'Regra de alçada', atd_channel_hours: 'Horário do canal de atendimento', atd_channel_survey: 'Pesquisa de satisfação do canal',
  atd_close_reason: 'Motivo de encerramento', backup: 'Cópia de segurança', broadcast_optout: 'Descadastro de disparos', chat: 'Conversa',
  department: 'Setor', flow: 'Fluxo do robô', quick_reply: 'Resposta rápida', tag: 'Etiqueta', settings: 'Opções',
  // indicadores, orçamento
  bi_goal: 'Meta', bi_schedule: 'Envio agendado de relatório', budget: 'Orçamento', orcamento: 'Orçamento', report: 'Relatório', cost_center: 'Centro de custo',
  // empresa
  company_logo: 'Logo da empresa', company_setting: 'Opção da empresa', company_settings: 'Opções da empresa', entity_document: 'Documento da empresa (CNPJ)',
  regional: 'Regional', perm_profile: 'Perfil de permissões', diretoria: 'Painel da diretoria',
  // compliance e governança
  compliance_incident: 'Incidente de segurança', compliance_retention: 'Regra de guarda de dados', compliance_risk: 'Risco',
  gov_action: 'Ação da governança', gov_bid: 'Licitação', gov_certificate: 'Certidão', gov_contract: 'Contrato público', gov_ethics_case: 'Relato do canal de ética',
  gov_meeting: 'Reunião', gov_obligation: 'Obrigação', gov_settings: 'Opções da governança', licitacoes: 'Licitações',
  // contratos e reservas
  contract_amendment: 'Aditivo do contrato', contract_template: 'Modelo de contrato', reservation_attachment: 'Anexo da reserva', payment: 'Pagamento',
  gateway_charge: 'Cobrança no gateway de pagamento', billing_charge: 'Cobrança', price_season: 'Temporada de preços', category: 'Categoria',
  vehicle_model: 'Modelo de veículo', tarifa_acordo: 'Acordo de tarifa', rac_fechamento: 'Fechamento da locação', rac_tariff_agreement: 'Acordo de tarifa',
  rent_block: 'Bloqueio de disponibilidade', rent_category_change: 'Troca de categoria', rent_waitlist: 'Lista de espera', desconto: 'Desconto',
  desconto_comercial: 'Desconto comercial',
  // clientes
  crm_address: 'Endereço do cliente', crm_aux: 'Tabela de apoio do cliente', crm_condutor: 'Condutor', crm_contact: 'Contato do cliente',
  crm_driver_document: 'Documento do condutor', crm_segment: 'Segmento de clientes', crm_settings: 'Opções do CRM', customer_doc: 'Documento do cliente',
  customer_driver: 'Condutor do cliente', opportunity: 'Oportunidade', portal_access_request: 'Pedido de acesso ao portal', portal_account: 'Conta do portal',
  portal_request: 'Solicitação do portal',
  // e-mail
  email_account: 'Caixa de e-mail', email_message: 'E-mail',
  // financeiro
  despesa_equipe: 'Despesa da equipe', fin_agreement: 'Acordo de pagamento', fin_card: 'Cartão', fin_card_expense: 'Despesa do cartão',
  fin_card_invoice: 'Fatura do cartão', fin_category: 'Categoria financeira', fin_dunning_config: 'Opções da régua de cobrança',
  fin_expense_request: 'Pedido de despesa', fin_late_rules: 'Regras de multa e juros', fin_movement: 'Movimento de caixa ou banco',
  fin_recon_rule: 'Regra de conciliação', fin_recurring: 'Lançamento recorrente', fin_scenarios: 'Cenários do fluxo de caixa',
  fin_statement_line: 'Linha do extrato', fine_payable_draft: 'Rascunho da conta a pagar de multa', receipt: 'Recibo',
  // faturamento e fiscal
  faturamento: 'Faturamento', invoice_draft: 'Rascunho de fatura', invoice_item: 'Item da fatura', invoice_nf: 'Nota fiscal da fatura',
  fiscal_assessment: 'Apuração de imposto', fiscal_obligation: 'Obrigação fiscal', fiscal_payment: 'Guia de imposto', fiscal_revenue_type: 'Tipo de receita',
  fiscal_service_note: 'Nota fiscal de serviço', fiscal_table: 'Tabela fiscal', fiscal_wh_rule: 'Regra de retenção', nf_entrada: 'Nota de entrada',
  // frota
  fleet_checklist: 'Checklist do veículo', fleet_claim: 'Sinistro', fleet_cost_import: 'Importação de custos da frota', fleet_deposit: 'Caução',
  fleet_disposal: 'Venda de veículo', fleet_exit_auth: 'Autorização de saída', fleet_fueling: 'Abastecimento', fleet_inspection_settings: 'Opções da vistoria',
  fleet_insurance_policy: 'Apólice de seguro', fleet_logistics: 'Entrega ou recolha', fleet_pm_plan: 'Plano de manutenção preventiva', fleet_recall: 'Recall',
  fleet_review_batch: 'Lote de revisão', fleet_tax: 'Taxa do veículo', fleet_tax_type: 'Tipo de taxa do veículo', fleet_tax_value: 'Valor da taxa do veículo',
  fleet_tire: 'Pneu', fleet_toll: 'Pedágio', fleet_vehicle_doc: 'Documento do veículo', fleet_warranty: 'Garantia', multa: 'Multa', work_order: 'Ordem de serviço',
  inventario: 'Inventário',
  // Fleet (contratos de frota)
  fm_attachment: 'Anexo do contrato (Fleet)', fm_billing: 'Faturamento do contrato (Fleet)', fm_billing_group: 'Grupo de faturamento (Fleet)',
  fm_contract: 'Contrato (Fleet)', fm_measurement: 'Medição (Fleet)', fm_people: 'Pessoa do contrato (Fleet)', fm_tariff: 'Tarifa (Fleet)',
  // arquivo de documentos
  ged_document: 'Documento do arquivo', ged_folder: 'Pasta do arquivo', ged_template: 'Modelo de documento',
  // pessoas (RH)
  hr_checklist_item: 'Item do checklist de pessoal', hr_checklist_template: 'Modelo de checklist de pessoal', hr_collective_vacation: 'Férias coletivas',
  hr_dev_action: 'Ação de desenvolvimento', hr_document: 'Documento do colaborador', hr_employee: 'Colaborador', hr_export: 'Exportação da folha',
  hr_hour_bank: 'Banco de horas', hr_issued_item: 'Item entregue ao colaborador', hr_leave: 'Afastamento ou férias', hr_month_closing: 'Fechamento do mês (RH)',
  hr_position: 'Cargo', hr_request: 'Solicitação de pessoal', hr_review: 'Avaliação de desempenho', hr_review_cycle: 'Ciclo de avaliação',
  hr_review_form: 'Formulário de avaliação', hr_role_change: 'Mudança de cargo', hr_schedule: 'Escala', hr_shift: 'Turno', hr_time_import: 'Importação de ponto',
  // jurídico
  legal_case: 'Processo', legal_file: 'Arquivo do processo', legal_holiday: 'Feriado forense', legal_notice: 'Notificação', legal_notice_send: 'Envio de notificação',
  legal_template: 'Modelo de documento jurídico', legal_third_contract: 'Contrato com terceiro',
  // licenciamento
  lic_document: 'Documento do licenciado', lic_licensee: 'Licenciado', lic_plan: 'Plano de licenciamento', lic_territory: 'Território',
  // Lion e cadastros LOCAVIA
  lion_assist: 'Conversa com o assistente Lion', lion_faq: 'Pergunta frequente', lv186_infraction: 'Infração (tabela)', lv187_fine_template: 'Modelo de carta de multa',
  lv187_quote_map: 'Mapa de cotação', lv187_supplier_request: 'Pedido ao fornecedor', lv187_tariff: 'Tarifa',
  // migração
  migr_attachment: 'Anexo migrado', migr_attachments: 'Anexos migrados', migr_batch: 'Lote de migração', migr_mapping: 'Mapeamento da migração',
  // marketing
  mkt_campaign: 'Campanha', mkt_coupon: 'Cupom', mkt_coupon_use: 'Uso de cupom', mkt_editorial: 'Pauta de conteúdo', mkt_nps_settings: 'Opções da pesquisa de satisfação',
  mkt_origin: 'Origem do cliente', mkt_referral: 'Indicação', mkt_referral_program: 'Programa de indicação', mkt_report: 'Relatório de marketing', mkt_send: 'Envio de marketing',
  // patrimônio da frota e da empresa
  p170_claim_types: 'Tipo de sinistro', p170_expense_groups: 'Grupo de despesa', p170_nf_entries: 'Nota fiscal de entrada', p170_op_natures: 'Natureza de operação',
  p170_sale_types: 'Tipo de venda', p170_services: 'Serviço (tabela)', p170_units: 'Unidade de medida', p170_vehicle_classes: 'Classe de veículo',
  p170_vehicle_sales: 'Venda de veículo', price_batch: 'Reajuste de tarifa em lote', pat_asset: 'Bem do patrimônio', pat_category: 'Categoria do patrimônio', pat_depr: 'Depreciação', pat_inventory: 'Inventário do patrimônio',
  pat_report: 'Relatório do patrimônio',
  // qualidade
  qa_certificate: 'Certificado de treinamento', qa_external: 'Treinamento externo', qa_material: 'Material de treinamento', qa_nonconformity: 'Não conformidade',
  qa_pop: 'Procedimento', qa_track: 'Trilha de treinamento',
  // estoque e compras
  stock_abc_settings: 'Opções da curva ABC', stock_count: 'Contagem de inventário', supplier_rating: 'Avaliação do fornecedor',
  // avisos automáticos
  wh_delivery: 'Entrega de aviso automático', wh_endpoint: 'Destino de aviso automático',
};

/** Campos do detalhe cujo nome derivado ficava estranho. */
export const CAMPOS_214 = {
  origins: 'Sites autorizados', added: 'Incluídos', removed: 'Retirados', moved: 'Movidos', changes: 'Alterações', department_id: 'Setor (nº)',
  admin_fee_cents: 'Taxa administrativa', admin_fee_kind: 'Tipo da taxa administrativa', admin_fee_mode: 'Modo da taxa administrativa', admin_fee_value: 'Valor da taxa administrativa',
  allow_self: 'Permite aprovar o próprio pedido', arrived_at: 'Chegada em', asking: 'Valor pedido', auto_debt: 'Bloqueio automático por débito',
  base_label: 'Nome da base', base_month: 'Mês-base', benefit: 'Benefício', billing: 'Faturamento', brand: 'Marca', business_rule: 'Regra de negócio',
  cents: 'Valor', charge: 'Cobrança do cliente', claim_id: 'Sinistro (nº)', class_id: 'Classe (nº)', company_id: 'Empresa (nº)', competence_basis: 'Base da competência',
  conf_check: 'Conferência do checklist', conf_check_date: 'Data da conferência do checklist', conf_equip: 'Conferência dos equipamentos', conf_equip_date: 'Data da conferência dos equipamentos',
  cost_center: 'Centro de custo', cost_cents: 'Custo', cost_id: 'Custo (nº)', counterparty_doc: 'CPF/CNPJ da contraparte', counterparty_name: 'Nome da contraparte',
  deadline_id: 'Prazo (nº)', debt_days: 'Dias de débito', delinquency_days: 'Dias de inadimplência', direction: 'Sentido', disposal: 'Venda do veículo',
  dist_max: 'Distribuição máxima', dist_mode: 'Modo de distribuição', doc_pattern: 'Padrão do documento', draft168: 'Rascunho', driver: 'Condutor', due_day: 'Dia do vencimento',
  employee_id: 'Colaborador (nº)', end_date: 'Data final', event: 'Evento', event_id: 'Evento (nº)', events: 'Eventos', expected_done_date: 'Conclusão prevista',
  expense_nature: 'Natureza da despesa', expiry_alert_days: 'Dias de aviso antes do vencimento', file_id: 'Arquivo (nº)', fin_entry_id: 'Lançamento financeiro (nº)',
  final_cost_cents: 'Custo final', fine_admin_fee_bp: 'Taxa administrativa da multa (centésimos de %)', fine_generate_payable: 'Multa gera conta a pagar ao órgão',
  fine_payment_discount_bp: 'Desconto no pagamento da multa (centésimos de %)', finished_at: 'Concluído em', format: 'Formato',
  freq_a_days: 'Frequência da classe A (dias)', freq_b_days: 'Frequência da classe B (dias)', freq_c_days: 'Frequência da classe C (dias)',
  generate_measurement: 'Gera medição', generated_id: 'Gerado (nº)', hash: 'Código de conferência', hearing_id: 'Audiência (nº)', host: 'Servidor',
  hour_end: 'Hora final', hour_start: 'Hora inicial', identifier: 'Identificador', implement: 'Implemento', import_id: 'Importação (nº)', include_contact: 'Inclui o contato',
  index_kind: 'Tipo de índice', index_label: 'Nome do índice', installments: 'Parcelas', interval_days: 'Intervalo (dias)', is_claim: 'É sinistro', is_theft: 'É roubo ou furto',
  is_total_loss: 'É perda total', iss_applies: 'Incide ISS', key: 'Chave', km_franchise_partial: 'Franquia de km proporcional', label: 'Nome', last4: 'Quatro últimos dígitos',
  late_hours_rule: 'Regra de horas de atraso', leave_id: 'Afastamento (nº)', legal_ref: 'Base legal', level1_id: 'Nível 1 (nº)', level2_id: 'Nível 2 (nº)', levels: 'Níveis',
  licensee_id: 'Licenciado (nº)', liters_milli: 'Litros', max_discount_pct_e2: 'Desconto máximo (centésimos de %)', max_km: 'Km máximo', max_months: 'Meses (máximo)',
  message_id: 'Mensagem (nº)', method: 'Forma', mime: 'Tipo de arquivo', min_rentals: 'Mínimo de locações', min_tax_cents: 'Imposto mínimo', model: 'Modelo', model_id: 'Modelo (nº)',
  modules: 'Módulos', months: 'Meses', next_base: 'Próxima base', next_invoice: 'Próxima fatura', next_receipt: 'Próximo recibo', offer: 'Oferta', on: 'Ligado', organ: 'Órgão',
  os_requires_approval: 'Ordem de serviço exige aprovação', owner_percent: 'Percentual do proprietário', page: 'Página', party_id: 'Parte (nº)', path: 'Caminho', pattern: 'Padrão',
  payment_method: 'Forma de pagamento', payoff_cents: 'Valor de quitação', payoff_date: 'Data da quitação', pct_a: 'Percentual da classe A', pct_b: 'Percentual da classe B',
  pct_bp: 'Percentual (centésimos de %)', pct_e2: 'Percentual (centésimos)', pct_e4: 'Percentual (décimos de milésimo)', pdf_sha256: 'Código de conferência do PDF',
  pend_multas: 'Pendência de multas', pend_multas_date: 'Data da pendência de multas', per_page: 'Itens por página', perm: 'Permissão', permissions: 'Permissões', plan_id: 'Plano (nº)',
  pncp_id: 'Número no PNCP', po: 'Pedido de compra', policy_number: 'Número da apólice', position: 'Posição', previous: 'Anterior', priority: 'Prioridade', protocol: 'Protocolo',
  provider: 'Fornecedor do serviço', purchase_id: 'Compra (nº)', purchase_type: 'Tipo de compra', q: 'Busca', rate_ppm: 'Taxa (partes por milhão)', receipt_id: 'Recibo (nº)',
  recent_over_avg_pct: 'Recente acima da média', ref: 'Referência', remocao_equip: 'Remoção de equipamentos', remocao_equip_date: 'Data da remoção de equipamentos',
  repeat_min: 'Repetir a cada (minutos)', reservation: 'Reserva', restricao_vendas_date: 'Data da restrição de vendas', reverses_id: 'Estorna o lançamento (nº)', review: 'Avaliação', rows: 'Linhas',
  sale_type_id: 'Tipo de venda (nº)', service_codes: 'Códigos de serviço', shortcut: 'Atalho', since: 'Desde', sla_first_min: 'Prazo da primeira resposta (minutos)',
  sla_resolve_min: 'Prazo de solução (minutos)', sort: 'Ordem', source: 'Origem', stack_progressive: 'Acumula de forma progressiva', start_date: 'Data inicial', target: 'Meta',
  template_id: 'Modelo (nº)', tol_km_max: 'Tolerância de km (máxima)', tol_km_min: 'Tolerância de km (mínima)', tol_months_max: 'Tolerância de meses (máxima)',
  tol_months_min: 'Tolerância de meses (mínima)', tolls: 'Pedágios', updated_at: 'Atualizado em', updated_by: 'Atualizado por', user_ids: 'Pessoas (nº)', utm: 'Marcação de campanha (UTM)',
  valid_from: 'Válido desde', valid_until: 'Válido até', vehicle: 'Veículo', vehicles: 'Veículos', virtual_plate: 'Placa provisória', voucher: 'Voucher', wa_anexo: 'Anexo no WhatsApp',
  window_days: 'Janela (dias)', work_order_id: 'Ordem de serviço (nº)', xlsx: 'Excel', yellow_green: 'Amarelo e verde', criado_at: 'Criado em', bloqueio_min: 'Bloqueio (minutos)',
  credito_min: 'Crédito mínimo', debito_min: 'Débito mínimo', descanso_min: 'Descanso (minutos)', inatividade_min: 'Inatividade (minutos)', senha_min: 'Tamanho mínimo da senha',
  espera_h: 'Espera (horas)', dias_tol: 'Dias de tolerância', valor_tol_cents: 'Tolerância de valor', juros_mes_bp: 'Juros ao mês (centésimos de %)', multa_bp: 'Multa (centésimos de %)',
  limite_e2: 'Limite (centésimos)', inad: 'Inadimplência', recup: 'Recuperado', oque: 'O que', cfop: 'CFOP', fipe: 'FIPE', ms: 'Tempo (milissegundos)', sulco_um: 'Sulco (micrômetros)',
  identificar_nfse: 'Identificar a nota fiscal de serviço', lgpd_prazo_interno_dias: 'Prazo interno da LGPD (dias)', feriados_cuiaba: 'Feriados de Cuiabá',
  horas_uteis_atendimento_sla: 'Horas úteis no prazo do atendimento', horas_uteis_governanca_sla: 'Horas úteis no prazo da governança',
  horas_uteis_fiscal_sugestao: 'Horas úteis na sugestão do fiscal', horas_uteis_licitacoes_sugestao: 'Horas úteis na sugestão das licitações',
  modulo: 'Módulo', auto: 'Automático', debito_auto: 'Débito automático', periodo1: 'Período 1', periodo2: 'Período 2', delta_milli: 'Diferença', link: 'Link',
  alerta_login: 'Alerta de acesso', conta_pagar: 'Conta a pagar', ok: 'Deu certo', com_busca: 'Com texto de busca', so_carteira: 'Só a própria carteira',
};

/** Valores (códigos de situação, tipo ou sim/não em inglês) que apareciam crus. */
export const VALORES_214 = {
  enabled: 'Ligado', disabled: 'Desligado', true: 'Sim', false: 'Não', department: 'Setor', departments: 'Setores', tag: 'Etiqueta', tags: 'Etiquetas',
  access_token: 'Chave de acesso', api_key: 'Chave de acesso', api_token: 'Chave de acesso', webhook_secret: 'Segredo do aviso automático', password: 'Senha',
  users: 'Pessoas da equipe', vehicles: 'Veículos', upload: 'Arquivo enviado', setup: 'Configuração inicial', sandbox: 'Ambiente de teste', login: 'Acesso',
  html: 'HTML', logs: 'Registros', fm_contract: 'Contrato (Fleet)', pct: 'Percentual', ok: 'Deu certo',
  origins: 'Sites autorizados', settings: 'Ajustes', draft: 'Rascunho', pending: 'Pendente', approved: 'Aprovado', rejected: 'Rejeitado', open: 'Aberto',
  closed: 'Fechado', paid: 'Pago', sent: 'Enviado', failed: 'Falhou', customer: 'Cliente', supplier: 'Fornecedor', manual: 'Manual', online: 'On-line',
};

/**
 * Palavras em português que aparecem nos códigos e saem como estão (sem acento a pôr). O teste usa esta lista para
 * saber que um nome derivado está todo em português; palavra nova fora daqui e dos dicionários faz o teste falhar.
 */
export const VOCABULARIO_PT = new Set(`a abastecimento aberta aberto abertos abono aceita aceite aceito acessados acesso acima acionada acompanhada acordo
adendo adiada adiantado aditivo administrativa afastamento agendada agendado agendamentos agrupado ajustado ajustados ajuste ajustes alerta alertas alocado
alterada alteradas alterado alterados altura alvo ambiente analisado andamento anexado anexo anexos ano anonimizado antecipado anterior antes anulada apagada
apagado aparelho aplicada aplicadas aplicado aplicados aprovada aprovadas aprovado aprovados arquivada arquivado arquivo arquivos assinada assinado assinatura
assistente assunto ata atalhos atendimento atividade ativa ativo atraso atual atualizado atualizados auditoria autor autorizada autorizado avaliado avaliador
avisado avisados aviso avisos avulsa baixa baixada baixadas baixado banco barata base bem bens blocos bloqueado bloqueio bloquear bruto busca cadastrada
cadastrado caixa campanha campo campos canais canal cancelada canceladas cancelado cancelamento captura cargo carregada carregadas carregado carro carros
carta carteira caso categoria categorias cego celular centro certificado chave chaves checagem checklist ciclo ciente cifra classificado cliente clientes
coisa colaborador colaboradores coletivas coluna colunas com comarca comparativo compartilhada compartilhado compliance compra compras comprovante concedido
conciliado conciliar concluida condutor conferida conferidos confidencial configurada configurado configurados confirmada confirmadas confirmado confirmou
conflitos consentimento conserto consolidada conta contador contagem contagens contas contato contestadas contratinhos contrato contratos convertida convite
copiadas corrigida criada criadas criado criados cumprida cumprido cupom curto custo da dados data datas de definida definido denunciante desativada
desativado desbloqueado desbloqueio descadastro descartada descartado descartados desconectado desconhecida desconsolidada desconto descontos desengatado
desfavoritado desfecho desfeita desfeito desligada desligado desligamento desmarcado desmontado despacho despesa despesas desprezada despublicado destino
destinos detalhe devolvida devolvido dia dias diretoria disparo divergente do documento documentos dono duplicada duplicadas duplicado editada editadas editado
em emitida emitidas emitido empenho empresa encaminhou encargos encerrada encerradas encerrado encerramento engatado entrada entregue entrou enviada enviado
enviados envio equipamento equipamentos equipe era errado erro erros escala escolhida escolhidos escondida escopo espera especial estimativa estoque estornada
estornado estorno estornos etapa etapas etiqueta etiquetas evento exige existiam expediente expira expirada exportada exportadas exportado exportados externo
extra extrato faixas falhas falhou faltas fase fatura faturada faturamento faturas favoritado fechada fechado fechamento feita feitas feitos feriado feriados
fidelidade fila fim finalidade financeiro fiscal fixo fonte fontes fora forma formas formato fornecedor fornecedores foto fotos frota ganho garantia gasto
gerada geradas gerado gerados gerenciar gerou gestor glosa gravada gravados gravidade grupo grupos guarda guardadas guia hora horas ignorada ignorado ignorados
imobilizado impedidos implemento importada importado importados importaria impressa impresso inadimplente inatividade inativo incidente incorreta indenizado
indicado indicador indicadores informada informado iniciado inicial interna interno investido item itens janela jornada juros largura leitura letra liberada
liberado licenciado licenciamento lidas lido ligada ligado ligaria limite linha linhas links livre local lote mais mantidas manuais manual mapa mapeamento marcada
marcado margem marketing materiais material matriz medido membros menor mensagem mercado meses meta metas migrada minutos modelo modelos modo modos montado
motivo motorista movimentado movimento mudou multa multas nacionais natureza negado negativa negativo nome nota nova novas novo novos nunca ocultos online
oportunidade oportunidades origem original outra outras pagador pagamento pagamentos paga pago painel papel par para parcela parcelas parcial parte partes
partidas pasta pastas patrimonial pausada pedida pedido pelo pendentes perfil pergunta pessoas placa planilha plano pneu pneus ponto pontos por portabilidade
portador portal posterior prazo precadastro preenchidas premissas preparada preparado prestador prevista previstos preventiva principal problemas procedimento
processo programa programadas proposta proposto publicado pulados qualidade quantas quantidade quebrado quitado rascunho rascunhos rateio reaberta reaberto
reajuste reativado recalculado recall recapado recapagem receber recebida recebido recebimento receita receitas recibo recibos reclassificada recorrente recuperado
recurso recusa recusada recusadas recusado recusados reembolsado reembolso regime regional registrada registrado registro regra regras rejeitada relato remarcada
removida removido removidos renomeada repasse repetidas repetidos replicada reprovada reprovado reserva reservado reservas resolvida respondido resposta respostas
restantes restauradas restaurada restaurado restaurados restrito resultado resultados resumo retida retido retificada retirada retirado retirados retomada retorno
revertido revezamento revisada revisado revogada revogado revogados riscado risco rota rotacionada royalties royalty saiu saldo salva salvas salvo segmento segredo
seguidos selecionados sem semana seminovos senha servidor setor setores sincronizado sinistro sinistros sobras solicitado soma substitui substituiu sugeridas
sugerido suspensa suspenso tabela tabelas tamanho tanque tarefa tarefas tarifa taxa tela temporada tentativas terceiro terceiros termo testemunhas teto texto tinha
tipo tipos titular tomada total transferida transferido trator tributo trilha troca trocada trocou turno um unidade unidades unidos usada usado usados uso vale
valor veiculo veiculos vencida vencido vencimento venda vendas vendedor vendido ver verificado via vida vista visto vistoria visualizada visualizado zerada
modulo credencial executado link pesquisa teste cidades como depois encontrados incluir na no protocolo validade auto
aba abertos acesso adendo aplicativo conta fatura numero documento aplicados encerradas existiam inativo meses plano recusados dia saldo curto dias fatura
informado tarefa aberta whatsapp responsavel registro canal comprovante valido mudanca par permissao aparelho endereco tamanho modo vendas restaurados origem
liberada restaurada antes mudou novo fim numero cobranca situacao reaberta cliente unidade placa motivo custo anterior desligamento valor descricao`.split(/\s+/).filter(Boolean));
