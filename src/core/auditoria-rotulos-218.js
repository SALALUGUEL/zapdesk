// Frente 218 (P-217c) — Auditoria: o registro "Ajustes · Alterados" mostrava o nome técnico de cada ajuste salvo
// ("Chaves: Horas enabled, Menu text"). O registro (src/core/integridade.js) guarda só QUAIS ajustes mudaram, pelo nome
// que o campo tem no formulário; aqui cada um ganha o nome que a pessoa lê na tela. Só apresentação: a trilha gravada
// (audit_log) não muda. src/core/auditoria-leitura.js usa esta lista na linha "Ajustes alterados" do detalhe.
// Ajuste novo sem nome aqui faz falhar test/218-a-auditoria-ajustes.test.js (que lê as rotas dos ajustes no código).

/** Nome de tela de cada ajuste salvo em Ajustes (geral, robô, fiscalização, avisos, chat do site e setores). */
export const AJUSTES_218 = {
  // Ajustes › IA e geral
  company_context: 'Informações da empresa para a IA', sign_messages: 'Assinar as mensagens com o nome do atendente', include_groups: 'Mostrar mensagens de grupos no painel',
  privacy_mode: 'Modo privado', read_receipts: 'Confirmação de leitura', anthropic_api_key: 'Chave da API da IA', ai_model: 'Modelo da IA',
  // Ajustes › Robô e mensagens automáticas
  menu_enabled: 'Mostrar o menu de setores', menu_text: 'Texto do menu de setores', msg_dept_chosen: 'Mensagem depois de escolher o setor',
  hours_enabled: 'Avisar quem escreve fora do horário', hours: 'Dias e horário de atendimento', msg_after_hours: 'Mensagem fora do horário',
  msg_handoff_closed: 'Mensagem de transferência fora do horário', closing_enabled: 'Enviar mensagem ao finalizar o atendimento', msg_closing: 'Mensagem de encerramento',
  rating_enabled: 'Pedir nota ao finalizar (pesquisa de satisfação)', msg_rating: 'Pergunta da pesquisa de satisfação', msg_rating_thanks: 'Agradecimento da pesquisa de satisfação',
  google_review_enabled: 'Convidar o cliente a avaliar no Google', google_review_url: 'Link da avaliação no Google', google_review_min: 'Nota mínima para pedir avaliação no Google',
  msg_google_review: 'Mensagem do pedido de avaliação no Google', welcome_enabled: 'Responder automaticamente (sem menu de setores)', msg_welcome: 'Mensagem de boas-vindas',
  lunch_enabled: 'Avisar quem escreve no horário de almoço', lunch_start: 'Início do almoço', lunch_end: 'Fim do almoço', msg_lunch: 'Mensagem do horário de almoço',
  closing_warn_enabled: 'Avisar que o expediente está acabando', closing_warn_minutes: 'Minutos do aviso de fim de expediente', msg_closing_warn: 'Mensagem do aviso de fim de expediente',
  auto_close_enabled: 'Encerrar as conversas no fim do expediente', wait_alert_minutes: 'Minutos para alertar cliente esperando', maint_destination: 'Destino dos pedidos de manutenção',
  // Ajustes › Fiscalização
  sup_enabled: 'Enviar alertas para o WhatsApp do supervisor', sup_ai_eval: 'A IA avalia cada atendimento finalizado', sup_daily: 'Resumo diário da equipe', sup_phone: 'WhatsApp do supervisor',
  sup_ai_min: 'Nota da IA que gera alerta', sup_rating_max: 'Nota do cliente que gera alerta', sup_wait_minutes: 'Minutos de espera que geram alerta', sup_daily_hour: 'Hora do resumo diário',
  // Ajustes › Avisos automáticos
  hour_start: 'Horário de início dos envios', hour_end: 'Horário de fim dos envios', kinds: 'Tipos de aviso',
  // Ajustes › Chat do site (e o "ligado" dos avisos)
  enabled: 'Ligado', title: 'Título', greeting: 'Saudação', color: 'Cor', origins: 'Sites autorizados',
  // Ajustes › Setores (grupo e responsável)
  prefixo: 'Prefixo do protocolo', grupo_jid: 'Grupo do WhatsApp', responsavel: 'Responsável', responsavel_contato: 'WhatsApp do responsável',
};
