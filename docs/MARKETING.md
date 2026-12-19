# Marketing: campanhas, cupons e origem dos leads

Botão **📣 Marketing** (aparece para quem tem "Marketing: ver"). Código: `src/marketing.js` (migração `065_marketing_campanhas`) e `src/marketing-crescimento.js` (migração `098_marketing_crescimento`: consentimento, envios de campanha, indicação, NPS automático, calendário editorial), telas `public/marketing.js` e `public/marketing-crescimento.js`, testes `test/marketing.test.js` e `test/marketing-crescimento.test.js`.

## Abas

### 📣 Campanhas

- Nome, canal (WhatsApp, site/chat, Google, Instagram, Facebook, indicação, licitação, parceiro, campanha, outro), período, **orçamento investido informado**, código (ex.: `NATAL`), página de destino, `utm_source`/`utm_medium`/`utm_campaign` (vazio = preenchido pelo canal e pelo código) e observação.
- **Link com UTM** pronto para copiar. Se a campanha tem cupom ativo ligado, o link leva `?cupom=CÓDIGO`, e o formulário de reserva do site já preenche o campo "Cupom promocional" com esse parâmetro (`site-aluguenasal/html/assets/js/site.js`).
- Texto sugerido para o anúncio que leva ao WhatsApp: `CUPOM <código>`.
- Indicadores no período escolhido: leads, conversões e **custo por lead = investido ÷ leads**. Sem investido ou sem leads, aparece "—". Nada é estimado.
- Arquivar = desmarcar "Ativa". Nada é apagado.
- Um código não pode ser de duas coisas: campanha e cupom só repetem o código quando o cupom é da própria campanha (campanha `NATAL` com cupom `NATAL`).

### 🎟️ Cupons

- Código, tipo (% ou valor em R$), validade (de/até, inclusive), limite de usos (vazio = sem limite), categorias de carro da Tabela de preços (nenhuma = todas), campanha e observação. **Nenhum cupom vem pronto.**
- **Conferir cupom:** pelo código do pedido (usa a categoria e o total do pedido) ou por categoria + valor base. Mostra se vale (vencido, ainda não começou, limite atingido, categoria fora, desativado) e o **desconto sugerido**. Um desconto em valor nunca passa do total.
- **Registrar uso** no pedido (ou no cliente): confere tudo de novo na mesma transação (o limite não estoura) e grava o desconto **sugerido**. Se o pedido ainda não tinha origem, ele recebe a campanha do cupom, como marcação da equipe.
- **Decisão:** "Apliquei" (a equipe lançou o desconto onde cabe) ou "cancelar" (com motivo, e o uso deixa de contar no limite). O código de um cupom já usado não muda.

#### Por que o desconto não é aplicado automaticamente

A cotação do pedido vem da Tabela de preços (`src/lion/pricing.js` e `catalog.js`), com desconto progressivo próprio e hash da proposta aprovada. Não há campo de desconto manual no pedido de reserva. Mudar o valor de reserva, contrato ou fatura é decisão humana e passa por aprovação. Por isso o cupom só **sugere**: a equipe aplica onde couber (por exemplo, no campo de desconto da fatura em 🧾 Faturamento, ou negociando a proposta) e marca o uso como aplicado. O sistema nunca altera preço, contrato nem financeiro por causa de um cupom.

### 🧭 Origem dos leads

Cada **cliente (CRM)**, **conversa** (WhatsApp ou chat do site), **pedido de reserva** ou **solicitação do site** pode ter uma origem: canal, campanha, cupom, `utm_*`, detalhe (quem indicou, qual parceiro), como foi registrada (automática ou pela equipe) e a **evidência** (de onde a informação saiu).

**Captura automática** (só do que o sistema já recebe; nada é inventado):

| Onde | O que é lido | Resultado |
|---|---|---|
| Chat do site | `webchat_sessions.page`: o endereço da página do site onde o chat abriu (o `webchat.js` do site manda `location.href`) | `utm_*`, `?cupom=`/`?coupon=` cadastrado, `gclid` (Google), `fbclid` (Facebook/Instagram), ou o site de onde veio (google.com, instagram.com…). Sem nada disso: canal **site** |
| Formulários do site (Solicitações) | `portal_requests.page` (o `portal.js` do site manda `location.href`) | Igual ao chat. Sem nada: canal **site** |
| WhatsApp | A **primeira mensagem** de uma conversa nova ou reaberta | Código de campanha/cupom cadastrado (`CUPOM NATAL`, `*Cupom:* NATAL`, que o formulário de reserva do site monta, ou o código sozinho como palavra) → campanha e canal dela. Texto do site ("Vim pelo site…") → **site**. Sem nada: canal de entrada **WhatsApp** |
| Pedido de reserva | Origem da conversa (`chat_id`) ou do cliente | Herdada no relatório. Pedido com `origin = 'site'` e sem conversa → **site** |

- A primeira origem registrada vale (**primeiro toque**). A captura automática nunca sobrescreve.
- Cupom informado mas não cadastrado fica no detalhe ("cupom informado não cadastrado: XPTO") e não vira campanha.
- Grupos do WhatsApp não viram lead.
- O site, o chat do site e o WhatsApp atendem a empresa 1 (como o robô, o Lion e o portal). As conversas não têm empresa própria, então a origem de conversas só existe na empresa 1.
- Chat e formulários são capturados ao receber a mensagem (evento `incoming` de `src/chats.js`) e também por uma varredura idempotente ao abrir a aba ou o relatório.
- A avaliação no Google (convite depois de nota alta) não é origem de lead e não entra aqui.

**Marcação manual:** botão "🧭 Marcar origem" (busca por nome, telefone, código do pedido ou protocolo) ou "Corrigir" em cada linha. A marcação da equipe substitui a automática. Indicação e parceiro exigem o detalhe. O audit guarda antes → depois (canal, campanha, método), sem o detalhe livre. Pode marcar quem tem "Marketing: gerenciar" ou "CRM: editar" (todo atendente tem; é quem pergunta "como nos conheceu?"), mas a tela só abre com "Marketing: ver".

A aba lista também os **pedidos de reserva do período sem origem nenhuma**, para a equipe marcar.

### 📈 Relatório

Período (padrão: últimos 30 dias), por origem e por campanha, com exportação CSV:

- **Leads:** registros de origem que chegaram no período, contando uma vez cada cliente já identificado. Para o cliente, a origem marcada pela equipe vale mais que a automática; entre iguais, vale a primeira.
- **Pedidos:** pedidos de reserva criados no período, com a origem resolvida por: origem do próprio pedido → da conversa → do cliente.
- **Confirmadas** (status "confirmada", pagamento recebido) e **valor das confirmadas**.
- **Contratos:** pedidos do período com contrato emitido (não cancelado).
- **Conversões:** pedido com contrato emitido ou reserva confirmada.
- **Faturado / recebido:** faturas emitidas no período (não canceladas) ligadas ao pedido, ao contrato ou ao cliente. Recebido = fatura paga. Fatura sem ligação com pedido, contrato ou cliente cai em "Sem origem registrada".
- **Campanhas:** investido, custo por lead e custo por conversão.
- **Cupons usados** no período: usos, aplicados e desconto aplicado (o valor sugerido que a equipe confirmou).
- O que não tem origem aparece na linha **"Sem origem registrada"**, sempre por último.

**Até onde a ligação vai:** lead → pedido (por `chat_id` ou `customer_id`) → contrato (`contracts.reservation_id`) → fatura (`invoices.reservation_id`/`contract_id`/`customer_id`). Locação fechada fora do sistema, ou fatura sem esses vínculos, não tem como ser atribuída. Lançamentos avulsos do Financeiro não entram.

### ✅ Consentimento (migração 098, `src/marketing-crescimento.js`)

- Só recebe **envio de marketing** quem **autorizou** e não respondeu SAIR. Base legal: consentimento (LGPD, Lei 13.709/2018, art. 7º, I, e art. 8º: livre, informado, demonstrável e revogável a qualquer momento; https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709.htm).
- A fonte da verdade continua sendo o campo do CRM (`customers.consent_marketing`). O Marketing guarda o **histórico com a evidência** (`mkt_consents`): concedido/revogado, de onde veio (equipe, pré-cadastro do site, SAIR no WhatsApp, pedido do titular), o texto da evidência, quem e quando. Também vai uma nota "lgpd" na ficha do cliente.
- A equipe só registra a autorização **escrevendo a evidência** ("pediu pelo WhatsApp em 10/12 para receber promoções"). Retirar não exige texto.
- **SAIR** no WhatsApp (resposta a um Disparo ou ao convite do NPS) retira a autorização sozinho (evento `optout` de `src/broadcast.js`).
- Autorizar de novo **não** tira ninguém da lista de SAIR; isso continua só com o administrador em 📣 Disparos. Quem saiu nunca recebe envio.
- Contadores: autorizaram, sem autorização, retiraram, responderam SAIR. Filtro por situação e busca.

### 📤 Envios (campanha + segmento → Disparo)

- Uma **campanha** e um **segmento do CRM** viram um Disparo do motor que já existe (`src/broadcast.js`). Não há motor novo: o envio aparece em 📣 Disparos, onde se pausa, continua ou cancela.
- O público sai do segmento com a trava **"só quem autorizou marketing, tem conversa no WhatsApp e não respondeu SAIR"** (`require_consent`), conferida de novo pelo motor antes de cada mensagem.
- As travas nunca passam dos padrões seguros do motor: intervalo de 25 a 60 s ou mais, lotes de até 40 com pausa de pelo menos 10 min, até 400 por dia, das 8h às 20h, rodapé SAIR obrigatório. Valores maiores enviados pela tela ou pela API são reduzidos a esses limites. O motivo é o risco de banimento do número no WhatsApp não oficial.
- **Só administrador** agenda, como nos Disparos. "Quantos recebem?" mostra quantos estão no segmento, quantos estão sem autorização, quantos responderam SAIR e quantos recebem.
- Resultado por envio, dentro da janela escolhida (padrão 30 dias depois de cada mensagem): enviadas/entregues/lidas, quem respondeu, quem respondeu SAIR, **pedidos** criados nessas conversas, **contratos** desses pedidos e **faturado** (faturas ligadas ao pedido ou ao contrato).

### 🤝 Indicações

- **Programa:** a SAL define o benefício (desconto em %, em R$ ou outro, descrito) e escreve as regras. **Nada vem pronto.** O programa fica desligado até ter benefício.
- **Código do indicador:** cada cliente tem um código fixo `IND-XXXXX` (busque o cliente na aba e clique em "ver código"). Há um texto sugerido para ele repassar.
- **Captura automática:** quem chama no WhatsApp ou no chat do site com o código na 1ª mensagem vira indicação. A origem genérica da conversa (WhatsApp/site sem campanha) passa a ser **Indicação**. Autoindicação (mesmo telefone ou mesmo cliente) é ignorada. Vale a primeira indicação de cada pessoa.
- **Registro manual:** código do indicador + nome e WhatsApp do indicado (`crm.editar` ou `marketing.gerenciar`).
- **Conversão:** quando o indicado (achado pelo telefone) tem **contrato emitido, não cancelado, depois da indicação**, a indicação vira "convertida", com o benefício do programa congelado naquele momento.
- **Benefício:** só é **aprovado** por quem tem `marketing.desconto.aprovar`, conforme as **alçadas** (tipo "Benefício de indicação"; valor = benefício em R$, percentual conta como R$ 0). Quem registrou a indicação não aprova a própria (exceto administrador, marcado como autoaprovação). Depois, quem lançou o benefício (ex.: desconto na próxima fatura) marca **concedido** dizendo onde. Cancelar exige motivo. **Nada é lançado no financeiro automaticamente.**
- Ranking de quem mais indica (convertidas/indicações).

### ⭐ NPS automático

- Depois da **devolução** (fim da locação de contrato aceito ou assinado), o cliente recebe pelo WhatsApp o link da **Minha conta**, onde dá a nota de 0 a 10. A nota entra no NPS do CRM (`crm_nps`, `src/crm/relacionamento.js`).
- **Desligado por padrão.** Um convite por contrato. Só locações que terminaram **depois de ligar** (sem disparo do passado) e há no máximo N dias (padrão 7). Espera configurável depois do fim (padrão 24 h).
- Só no horário escolhido (padrão 9h–19h, entre 8h e 20h, horário de Cuiabá). Limite por dia de 1 a 50 (padrão 20). Intervalo aleatório de 1,5 a 4 min entre convites. **Nunca enquanto um Disparo está enviando** (mesmo número). Só com o WhatsApp conectado.
- Pula e registra o motivo: sem conversa no WhatsApp, respondeu SAIR, retirou a autorização. Já avaliado na Minha conta não recebe.
- A mensagem precisa ter `{link}` (também `{primeiro_nome}` e `{contrato}`) e sempre leva o rodapé SAIR. Responder SAIR ao convite vale como nos Disparos.
- Só na empresa principal: a Minha conta e o WhatsApp atendem a empresa 1.
- Indicadores: convites enviados, respondidos, taxa de resposta, aguardando a vez, pulados.
- **Nota respondida na própria conversa (109).** O cliente pode responder ao convite só com o número (0 a 10). A captura é um gancho que roda **depois** do fluxo normal da mensagem (robô, menus, avaliação 1–5 do atendimento), nunca lança erro e nunca responde ao cliente. Na dúvida, **não captura** (a conversa segue normal). Só captura quando **tudo** isto vale:
  - conversa individual do WhatsApp (grupo nunca), mensagem de texto do cliente que é só o número 0–10;
  - a mensagem não é resposta da pesquisa de satisfação do atendimento e, se não abriu atendimento novo, a conversa não está em menu do robô, fluxo ou manutenção;
  - existe **exatamente um** convite enviado e não respondido para aquela conversa, enviado há no máximo 72 h, e o contrato ainda não tem nota;
  - a mensagem anterior da conversa (sem contar notas internas) é o **próprio convite**: se houve qualquer outra mensagem no meio, não captura;
  - a opção "Gravar a nota respondida na conversa do WhatsApp" (padrão ligada) está ligada.
  A nota entra no NPS do CRM com o canal "Resposta no WhatsApp ao convite automático", o convite fica como respondido (💬 na coluna Nota) e a conversa ganha uma nota interna. Auditoria `marketing.nps_respondido_whatsapp`. Migração `109_mkt_nps_whatsapp`. Testes: `test/mkt-crm-gov-nps-whatsapp.test.js`.

### 🗓️ Calendário editorial

- Publicações do mês: data, canal (Instagram, Facebook, perfil no Google, site/blog, WhatsApp, e-mail, outro), título, briefing, situação (ideia, em produção, agendado, publicado, cancelado), campanha, responsável e link publicado.
- Mostra as publicações com a data passada que ainda não foram publicadas. Não publica nada nas redes: é planejamento.

### Pré-cadastro do site

- O formulário de pré-cadastro (Minha conta) manda a página (`utm_*`, `?cupom=`) e uma caixa **opcional e desmarcada**: "Quero receber promoções e novidades da SAL pelo WhatsApp". Isso só vale para clientes, não para fornecedores.
- Quando o código é confirmado, o cliente criado ganha a **origem** pela página (ou "site") e, se marcou a caixa, a **autorização** com a evidência "caixa marcada no pré-cadastro em DD/MM, WhatsApp confirmado por código".

### Cupom: aprovação pelas alçadas (098)

- Marcar o uso como **aplicado** agora exige `marketing.desconto.aprovar` e passa pelas **alçadas** (tipo "Desconto de cupom", valor = desconto sugerido). Com regra de 2 etapas, o uso continua "sugerido" até a última aprovação. Quem registrou o uso não aprova o próprio (exceto administrador, marcado como autoaprovação). Cancelar continua com `marketing.gerenciar`. O uso pendente aparece na fila "Aguardando minha aprovação" das alçadas.

### Benefício lançado na fatura (109)

- Ao emitir uma fatura (💵 Faturamento), depois de informar o CPF/CNPJ do cliente, aparece a lista **"Benefício de marketing"** com o que já foi **aprovado** para ele: uso de cupom "aplicado" (do cliente ou de reserva dele, com desconto em R$) e indicação com benefício "aprovado" em que ele é o indicador (valor em R$ ou percentual; benefício só em texto não entra). **Nada é escolhido sozinho:** quem emite decide.
- O desconto do benefício soma ao desconto manual e fica escrito nas observações internas da fatura. Nunca passa do valor aprovado (percentual é calculado sobre o subtotal da fatura) e não pode zerar a fatura.
- **Sem duplicar:** cada benefício só pode estar lançado em uma fatura ativa (índice único). A indicação passa a "concedida" com a nota "Desconto … lançado na fatura nº N". Se a fatura for **cancelada**, o benefício volta a ficar disponível (a indicação volta a "aprovada").
- Exige `faturamento.emitir` (só pessoas). Auditoria `marketing.beneficio_lancado_fatura` e `marketing.beneficio_liberado`. Código: `src/marketing-beneficios.js` (migração `109_mkt_beneficios`, tabela `mkt_benefit_launches`), ligado ao faturamento por `setBenefitHook`. Testes: `test/mkt-crm-gov-beneficios.test.js`.
- Também vale para a cobrança avulsa do Financeiro (114, abaixo).

### Benefício na cobrança avulsa do Financeiro (114)

- Na lista do 💰 Financeiro, a cobrança **a receber, em aberto, criada direto no Financeiro** (sem fatura) ganha o botão **🎁**: mostra os benefícios aprovados do cliente da cobrança (mesmo CPF/CNPJ do cadastro) e quem tem `financeiro.editar` escolhe um. O valor em aberto da cobrança diminui e a observação interna registra "de R$ X para R$ Y". **Nada é lançado sozinho.**
- Mesmas travas da fatura: nunca acima do valor aprovado pela alçada (percentual sobre o valor da cobrança), não zera a cobrança, um benefício só fica lançado em **uma** fatura **ou** cobrança (o mesmo índice único; na cobrança `invoice_id = 0` e `fin_entry_id` = a cobrança) e cada cobrança recebe no máximo um benefício.
- **Cancelou a cobrança** → o benefício volta a ficar disponível e o valor original volta. **🎁 de novo** numa cobrança com benefício → "Desfazer" (só em aberto). Cobrança **paga** = benefício usado (para devolver, estorne a baixa antes).
- Recusado: cobrança de fatura (o benefício vai na emissão da fatura), de fornecedor, paga/cancelada, com Pix ou link já gravados (tire, lance o benefício e gere de novo: o valor muda) ou com cobrança aberta no gateway. Mudar o valor da cobrança com benefício lançado é recusado (`COBRANCA_COM_BENEFICIO`): desfaça antes.
- **Acordo de dívida** (🤝): a cobrança renegociada mantém o benefício usado (o acordo foi feito sobre o valor já descontado); se o acordo for cancelado, ela reabre com o desconto e o benefício continua lançado nela.
- Funcionário restrito às suas unidades: cobrança de fora = 404. Auditoria `marketing.beneficio_lancado_cobranca` e `marketing.beneficio_liberado`. Migração `114_mkt_beneficio_cobranca` (colunas `fin_entry_id` e `original_cents`). Testes: `test/fin-pag-mkt-beneficio-cobranca.test.js`.

### Origem e cupom no pedido de reserva e na ficha 360º (109)

- O pedido de reserva mostra o cartão **🎯 Marketing**: origem do pedido (ou herdada da conversa/cliente), campanha, UTM e os cupons usados, com a situação. Precisa de `reservas.ver` ou `marketing.ver`.
- A ficha 360º do CRM mostra a origem com UTM e o bloco "Origem e cupons" (ver `docs/CRM.md`).
- **Marcar/corrigir ali mesmo (114):** o cartão do pedido tem **✏️ Marcar origem / Corrigir origem** e o bloco da ficha 360º também. O formulário traz canal, campanha, cupom, detalhe e **utm_source / utm_medium / utm_campaign**, já preenchido com a origem própria. No pedido grava a origem **do pedido** (deixa de herdar da conversa/cliente); na ficha, a **do cliente** — que passa a valer mais que a marcada num pedido ou conversa dele. Corrigir só o canal mantém o UTM capturado; apagar o UTM é deixar o campo vazio. Quem pode: `marketing.gerenciar` ou `crm.editar` (padrão da equipe); o Lion nunca. Auditoria `marketing.origem_marcada` com antes → depois (canal, campanha, utm) e a tela (`pedido`/`ficha`). Testes: `test/fin-pag-mkt-origem.test.js`.

### ROI por campanha (098)

- O relatório traz, por campanha, os **descontos de cupom aplicados** e o **ROI = (faturado atribuído − investido informado − descontos aplicados) ÷ investido**. Sem investido aparece "—". É receita faturada, não lucro. Também vai para o CSV.

## Permissões

| Permissão | O que libera |
|---|---|
| `marketing.ver` | Ver campanhas, cupons, usos, origem e relatório; conferir cupom |
| `marketing.gerenciar` | Campanhas, cupons, registrar e decidir uso de cupom, marcar origem. **Só pessoas** (`HUMAN_ONLY`): mexe com preço |
| `crm.editar` (padrão do atendente) | Marcar a origem do lead |
| `marketing.desconto.aprovar` | Aprovar o desconto de cupom e o benefício de indicação, conforme as alçadas. **Só pessoas** (`HUMAN_ONLY`) |
| `crm.editar` | Também: registrar ou retirar a autorização de marketing (com evidência), registrar indicação e ver o código do indicador |
| administrador | Agendar envio de campanha (como nos Disparos) |

- Administrador tem tudo. As colunas "Marketing (ver/gerenciar)" estão em Ajustes › Usuários.
- Consentimento, envios, indicações, NPS automático e calendário (098): o Lion não faz nada; todas as funções recusam o Lion.
- O **Lion só consulta** os contadores (`GET /api/marketing/resumo` / `summary`). Nunca cria campanha nem cupom e nunca marca origem. Não foi criada ferramenta nova para o Lion.
- Tudo é isolado por `company_id`: campanha, cupom, categoria, pedido e cliente de outra empresa não são aceitos. O mesmo código de cupom pode existir em empresas diferentes.
- `audit()` em toda mudança (campanha criada/alterada/arquivada, cupom criado/alterado/desativado, uso registrado/aplicado/cancelado, origem marcada, relatório exportado). Nomes, telefones e o detalhe livre ficam fora do audit e dos logs.

## Painel

O cartão "Marketing" aparece no Painel quando há campanha ou cupom cadastrado. Mostra os leads com origem em 30 dias, as campanhas no ar, os cupons válidos e os descontos sugeridos que aguardam a equipe. O mesmo número de descontos aguardando aparece no selo do botão 📣.

## API (`/api/marketing`, sessão da equipe)

| Método | Rota | O quê |
|---|---|---|
| GET | `/meta`, `/resumo` | Listas da tela; contadores |
| GET/POST/PUT | `/campanhas`, `/campanhas/:id` | Campanhas (`?all=1` inclui arquivadas) |
| GET/POST/PUT | `/cupons`, `/cupons/:id` | Cupons |
| POST | `/cupons/validar` | Confere `code` com `reservation_id` ou `category_id` + `base` |
| GET/POST | `/usos` | Usos de cupom (registrar: `code` + `reservation_id` ou `customer_id`) |
| POST | `/usos/:id/decidir` | `status`: `aplicado` ou `cancelado` (+ `note`) |
| GET/POST | `/origens` | Lista do período (`from`, `to`, `channel`, `campaign_id`, `method`) com pedidos sem origem; marcar (`subject_type`, `subject_id`, `channel`, `campaign_id`, `coupon_id`, `detail`, 114: `utm_source`, `utm_medium`, `utm_campaign`, `utm_content`, `utm_term`, `tela`) |
| GET | `/origens/opcoes`, `/origens/propria?subject_type&subject_id` | Canais, campanhas e cupons ativos para marcar; a origem própria do alvo (114; quem marca) |
| GET | `/origens/buscar?q=` | Busca o que marcar |
| GET | `/relatorio`, `/relatorio.csv` | Relatório do período |
| GET | `/usos/:id/alcada` | Situação da alçada do uso de cupom |
| GET | `/crescimento` | Contadores e o que a pessoa pode fazer (098) |
| GET/POST | `/consentimentos`, `/consentimentos/:customerId` | Situação e histórico; registrar (`customer_id`, `granted`, `evidence`) |
| GET/POST | `/envios`, `/envios/previa` | Envios de campanha; prévia; agendar (`campaign_id`, `segment_id`, `bodies`, `send_at`, travas, `window_days`) |
| GET/POST | `/indicacoes` | Lista com ranking; registrar (`code` ou `referrer_customer_id`, `referred_customer_id` ou `referred_name` + `referred_phone`) |
| GET/PUT | `/indicacoes/programa` | Programa (benefício e regras) |
| POST | `/indicacoes/codigo` | Código do cliente (`customer_id`) |
| POST | `/indicacoes/:id/aprovar`, `/indicacoes/:id/decidir` | Aprovar benefício (alçada); `action`: `conceder` ou `cancelar` + `note` |
| GET/PUT | `/nps-automatico` | Convites e indicadores; configuração |
| GET/POST/PUT | `/calendario`, `/calendario/:id` | Calendário editorial (`?month=AAAA-MM`) |
| GET | `/beneficios/disponiveis?doc=` | Benefícios aprovados do cliente para lançar na fatura (109; `faturamento.emitir`) |
| GET | `/beneficios/lancamentos?invoice_id=` | Benefícios lançados (109) |
| GET | `/pedidos/:id/marketing` | Origem e cupons do pedido de reserva (109) e `pode_marcar` (114) |
| GET/POST | `/beneficios/cobranca/:id`, `/beneficios/cobranca/:id/desfazer` | Benefício na cobrança avulsa do Financeiro: ver/lançar (`ref`)/desfazer (114; `financeiro.editar`) |

## Fica para depois

- Publicação automática nas redes a partir do calendário: depende das APIs da Meta e do Google (credenciais do dono).

- Campo de cupom no próprio pedido de reserva com desconto aplicado na cotação: exige um ponto de desconto manual na precificação e na aprovação, que hoje não existe.
- Página de destino por campanha no site, e captura de UTM no clique do botão flutuante do WhatsApp (o site manda só o texto fixo "Vim pelo site da SAL"; para levar a campanha, o anúncio deve usar o texto `CUPOM <código>`).
- Investimento puxado das plataformas de anúncio (Google Ads, Meta): sem integração; o valor é informado.
