# Manual de operação do dia a dia — Plataforma SAL

Para quem usa a SAL no trabalho: atendentes, comercial, frota, financeiro, RH, jurídico e gestores.
Não precisa saber nada de informática. Cada tarefa vem em passos numerados: onde clicar e o que aparece.

> Este manual resume o que o sistema já faz. Os detalhes de cada módulo estão nos outros arquivos desta pasta
> (`docs/`), citados no fim de cada seção. Onde algo ainda depende de uma conta, senha de serviço ou decisão,
> aparece **"pendente de configuração: …"**.

---

## 0. Antes de começar

### 0.1 Entrar no sistema
1. Abra **https://atendimento.aluguenasal.com.br** no computador ou no celular.
2. Digite o **usuário** e a **senha** que o administrador criou para você.
3. Se aparecer **"🔐 Verificação em duas etapas"**, clique em **"📱 Receber código pelo WhatsApp (recomendado)"**,
   espere a mensagem com o código de 6 dígitos e digite. Na primeira vez, baixe os **10 códigos de recuperação**
   (botão **"⬇️ Baixar .txt"**) e guarde fora do celular. Passo a passo completo no manual administrativo
   (`docs/MANUAL-ADMINISTRATIVO.md`, seção 6).
4. Errou a senha 5 vezes? O login fica bloqueado por 15 minutos (ou o administrador desbloqueia).

### 0.2 A tela inicial
- **No computador**: no centro aparecem o **painel principal** (saudação, indicadores e pendências que você pode
  ver) e, abaixo, os **cartões dos módulos**: 💬 Atendimento, 🦁 Comercial, 🚗 Operação, 💰 Financeiro,
  👥 Pessoas e 🏛️ Gestão. As conversas do WhatsApp ficam na lista da esquerda, com os filtros **Fila, Minhas,
  Todas** em cima.
- **No celular**: a barra de baixo tem as conversas; o botão **☰ Módulos** abre os mesmos cartões em tela cheia.
- **🏠 Módulos** (barra de cima) fecha a conversa aberta (sem finalizar) e volta para os cartões.
- **⚙️** (barra de cima) abre os **Ajustes**.
- Você só vê os módulos e números para os quais tem permissão. Se faltar algum, peça ao administrador.
- O **painel principal** mostra, por exemplo: conversas na fila, retiradas e devoluções de hoje, carros
  disponíveis, contas vencidas, faturas do mês, **minhas tarefas atrasadas**, **aprovações aguardando você** e
  documentos a vencer. Clicar numa pendência abre o módulo e a aba certa.

### 0.3 Ajuda dentro do sistema
- **🦁 Lion** (barra de cima ou no cabeçalho de um módulo): assistente que explica telas e mostra números que você
  pode ver. Ele **só orienta**: nunca aprova nem executa operação financeira, contratual, fiscal, contábil ou
  jurídica. Respostas com IA dependem da chave do Claude (pendente de configuração: chave da API do Claude em
  Ajustes › IA e geral, se ainda não estiver cadastrada).

### 0.4 Regras que valem para todos os módulos
- **Nada é apagado.** Registros errados são **cancelados, estornados ou arquivados com motivo**, e tudo fica no
  histórico.
- **Quem decide é uma pessoa.** Aprovar reserva, emitir contrato, aprovar orçamento de oficina, aprovar compra,
  aprovar férias, decidir sinistro, fechar locação, lançar na contabilidade: só funcionário com permissão. O Lion e
  as automações nunca fazem isso.
- **Ninguém aprova o próprio pedido** quando há regra de alçada (✍️ Alçadas).
- Quem é **"restrito às suas unidades"** vê só os carros e registros das unidades dele.
- Nunca mande senhas, códigos ou chaves pelo WhatsApp ou pelo chat.

---

## 1. 💬 Atendimento (WhatsApp, chat do site, solicitações e e-mail)

### 1.1 Atender uma conversa do WhatsApp
1. Na lista da esquerda, clique em **Fila** (conversas esperando alguém).
2. Clique na conversa. Para ficar com ela, clique em **Assumir** — ela passa para **Minhas**.
3. Escreva e envie. Atalhos úteis:
   - digite **/** para usar uma **resposta rápida**;
   - **🔒 Nota interna**: só a equipe vê;
   - responder citando uma mensagem, mandar foto, áudio, vídeo ou documento;
   - **✨ Sugerir resposta** (a IA escreve um rascunho que você revisa) e **✨ Resumir** (pendente de
     configuração: chave da API do Claude).
4. Para passar para outro setor ou colega, use a lista **Transferir** no alto da conversa (no celular, no botão
   **⋯**). Ali também ficam **🪪 Ficha** (dados e etiquetas do cliente), **💰 Cotar** (cotação para este cliente) e
   **📥 Solicitação** (abrir uma solicitação em nome dele).
5. Terminou: **Finalizar**. Se a empresa exigir, escolha o **motivo de encerramento**. O cliente pode receber a
   pesquisa de satisfação (nota de 1 a 5).
6. Se o cliente voltar a escrever, a conversa reabre na fila.

O que acontece sozinho: o **robô de setores** pergunta o setor na primeira mensagem (1 Comercial, 2 Licitação,
3 Financeiro, 4 Frota, 5 RH, 6 Jurídico), há mensagem fora do horário e, se ligado, o **Lion** faz a cotação
automática (vem desligado; veja `docs/LION-COTACAO.md`).

### 1.2 Iniciar uma conversa nova
1. Cartão **💬 Atendimento › Nova** (ou botão **Nova** no celular).
2. Digite o número com DDD. O sistema confere se tem WhatsApp e acerta o 9º dígito.

### 1.3 Chat do site
- As conversas do site entram na **mesma fila**, com o selo 🌐. Atende-se igual ao WhatsApp.
- O chat só aparece no site depois que o administrador liga em **Ajustes › Chat do site** (vem desligado).

### 1.4 Solicitações do site (📥)
Os formulários da Área do cliente, do fornecedor e da Minha conta viram **solicitações** com protocolo
(ex.: SOL-000123).
1. Cartão **💬 Atendimento › Solicitações**.
2. Use os cartões do alto: **em aberto, novas, comigo, sem responsável, atrasadas**.
3. Abra a solicitação, escolha o **responsável**, a **situação** (Recebida → Em andamento → Aguardando sua
   resposta → Resolvida/Cancelada), a prioridade e o prazo.
4. **💬 Responder ao cliente**: aparece no site e vai pelo WhatsApp. **🔒 Nota interna**: só a equipe vê.
5. Abas extras: **🤝 Fornecedores** (aprovar, reprovar, bloquear — quem tem "Aprova fornecedores") e
   **🔑 Acessos** (liberar acesso à Minha conta — administrador).
6. A equipe também pode abrir uma solicitação em nome do cliente (ex.: quando ele ligou).

Prazos automáticos por tipo: assistência 2 h, prorrogação 12 h, avaria/manutenção/2ª via 24 h,
multa/reclamação 48 h, proposta 72 h, credenciamento 5 dias, LGPD 15 dias.

### 1.5 E-mail dentro da plataforma
1. Cartão **💬 Atendimento › 📧 E-mail** (precisa da permissão "E-mail").
2. Primeira vez: aba **⚙️ Minhas contas › ➕ Cadastrar a minha caixa de e-mail**, preencha os dados (o botão
   **"Preencher a sugestão Locaweb"** ajuda) e **digite você mesmo a senha** do seu e-mail. **💾 Salvar** testa a
   conexão na hora.
3. As mensagens chegam a cada 3 minutos; **🔄 Atualizar** busca na hora.
- Pendente de configuração: cada pessoa precisa cadastrar a própria caixa e senha na tela (P-10).

### 1.6 Equipe e tarefas
- **Equipe**: chat interno entre os atendentes.
- **📋 Tarefas** (cartão 👥 Pessoas): **➕ Nova tarefa** com responsável, setor, prazo, prioridade e vínculo
  (cliente, placa, contrato…). Situações: A fazer → Em andamento → Aguardando terceiros → Concluída. O número
  vermelho no botão soma as suas tarefas de hoje e atrasadas. O botão **📋 Criar tarefa** também aparece no
  veículo, na ficha do cliente e no contrato.

### Rotina do atendimento
| Quando | O que fazer |
|---|---|
| Todo dia, ao chegar | Abrir **Fila** e **Minhas**; conferir **Solicitações › atrasadas** e **sem responsável** |
| Durante o dia | Assumir conversas, responder solicitações dentro do prazo, finalizar com motivo |
| Todo dia, ao sair | Nenhuma conversa "Minhas" esquecida aberta; tarefas de hoje concluídas ou com prazo novo |
| Toda semana (gestor) | **Ajustes › Relatórios** e o relatório de atendimento (por atendente, setor e motivo) |

Detalhes: `docs/ATENDIMENTO.md`, `docs/CHAT-DO-SITE.md`, `docs/EMAIL.md`, `docs/TAREFAS.md`, `docs/LION-COTACAO.md`.

---

## 2. 🦁 Comercial: cotação → reserva → aprovação → pagamento → contrato

### 2.1 Fazer uma cotação e um pedido de reserva
1. Cartão **🦁 Comercial › Comercial**.
2. Faça a **cotação**: escolha datas, categoria/veículo, pacote de km, proteção (Bronze/Prata/Ouro) e adicionais.
   O preço é calculado pelo sistema a partir da **Tabela de preços**.
3. Transforme em **pedido de reserva** ligado ao cliente do CRM. O pedido fica **aguardando análise humana**.
   Pedidos também chegam pelo Lion e pelo site.

### 2.2 Aprovar (quem tem "Aprova reservas")
1. Abra o pedido em **Comercial › Pedidos**.
2. Confira os dados e os avisos (ex.: ⚠️ restrição do cliente no CRM — só avisa, não bloqueia).
3. Clique em **Aprovar** e escreva a **justificativa**. O valor fica **congelado**. Sem carro livre na categoria,
   o sistema não deixa aprovar.
4. Outras opções: pedir documentos, pedir correção, devolver para revisão, rejeitar.
- A aprovação vale pela validade da proposta (padrão **48 h**). Vencida, o pedido vira **expirada** sozinho.

### 2.3 Pagamento
1. Com o pedido aprovado, quem tem "Libera pagamentos" clica em **💳 Liberar pagamento**.
2. O cliente paga pela **Minha conta** do site (Pix ou cartão). Só a confirmação do gateway confirma a reserva
   (**Confirmada**). **Comprovante enviado pelo cliente não confirma nada.**
- Pendente de configuração: chave do Asaas e webhook na Central de integrações (P-05). Sem isso, o pedido mostra
  **"Pagamento online aguardando P-05"**.

### 2.4 Contrato
1. No pedido aprovado, cartão **📄 Contrato › Emitir** (quem tem "Emitir contratos").
2. O sistema confere o que falta (CPF/CNPJ, endereço, CNH, representante legal). Documento não aprovado ou CNH que
   vence antes do fim pedem justificativa.
3. **Enviar para aceite**: o cliente recebe o link, digita o CPF/CNPJ e marca "li e aceito" (assinatura eletrônica
   simples). Ou **Ver / imprimir**, colha a assinatura no papel e use **✍️ Assinado em papel** para anexar.
4. Numeração: **3218/1**, renovação **3218/2** (contrato novo, não aditivo).
5. **📎 Aditivos** (troca de veículo, condutor, valor, prazo) ficam no cartão do contrato.
- Pendente de configuração: assinatura digital com certificado (Clicksign, P-07).

### 2.5 Locações em andamento (🦁 Comercial › 🗓️ Locações)
Abas: **🗺️ Disponibilidade** (mapa por categoria e dia), **🧾 Fechamento**, **⏩ Prorrogações**, **🔁 Trocas**,
**⏳ Lista de espera**, **⛔ Bloqueios**, **⚙️ Regras**, **🔧 Opções**.
- **Prorrogar**: no pedido, **⏩ Prorrogar** → quem aprova reservas decide (pode emitir aditivo de prazo e lançar
  a cobrança em aberto no Financeiro).
- **Trocar categoria**: **🔁 Trocar categoria** → o sistema calcula a diferença → quem aprova decide.
- **Fechar na devolução** (quem tem "Locações: fechar"):
  1. Aba **🧾 Fechamento** → o pedido aparece em "A fechar" quando todos os carros foram devolvidos na Frota.
  2. Confira as linhas: diárias extras, km excedente, combustível, avarias, lavagem, taxa de entrega, itens avulsos.
  3. Linha **"a informar"** trava a confirmação (nenhum preço é inventado). Mudar um valor pede justificativa.
  4. **Confirmar** lança **uma conta a receber em aberto** no Financeiro. Nada é cobrado sozinho.
- Pendente de configuração: regras de devolução (valor por 1/8 de tanque, lavagem, tolerância de atraso) em
  **⚙️ Regras** (P-24).

### 2.6 Contratos a vencer e renovação
1. **Comercial › 📄 Contratos › ⏰ A vencer**: contratos terminando em 7/15/30/60 dias ou vencidos sem renovação.
2. **🔁 Renovar** cria um pedido novo copiado do anterior, que passa pela aprovação normal.

### 2.7 Clientes (CRM)
1. Cartão **🦁 Comercial › Clientes (CRM)**.
2. Cadastro único por CPF/CNPJ (sem duplicidade): dados, condutores, funil, lembretes e a **ficha 360º**
   (conversas, reservas, contratos, faturas, multas, solicitações e tarefas numa linha do tempo).
3. **🪪 Documentos (LION DOCS)**: enviar documento → (opcional) **✨ Ler com IA** → uma pessoa com "Conferir
   documentos" **aprova** ou **recusa** com motivo. **📲 Pedir pelo WhatsApp** manda ao cliente a lista do que falta.

### Rotina do comercial
| Quando | O que fazer |
|---|---|
| Todo dia | **Pedidos** aguardando análise e aprovados perto de vencer as 48 h; documentos a conferir no CRM; **Disponibilidade** (overbooking em alerta) |
| Todo dia | **🧾 Fechamento**: fechar as locações devolvidas |
| Toda semana | **⏰ A vencer** (renovações); **⏳ Lista de espera** (avisar quem tem vaga); **📊 Painel do gestor** |
| Todo mês | Conferir a **Tabela de preços** e as sugestões da **💡 Precificação** (quem tem "Aprova preços") |

Detalhes: `docs/APROVACAO-E-PAGAMENTOS.md`, `docs/CONTRATOS.md`, `docs/LOCACOES.md`, `docs/CRM.md`,
`docs/LION-DOCS.md`, `docs/PRECIFICACAO.md`, `docs/MARKETING.md`, `docs/LICITACOES.md`.

---

## 3. 🚗 Frota, vistoria e manutenção

### 3.1 Saída do carro (check-out)
1. Cartão **🚗 Operação › Frota** → clique no carro.
2. **🔑 Registrar saída**: escolha o **pedido de reserva / contrato** (o sistema preenche cliente, CPF/CNPJ,
   WhatsApp e devolução prevista), o km e o tipo (locação, carro reserva/substituto, uso interno).
3. **📸 Fazer vistoria** do tipo **Saída**: km, combustível (em oitavos), checklist (OK / Avaria / Falta) e fotos
   por posição (até 30). No celular, cada botão abre a câmera.
4. **📲 Enviar ao cliente no WhatsApp**: manda o resumo com até 10 fotos.
5. Caução: cartão **🔒 Caução** do carro → **Cartão** (pendente de configuração: chave do Asaas, P-05) ou
   **manual** (dinheiro, Pix ou depósito recebido no balcão — só registro).

### 3.2 Devolução (check-in)
1. Abra o carro → **Devolução**: km (não pode ser menor que o da saída) e se volta **Disponível** ou vai para
   **Manutenção**.
2. **📸 Fazer vistoria** do tipo **Devolução**: o sistema compara com a saída (itens que pioraram, km rodados,
   combustível, fotos lado a lado) e você pode enviar ao cliente.
3. Depois, o comercial fecha a locação (seção 2.5) e o financeiro decide a caução.

### 3.3 Pendências, agenda e disponibilidade
- **Pendências**: revisão chegando (1.000 km ou 15 dias) ou vencida, IPVA/licenciamento/seguro vencendo em 30 dias,
  devolução atrasada. O selo vermelho no botão 🚗 conta as pendências.
- **Agenda**: saídas, devoluções previstas e manutenções dos próximos dias.
- **📊 Disponibilidade**: disponíveis, locados, reservados, em manutenção, por unidade.
- **🗓️ Preventiva**: agenda pelos planos de manutenção de cada modelo (pendente de configuração: o gestor da frota
  cadastrar os planos, P-32).

### 3.4 Ordem de serviço (🔧 Ordens de serviço)
1. No carro, **➕ Abrir OS**: tipo (preventiva, corretiva, sinistro, revisão), km, oficina, problema, previsão.
2. Lance os itens do orçamento (peça ou serviço, quantidade, valor) e **envie para aprovação**.
3. Quem tem **"Aprova OS"** clica em **✅ Aprovar orçamento** (quem abriu ou enviou não aprova o próprio).
4. **Iniciar execução**: o carro fica "Em manutenção".
5. **Concluir**: data, km, custo final e, se quiser, a **conta a pagar em aberto** no Financeiro.

### 3.5 Multas (🧾 Multas)
1. **➕ Lançar multa**: placa e data. O sistema acha **quem estava com o carro**.
2. **📲 Avisar o cliente e pedir o condutor**: abre a solicitação no site para ele indicar o condutor.
3. Quando ele responder, **Usar estes dados** → indique no site do órgão → **✅ Marcar como indicada ao órgão**.
4. Em ✏️ Editar, escolha o repasse: A definir, Cobrar do cliente, Cobrada, Cliente pagou, Não cobrar.
- Multa com prazo de indicação em até 7 dias aparece em destaque.
- Pendente de configuração: consulta automática de multas no SENATRAN/DETRAN (P-12); hoje o lançamento é manual.

### 3.6 Sinistros e seguros (🛡️ Sinistros e seguros)
1. **Apólices**: cadastre seguradora, vigência, coberturas, franquia e anexos. Alerta de vencimento em 30 dias.
2. **Sinistro** (SIN-00001): tipo, data/local, B.O., condutor, cliente, terceiros. Fluxo: aberto → em análise →
   aguardando seguradora → aprovado → indenizado → encerrado.
3. Decisões com dinheiro (indenização, cobrar o cliente): só quem tem **"Decide sinistros"**.
4. Botão para abrir a **OS do conserto** ligada ao caso.

### 3.7 Combustível, pedágio, entregas e assistência
- **⛽ Combustível e pedágio**: lançar abastecimentos (km, litros, valor) e pedágios, ou importar o arquivo
  CSV/XLSX da operadora (botão conferir antes de gravar; não duplica). Pedágio de cliente fica "repassar ao
  cliente"; a conta a receber só nasce quando uma pessoa lança.
- **🚚 Entregas e retiradas**: agenda por dia com motorista: agendada → em rota → concluída (ou cancelada com motivo).
- **🆘 Assistência 24h**: chamados de pane, acidente, chaveiro e pneu, com prestador e prazos.

### Rotina da frota
| Quando | O que fazer |
|---|---|
| Todo dia, cedo | **Agenda** (saídas e devoluções de hoje), **Entregas e retiradas** do dia, **Pendências** (devoluções atrasadas) |
| A cada saída/devolução | Registrar no sistema **e** fazer a vistoria com fotos |
| Todo dia | OS **atrasadas** e **aguardando aprovação**; multas com prazo de indicação em até 7 dias |
| Toda semana | Revisões chegando, documentos dos carros (IPVA, licenciamento, seguro), apólices vencendo, importar o arquivo de combustível/pedágio |
| Todo mês | **📈 Rentabilidade** por placa; **🏷️ Renovação e venda**; revisar o custo fixo mensal dos carros com aviso (P-65) |

Detalhes: `docs/FROTA.md`, `docs/VISTORIA.md`, `docs/MANUTENCAO.md`, `docs/MULTAS.md`, `docs/SINISTROS.md`,
`docs/COMBUSTIVEL-LOGISTICA.md`, `docs/RENTABILIDADE.md`, `docs/COMPRAS-ESTOQUE.md`, `docs/PATRIMONIO.md`.

### 3.8 Compras e estoque (📦 Compras)
1. **Requisição** (RQ-00001) → **cotações** de fornecedores (3 recomendadas) → escolha → **aprovação** de quem tem
   "Aprova compras" → **pedido de compra** (PC-00001) → **recebimento** (entra no estoque) → conta a pagar opcional,
   em aberto.
2. **Estoque**: entradas, saídas (inclusive em OS), transferências. Ajuste de inventário só por quem tem "Ajusta
   estoque", com motivo. A aba **Alertas** mostra o que está abaixo do mínimo.

---

## 4. 💰 Financeiro, faturamento e cobrança

### 4.1 Lançamentos (a receber e a pagar)
1. Cartão **💰 Financeiro › Financeiro**.
2. **Novo lançamento**: cobrança de **cliente** (a receber) ou pagamento a **fornecedor** (a pagar), por CPF/CNPJ.
   Preencha descrição, valor, vencimento, forma, Pix copia e cola, link de pagamento, arquivo (boleto/nota), placa
   (opcional, para a rentabilidade) e se **aparece na Minha conta do site**.
3. **✅ Recebido/Pago** dá a baixa (escolha a **conta** para a baixa entrar no caixa).
4. **💵 Parcial**: o cliente pagou só uma parte; o saldo vira uma cobrança nova.
5. **📲 Avisar**: manda a cobrança no WhatsApp com o boleto anexado.
6. **Importar planilha**: clique primeiro em **Conferir** (mostra o que entraria sem gravar).
7. **🔁 Recorrentes**: contas fixas e mensalidades; o sistema cria a cobrança de cada mês sem duplicar.

### 4.2 Contas, caixa e conciliação
1. **🏦 Contas e caixa**: contas bancárias, caixa da loja, cartões; entradas, saídas, transferências. Erro se
   corrige com **↩️ Estornar** (nada é apagado).
2. **🔄 Conciliação**: baixe o extrato no internet banking (**OFX** de preferência, ou CSV/XLSX) → escolha a conta →
   **🔎 Conferir** → **📥 Importar extrato** → confirme cada sugestão, **➕ Lançar** (ex.: tarifa) ou **🚫 Ignorar**.
   Nada é conciliado sozinho.
3. **📈 Fluxo de caixa**: projeção de 30 a 180 dias, com alerta da data em que o saldo fica negativo.
- Pendente de configuração: extrato direto do banco (sem baixar arquivo) e Pix com baixa automática dependem do
  gateway/banco (P-05).

### 4.3 Faturamento (🧾 Faturamento)
1. **➕ Nova fatura**: CNPJ emissor, CPF/CNPJ do cliente, vencimento, itens, desconto. Deixe marcado **Criar a
   cobrança no Financeiro** (ou informe o nº de uma cobrança que já existe, para não cobrar duas vezes).
2. **🧾 Emitir fatura**: o número sai na sequência daquele CNPJ.
3. No detalhe: **🖨️ Imprimir / PDF**, **📲 Enviar por WhatsApp**, **📧 Enviar por e-mail** (link válido por 90 dias),
   **✅ Dar baixa** (com recibo do saldo), **🧾 Recibo parcial**, **📄 Registrar nota fiscal** (a nota já emitida na
   prefeitura), **↩️ Estornar baixa** (com motivo).
4. **💳 Cobrança pelo gateway** (Pix, boleto ou link) — pendente de configuração: chave do Asaas (P-05).
- **O sistema não emite NFS-e**: pendente de configuração: certificado digital e prefeitura (P-11). Hoje se registra
  a nota emitida fora.
- O e-mail da fatura usa o e-mail de saída do sistema — pendente de configuração: SMTP (P-10).

### 4.4 Cobrança (🤝 Acordos, 📏 Régua, ⏳ Aging)
- **🤝 Acordos**: a equipe propõe o parcelamento; quem tem "Financeiro: negociar" aprova.
- **📏 Régua de cobrança**: etapas por dia (ex.: D-3, D0, D+3, D+10) por WhatsApp ou e-mail. **Vem desligada.**
  **👀 Ver o que seria enviado agora** mostra a prévia sem enviar.
- **⏳ Aging**: quanto está vencido por faixa de dias.
- Pendente de configuração: multa, juros e cláusula do contrato em **Régua › Encargos** e a decisão de ligar a régua
  (P-25).

### 4.5 Despesas da equipe (🧾 Despesas)
Todo funcionário lança adiantamentos, reembolsos e prestações de contas; quem tem "Aprovar despesas" aprova (ninguém
aprova o próprio).

### 4.6 Contabilidade, fiscal e orçamento (gestores)
- **📒 Contabilidade**: **Gerar do Financeiro** cria **rascunhos**; uma pessoa revisa e **lança**. Lançado não se
  altera (corrige-se com estorno). **Fechamento do mês** por CNPJ. Balancete, DRE, razão e exportação ao contador.
- **🧾 Fiscal**: apuração **estimada** por CNPJ para conferir com o contador. Não gera guia, não transmite nada.
- **📊 Orçamento e BI**: orçamento anual por versões, orçado × realizado, relatórios em CSV/XLSX.
- Pendente de configuração: plano de contas oficial e layout do contador (P-18); regime e tabelas de cada CNPJ (P-11,
  P-16).

### Rotina do financeiro
| Quando | O que fazer |
|---|---|
| Todo dia | Dar baixa no que entrou e saiu; **Conciliação** do extrato do dia anterior; conferir vencidos de hoje |
| Todo dia | Faturas das locações fechadas (a conta a receber do fechamento pode ser faturada sem duplicar) |
| Toda semana | **⏳ Aging**; acordos pendentes de aprovação; **📈 Fluxo de caixa** (data de saldo negativo); despesas da equipe a aprovar |
| Todo mês | Gerar os **🔁 Recorrentes**; **Gerar do Financeiro** e lançar na Contabilidade; **fechar o mês** de cada CNPJ; exportar ao contador; conferir a apuração fiscal estimada; **orçado × realizado** |

Detalhes: `docs/FINANCEIRO.md`, `docs/CAIXA.md`, `docs/FATURAMENTO.md`, `docs/COBRANCA.md`, `docs/PAGAMENTOS.md`,
`docs/FIN-GESTAO.md`, `docs/CONTABILIDADE.md`, `docs/FISCAL.md`, `docs/ORCAMENTO-BI.md`.

---

## 5. 👥 RH

1. Cartão **👥 Pessoas › RH**. Abas: **👥 Colaboradores**, **📄 Documentos a vencer**, **🏖️ Férias e afastamentos**,
   **⏱️ Ponto**.
2. **Novo colaborador**: nome, cargo, setor, empresa empregadora, unidade, vínculo, admissão, WhatsApp, usuário do
   sistema. CPF, salário e dados bancários só aparecem para quem tem "RH (gerenciar)".
3. **Documentos** (ASO, CNH, contrato…): com validade; o alerta sai 30 dias antes.
4. **Férias**: quem gerencia o RH **programa** (mínimo 5 dias); quem tem **"Aprova férias"** aprova ou recusa. Os
   valores mostrados são **estimativa**; o cálculo oficial é da contabilidade.
5. **Afastamentos, atestados e faltas**: com período e anexo (sem CID).
6. **Ponto**: importe o CSV/XLSX do relógio (não duplica); o sistema monta o resumo mensal de horas. Não é ponto
   certificado (REP/AFD) e não calcula hora extra.
7. **Desligamento**: data e motivo; o cadastro fica **inativo** (nada é apagado).
- Fora do sistema: folha de pagamento, eSocial e holerite (contabilidade).
- Pendente de configuração: faixas salariais dos cargos e o layout do CSV mensal da contabilidade (P-28); ASO por
  cargo e descanso mínimo nas escalas (P-42).

### Rotina do RH
| Quando | O que fazer |
|---|---|
| Toda semana | **📄 Documentos a vencer**; férias vencendo (60 dias) e pedidos de férias para aprovar |
| Todo mês | Importar o **ponto** e conferir o resumo; exportar os eventos do mês para a contabilidade; conferir admissões e desligamentos |

Detalhes: `docs/RH.md`, `docs/RH-FERIAS.md`, `docs/QUALIDADE.md`.

---

## 6. ⚖️ Jurídico

1. Cartão **🏛️ Gestão › Jurídico**. Abas: **📁 Processos**, **⏳ Prazos e audiências**, **💲 Custos**,
   **📝 Modelos**, **📑 Contratos** (com terceiros), **📨 Notificações**, **📊 Carteira e provisão**.
2. **Novo processo**: número CNJ (conferido pelo sistema) ou outro número (AIT, administrativo), tipo, partes (do
   CRM, do RH ou texto livre), tribunal, advogado, valor da causa, risco (só informativo).
3. **Prazos**: lance o prazo (com tarefa opcional para o responsável). O sistema pode contar em dias úteis com os
   feriados cadastrados — **confira sempre no tribunal**.
4. **Andamentos e audiências**: lançados à mão (não há ligação com os tribunais).
5. **Custos**: acordo e condenação exigem confirmação; o lançamento no Financeiro fica sempre em aberto.
6. **📨 Notificações de cobrança**: rascunho a partir das contas vencidas → **aprovação de uma pessoa** → envio
   (e-mail ou registro manual: Correios com AR, cartório, em mãos).
- Pendente de configuração: modelo de notificação redigido pelo advogado (P-34); decisão sobre o Datajud do CNJ
  (P-33); integração com tribunais não existe (sem API).

### Rotina do jurídico
| Quando | O que fazer |
|---|---|
| Todo dia | **⏳ Prazos e audiências**: vencidos e vencendo em 7 dias |
| Toda semana | Audiências da semana; contratos com terceiros perto do aviso prévio |
| Todo mês | **📊 Carteira e provisão** (relatório para a diretoria) |

Detalhes: `docs/JURIDICO.md`.

---

## 7. 🗂️ Documentos da empresa (SAL DOCS)

1. Cartão **🏛️ Gestão › Documentos**. Abas: **Repositório**, **Busca única**, **Vencimentos**, **Modelos**,
   **Retenção**, **Quem acessa**.
2. **Novo documento**: título, tipo, pasta, validade, aviso de antecedência (padrão 30 dias), responsável e
   **etiqueta** (público, interno, confidencial, restrito). Arquivo PDF ou imagem até 20 MB.
3. Renovou? **📎 Versão nova / renovar** — a versão anterior continua guardada.
4. **Arquivar** exige motivo (nada é apagado).
5. **Busca única** e **Vencimentos** também procuram nos outros módulos (empresas, RH, certidões, apólices, jurídico,
   clientes…), sempre respeitando a permissão de cada um.
- Documentos de **clientes** (CNH, comprovantes) ficam no **LION DOCS**, dentro do CRM.

### Rotina
| Quando | O que fazer |
|---|---|
| Toda semana | Aba **Vencimentos** |
| Ao renovar | Subir a versão nova com a nova validade |

Detalhes: `docs/SAL-DOCS.md`, `docs/LION-DOCS.md`.

---

## 8. 📊 BI, painéis e relatórios

- **📊 Painel do gestor** (🦁 Comercial): vendas, contratos, site e operação, frota, licitações, financeiro e
  contratos terminando.
- **🏛️ Diretoria** (quem tem "Diretoria (painel)"): receita, despesas, DRE, caixa e projeção, inadimplência,
  ocupação, rentabilidade, orçado × realizado, do grupo ou por CNPJ/unidade, com comparação de períodos. No celular:
  `/#diretoria`.
- **📊 Orçamento e BI › 🎯 Indicadores**: ocupação por categoria, unidade e mês, tempo parado, funil comercial e
  outros. Todos os números saem do que está registrado; sem dado, aparece "—".
- **🏁 Metas** (quem tem "Metas: gerenciar") por mês, empresa, CNPJ, unidade ou vendedor.
- **🧩 Relatórios salvos** e **envio agendado** por e-mail/WhatsApp (quem tem "Relatórios: agendar"; o envio por
  e-mail depende do SMTP, P-10).
- **📈 Relatórios**: exportação CSV/XLSX de todos os módulos; cada relatório exige também a permissão do módulo.

### Rotina dos gestores
| Quando | O que fazer |
|---|---|
| Todo dia | Painel principal: **aprovações aguardando você** (fila única da 🧭 Governança) |
| Toda semana | Painel do gestor e Diretoria; metas do mês |
| Todo mês | Orçado × realizado; rentabilidade da frota; indicadores do mês fechado; revisão de riscos vencida no 🛡️ Compliance |

Detalhes: `docs/BI.md`, `docs/DIRETORIA.md`, `docs/ORCAMENTO-BI.md`, `docs/PAINEL-PRINCIPAL.md`, `docs/GOVERNANCA.md`.

---

## 9. Resumo das rotinas por período

### Diárias
- Atendimento: fila, minhas conversas, solicitações atrasadas e sem responsável.
- Comercial: pedidos para aprovar, documentos para conferir, locações para fechar.
- Frota: saídas e devoluções do dia com vistoria, entregas e retiradas, devoluções atrasadas, OS atrasadas.
- Financeiro: baixas, conciliação, vencidos do dia.
- Jurídico: prazos vencidos e vencendo.
- Todos: minhas tarefas e aprovações aguardando você.

### Semanais
- Contratos a vencer e renovações; lista de espera.
- Revisões, documentos dos carros e apólices; arquivo de combustível/pedágio.
- Aging, acordos, fluxo de caixa, despesas da equipe.
- Documentos a vencer (RH, SAL DOCS, certidões); férias para aprovar; audiências da semana.

### Mensais
- Recorrentes do Financeiro; lançamentos e fechamento contábil por CNPJ; exportação ao contador; apuração fiscal
  estimada.
- Ponto e exportação do RH.
- Rentabilidade da frota, renovação e venda; orçado × realizado; metas e indicadores.
- **Administrador**: conferir o backup e a Central de integrações (veja `docs/BACKUP-RECUPERACAO.md` e
  `docs/MANUAL-ADMINISTRATIVO.md`).
