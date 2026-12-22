# Pendências e aprovações

Tudo o que está bloqueado por algo externo. Cada linha diz o que falta, quem resolve e o impacto (coluna "Bloqueia"). O resto do projeto segue em paralelo. Quando a dependência for resolvida, a tarefa volta para `MISSOES.md`.

| ID | O que falta | Quem resolve | Bloqueia | Situação |
|---|---|---|---|---|
| P-01 | Documento detalhado do **escopo SAL** "previamente definido" (subsetores e funcionalidades de cada módulo). Hoje o catálogo usa a lista da Missão Mestra. | Dono: colocar o arquivo em `sal/escopo/` ou colar no chat | Detalhamento do catálogo; o % real | aberta |
| P-02 | Habilitar a integração contínua no GitHub. O token desta sessão pode não ter permissão para criar workflows; se o push do `.github/workflows` falhar, o dono adiciona o arquivo pelo site do GitHub. | Dono | CI no GitHub | **resolvida em 16/12/2026**: o workflow foi aceito e roda com sucesso |
| P-03 | Formato da numeração SAL: o primeiro contrato de uma base é `3218/1` ou `3218`? | Dono | Ajuste fino da numeração | **resolvida em 16/12/2026**: o dono definiu `3218/1`, depois 3218/2, 3218/3… (como foi implementado) |
| P-04 | Inventário do **LOCAVIA**: último número de contrato e de fatura por CNPJ, e forma de exportação (planilha/API). | Dono | Continuação das sequências; migração (o mecanismo já existe: contratos em M03; faturas e recibos por CNPJ em 🧾 Faturamento › Numeração, M06 — falta só informar os números) | **em andamento desde 17/12/2026**: o dono autorizou começar a migração (plano em `sal/MIGRACAO-LOCAVIA.md`); o inventário será feito com o suporte do LOCAVIA pelo WhatsApp (depende de P-23) |
| P-05 | Escolha do banco ou gateway (Pix e boleto com baixa automática): Asaas, Efí, Mercado Pago, banco próprio… Envolve contratação. | Dono (decisão comercial) | Baixa automática, reserva paga no site | **decidida em 17/12/2026**: o dono pediu o melhor e mais barato; comparação e escolha em `sal/GATEWAY-PAGAMENTO.md`, integração sendo construída. Falta o dono abrir a conta no gateway escolhido e colar a chave na Central de integrações |
| P-06 | Fornecedor da API de rastreamento já contratada e acesso à documentação/credencial | Dono | Rastreamento e telemetria | aberta |
| P-07 | Clicksign: conta e token de API (sandbox primeiro) | Dono | Assinatura digital de contratos | aberta |
| P-08 | Servidor ou ambiente de **homologação** separado. Exige decisão de infraestrutura e possivelmente custo. | Dono (autorização) | Homologação formal antes da produção | aberta |
| P-09 | WhatsApp API oficial (Meta): conta empresarial verificada e número | Dono | Canal oficial | aberta — 21/12: verificação da empresa enviada pelo dono ao Meta, "Em revisão" (cerca de 2 dias úteis) |
| P-10 | E-mail (SMTP da Locaweb) para enviar códigos e avisos por e-mail. A senha deve ser digitada pelo dono na tela Ajustes, nunca no chat. | Dono | Login por e-mail no site | **decidida em 17/12/2026**: cada pessoa usa o próprio e-mail dentro da plataforma (receber e enviar, com histórico e anexos guardados), módulo E-mail em construção. Falta cada pessoa cadastrar a própria caixa e senha na tela (nunca no chat) |
| P-11 | Certificado digital e prefeitura para NFS-e (e NF-e de entrada para Compras, M11); regime tributário de cada CNPJ. **Fiscal (M16) pronto como estimativa; a NFS-e continua bloqueada.** Dados fiscais que o contador precisa confirmar (ver docs/FISCAL.md): (1) regime de cada CNPJ e data de início; (2) **tabelas**: anexos do Simples usados e a repartição (percentual do ISS na locação), percentuais de presunção e alíquotas do Presumido, vigência de alterações legais recentes, alíquotas de CBS/IBS de 2027 em diante — as de referência estão marcadas "conferir"; (3) **ISS**: se cada tipo de receita tem ISS (locação de bens móveis em geral não tem — Súmula Vinculante 31) e a alíquota de cada município; (4) **tipos de receita**: o que compõe a receita bruta (venda de seminovos, reembolsos, multas repassadas) e o anexo de cada um; (5) base competência ou caixa e início de atividade de cada CNPJ, e a receita dos meses anteriores ao sistema (RBT12); (6) **calendário de obrigações**: prazos do ISS municipal, EFD-Contribuições, DCTFWeb/EFD-Reinf, ECF e opção do Lucro Real. | Dono e contador | NFS-e; fiscal com números conferidos | adiada pelo dono em 17/12/2026 ("NFS depois vejo") |
| P-12 | SENATRAN/DETRAN: convênio ou credencial para consulta de multas | Dono | Consulta automática de multas | aberta |
| P-13 | Publicar o site com as últimas mudanças (abas Financeiro e pré-cadastro) pelo terminal do hPanel | Dono | Site atualizado | **resolvida em 19/12/2026**: o dono rodou o modo "arquivos" no terminal do hPanel; pré-cadastro, aba Financeiro e portais (frota/motorista/proprietário) conferidos no ar |
| P-14 | Baixar as chaves de recuperação do backup (Ajustes › Backup) e guardar fora do Dropbox | Dono | Recuperação dos arquivos | aberta |
| P-15 | 129 pastas de clientes no Dropbox para revisão manual do nome | Equipe | Vínculo das pastas | aberta |
| P-16 | Cadastrar, em Ajustes › 🏢 Empresas e unidades, os demais CNPJs do grupo, o regime tributário de cada um (com a data de início), o quadro societário, os documentos societários e as unidades com os funcionários. Só a empresa padrão (SAL, dados do contrato) foi criada automaticamente. | Dono e contador | Faturamento por CNPJ (M06) e fiscal com dados reais; a tela e o código já estão prontos | aberta |
| P-17 | Decisão sobre LGPD × guarda fiscal: faturas e recibos guardam o nome e o CPF/CNPJ do cliente no texto congelado; a anonimização LGPD hoje **não** mexe neles (guarda legal). Confirmar com o contador/jurídico o prazo de guarda. Vale também para as descrições das linhas de extrato bancário importadas (ex.: "PIX RECEBIDO NOME"), que a anonimização não cobre. Vale também para os **dados de RH** (M13): colaboradores, documentos (ASO, CNH), afastamentos e ponto não são anonimizados nem apagados, e o desligado fica inativo. Vale também para os **históricos dos lançamentos contábeis** (M15), que copiam o nome do cliente/fornecedor da fatura ou da cobrança e não são anonimizados (lançado não se altera). É preciso definir o prazo de guarda e o descarte de cada tipo de dado. Referências: FGTS, 5 anos; ação trabalhista, até 2 anos depois do desligamento; ASO/PCMSO, 20 anos (NR-7). Ver docs/RH.md. | Dono, contador e jurídico | Preencher os prazos da política de retenção (o mecanismo da M20 está pronto) | aberta. **Atualização de 16/12/2026 (M20):** a tela 🛡️ Compliance › Retenção já permite registrar, para cada categoria de dado (clientes, conversas, documentos, financeiro/fiscal, RH, jurídico, logs/auditoria, anexos), o prazo, a base legal, a ação ao vencer e quem confirmou. Os prazos estão **vazios** de propósito. A única referência exibida é a do financeiro/fiscal, marcada "confirmar": CTN arts. 173/174, 5 anos. O sistema só **relata** o que passou do prazo e nunca apaga ou anonimiza sozinho. Falta o dono, o contador e o jurídico definirem e salvarem cada prazo (ver docs/COMPLIANCE.md) |
| P-18 | Layout de exportação do contador e plano de contas oficial — depende do contador. Hoje a Contabilidade (M15) exporta um CSV/XLSX genérico (lançamentos por partida + plano de contas, ver docs/CONTABILIDADE.md) e oferece um plano **sugerido** para locadora. Confirmar com o contador: (1) o sistema que ele usa (Domínio, Alterdata, Questor, Fortes...) e o layout de importação; (2) o plano de contas oficial de cada CNPJ (e se é o mesmo para todos) e o código de cada conta (coluna "código do contador"); (3) a data de reconhecimento das cobranças/pagamentos (hoje: data do registro) e o tratamento de juros/descontos na baixa; (4) depreciação e provisões; (5) para o Fiscal (M16): o Lucro Real só é estimado sobre o resultado da Contabilidade gerencial — confirmar adições/exclusões (LALUR) e se o regime de algum CNPJ é o Real; conferir as tabelas tributárias, o ISS por tipo de receita, os tipos de receita e o calendário de obrigações (lista em P-11 e docs/FISCAL.md). | Dono e contador | Exportação no layout do contador; plano oficial; números fiscais conferidos | aberta |
| P-19 | Regras de **repasse ao proprietário/investidor** (M19, portal SAL OWNER): percentual da parceria (sobre receita bruta ou sobre resultado?), quais custos entram (manutenção, combustível, pedágio, multas não cobradas, custo fixo, seguro, depreciação), periodicidade e data do repasse, taxa de administração da SAL, e se o repasse vira conta a pagar no Financeiro. Hoje o portal mostra só o extrato de rentabilidade dos carros do proprietário, com o aviso "Repasse a definir"; nenhum percentual foi inventado. | Dono | Cálculo e extrato de repasse no portal do proprietário | adiada pelo dono em 17/12/2026 |
| P-20 | As sessões automáticas da tarefa agendada "SAL — desenvolvimento contínuo" (00h10, 12h10, 18h10) **não conseguem enviar ao GitHub**: o proxy do git recusa o push porque o repositório SALALUGUEL/zapdesk não está nas fontes da tarefa com permissão de envio. Em 16/12 às 18h10 a sessão fez parte da M07 (escopo por unidade) e o trabalho se perdeu com o contêiner temporário. Solução: em claude.ai/code, abrir a tarefa agendada e adicionar o repositório SALALUGUEL/zapdesk com permissão de push. Enquanto isso, a sessão interativa refez a M07 em 17/12. | Dono | Desenvolvimento contínuo fora da sessão interativa | aberta |
| P-21 | Quais **plataformas de reserva** a SAL usa ou quer usar (M24) e o acesso à documentação/credencial de cada uma. Hoje aparecem como "bloqueada" na Central de integrações (M23), sem conexão simulada. | Dono | Reservas vindas de plataformas externas | adiada pelo dono em 17/12/2026 ("veremos depois") |
| P-22 | **Modelo comercial do licenciamento/franquia** (M22): planos reais (nome e módulos de cada um), limites (usuários, carros, unidades), taxa de adesão, mensalidade, royalty (percentual e **base de cálculo**: faturamento bruto, receita de locação…), periodicidade e forma de cobrança, território e **exclusividade** (cidade, região, raio), regras de suspensão e encerramento e o **contrato padrão**. Hoje a tela 🤝 Licenciados tem os campos prontos e vazios ("definir (P-22)"); nenhum valor, percentual ou cláusula foi inventado e nenhuma cobrança é gerada (ver docs/LICENCIAMENTO.md). | Dono e jurídico | Valores dos planos, relatório de royalties com números, exclusividade territorial, contrato padrão | adiada pelo dono em 17/12/2026: foco em uso próprio da plataforma |
| P-23 | Conversas pelo WhatsApp com o **suporte do LOCAVIA** e com a **contabilidade (Agilize)**: números de WhatsApp de cada um; o dono envia a primeira mensagem pelo ZapDesk (abre a conversa) e gera a chave de ação do MCP (Configurações) para o Claude ler a conversa e propor respostas. Cada mensagem do Claude só sai depois que um administrador aprova no painel. | Dono | Inventário do LOCAVIA (P-04) e ajustes de férias com a contabilidade | aberta |

## Novas pendências da onda 1 das frentes (19/12/2026)

| ID | O que falta | Quem resolve | Impacto |
|---|---|---|---|
| P-24 | Cadastrar regras de devolução (valor por 1/8 de tanque, lavagem, tolerância de atraso) em Comercial › Locações › Regras | dono/gerente | sem isso o fechamento pede os valores à mão — **DECIDIDA (21/12, delegada)**: tolerância de atraso de 1 h gravada como padrão (frente 172); combustível e lavagem seguem "a informar" até importar as taxas do LOCAVIA. |
| P-25 | Informar multa, juros e cláusula do contrato em Financeiro › Régua › Encargos; decidir se liga a régua (ao ligar, os lembretes antigos param) | dono/financeiro | sem isso nenhum encargo é calculado e a régua fica desligada — **DECIDIDA (21/12, delegada)**: multa 2% e juros 1% a.m. gravados aguardando o jurídico conferir a cláusula (nada é calculado até uma pessoa confirmar em Encargos); régua ligada com −3, 0, +3, +10 e +30 dias (frente 172). |
| P-26 | Dar permissões novas às pessoas (financeiro.negociar, crm.restricao.aprovar para 2+ pessoas, locacoes.gerenciar/fechar, frota.vender, ged.*, metas/relatórios) — cada módulo tem a aba "Quem pode/Quem acessa" | administrador | hoje só o administrador usa as funções novas — **DECIDIDA (21/12, delegada)**: modelos de perfil Gerente financeiro, Gerente comercial e Balcão criados (frente 172); quem é quem o administrador confirma em "Quem tem acesso a quê". |
| P-27 | Validar pontos e faixas da classificação de clientes e definir níveis da fidelidade | dono | classificação segue como "sugestão inicial"; fidelidade desligada — **DECIDIDA (21/12, delegada)**: classificação sugerida validada como padrão; fidelidade desligada, tarefa para 22/03/2027 (frente 172). |
| P-28 | Faixas salariais dos cargos; Agilize confirmar o layout do CSV mensal do RH | RH/dono + contabilidade | alerta de fora da faixa e uso real da exportação |
| P-29 | Prazo interno dos pedidos LGPD, nomear o encarregado (DPO) e canal do titular no site | dono/jurídico | conformidade LGPD |
| P-30 | Política de devolução antecipada e franquia de avaria por plano de proteção | jurídico/dono | valores informados à mão no fechamento |
| P-31 | Tarifa semanal/mensal e temporada na cotação (regra de preço) | dono | preço de locações longas — **DECIDIDA (21/12, delegada)**: chave pronta; tarefa "ligar após a migração" registrada (frente 172). |
| P-32 | Planos preventivos (intervalos por modelo) e política de renovação da frota | gestor da frota | agenda preventiva vazia até cadastrar |
| P-33 | Decidir se usa o Datajud do CNJ (termo de uso "não comercial") para andamentos automáticos | dono/jurídico | andamentos continuam manuais |
| P-34 | Advogado redigir o modelo de notificação de cobrança (Jurídico › Modelos) | jurídico | sem modelo não há notificação |
| P-35 | Decidir se a justificativa de cotação mais cara passa a bloquear o envio para aprovação; regra de alçada para ajuste de inventário | dono/controladoria | hoje só alerta — **DECIDIDA (21/12, delegada)**: justificativa obrigatória ligada: cotação mais cara sem justificativa não vai para aprovação (frente 172). Alçada do ajuste de inventário: frente 171. |
| P-36 | ComprasNet/plataformas de licitação e emissão de certidões/SICAF | dono (credenciais/certificado) | proposta e certidões seguem manuais |
| P-37 | Marketing: definir benefício e regras da indicação; revisar e ligar o convite NPS; dar marketing.desconto.aprovar a quem aprova cupons (hoje só administrador aplica cupom) | dono/administrador | programa de indicação e NPS automático desligados — **DECIDIDA (21/12, delegada)**: indicação 10% com teto de uma diária; NPS liga sozinho quando o WhatsApp oficial (P-09) estiver ativo; marketing.desconto.aprovar no modelo Gerente comercial (frente 172). |
| P-38 | Atendimento: configurar prazos (SLA), distribuição e motivos de encerramento em Ajustes › SLA, filas e motivos | gestor do atendimento | sem configurar, nada muda no dia a dia — **DECIDIDA (21/12, delegada)**: SLA 15 min por fila com rodízio, 2 h fora do expediente e 6 motivos de encerramento gravados (frente 172). |
| P-39 | Governança: compor o comitê de ética, decidir canal de ética público, cadastrar obrigações societárias com data e fonte | dono + contador + jurídico | só o administrador usa; obrigações vazias |
| P-40 | Contabilidade/fiscal: regras de retenção, taxas de depreciação e modo de baixa do carro vendido (com P-18) | contador (Agilize) | rascunhos sem taxa até informar |
| P-41 | Locações: decidir ligar a tarifa semanal/mensal e o mapa pela Frota (ambos desligados) | dono | preço de locações longas / mapa por unidade — **DECIDIDA (21/12, delegada)**: chaves prontas; tarefas "ligar após a migração" (tarifa por período e frota real) registradas (frente 172). |
| P-42 | RH: periodicidade do ASO por cargo (PCMSO), descanso mínimo nas escalas (convenção), dar rh.escalas aos líderes; Agilize confirmar cálculo das férias coletivas | RH/dono + médico do trabalho + contabilidade | alertas de ASO limitados; coletivas são estimativa |
- P-43 (FINANCE r2, 19/12): configurar as premissas dos cenários de caixa (não inventei percentuais), cadastrar centros de custo, cartões corporativos (CNPJ do emissor), criar regras de alçada do tipo `despesa_equipe` e dar `financeiro.aprovar_despesas` a quem aprova. Quem: dono/financeiro. Impacto: sem isso os cenários ficam vazios e as despesas da equipe não têm aprovador.
- P-44 (BI+CORE r2, 19/12): salvar o expediente da empresa e decidir quais opções de horas úteis ligar (atendimento, aprovações, fiscal, licitações); cadastrar feriados estaduais/municipais de Cuiabá com a fonte. Quem: dono. Impacto: sem isso, tudo continua em tempo corrido (nada muda). — **DECIDIDA (21/12, delegada)**: expediente seg–sex 08–18 e sáb 08–12, horas úteis no SLA, feriados nacionais e de Cuiabá com fonte (frente 172). Feriado estadual de MT continua pendente (sem ato oficial conferido).
- P-45 (Marketing/Governança r2, 19/12): decidir se benefício de indicação em percentual exige teto em R$ (hoje a alçada aprova como R$ 0 e o desconto é sobre o subtotal); ligar os avisos ativos da governança se quiser (cada pessoa ativa as notificações no aparelho; telefone no cadastro para WhatsApp). Quem: dono/admin. — **DECIDIDA (21/12, delegada)**: teto de uma diária da categoria e avisos da Governança ligados (frente 172).
- P-46 (19/12): decisões do dono nas frentes 110–113 — ligar ou não `rent_temporada_cotacao` (temporadas na cotação) e `estoque_custo_por_local`; frequências da curva ABC; contas de passivo de cada tributo retido (contador, P-18); se cada licenciado terá número de WhatsApp próprio; validar com o advogado o WhatsApp como meio de notificação extrajudicial; gestor escrever as mensagens fora do horário por canal (vêm desligadas); RH/PCMSO decidir se cada troca de cargo muda o risco. — **DECIDIDA (21/12, delegada)**: custo por local ligado, curva ABC mensal; temporada com tarefa "ligar após a migração" (frente 172).
- P-47 ✅ RESOLVIDA em 19/12 (QR só para administrador em /api/me; teste em test/multiempresa-ativa.test.js) — (segurança, achado da frente 111): `GET /api/me` devolve o estado do WhatsApp (pode conter o QR de pareamento) a atendentes da empresa principal; o socket já esconde de não administradores. Quem: dev (próxima frente de segurança). Impacto: atendente poderia parear outro aparelho.
- P-48 (Financeiro r3, 19/12): confirmar duas regras novas — (1) cobrança cancelada por acordo de dívida mantém o benefício de marketing como usado; (2) a origem marcada no cadastro do cliente vale mais que a de um pedido/conversa. Dizer se quer reajuste automático dos recorrentes (índice e data-base). Quem: dono. Impacto: regras já ativas como descritas; reajuste só manual. — **DECIDIDA (21/12, delegada)**: reajuste anual pelo IPCA como índice padrão; o sistema lista e calcula, uma pessoa aplica (frente 172).
- P-49 (segurança r3, 19/12): decidir se Financeiro, Frota (vistoria) e os avisos de Governança/GED de OUTRAS empresas (licenciados) podem sair pelo WhatsApp da SAL e se ficam gravados na conversa (hoje gravam: dados do licenciado podem aparecer para atendentes da matriz). Quem: dono. Impacto: só existe quando houver licenciado usando o sistema. — **DECIDIDA (21/12, delegada)**: não: avisos de outras empresas recusados no WhatsApp da SAL (409) e Governança de outra empresa só por push (frente 172).
- P-50 (operação, 19/12): guardar a chave dos documentos (`DOCS_ENCRYPTION_KEY` ou `data/docs.key` no servidor) junto com as chaves de recuperação (P-14) — agora ela também protege a chave do Claude, a senha do SMTP e os segredos do canal oficial. Quem: dono/operador. Impacto: restaurar o banco sem ela obriga a digitar essas credenciais de novo.
- P-51 (19/12): equipe cadastrar a regra de repasse de cada carro de parceiro e marcar quais documentos o proprietário vê (sem isso o portal mostra "a definir"); informar a base mensal do royalty de cada licenciado depois da P-22; definir uma base de teste (cópia do banco) para a importação de teste do LOCAVIA. Quem: equipe/dono.
- P-52 (19/12, frente 122): o recibo parcial de uma fatura ainda não vira movimentação no Caixa nem lançamento na Contabilidade (é anterior à 122); se a última parte for baixada com conta no Caixa, Clientes é creditado só por essa parte. Quem: dono + contador decidem o tratamento; depois o desenvolvimento. Impacto: saldo de Clientes no balancete.
- P-53 (19/12, frente 124): uma cobrança já faturada pode entrar em acordo de dívida; na aprovação ela é cancelada no Financeiro, mas a fatura continua emitida. Decidir se o acordo bloqueia, cancela a fatura ou só avisa. Também: reclassificar/desfazer a origem de um lançamento já contabilizado não refaz o lançamento contábil (contador decide). Quem: dono + Financeiro + contador. Impacto: fatura diferente do Financeiro. — **DECIDIDA (21/12, delegada)**: fatura fica "em acordo" (não é cancelada); acordo quebrado ou cancelado devolve à cobrança (frente 172). Lançamento contábil: contador.
- P-54 (20/12, frente 137): a locação paga online (lançamento reserva_online, sem placa) não entra na Rentabilidade do carro. Opção: copiar a placa da saída para o lançamento. Quem: dono decide a regra de receita. Impacto: carros de reserva online aparecem com receita menor. — **DECIDIDA (21/12, delegada)**: placa da saída copiada para o lançamento da reserva online (gatilhos), antigos preenchidos (frente 172).
- P-55 (20/12, frente 138): decidir se contabilidade, orçamento, jurídico e listas de cupons/NPS do marketing devem ser filtrados por unidade para o funcionário restrito; e se pedido/contrato sem unidade deve continuar visível ao restrito. Quem: dono. — **DECIDIDA (21/12, delegada)**: filtro por unidade ligado (contabilidade, orçamento, cupons, NPS); Jurídico só para gestor (frente 172).
- P-56 (20/12, frente 132): respostas reais do Lion no painel interno dependem da chave do Claude em produção e de um teto de custo (padrão: 20 perguntas a cada 5 min por pessoa); Lion responder financeiro ao cliente exige decisão e regra de confirmação de identidade. Quem: dono. **Decisão do dono em 22/12/2026: NÃO cadastrar a chave do Claude, por gerar custo à parte. As funções de IA (sugestão de resposta, Lion com IA, leitura de documentos) ficam desligadas; o restante da plataforma funciona sem elas. Não cobrar de novo; reabrir só se o dono pedir.**
- P-57 (20/12, frente 139): no TCO por carro, seguro e IPVA entram como valores informativos (não vêm de lançamentos ligados ao carro). Confirmar se é essa a regra. Quem: dono.
  - **DECIDIDO pelo dono em 20/12/2026:** seguro e IPVA são custos do carro e devem estar vinculados ao veículo. Implementação na frente 149.
- P-58 (20/12, frente 140): a FAQ da empresa exige que quem revisa seja diferente de quem escreveu; numa equipe pequena, definir quem revisa. Quem: dono.
  - **DECIDIDO pelo dono em 20/12/2026:** quem revisa a FAQ do Lion é o dono. Feito: permissão própria `lion.faq.revisar` (só o administrador por padrão; o Lion nunca tem).
- P-59 (20/12, frente 142): a aba de integridade do painel só aparece para quem tem a permissão compliance.ver; definir quem recebe. Quem: dono. — **DECIDIDA (21/12, delegada)**: compliance.ver: administrador e modelo Diretoria (frente 172).
- P-60 (20/12, frente 143): conceder consentimento de marketing pelo formulário do CRM agora exige evidência (mesma regra do Marketing). Todo atendente tem "CRM: editar"; perfil só leitura é decisão do dono. Impacto baixo. — **DECIDIDA (21/12, delegada)**: modelo "CRM: somente ver" criado (frente 172).
- P-61 (20/12, frente 146): o pedido de reserva gerado de um contrato público usa a Tabela de preços; decidir se deve usar o valor contratado. Quem: dono (regra comercial). — **DECIDIDA (21/12, delegada)**: cotação pela diária contratada (campo novo no contrato público) (frente 172).
- P-62 (20/12, frente 148): reenviar como arquivo as fotos de modelo de veículo hoje cadastradas por endereço (Comercial › Tabela de preços, marcadas "· foto por endereço"); depois disso o dev tira https: da CSP de imagens. Quem: equipe comercial. Impacto: segurança, baixo.
- P-63 (20/12, frente 149): a Precificação não soma pneus no custo do carro; o preço sugerido sai abaixo do real. Incluir? Quem: dono.
  - **DECIDIDO pelo dono em 20/12/2026:** incluir. Feito: parte "Pneus" no custo da Precificação (src/precificacao.js).
- P-64 (20/12, frente 149): apólice de seguro coletiva (vários carros): hoje lança-se um documento de seguro em cada carro, repartindo o valor à mão. Repartir automaticamente? Quem: dono.
  - **DECIDIDO pelo dono em 20/12/2026:** sim, dividir automaticamente. Implementação na frente 150.
- P-65 (20/12, frente 149): equipe da Frota revisar o custo fixo mensal dos carros que mostram o aviso (tirar seguro e IPVA, que agora vêm dos documentos) e clicar "Já revisei". Até isso, esses carros contam seguro/IPVA duas vezes. Quem: equipe da Frota.
- P-66 (21/12, auditoria 152): contador confirmar as contas sugeridas para juros e descontos na baixa (3.3.01, 3.2.02, 5.3.01) e definir uma conta de "adiantamentos a funcionários" (hoje adiantamento sem categoria vai para outras despesas e a devolução para outras receitas: o resultado bate, mas a DRE infla receita e despesa). Quem: contador (junto com P-18).
- P-67 (21/12, auditoria 154): setores são únicos para o grupo; empresa de licenciado fica sem setores próprios. Se os licenciados forem organizar trabalho por setor, acrescentar company_id aos setores. Quem: dono decide. — **DECIDIDA (21/12, delegada)**: setores por empresa (departments.company_id) (frente 172).
- P-68 (21/12, auditoria 153): envio automático do pedido de compra ao fornecedor depende de definir o canal e o remetente oficiais. Quem: dono. — **DECIDIDA (21/12, delegada)**: botão "Enviar ao fornecedor" com remetente "Compras — SAL"; falta o dono cadastrar o e-mail do setor; cópia no WhatsApp depende da P-09 (frente 172).
- P-69 (21/12, frente 150): carros com documento de seguro e também apólice com prêmio contam os dois até alguém clicar "Ligar à apólice" (aviso na ficha e na apólice); apólice de frota sem lista usa os carros ativos — cadastrar a lista. Quem: equipe da Frota.
- P-70 (21/12, auditoria 151): republicar o site (site-aluguenasal) na hospedagem com a versão 20261221a — corrige a situação da reserva cortada no celular e troca os diálogos nativos da Minha conta pelos do site. Quem: dono (terminal do hPanel, site-aluguenasal/deploy/no-servidor.sh).
  - **RESOLVIDA em 21/12/2026 12h41:** o dono rodou o modo "arquivos" no terminal do hPanel (cópia anterior em /opt/site-sal/backups/html-20261221-124124.tgz). Conferido no ar: index, reservar e minha-conta na versão 20261221a; iPhone 13 e 1366×768 sem erro de JavaScript e sem estourar a largura.
- P-71 (21/12, auditoria 151): disponibilidade e aprovação contam as unidades da Tabela de preços (a migração 014 pôs 100 carros por modelo: a tela mostra "502" na Popular). Recomendação: ligar a opção 468 (contagem pela Frota real) quando a Frota estiver completa. Quem: dono. — **DECIDIDA (21/12, delegada)**: chave pronta; tarefa "ligar após importar a frota do LOCAVIA" registrada (frente 172).

- P-72 (21/12, frente 156): equipe da Frota/Financeiro conferir as parcelas do prêmio sugeridas (Frota › Documentos e chaves › "Parcelas do prêmio") e clicar "Ligar à apólice". Enquanto não ligadas, contam duas vezes no custo do carro (o sistema não supõe). Vai junto com a P-69. Quem: equipe.
- P-73 (21/12, frente 157, R7/R8 do docs/RELATORIO-SEGURANCA.md): conferir no servidor que o proxy (Caddy) sobrescreve o X-Forwarded-For e que a variável ADMIN_PASSWORD está definida (sem ela o administrador inicial nasce com senha padrão). Só leitura, sem alterar configuração. Quem: dono (ou dev com autorização).
- P-74 (21/12, npm audit): nodemailer com 1 vulnerabilidade alta (análise de endereços e negação de serviço); a correção é a versão 10 (troca de versão principal). **RESOLVIDO em 21/12:** nodemailer atualizado para 10.6.8 (npm audit: 0 vulnerabilidades; testes de e-mail e envio contra SMTP falso com acento e anexo passaram).
- P-75 (21/12, frente 159): cifra da cópia do banco no Dropbox pronta, mas DESLIGADA até o dono (1) baixar e guardar as chaves de recuperação fora do Dropbox (P-14) e (2) ligar em Ajustes › Backup › "Cifra da cópia do banco" (passo a passo em docs/BACKUP-RECUPERACAO.md §1.6). Depois de ver os arquivos .db.zde chegando, decidir se apaga à mão as cópias antigas zapdesk-dia-DD.db (sem cifra). Quem: dono.
- P-76 (21/12, frente 161): republicar o site com a marca padronizada (versão 20261221c (marca + banners)) pelo terminal do hPanel, modo "arquivos" (mesmo comando da P-70). Quem: dono.
- P-77 (21/12, frente 162): o manual da marca não trata de logo como marca d'água transparente; o painel usa o logo oficial sob um véu claro (80%/88%) no fundo da tela principal (pedido anterior do dono). Confirmar se mantém. Quem: dono.
  - **DECIDIDO pelo dono em 21/12/2026:** corrigir. Feito na frente 164: sem marca d'água; logo oficial opaco só nos estados vazios.
- P-78 (21/12, frentes 161–163): artes que dependem de material novo da agência — vídeo tutorial do portal (gravado com o logo antigo) e os 3 banners da página inicial (cores fora da paleta); licença da fonte Neo Sans Std se quiser usá-la em textos (custo). Quem: dono.
  - **21/12:** banners e vídeo refeitos na marca oficial (frente 165, a pedido do dono). Resta só a licença da Neo Sans Std, se o dono quiser (custo).


## Pendências das frentes 167–173 (21/12/2026)

- P-167a — **DECIDIDA (22/12, delegada): mantém hora extra.** (dono): atraso depois do término do contrato master cobra hora extra (padrão atual) ou diária pró-rata? A opção já existe em Configuração.
- P-167b — **DECIDIDA (22/12, delegada): proporcional, aplicada na frente 178.** (dono): no mês quebrado, a franquia de km deve ser proporcional? Hoje é a franquia inteira.
- P-167c (dono/InfoSistemas): o "Tipo pró-rata" do LOCAVIA tem outras opções além de "30 dias" e "dias do mês"? Não confirmado pelos prints.
- P-167d (contador): recibo × nota de débito na locação.
- P-167e e P-167f: **feitas na frente 171** (desconto pela alçada desconto_comercial; importador de masters e contratinhos).
- P-168a (dono/financeiro): conferir as decisões técnicas do faturamento completo (base da taxa administrativa de 20%, repasse de multa ao órgão, prazo de bloqueio).
- P-168b (contador): ajuste contábil das cobranças substituídas que já estavam contabilizadas.
- P-168c (jurídico): conferir o texto da nota de débito e o modelo da medição.
- P-168d: "Alterar empresa" e "Substituir fatura" do LOCAVIA ainda não feitos.
- P-169a (dono/equipe): Carteira de vendedores (falta a tela), anexos do condutor e aba "Configurações Fiscais" do cadastro (não confirmada nos prints).
- P-169b (terceiros, custo): consulta FIPE automática e birô de crédito (Serasa/SPC) dependem de contrato — não contratado.
- P-170-01 (contador): regras fiscais da NF de entrada (CST, alíquotas, natureza por item).
- P-170-02: validar o CFOP contra a tabela oficial (hoje só o formato).
- P-170-05: **feita na frente 171** (À venda/Roubado/Perda total pela desmobilização e pelo sinistro).
- P-170-06 (contador/despachante): NF-e de venda do ativo e transferência no Detran.
- P-170-07: conferir no MOC oficial a regra do dígito verificador da chave NF-e (portal fora do ar em 21/12).
- P-171a (InfoSistemas): layout real de cada arquivo da exportação LOCAVIA e anexos em lote (liga com P-04/P-23).
- P-171b — **DECIDIDA (22/12, delegada): 10/15/20%, acima só administrador, por perfil (frente 178).** (dono): cadastrar as faixas de alçada do tipo desconto_comercial em Governança › Alçadas. Sem regra, vale a alçada superior (administrador ou fleet.aprovar).
- P-171c — **DECIDIDA (22/12, delegada): 3 dias confirmados.** (dono): confirmar a tolerância única de 3 dias para inadimplente.
- P-171d (dono/equipe): contratos RAC abertos no corte entram como uso aberto na Frota, com encerramento faturado à mão — decidir se basta.
- P-171e (equipe): conferir antes de religar o faturamento automático dos masters importados.
- P-172a — **RESOLVIDA (22/12): o dono informou o e-mail do setor de compras (frente 178).** (dono): cadastrar o e-mail do setor de compras (sem ele o envio ao fornecedor é recusado).
- P-172b (jurídico, depois financeiro): conferir a cláusula de multa 2%/juros 1%; até lá nenhum encargo é calculado.
- P-172c (equipe): cadastrar o feriado estadual de MT só com o ato oficial.
- P-172d (administrador): depois da publicação, conferir os padrões aplicados em Ajustes (GET /api/decisoes-172).
- P-173a (dono/equipe): mandar um e-mail de teste real e conferir o logo no Gmail e no Outlook do celular.
- P-65, P-69 e P-72 continuam, agora numa tela só: Frota › ✅ Revisão em lote (equipe da Frota/Financeiro).
- P-174a: **feita na frente 175** (a fatura nova herda o vínculo com o master). Ao substituir uma fatura do Fleet Master, religar o ciclo do contrato master à fatura nova (hoje fica na original cancelada).
- P-174b (fiscal): nota fiscal já registrada na fatura substituída precisa ser cancelada ou substituída no emissor externo.
- P-174c (dono): no kanban de reservas, manter "Aguardando confirmação" separada ou juntar com "Confirmadas".
- P-174d: **feita na frente 175** (anexos, PDF com a marca e e-mail ao cliente; o e-mail depende do SMTP de produção, P-10).
- P-174e — **senha DECIDIDA (22/12, delegada) e feita na frente 176; regionais, itens por página e logo por empresa feitos.** (dono): regras de senha (composição, expiração, histórico), logo e SMTP por CNPJ, regionais e itens por página (Manual 20).
- P-175a — **feita na frente 176 (envio só por pessoa).** (dono): enviar o PDF da reserva pelo WhatsApp como mídia, ou manter só o texto da proposta.
- P-175b (equipe): depois da publicação da 175, olhar o histórico dos contratos master — a migração religa ao vigente o ciclo de faturas do master que já tenham sido substituídas.

## Pendências das frentes 176–178 (22/12/2026)

- P-176a — **feita na frente 179.** (dev): logo próprio de empresa ainda não entra em e-mails, na página pública de assinatura do contrato e no relatório da contabilidade.
- P-176b (dono): dizer em quais relatórios e painéis quer filtrar por regional (hoje é só agrupamento).
- P-176c (equipe): avisar as pessoas da regra de senha nova (letra + número, sem repetir as 5 últimas), que vale na próxima troca.
- P-177a (InfoSistemas): se a exportação vier em .xls antigo, salvar como .xlsx/.csv (o leitor não lê .xls).
- P-177b (dono, com a amostra): valores como "1.500" (ponto sem vírgula) são recusados na importação em vez de adivinhados — decidir a leitura quando o arquivo real chegar.
- P-177c — **feita na frente 179 (itens e serviços do master importados).** (dono): itens do contrato master (modelos, quantidades, serviços adicionais) não são importados — decidir se entram.
- P-177d (administrador, no dia do corte): conferir a numeração de contratos novos e religar o faturamento automático dos masters, conforme docs/ENSAIO-MIGRACAO-177.md.
- P-177e (equipe): desfazer um lote é recusado depois que ele tem uso; a volta total é restaurar o backup feito antes (roteiro do corte).
- P-178a (administrador): conferir os padrões de 22/12 em GET /api/decisoes-178.
- P-178b (administrador): aplicar os perfis "Gerente comercial", "Gerente financeiro" e "Diretoria" às pessoas certas em Segurança. Sem perfil, só o administrador concede desconto acima de 10% — inclusive quem antes aprovava pelo Fleet.
- P-178c (dono): a franquia proporcional vale também na devolução antes do fim do período — confirmar.
- P-178d (equipe): concluir à mão a tarefa antiga "Cadastrar o e-mail do setor de compras".
- P-178e (dono): a Pantanal também recebeu a franquia proporcional e as faixas de desconto (o e-mail de compras é só da SAL) — avisar se não deve.
- P-179a (InfoSistemas): amostra real da exportação com itens do master e serviços adicionais, para refazer o ensaio.
- P-179b (dev): e-mails sem empresa informada (avisos do portal, teste de e-mail) saem como SAL; o remetente SMTP é um só para todas as empresas.
- P-179c (dev): a trava geral de desfazer lote compara horário com precisão de 1 segundo; faturas em aberto já têm trava própria.
- P-179d (dev): relatório da contabilidade em HTML abre em layout de computador no celular.
- P-180a (jurídico/DPO): LGPD × guarda contratual — a anonimização não toca contratos master, partes do RAC, pessoas de sinistro, contratos e faturas do histórico importado. Decidir o que é guarda legal e o que deve ser limpo.
- P-180b (dono/financeiro) ✅ RESOLVIDA na frente 182: fatura do master cancelada no Faturamento deixa o ciclo como "emitido" — deve reabrir o ciclo?
- P-180c (dev) ✅ RESOLVIDA na frente 181: substituição de fatura fora de rascunho não copia formas de pagamento e dados fiscais da original.
- P-180d (financeiro): parcelas do financiamento (banco) e conta a pagar da compra do carro (vendedor) podem coexistir no mesmo veículo — conferir que não é pagamento em dobro.
- P-180e (dev) ✅ RESOLVIDA na frente 181: sinistro tem dois caminhos de cobrança (170 em rascunho e o fluxo antigo) sem trava entre eles.
- P-180f (dono): quem tem só "ver CRM" vê os dados de origem da migração de qualquer cliente da empresa, sem o recorte de carteira.
- P-180g (dev) ✅ RESOLVIDA na frente 181: revisão em profundidade ainda não feita em rac-locavia, cadastro-locavia, revisão em lote, desconto por alçada, inadimplência, quitação de alienação e reservas-174.

## Frente 181 — segunda parte da revisão (22/12/2026)
- P-181a (dono) ✅ RESOLVIDA na frente 182: Tarifa Acordo no modo "diária fixa" não passa pela alçada de desconto (só o modo percentual passa).
- P-181b (dono) ✅ RESOLVIDA na frente 182: linha de "crédito avulso" no fechamento do RAC não conta para a alçada de desconto.
- P-181c (dono) ✅ RESOLVIDA na frente 182: "dias de débito" e "débito automático" do cliente são editáveis por quem tem só "editar CRM" e, na prática, desligam o bloqueio por inadimplência daquele cliente.
- P-181d (dono): acordos do RAC, taxa administrativa do cliente e ficha do cliente não aplicam a restrição de carteira (mesma família da P-180f).
- P-181e (dono/financeiro) ✅ RESOLVIDA na frente 182: alienação — não há como desfazer uma quitação; o relatório de endividamento exclui contrato quitado mesmo com parcelas abertas no Financeiro; quitação com valor vazio quita a R$ 0.
- P-181f (dev): cobrança do cliente no fluxo antigo do sinistro não confere escopo de unidade (não verificado a fundo).
- P-181g (dono): entrada inicial permite passar carro "inativo" para "disponível" com a permissão de editar frota.
- P-181h (dono): a linha geral de limite de desconto do RAC vale também para usuário cujo perfil não tem linha própria.
- P-181i (dev) ✅ RESOLVIDA na frente 184: Frota › Checklist no iPhone — a tabela rola de lado dentro dela mesma (frente 101); mantido.
- P-181j (dev): telas com lista vazia não cobertas — cartões que só aparecem dentro de um registro (detalhe de fatura, de pedido de reserva, ficha do cliente) e abas do Financeiro.

## Frente 182 — decisões delegadas, segunda rodada (22/12/2026)
- P-182a (dono): a decisão da carteira não pôde ser aplicada — o sistema não tem restrição de carteira. Definir quem só enxerga a própria carteira (permissão, perfil ou marca no usuário) para aplicar no CRM inteiro, incluindo acordos, taxa administrativa, ficha e dados de origem da migração. P-181d e P-180f continuam abertas.
- P-182b (dono): acordo de diária fixa por categoria ou para todas as categorias compara com a MAIOR diária de tabela alcançada — confirmar.
- P-182c (dono): crédito avulso sem nenhuma cobrança sugerida no fechamento conta como 100% de desconto — confirmar.
- P-182d (dono/financeiro): fatura ANTECIPADA do master cancelada só desfaz o adiantamento se ele ainda não foi abatido em outra fatura; se já foi, fica só o aviso no histórico — decidir o tratamento.
- P-182e (dev): o importador da migração grava dias de débito/débito automático direto na tabela, fora da nova conferência — avaliar.
- P-182f (dono) ✅ RESOLVIDA na frente 184: vistoria não tem assinatura do cliente, PDF/laudo nem cobrança de avaria (só o nome de quem acompanhou e o resumo pelo WhatsApp) — o dono decide se quer.
- P-182g (dev) ✅ RESOLVIDA na frente 184: no celular, Frota › Checklist (tabela mais larga que a tela) e a lista de vistorias da ficha do carro (colunas Fotos e Checklist cortadas).

## Frente 183 — regional, receita de reserva e tarifa por calendário (22/12/2026)
- P-54 ✅ RESOLVIDA na leitura (frente 183): receita de reserva paga online entra na rentabilidade do carro utilizado; antes da retirada é adiantamento de clientes. Fica P-183b.
- P-176b ✅ RESOLVIDA por decisão delegada (frente 183): filtro por regional. Fica P-183a.
- P-183a (dono): o filtro por regional não cobre os blocos consolidados da Diretoria, a parte comercial do Painel do gestor, o painel principal nem o BI, porque esses registros não têm unidade — decidir se quer e por qual vínculo.
- P-183b (contador): classificar "adiantamento de clientes" na contabilidade; nenhum lançamento contábil foi criado.
- P-183d (dono): o acréscimo de calendário entra na base do desconto progressivo (igual à diária/temporada) — confirmar.
- P-183e (dono): locação cobrada por tarifa semanal/mensal não recebe acréscimo de calendário — confirmar.
- P-183f (dono): se as Temporadas da Precificação também estiverem ligadas, os dois ajustes se somam na cotação (a tela avisa) — decidir se devem conviver.
- P-183g (dono): diárias extras por atraso na devolução não recebem acréscimo; diárias a mais de prorrogação usam a regra do dia da venda — confirmar.
- P-183h (dev): mostrar a linha "acréscimo de calendário" no site público (hoje o site mostra só o total).
- P-183i (dono): "veículo utilizado" na reserva = carro da primeira saída; em troca de carro no meio da locação a receita online fica toda no primeiro — confirmar.
- P-183k (dono): feriados estaduais/municipais e Corpus Christi não estão no padrão (o administrador cadastra na tela).
- P-183l (dev): BI e Diretoria chamam a rentabilidade sem as unidades; neles o adiantamento de clientes aparece zerado para quem é restrito.

## Frente 184 — vistoria: assinatura, laudo em PDF e rascunho de avaria (22/12/2026)
- P-184a (jurídico): revisar a frase da assinatura da vistoria ("Declaro que acompanhei a vistoria e confiro o estado do veículo descrito acima.") e dizer se a assinatura na tela basta como prova.
- P-184b (jurídico/DPO): prazo de guarda da assinatura e do documento informado. Hoje são apagados na anonimização; fotos e nome do condutor na vistoria não são tocados.
- P-184c (dono): avarias de locação RAC continuam só pelo fechamento da locação, ou também podem virar rascunho pela vistoria?
- P-184d (dev): risco de cobrar duas vezes a mesma avaria quando a devolução gera rascunho e o encerramento do fleet-master lança avaria manual — hoje só há aviso na tela; falta a trava.
- P-184e (dev): "sharp" não é dependência declarada; sem ele as miniaturas do laudo entram sem redução.
- P-184f (operação): testar "Enviar PDF pelo WhatsApp" com o WhatsApp real de uma empresa (só testado com remetente simulado).

## Frente 186 — reauditoria LOCAVIA × SAL e cadastros que faltavam (22/12/2026)
Ordem do dono (22/12/2026): "Construa tudo que tem no LOCAVIA, e faça como você achar melhor e sem me pedir autorização." Vale para o que não depende de terceiro nem de regra fiscal, contábil ou jurídica.
- P-186a (dono): OS e ordem de compra nascerem sozinhas na aprovação, ou continuar por ação de pessoa.
- P-186b (dono): saída/autorização do carro automática ao gravar o contrato, ou ato separado.
- P-186c (dono): hora extra e faixa de dias na tarifa; adicional em percentual/ajustável/incluído; reajuste de tarifa em lote — não construídos porque mudam regra comercial aprovada.
- P-186d (dono): pedir a senha de novo ao conceder desconto no faturamento.
- P-186e (dono): regra de comissão de vendas e por mídia (seminovos).
- P-186f (contador): layout do "Excel Contábil" das notas de entrada.
- P-186g (contador/jurídico): modelo legal de duplicata e nota promissória.
- P-186h (terceiro, SMTP P-10): envio por e-mail de OS, fechamento da locação, contrato e carta de multa; "esqueci minha senha".
- P-186i (dev): 16 lacunas restantes que não dependem de ninguém — em construção na frente 187.
- P-186j (não confirmado): relatórios de ativos e do sistema, aba Faturas do contrato, base do plano pela data da compra, "confirmar leitura" — precisam de print ou explicação do dono para saber o que a tela faz.

## Frente 187 — as 16 lacunas restantes das telas do LOCAVIA (22/12/2026)
- P-186i: ✅ resolvida pela frente 187 (16 itens construídos; docs/LOCAVIA-187.md).
- P-187a (terceiro, SMTP P-10): enviar por e-mail a requisição de compra e a carta de multa direto do sistema. Hoje gera PDF e texto.
- P-187b (dev, melhoria): levar o registro da forma de pagamento para dentro da própria tela de fechamento da locação (hoje fica em Cadastros LOCAVIA › Contratos e encerramento).
- P-187c (dono, deploy do site): republicar o site pelo terminal da VPS; sem isso a aba "Requisições" do fornecedor não aparece na área do fornecedor.
- P-187d (dono, opcional): aplicar tarifa de balcão por canal automaticamente ao Lion e ao site. Hoje só uma pessoa escolhe na cotação.
- P-187e (dev): a tabela-resumo de docs/COMPARATIVO-LOCAVIA-SAL.md está 2 linhas abaixo da contagem real de "Coberto"; recontar.
- P-187f (dono, aviso à oficina): "exigir etapas do orçamento" e "implemento acompanha o trator" entram LIGADAS (padrão LOCAVIA); o "Gerar compra" da OS passa a exigir as datas de orçamento solicitado e recebido. O administrador desliga em Cadastros LOCAVIA › Ordens de serviço.
- P-187g (dev, corrigido antes de publicar): a frente 187 passou a entregar a área da aba a todas as abas do módulo e a aba Tabelas pedia uma tabela inexistente (404). Pego pelo QA de telas; corrigido em public/locavia-186.js. Falta um teste automático de tela para isso.

## Manual da plataforma — frentes 185, 188 e 190 (22/12/2026)
Ordem do dono (22/12/2026): Manual completo dentro da plataforma, com pesquisa, passo a passo de tudo, selo de "sem acesso" para quem não tem a permissão, e atualizado a cada melhoria.
- P-185a (dev, regra permanente): toda frente que criar ou mudar aba, botão ou regra visível atualiza o capítulo em public/manual/ no mesmo commit e roda test/185-manual.test.js (o teste falha quando aba nova fica sem capítulo).
- P-185b (QA/dono): fluxos escritos com os rótulos reais do código, mas não executados de ponta a ponta com dados — vistoria (assinar, recusar, rascunho de avaria, enviar PDF pelo WhatsApp), caução, decidir prorrogação e troca, lista de espera → pedido, contrato de balcão, quitação antecipada e desfazer, Fleet (calcular → fechar → faturar), compras (cotação → aprovação → pedido → recebimento), importar do PNCP, e as abas da frente 187 (anexar em multa, aplicar mapa de cotação, reabrir OS, replicar taxa). Revisar com alguém de cada área depois das férias.
- P-185c (dev): Manual só em texto, sem imagens nem vídeos.
- P-185d (jurídico): a frase da assinatura do cliente na vistoria precisa de revisão (o Manual avisa).
- P-185e (dev): tela de Contratos — trocar de aba e sub-aba muito rápido pode gerar erro de JS (public/contratos-extra.js); o Manual contorna com espera de 0,5 s.
- P-185f (dev): Cadastros LOCAVIA no celular — abas e tabelas dependem de rolagem lateral; avaliar cartões.
- P-190a (QA): capítulo da área do fornecedor no site escrito pela leitura do código; conferir no navegador com fornecedor de teste aprovado.
- P-190b (dev): Solicitações › Fornecedores ainda não remete ao capítulo "Área do fornecedor no site: requisições".
- P-190c (dev): a lista de permissões do módulo Cadastros LOCAVIA no Manual é repetida à mão; ampliar o teste para conferir contra a lista do sistema.

## Frente 189 — estabilidade da suíte de testes (22/12/2026)
- P-189a (dono, configuração do servidor — precisa de autorização): o atualizador do servidor não tenta de novo depois de um build que falha; qualquer instabilidade residual custa uma publicação até o próximo commit. Decidir se deve tentar de novo.
- P-189b (dev): testes com esperas fixas curtas que passaram sob carga, mas podem falhar em servidor muito mais lento — crm-segmentos (6,5 s), frente142-painel (3,3 s), integracoes-testar (2 s), robot/manutencao/inatividade (4 s), atendimento-canais, wa-meta, portal, 154-varredura-rotas (8 s por rota).
- P-189c (dev): 176-e2e-senha e 176-sistema não foram validados em datas futuras (a data da troca de senha vem do relógio do banco, que a simulação não troca).
- P-189d (dev): virada do dia amostrada em três pontos por arquivo; suíte validada em 11 datas simuladas (até 06/2030) e o subconjunto de calendário em 51 — não é o ano todo.
- P-189e (dev, corrigido): a suíte passaria a falhar em 01/01/2027 (frente150-apolice-coletiva, 177-ensaio-migracao) e em outras datas; corrigido com relógio fixo (test/apoio-relogio.js) e datas relativas.

## Frentes 191, 192 e 193 (22/12/2026)
Resolvidas: P-184d (trava de avaria em dobro), P-187b (forma de pagamento na tela de fechamento), P-185e (corrida de abas; espera do Manual retirada), P-185f (Cadastros LOCAVIA em cartões no celular), P-187e (comparativo recontado: 216/17/0/7/34 = 274, agora com teste), P-187g (teste do despachante de abas), P-183h (composição do acréscimo de calendário à vista), P-183a (regional na Diretoria, painel principal e BI), P-190a/b/c (área do fornecedor conferida no navegador; remissão; teste de permissões do módulo).
- P-191a (dev, baixa): a trava de avaria não cobre o carro substituído no contratinho do Fleet nem dois cliques simultâneos em telas diferentes.
- P-191b (QA): conferir em aparelho físico o seletor de aba e os cartões do Cadastros LOCAVIA.
- P-191c (QA): clicar de ponta a ponta "Encerrar contrato" do Fleet com avaria quando há rascunho da vistoria (mensagem conferida pela API e por teste).
- P-191d (dev, regra permanente): tela nova com sub-aba guarda o elemento antes de esperar a resposta e confere se ele ainda está na página antes de desenhar (docs/MANUAL.md).
- P-192a (dono): no fechamento da locação, a hora de devolução sugerida deve ser a hora registrada na devolução da Frota, em vez do horário previsto de término? Muda o cálculo de diárias extras. Hoje a tela permite informar a devolução real à mão.
- P-192b (dono): no Fleet, quem gera o rascunho de fatura pode aprovar e emitir? Hoje pode; segregar seria regra nova.
- P-192c (dev): textos com código interno visíveis na tela (P-05, P-11, "fleet.aprovar", dica de API em Patrimônio › OS, título "Contratos" nos diálogos da caução, "Caução capturada" fora do cartão).
- P-192d (dev): "Já existe fornecedor com este documento" sai como aviso de sucesso; justificativa vazia no Decidir fecha sem mensagem.
- P-192e (dev): Patrimônio da frota › OS pede o número interno da OS; trocar por busca pelo número da OS ou placa.
- P-192f (QA/dono): homologar com WhatsApp conectado o envio do PDF da vistoria e da reserva e o login do fornecedor por código; caução no cartão depende de integração de pagamento.
- P-193a (dev — vou corrigir; só reduz acesso): relatórios básicos do BI (faturamento, rentabilidade, ocupação, OS, sinistros, multas, combustível) ignoram a restrição por unidade: restrito com "ver relatórios" enxerga a empresa toda.
- P-193b (dev): favorito, relatório salvo e envio agendado do BI não guardam a regional.
- P-193c (dono): orçado × realizado e pendências da Diretoria não têm unidade; com regional continuam da empresa toda (a tela avisa).
- P-193d (dono, site): a explicação do acréscimo em "Minhas reservas" e a aba "Requisições" do fornecedor só aparecem depois de republicar o site.
- P-193e (dev): PDF e e-mail da reserva com a composição conferidos pelas linhas geradas, não renderizados.

## Frente 196 — restrição por carteira e auditoria do catálogo (22/12/2026)
- P-182a ✅ resolvida (parte "não altera"): restrição por carteira criada, desligada por padrão. P-181d, P-181f e P-181j ✅ (as duas últimas conferidas, sem defeito).
- P-196a (dev — a decisão do dono de 22/12 já diz "não vê nem altera"): esconder clientes de outra carteira na LEITURA (lista, busca, 360º, dados de origem da migração — P-180f). Hoje o restrito vê, mas não altera.
- P-196b (dono): ligar a restrição em Clientes › Tabelas e regras › Restrição por carteira e marcar quem é restrito; confirmar se notas, documentos e oportunidades do cliente de outra carteira continuam abertos ao atendimento.
- P-196c (dev): esconder Editar e os botões de alteração da ficha para quem está restrito (hoje aparece o selo e o servidor recusa).
- P-196d (dono): SMTP por CNPJ — decidir se é necessário (hoje o SMTP é por pessoa).
- P-196e (dev): feriado estadual de MT sem ato oficial conferido (src/core/horas-uteis.js); conferir fonte oficial e cadastrar.
- P-196f (dev, baixa): política de estilos sem "unsafe-inline" (grande, baixo ganho).

## Frente 195 — escopo de unidade nos relatórios, textos de tela e trava de avaria (22/12/2026)
Resolvidas: P-193a (relatórios do BI respeitam a unidade de quem pede; relatório sem unidade é recusado ao restrito com mensagem), P-193b (favorito, salvo e agendado guardam a regional), P-192c/d/e (códigos internos fora da tela, caução, Decidir, busca da OS), P-191a (trava de avaria cobre carro substituído e confirmação simultânea).
- P-195a (dono, média): o painel do gestor e o cartão-resumo de orçamento somam a empresa toda para o usuário restrito nos cartões de jurídico, contabilidade, fiscal, orçamento e precificação (regra explícita antiga no código). Manter ou bloquear como nos relatórios?
- P-195b (dono, baixa): com carro substituído no Fleet, a trava de avaria é por contratinho (um rascunho de avaria de qualquer carro do contratinho impede avaria no encerramento). Passar a ser por carro?
- P-195c (dev, baixa): conferir pela tela o que a frente não exercitou — favorito com regional, Decidir da troca, caução no cartão (depende do Asaas), aviso de fornecedor repetido; confirmar que os registros de decisões (src/decisoes-172.js / 178) não aparecem em tela com código interno.
- P-195d: RESOLVIDA em 22/12 — o roteiro do QA passou a percorrer o seletor de abas no celular (236 telas no celular na conferência da frente 198).

## Frente 197 — restrição por carteira na leitura (22/12/2026)
Resolvidas: P-196a, P-196c, P-180f. A regra continua desligada por padrão; ligada, tem alcance "não vê nem altera" (padrão, conforme a decisão do dono) ou "vê, mas não altera". Regra e varredura de rotas em docs/CARTEIRA-RESTRICAO.md.
- P-197a (dono): BI/faturamento por cliente, painel executivo, filas da governança, LGPD/conformidade e inadimplência NÃO filtram por carteira (telas de gestão com permissão própria). Devem filtrar?
- P-197b (dev): conferir a carteira ao trocar o cliente de uma reserva já existente.
- P-197c (dev): revisar o vínculo de cliente por código em sinistros, assistência, cadastro-locavia e fleet-master, e a indicação de marketing.
- P-197d (dono): o restrito por carteira fica sem a ferramenta de migração (decisão conservadora da frente). Confirmar.
- P-197e (dono): confirmar a fronteira do balcão — registros existentes continuam visíveis com o nome do cliente; pedido novo para cliente de outra carteira é recusado dizendo de quem é a carteira.
- P-197f (dev): a abertura recusada de ficha escondida não gera auditoria (para não distinguir de cliente inexistente); avaliar registro interno.

## Frente 198 — imagens das telas no Manual (22/12/2026)
Resolvida: P-185c (79 imagens das telas reais, com dados fictícios, nos capítulos mais usados).
- P-198a (dev, média): Faturamento › A faturar (origem "Contratos RAC encerrados") mostra na coluna Período o número interno da data (ex.: 1798214400 → 1798560000) em vez de dd/mm/aaaa. Corrigir e depois incluir a captura dessa tela no Manual.
- P-198b (dev, baixa): ao mudar uma tela, refazer as imagens do módulo com `node scripts/manual-capturas.mjs <módulo>`; capítulos ainda sem imagem (Funil de clientes, Rascunhos do Fleet e os módulos fora da lista) ganham captura quando houver dado de exemplo que preencha a tela. As três imagens do próprio Manual foram tiradas antes de os capítulos terem imagens.
- P-198c (dev, avaliar): o banco novo nasce com a pessoa jurídica real da SAL (CNPJ, telefone e e-mail) cadastrada; ambientes de demonstração e de captura precisam sobrescrever, como faz scripts/manual-capturas-dados.mjs.
- P-198d (dev, baixa): a pesquisa do Manual não busca no texto das legendas das imagens.

## Frente 199 — datas cruas, carteira nos vínculos e textos de decisão (22/12/2026)
Resolvidas: P-198a (Período em dd/mm/aaaa; varredura de datas cruas em telas e exportações), P-197b (troca do cliente de reserva existente confere a carteira), P-197c (vínculo de cliente em sinistros, assistência, carro reservado, contrato master e indicação), parte de P-195c (tarefas criadas pelo sistema sem código interno).
- P-199a (dono): indicação registrada pelo código IND-XXXXX não é recusada quando o indicador é de outra carteira (a resposta sai sem o nome dele). Manter ou recusar?
- P-199b (dono): na lista de indicações, o restrito vê a indicação em que só um dos lados é da carteira dele, com o outro lado como "Cliente de outra carteira". Manter ou esconder a linha inteira?
- P-199c (dev, baixa): a varredura de datas foi estática; conferir em tela os PDFs e as telas não exercitadas (multa › Defesa/recurso, Fechamentos LOCAVIA, Reajustes). Históricos antigos da alienação continuam com AAAA-MM-DD no texto já gravado.
- P-199d (dev, baixa): não há tela para cadastrar o e-mail do setor de compras (só API).
- P-199e (registro): a migração 199_tarefas_decisao_texto reescreve a descrição de até 6 tarefas criadas pelo sistema em produção (só as não editadas; texto anterior guardado na auditoria).
- P-199f (dev, baixa): o campo "carro reservado para cliente" não tem tela; a regra de carteira vale só pela API.

## Frente 200 — homologação pela tela das frentes 195–199 (22/12/2026)
Resolvidas: P-195c (restou só a caução no cartão, que depende do Asaas), P-199c, P-199d (tela do e-mail do setor de compras), P-196e (feriado estadual de MT conferido: Lei Estadual 7.879/2002 — 20/11, que já é nacional; nada a cadastrar).
- P-200a (dono): Sinistro — o formulário preenche sozinho o CPF de quem está com o carro; se esse cliente é de outra carteira, o servidor recusa o vínculo e a pessoa restrita precisa apagar o CPF. Aceitar esse vínculo herdado ou continuar recusando?
- P-200b (dev, baixa): Compliance › Auditoria (tela e exportação) mostra o detalhe em formato técnico, com datas AAAA-MM-DD e nomes internos; traduzir para leitura comum.
- P-200c (dev, baixa): telefones sem máscara em Cadastros LOCAVIA › Pessoas, detalhe do pedido e busca global.
- P-200d (dev, baixa): códigos internos restantes em tela — "rent_fechamento" (Contabilidade › Gerar do Financeiro), nomes de tabela na nota da gestão do Lion, "aguardando_qr" (Transmissão); Fiscal pede competência como "AAAA-MM".
- P-200e (dev, baixa): pergunta com campo de data e hora no padrão de janelas; estrela "☆ Favoritar" não reflete o favorito aberto no hub de relatórios.
- P-200f (QA): exportações não exercitadas por falta de dado (recibo, medição do Fleet, impressos de sinistro/venda, licenciamento devido, razão contábil) e caução no cartão com Asaas.
- P-200g (dev, baixa): Assistência 24h abre chamado sem vínculo ao cadastro do cliente (só placa/telefone/nome); avaliar ligar ao cadastro, o que traria a regra de carteira junto.

## Frente 201 — leitura comum nas telas (22/12/2026)
Resolvidas: P-200b (Auditoria em leitura comum), P-200c (telefone com máscara nas telas), P-200d (códigos internos), P-200e (estrela do favorito e pergunta com data e hora).
- P-201a (dono, baixa): "Ver detalhe técnico" da Auditoria aparece para todos com "Segurança: ver"; decidir se fica só para o administrador.
- P-201b (dev, baixa): identificadores que continuam em tela por serem literais de integração ou modelo (eventos dos Webhooks de saída, variáveis dos modelos, escopos do Dropbox, coluna codigo_referencial); avaliar um nome comum ao lado.
- P-201c (dev, baixa): exportações CSV/PDF com telefone sem máscara (Pessoas do LOCAVIA e outras) e rótulos de permissão com o número da frente na planilha da matriz.
- P-201d (dev, baixa): ampliar o dicionário de ações da auditoria (ações sem nome próprio saem com texto derivado, às vezes sem concordância) e incluir o tipo data+hora no guia vivo.
- P-201e (QA): o campo nativo de data e hora segue o idioma do aparelho; conferir em aparelho em português.

