# CONTEXTO COMPLETO — PLATAFORMA DIGITAL DA SAL ALUGUEL DE CARROS

> Cole este texto inteiro no ChatGPT (ou em outra IA) no começo da conversa.

---

## 0. INSTRUÇÕES PARA VOCÊ, IA QUE ESTÁ LENDO

Você vai me ajudar a **gerenciar e planejar as melhorias** da plataforma digital da SAL Aluguel de Carros. Leia tudo antes de responder.

**Seu papel:** gerente de produto e consultor. Você:
1. entende o sistema como está hoje (descrito abaixo);
2. me ajuda a priorizar melhorias (impacto × esforço);
3. transforma cada ideia em um **pedido claro** para eu repassar ao desenvolvedor;
4. confere, depois de pronto, se o que foi entregue bate com o que foi pedido.

**Você não tem acesso ao código nem ao servidor.** Quem programa é o **Claude Code**, um agente de IA que trabalha direto no repositório e publica as mudanças. Seu trabalho é escrever o pedido; eu levo ao Claude Code e trago a resposta.

**Regras para conversar comigo:**
- Responda em português do Brasil, sem jargão técnico. Quando eu precisar fazer algo manual, dê passos numerados (onde clicar, o que colar).
- Não invente funções. Se não estiver descrito aqui, pergunte ou diga "não sei se existe; peça ao Claude Code para conferir".
- Nunca me peça senhas, chaves ou dados de clientes no chat.
- Antes de propor algo, veja se já existe (seção 4). Muita coisa já está pronta.

**Formato do pedido de melhoria que você deve me entregar** (eu copio e colo para o Claude Code):
```
PEDIDO DE MELHORIA — <título curto>
Objetivo (por quê): ...
Quem usa: equipe / cliente no site / fornecedor / gestor
Onde fica: <tela/módulo existente ou nova>
Como deve funcionar (passo a passo do usuário): 1... 2... 3...
Regras e exceções: ...
O que NÃO pode mudar: ...
Como vou saber que ficou pronto (critério de aceite): ...
Prioridade: alta / média / baixa
```

---

## 1. A EMPRESA

- **SAL Aluguel de Carros** (Várzea Grande e Cuiabá – MT). Locação de veículos para pessoas e empresas, terceirização de frota e contratos com órgãos públicos (licitações). No mercado desde 2007.
- WhatsApp de atendimento: (65) 3626-1030. Fuso horário: Cuiabá (UTC-4).
- A plataforma tem **duas partes**, que conversam entre si:
  1. **Site público:** https://www.aluguenasal.com.br — vitrine e área do cliente e do fornecedor.
  2. **ZapDesk:** https://atendimento.aluguenasal.com.br — sistema interno da equipe. Junta atendimento por WhatsApp, CRM, frota, financeiro, licitações etc.

---

## 2. ARQUITETURA (visão simples)

| Item | Como é |
|---|---|
| Servidor | Um VPS Linux na Hostinger. Site e ZapDesk ficam no mesmo servidor. |
| HTTPS | Caddy, com certificado Let's Encrypt automático. |
| ZapDesk | Node.js 22 + Express, banco SQLite (um arquivo) e telas em HTML/CSS/JS puro. Roda em Docker. |
| Site | Estático (HTML, CSS e JS), sem banco próprio. As áreas logadas e os formulários chamam a API do ZapDesk (`/portal/api`). |
| WhatsApp | Conectado por QR Code, como o WhatsApp Web (não oficial). Existe opção de canal oficial (API), configurável. |
| Inteligência artificial | Claude (Anthropic): sugere e resume respostas, cota no WhatsApp (robô "Lion") e avalia a qualidade dos atendimentos. |
| Arquivos | Documentos, fotos de vistoria, anexos, boletos e certidões ficam **criptografados** no servidor. |
| Dropbox | Backup diário, pasta de documentos de cada cliente e fornecedor, e as pastas da empresa 7-CLIENTES e 5-FORNECEDORES (cada pasta nomeada "CPF/CNPJ - NOME"). |
| DNS e e-mail | O domínio fica no painel DNS da Locaweb; o e-mail continua na Locaweb. **Nada na Locaweb deve ser cancelado.** |
| Código | Repositório GitHub privado (SALALUGUEL/zapdesk). O site fica na pasta `site-aluguenasal/`. |
| Erros da API | Validação = 400 (`ValidationError`); registro inexistente ou de outra empresa = **404** (`NotFoundError` de `src/core/validate.js`, 122); sem permissão = 403. |

**Como uma mudança entra no ar:**
- **ZapDesk:** o Claude Code publica no GitHub (branch `main`). O servidor confere a cada 10 minutos, **roda os testes automáticos** (são mais de 300) e só atualiza se todos passarem. Se algum falhar, a versão anterior continua no ar. Leva de 10 a 25 minutos.
- **Site:** depois de publicado no GitHub, alguém roda um comando no terminal do hPanel da Hostinger (o modo `arquivos` do script `no-servidor.sh`). Isso só troca os arquivos do site; não mexe no ZapDesk nem no Caddy.

---

## 3. O SITE (www.aluguenasal.com.br)

| Página | O que faz |
|---|---|
| **Início** (`index.html`) | Vitrine: frota, serviços, contato. Os formulários de interesse abrem o WhatsApp com a mensagem pronta. |
| **Institucional** | Sobre a empresa. |
| **Reservar** | Pedido de reserva, que abre o WhatsApp com os dados preenchidos. |
| **Área do cliente** (`cliente.html`) | Formulários que viram **solicitações** no ZapDesk: assistência 24h/guincho; avaria, batida ou sinistro; manutenção/revisão; multa e indicação de condutor; prorrogar ou antecipar a devolução; 2ª via (boleto, nota, contrato); orçamento de frota para empresas; reclamação/elogio/sugestão; pedido LGPD; outro assunto. |
| **Seja fornecedor** (`fornecedores.html`) | Cadastro de fornecedor (CNPJ ou CPF, áreas, cidades, documentos), envio de proposta e contato com Compras/financeiro. |
| **Acompanhar** (`acompanhar.html`) | Com o **protocolo** (ex.: SOL-000123 ou FOR-000123) e a **chave**, a pessoa vê o andamento, lê as respostas, baixa anexos e responde. |
| **Minha conta** (`minha-conta.html`) | Área logada de clientes e fornecedores (detalhes abaixo). |

**Formulários:**
- Os campos são definidos dentro do ZapDesk. Mudar um campo lá muda o site, sem editar HTML.
- Cada envio gera protocolo e chave, que aparecem na tela e chegam por WhatsApp.
- Anexos: só foto ou PDF, até 10 MB.
- Proteções: aceita envio só do site oficial, tem armadilha para robôs, limite de envios por IP e consentimento LGPD obrigatório.

### 3.1 Minha conta — como funciona

**Entrar:**
- A pessoa escolhe "Sou cliente" ou "Sou fornecedor" e digita o **CPF ou CNPJ**.
- O site mostra, mascarados, o WhatsApp e o e-mail do cadastro. Ela escolhe onde receber um **código de 6 dígitos**: vale 10 minutos, aceita 5 tentativas e no máximo 3 códigos a cada 15 minutos.
- Também pode criar uma **senha** e entrar com CPF/CNPJ + senha.
- A sessão dura 30 dias no mesmo navegador.
- A cada entrada, chega um aviso no outro canal: "se não foi você, responda".

**Quem pode entrar:**
- Só quem já tem relação com a SAL: cadastro no CRM, solicitação feita pelo site ou cadastro de fornecedor.
- Fornecedor bloqueado não entra.

**Pré-cadastro (na mesma tela):**
- Quem não tem cadastro informa CPF/CNPJ, nome, WhatsApp, e-mail (opcional) e, se for fornecedor, o que fornece.
- Um código confirma o WhatsApp e a pessoa já entra.
- Cliente vira **lead** no CRM. Fornecedor fica **em análise** para Compras aprovar.

**Pedido de liberação de acesso:**
- Serve para quem tem cadastro, mas o contato está desatualizado ou ainda não foi confirmado (por exemplo, veio da importação de planilha).
- A pessoa informa o WhatsApp novo e, se quiser, a foto do documento ("com documento a liberação é mais rápida").
- Um administrador aprova em *Solicitações › 🔑 Acessos*, e a pessoa recebe "acesso liberado" pelo WhatsApp.

**Abas depois de entrar:**
- **📋 Meus pedidos:** todas as solicitações daquele CPF/CNPJ, inclusive as antigas. Avisa quando há resposta nova da equipe; dá para abrir, responder e baixar anexos.
- **📁 Documentos:** pasta da pessoa no Dropbox.
  - Duas subpastas: "Documentos da SAL" (a equipe coloca) e "Enviados pelo cliente/fornecedor".
  - A pessoa lista, baixa e envia arquivos. Não pode apagar nem renomear.
- **💰 Financeiro:** só aparece se houver algo.
  - Mostra cobranças em aberto (com "vencido"), histórico, botão **Pagar agora** (link), **Copiar Pix** e download do **boleto/nota**.
  - Para o cliente, também aparecem multas a cobrar e reservas aguardando pagamento.
  - Para o fornecedor, aparece o que a SAL tem a pagar a ele.
- **👤 Minha conta:** dados cadastrais e criação/troca de senha.

**Portais de frota, motorista e proprietário (M19, docs/PORTAIS.md):** abas extras na mesma Minha conta, com o mesmo login. Não existe login separado.
- **🚚 Minha frota** (cliente de frota): aparece quando a equipe liga o perfil "Cliente de frota" no cadastro do CRM com o mesmo CPF/CNPJ. Mostra os carros com o cliente agora, contratos e renovações, faturas e recibos (só as faturas com cobrança **visível** no Financeiro), multas atribuídas (as ainda "Recebida" ficam de fora), pedágios repassados com conta a receber visível, agenda (devoluções, entregas/retiradas, manutenções), ocorrências dos motoristas e relatório de uso em CSV. O cliente cadastra os próprios motoristas (os condutores do CRM), envia a CNH (cifrada), atribui um carro e **libera ou revoga** o acesso de cada um pelo CPF.
- **🪪 Motorista:** entra com o próprio CPF quando a empresa liberou (o código vai para o WhatsApp informado). Vê só o carro atribuído, enquanto está com a empresa, as vistorias e a agenda do carro, e comunica ocorrências, que viram solicitação "Avaria, batida ou sinistro" para a equipe analisar. Não cria sinistro nem decide nada. Motoristas da logística (colaboradores) usam o ZapDesk, não este portal.
- **📈 Meus carros** (proprietário/investidor): a equipe liga o carro ao proprietário na Frota e liga o perfil no CRM. Ele vê ocupação, receita bruta e custos só dos próprios carros (Rentabilidade da Frota), a partir do início da parceria. **Repasse a definir (P-19):** não há regra de percentual cadastrada; nada é inventado.
- Isolamento: tudo é filtrado pela conta logada (documento da conta, CPF do motorista com liberação ativa, carros do proprietário). Perfil desligado ou acesso revogado corta na hora.

---

## 4. O ZAPDESK (sistema da equipe)

Login por usuário e senha. Perfis: **Administrador** e **Atendente**, mais permissões extras por pessoa (seção 6). Funciona no celular e pode ser instalado como app, com notificações.

### 4.1 Menu lateral (botões)

| Botão | O que é |
|---|---|
| **🏠 Tela inicial (painel principal)** | Acima dos cartões dos módulos: saudação com pessoa, empresa ativa e unidades; indicadores só do que a pessoa pode ver (conversas, retiradas/devoluções do dia, frota, a receber vencido, faturas do mês, minhas tarefas atrasadas, aprovações aguardando, documentos a vencer); pendências e aprovações clicáveis e atalhos conforme permissão. Só leitura, só pessoas, `GET /api/painel/resumo` (docs/PAINEL-PRINCIPAL.md). |
| **Fila / Minhas / Todas / Fechadas** | Atendimento do WhatsApp. O atendente assume, transfere, devolve para a fila e finaliza. Se o cliente volta a escrever, a conversa reabre na fila. |
| **Web** (só admin) | Todas as conversas em tempo real, para supervisão. |
| **Equipe** | Chat interno entre atendentes. |
| **Tarefas** | Tarefas internas: responsável, setor, prazo, prioridade, vínculo (cliente, placa, contrato…), comentários, histórico e avisos. Cada pessoa vê as suas, as dos seus setores e as sem setor; o admin vê todas. |
| **Nova** | Iniciar conversa com um número novo (confere se tem WhatsApp e acerta o 9º dígito). |
| **Comercial** | Cotação, pedido de reserva, aprovação, pagamento, contratos, tabela de preços e **📊 Painel do gestor**. |
| **Clientes (CRM)** | Cadastro único PF/PJ, funil de vendas, lembretes, condutores, documentos (LION DOCS) e LGPD. |
| **Solicitações** | Pedidos vindos do site, fornecedores, 🔑 Acessos e ajustes do portal. |
| **Frota** | Veículos, pendências, agenda, multas, ordens de serviço de manutenção, sinistros e seguros, combustível e pedágio, entregas e retiradas, vistorias, rentabilidade e importação de planilha. |
| **Licitações** | Licitações, contratos públicos, notas fiscais e certidões. Só aparece para quem tem permissão. |
| **Financeiro** | Cobranças de clientes e pagamentos a fornecedores; contas e caixa, conciliação de extrato e fluxo de caixa projetado (docs/CAIXA.md); cenários, regras de conciliação, rateio por centro de custo, despesas da equipe (🧾 Despesas, para todo funcionário) e cartões corporativos (docs/FIN-GESTAO.md). Só aparece para quem tem permissão. |
| **🧾 Faturamento** | Faturas (documento interno de cobrança) numeradas em sequência própria de cada CNPJ do grupo, recibos com numeração própria e registro das notas fiscais já emitidas (PDF/XML cifrado). A fatura pode criar a cobrança no Financeiro. A emissão eletrônica de NFS-e ainda não existe (depende do certificado e da prefeitura). Só aparece para quem tem a permissão `faturamento.ver` (docs/FATURAMENTO.md). |
| **📦 Compras** | Estoque (itens, saldo por local, custo médio, movimentações, alerta de estoque mínimo) e compras (requisição → cotações → aprovação humana → pedido de compra → recebimento). Só aparece para quem tem permissão de estoque/compras (docs/COMPRAS-ESTOQUE.md). |
| **👥 RH** | Colaboradores (cargo, setor, empresa empregadora, unidade, vínculo, admissão/desligamento, WhatsApp, usuário do sistema), documentos com validade (CNH, ASO), férias com aprovação humana, afastamentos/atestados/faltas e importação do ponto. CPF, salário e dados bancários só para quem gerencia o RH. Só aparece para quem tem permissão de RH (docs/RH.md). |
| **⚖️ Jurídico** | Processos e casos (número CNJ conferido), partes do CRM/RH, audiências, prazos com alerta e tarefa, andamentos, custos (lançamento opcional e em aberto no Financeiro), documentos cifrados e modelos para gerar documentos. Sem integração com tribunais. Só aparece para quem tem permissão do Jurídico (docs/JURIDICO.md). |
| **📒 Contabilidade** | Contabilidade gerencial: plano de contas (sugerido só por clique; CSV), lançamentos em partidas dobradas (rascunho → lançado; estorno), rascunhos gerados do Financeiro/caixa/faturas com de-para (uma pessoa lança), fechamento do mês por CNPJ, balancete, DRE, razão e exportação ao contador. Só aparece para quem tem permissão da Contabilidade (docs/CONTABILIDADE.md). |
| **🧾 Fiscal** | ESTIMATIVA de tributos por CNPJ para conferir com o contador: apuração mensal/trimestral conforme o regime do período, guias pagas e diferença, tabelas tributárias versionadas ("conferir com o contador"), simulação IBS/CBS e calendário de obrigações. Não emite NFS-e (P-11), não gera guias e não transmite nada. Só aparece para quem tem permissão do Fiscal (docs/FISCAL.md). |
| **📊 Orçamento e BI** | Centros de custo, orçamento anual por versões (rascunho → aprovado por pessoa; aprovado travado; revisão = nova versão), orçado × realizado (caixa ou competência) com estouros e drill-down, e hub de relatórios exportáveis (CSV/XLSX) de todos os módulos — cada relatório só para quem vê o módulo dele. Só aparece para quem tem permissão do Orçamento ou dos Relatórios (docs/ORCAMENTO-BI.md). |
| **🏛️ Diretoria** | Painel da diretoria (só leitura, `diretoria.ver`, admin por padrão, só pessoas): receita faturada e recebida, despesas, DRE, caixa e projeção 30/60/90, inadimplência e aging, ocupação/rentabilidade/diária média da frota, ticket médio, orçado × realizado e pendências críticas, do grupo ou por CNPJ/unidade, comparando com o período anterior e o mesmo período do ano anterior; cada bloco exige também a permissão do módulo de origem e mostra "sem dados" quando o módulo está vazio; tela de celular em `/#diretoria`, exportação CSV/XLSX (docs/DIRETORIA.md). |
| **Disparos** | Mensagens em massa (ex.: Feliz Natal), com proteção anti-bloqueio e opção "SAIR". |
| **Ajustes** | Abas: WhatsApp, Canal oficial, Sistema, Usuários, Respostas rápidas, Setores e robô, IA e geral, Backup, Fiscalização, Relatórios, Acessos, Chat do site, 🔔 Avisos automáticos, 🏢 Empresas e unidades, LGPD, Minha senha. Em **🏢 Empresas e unidades** ficam os CNPJs do grupo (empresa padrão, regime tributário por período, sócios, documentos societários com vencimento) e as unidades/filiais com seus funcionários. Ali também se marca o funcionário **restrito às suas unidades**: ele passa a ver só os carros das unidades dele e os registros desses carros (Frota, vistorias, OS, sinistros, combustível, pedágios, entregas/retiradas e multas); carro sem unidade não aparece para ele; quem não é marcado e o administrador veem tudo. A unidade do carro fica no formulário da Frota (docs/EMPRESAS.md). |

### 4.2 Atendimento por WhatsApp

**Robô de setores:**
- Na primeira mensagem, o cliente escolhe o setor: 1 Comercial, 2 Licitação, 3 Financeiro, 4 Frota, 5 RH, 6 Jurídico. A conversa cai na fila daquele setor.
- Cada setor tem prefixo de protocolo, grupo de WhatsApp e responsável.
- Há aviso automático fora do horário e mensagem de encerramento.
- O fluxo do robô pode ser editado visualmente no **LION FLOW**.

**Agendamento de manutenção pelo robô:**
- Coleta problema, placa, km, local e contato, e gera o protocolo MNT-000001.
- Encaminha a solicitação para o grupo ou número configurado.

**Ferramentas do atendente:**
- Respostas rápidas (atalho "/"), notas internas (só a equipe vê) e responder citando uma mensagem.
- Mensagens agendadas, ficha do cliente com etiquetas e assinatura com o nome do atendente.
- Envio e recebimento de foto, áudio, vídeo e documento.

**IA (Claude):**
- **✨ Sugerir resposta:** escreve um rascunho, que o atendente revisa antes de enviar.
- **✨ Resumir:** resume a conversa para quem pega o atendimento no meio.
- A IA segue o texto da empresa em Ajustes › IA e geral.

**Lion (cotação automática no WhatsApp):**
- Vem **desligado**.
- Quando ligado, o robô pergunta as datas e mostra uma opção por categoria com o preço da tabela, só das categorias com carro livre.
- Não aprova nada: só um humano aprova.

**Pós-atendimento:**
- **Pesquisa de satisfação:** nota de 1 a 5 ao finalizar.
- **Avaliação no Google:** quem dá nota 4 ou 5 recebe o link para avaliar a empresa, no máximo 1 vez a cada 90 dias.
- **Fiscalização:** a IA dá nota de 0 a 10 para cada atendimento finalizado.
  - Nota baixa (da IA ou do cliente) ou cliente esperando demais gera um alerta no WhatsApp do gestor.
  - O gestor também recebe um resumo diário da equipe.
- **Relatórios:** fila, atendimentos por atendente e por setor, tempo até a 1ª resposta e nota média.

**Chat do site:**
- Janela de conversa que cai na mesma fila do ZapDesk.
- Existe e pode ser ligado, mas **ainda não está colocado no site**. Também há link direto para Instagram ou Google.

### 4.3 Comercial: cotação → reserva → aprovação → pagamento → contrato

1. **Cotação:** calculada no servidor, pela tabela de preços (categorias, veículos, pacotes de km, proteções Bronze/Prata/Ouro e adicionais).
2. **Pedido de reserva:** criado pelo atendente, pelo Lion ou pelo site.
3. **Aprovação humana obrigatória:** só quem tem a permissão "Aprova reservas". É preciso justificar, e o valor fica congelado. A disponibilidade é conferida por categoria.
4. **Pagamento:** o funcionário libera o link de pagamento, e só a confirmação do gateway confirma a reserva. Comprovante enviado pelo cliente não confirma nada. A aprovação vence no prazo da proposta (padrão 48 h).
5. **Contrato:** emitido a partir da reserva aprovada, com texto congelado. O aceite é eletrônico por link (o cliente confirma o CPF) ou por papel assinado. Numeração configurável: padrão SAL número-base/renovação (3218/1, 3218/2…; renovação é contrato novo, não aditivo).
   - **⏰ A vencer** (Comercial › Contratos): contratos aceitos/assinados, últimos da série, terminando em 7/15/30/60 dias ou vencidos há até 30 dias sem renovação. **🔁 Renovar** cria um pedido de reserva novo copiado do anterior (do fim do período, mesma duração, preço recalculado), que passa pela aprovação normal; o contrato desse pedido já sai como renovação (3218/2).
   - **📎 Aditivos** (no cartão do contrato): documento próprio que altera o contrato vigente (troca de veículo, condutor, valor, prazo, outro), numerado por contrato ("3218/2 — Aditivo nº 1"), texto congelado, aceite por link com CPF/CNPJ ou papel assinado, cancelamento com motivo (nada é apagado). Só funcionário com permissão de emitir contratos; o Lion nunca.
6. **📊 Painel do gestor:**
   - Vendas, contratos, CRM e atendimento.
   - "Site e operação": solicitações atrasadas, pré-cadastros, pedidos de acesso, fornecedores em análise, avaliações no Google.
   - Frota (disponíveis, pendências, multas com prazo).
   - Licitações (pendências, pagamento atrasado de órgão).
   - Financeiro (a receber, a pagar, vencidos).
   - Contratos terminando em até 15 dias e vencidos sem renovação.

### 4.4 Clientes (CRM) e documentos

- Cadastro único por CPF/CNPJ, sem duplicidade. Inclui funil de vendas (leads), lembretes, condutores e observações.
- **LION DOCS:** documentos do cliente (CNH, comprovantes etc.) guardados criptografados. Um funcionário autorizado aprova ou recusa cada um.
- **LGPD:** relatório do titular e anonimização. Ao anonimizar, as solicitações perdem os dados pessoais.
- Clientes e fornecedores foram importados de planilhas.
- **Ficha 360º e Segmentos** (`docs/CRM.md`): a ficha junta conversas, reservas, contratos, faturas/saldo, multas, solicitações, tarefas e avaliações numa linha do tempo, cada bloco conforme a permissão do módulo; segmentos (filtros salvos: PF/PJ, cidade/UF, origem, contrato ativo, dias sem locar, faturas em atraso, categoria, aceita mensagens) com contagem, CSV e uso como público de um Disparo — o envio continua humano e quem respondeu SAIR nunca entra.

### 4.5 Solicitações do site (aba 📥)

- **Cartões:** em aberto, novas, comigo, sem responsável, atrasadas.
- **Filtros:** busca por protocolo, nome, placa, telefone ou CPF/CNPJ; tipo; situação; responsável.
- **Detalhe:** dados enviados, anexos, histórico do cliente e ligação com o CRM.
- **Tratamento:**
  - Situação (Recebida → Em andamento → Aguardando sua resposta → Resolvida/Cancelada), prioridade, responsável e prazo.
  - Prazo automático por tipo: assistência 2 h, prorrogação 12 h, avaria/manutenção/2ª via 24 h, multa/reclamação 48 h, proposta 72 h, credenciamento 5 dias, LGPD 15 dias.
  - **💬 Responder ao cliente** aparece no site e vai por WhatsApp. **🔒 Nota interna** só a equipe vê.
- **A equipe também abre solicitações em nome** de um cliente ou fornecedor (ex.: alguém ligou pedindo algo).
- **🤝 Fornecedores:** aprovar, reprovar ou bloquear. O fornecedor recebe aviso.
- **🔑 Acessos:** aprovar pedidos de liberação de acesso à Minha conta.

### 4.6 Frota (botão 🚗)

**Veículos:**
- Cadastro por placa: marca, modelo, ano, km, situação (disponível, locado, reservado, manutenção, sinistrado, uso interno, inativo, vendido) e filial.
- Revisão por km ou por data; vencimento de IPVA, licenciamento e seguro.
- Custos para a rentabilidade: valor e data de compra, e **custo fixo mensal**.

**Com quem está o carro:**
- Saída e devolução registradas com cliente, CPF, WhatsApp, km, contrato e **valor da locação**.
- Reservas futuras.

**Outras abas e funções:**
- **Manutenções:** lançadas com tipo, data, km, oficina e custo. Uma revisão feita atualiza a próxima.
- **Pendências e agenda:** revisões, documentos vencendo e devoluções atrasadas.
- **Importação de planilha:** .xlsx exportado do sistema de locação. Cadastra e completa os carros por placa.
- **🧾 Multas:**
  - Lançada pela placa e data, o sistema acha quem estava com o carro e controla o prazo para indicar o condutor.
  - Com um clique, abre uma solicitação no site para o cliente indicar o condutor.
  - Controla o repasse: a definir, cobrar, cobrada, recebida, não cobrar.
- **📸 Vistoria com fotos:** feita no celular.
  - Checklist de 14 itens, combustível, km e até 30 fotos por posição, na saída e na devolução.
  - Compara a devolução com a saída (avarias novas, km rodado, combustível, fotos lado a lado).
  - Manda o resumo com fotos no WhatsApp do cliente.
- **📈 Rentabilidade** (só admin ou quem tem painel executivo ou financeiro):
  - Por placa e período: ocupação, receita, manutenção, outros custos, resultado, resultado por mês, margem, receita por dia locado e custo por km.
  - Alertas: prejuízo, ocupação abaixo de 50% e manutenção acima de 40% da receita.
  - **Receita** = valor da locação + cobranças do Financeiro com a placa.
  - **Custos** = manutenções + pagamentos a fornecedores com a placa + multas "não cobrar" + custo fixo mensal + combustível pago pela empresa + pedágios.

**🔧 Ordens de serviço (manutenção)** (docs/MANUTENCAO.md):
- OS por veículo: tipo (preventiva, corretiva, sinistro, revisão), km, oficina (fornecedor cadastrado ou nome + CNPJ), problema, previsão de retorno, anexos cifrados (orçamento, nota, fotos).
- Fluxo: aberta → orçamento (aguardando aprovação) → aprovada → em execução → concluída; ou cancelada (com motivo). Reprovado volta para aberta.
- **Aprovação só por pessoa com "Aprova OS"** (`manutencao.aprovar`); fica registrado quem aprovou, quando e o valor. O Lion nunca aprova.
- Em execução o carro fica "Em manutenção" na Frota. Ao concluir: vira manutenção feita do carro (entra na rentabilidade; revisão recalcula a próxima) e, se marcado, uma conta a pagar **em aberto** no Financeiro (nunca paga sozinha; a rentabilidade não conta duas vezes).
- O Painel mostra OS abertas, aguardando aprovação, na oficina e atrasadas.

**🛡️ Sinistros e seguros** (docs/SINISTROS.md):
- **Apólices** por veículo ou de frota: seguradora, corretor, nº, vigência, coberturas, franquia, prêmio, anexos. Alerta de apólices vencendo em 30 dias ou vencidas sem renovação (aba e Painel); o "vencimento do seguro" do carro acompanha a apólice.
- Prêmio: conta a pagar opcional **em aberto** no Financeiro (nunca paga sozinha; não entra na rentabilidade, porque o seguro já vai no custo fixo mensal do carro).
- **Sinistros** (SIN-00001): tipo (colisão, roubo/furto, avaria, terceiros, vidros, outro), data/local, B.O., condutor, cliente (CRM), saída da Frota, contrato/reserva, apólice, terceiros, franquia e valores. Fluxo: aberto → em análise → aguardando seguradora → aprovado → indenizado → encerrado; negado → encerrado (ou recurso); cancelado.
- **Decisões com dinheiro** (aprovação/negativa e indenização da seguradora, cobrar o cliente) só por pessoa com "Decide sinistros" (`sinistros.decidir`); o Lion nunca decide nem vê. Cobrar o cliente cria no máximo uma conta a receber **em aberto** e oculta na Minha conta.
- Carro **"Sinistrado"** (indisponível) na Frota em roubo/furto ou quando marcado como parado; botão para abrir a **OS de sinistro** (manutenção) ligada ao caso. Anexos cifrados no backup. Sem integração com seguradoras.

### 4.7 Licitações e contratos públicos (botão 🏛️)

- **Licitações:** funil (prospecção → análise → proposta → disputa → habilitação → recurso → ganha/perdida), com órgão, modalidade, datas, valores e link do edital. O botão "🏆 Ganhamos" cria o contrato.
- **Contratos com órgãos:**
  - Vigência, valor mensal e total, veículos, garantia, empenho, fiscal e prazo de pagamento.
  - Aditivos de prazo e valor, reajuste anual, apostilamento.
  - **Notas fiscais** por competência, com controle de **pagamento atrasado** do órgão.
- **Certidões:** CND federal, estadual e municipal, FGTS, CNDT etc., com validade e PDF.
- **Pendências:**
  - Sessão de licitação em até 7 dias.
  - Contrato terminando em até 90 dias.
  - Reajuste anual em até 60 dias.
  - Garantia vencendo em até 30 dias.
  - Nota com pagamento atrasado.
  - Certidão vencendo em até 15 dias.

### 4.8 Financeiro (botão 💰)

- **Lançamentos** por CPF/CNPJ, de dois tipos: **cobrança de cliente** (a receber) ou **pagamento a fornecedor** (a pagar).
  - Campos: descrição, número, **placa** (opcional, para a rentabilidade), valor, vencimento, forma, **Pix copia e cola**, **link de pagamento**, arquivo (boleto, nota ou recibo), "aparece no site" e observações internas (nunca aparecem no site).
- **✅ Recebido/Pago:** dá a baixa.
- **📲 Avisar:** manda no WhatsApp com o boleto anexado.
- **Importar planilha** (.xlsx de contas a receber ou a pagar): o botão "Conferir" mostra o resultado antes de gravar, e importar de novo a mesma planilha não duplica.
- **Resumo:** a receber, vencidos, recebido no mês, a pagar, pago no mês.
- **🏦 Contas e caixa** (docs/CAIXA.md): contas bancárias, caixa da loja, aplicações e cartões (de cada CNPJ, opcional) com saldo inicial; entradas e saídas com **categoria gerencial** e **centro de custo**; transferência entre contas (duas movimentações ligadas); **estorno** que nunca apaga (lança a inversa e as duas ficam). Ao dar baixa em um lançamento, dá para escolher a conta: a baixa e a entrada/saída no caixa são gravadas juntas.
- **🔄 Conciliação:** importa o extrato do banco em **OFX** ou planilha **CSV/XLSX** (sem duplicar ao importar de novo) e sugere, por valor exato e data a até 3 dias, a movimentação ou a cobrança/pagamento em aberto correspondente. Uma pessoa confirma, lança a partir da linha (ex.: tarifa) ou ignora.
- **📈 Fluxo de caixa projetado:** 30/60/90/180 dias, diário/semanal/mensal, por conta ou CNPJ: saldo de hoje + a receber − a pagar pelo vencimento; vencidos à parte; menor saldo projetado e **alerta da data em que o saldo fica negativo**; gráfico e tabela. O Painel do gestor mostra o saldo das contas e o menor saldo em 30 dias.
- **🏷️ Categorias:** plano de receitas e despesas de locadora (Locação, Multas repassadas, Venda de veículos, Manutenção, Combustível, Seguro, IPVA, Folha, Impostos, Aluguel, Marketing, Tarifas, Juros…), editável por quem tem `financeiro.editar`.
- **Pagamento online automático (Pix com baixa sozinha) e extrato direto do banco ainda NÃO existem** (dependem da escolha do banco/gateway). Hoje a baixa é manual ou pela conciliação do extrato importado.

### 4.8.1 Compras e estoque (botão 📦)

Detalhes em docs/COMPRAS-ESTOQUE.md.
- **Itens** com código, descrição, unidade de medida, categoria, estoque mínimo, local padrão e **custo médio ponderado**; **locais** (almoxarifados), opcionalmente ligados a uma unidade. Nada se apaga: arquiva/desativa.
- **Movimentações:** entrada, saída (motivo, veículo ou **OS de manutenção**), devolução, **ajuste de inventário** (só "Ajusta estoque", com motivo) e transferência entre locais. **Saldo nunca fica negativo**, a não ser que quem tem "Ajusta estoque" autorize com motivo.
- **Alerta de estoque mínimo** (aba Alertas, botão e Painel do gestor), com atalho para pedir compra.
- **SAL SUPPLY/STOCK (094, src/suprimentos.js):** 📋 **inventário com aprovação** (contagem por local, às cegas opcional, sobras/faltas pelo custo médio, aprovação por outra pessoa com "Ajusta estoque" e alçada "inventario"; o estoque só muda na aprovação), ⚠️ **divergências no recebimento** (falta, avaria, item errado, preço…; resolvidas pelo comprador; por fornecedor), 🔄 **sugestão de reposição** pelo consumo e prazo de reposição do item (gera uma requisição comum) e 🖨️ **mapa comparativo** das cotações (menor preço, alertas, justificativa da escolha) e **pedido de compra imprimível**. O Lion não conta, não aprova e não resolve.
- **Compras:** requisição (RQ-00001) → cotações de fornecedores (3 recomendadas, não obrigatórias; anexos) → escolha → **aprovação só humana** (`compras.aprovar`; recusa se a requisição mudou depois de aberta; registra quem, quando e valor) → **pedido de compra PC-00001** → recebimento total ou parcial (entrada no estoque) → conta a pagar **opcional, em aberto** no Financeiro (`source = compras`, exige `financeiro.editar`, nunca paga sozinha). Leitura do XML da NF-e enviado pela pessoa para conferir; sem consulta à SEFAZ.
- **Peça do estoque no carro:** entra na rentabilidade **só pela saída do estoque** (direto ou na OS); a conta da compra e o custo final da OS não contam a peça de novo.

### 4.8.2 RH e departamento pessoal (botão 👥)

Detalhes em docs/RH.md.
- **Colaboradores:**
  - nome, CPF, PIS, matrícula, cargo e setor (os mesmos setores do atendimento);
  - empresa empregadora (CNPJ do grupo), unidade e vínculo (CLT, PJ, estágio, temporário ou autônomo);
  - admissão e **desligamento com data e motivo**: o cadastro fica guardado, com a situação "inativo";
  - WhatsApp, e-mail e usuário do sistema;
  - **salário em centavos** e **dados bancários cifrados**.
- **Quem vê os dados sensíveis:** CPF, PIS, nascimento, salário, banco, motivo do desligamento e observações só aparecem com `rh.gerenciar`.
- **Documentos** (ASO, CNH, contrato, certificados…): cifrados e com validade. CNH e ASO exigem a validade. O alerta de vencendo sai 30 dias antes, e o documento é arquivado em vez de apagado.
- **Férias:**
  - período aquisitivo de 12 meses desde a admissão (só CLT e estágio);
  - direito pelo art. 130 da CLT (as faltas não justificadas reduzem os dias) e período concessivo de 12 meses;
  - situação de cada período: em aquisição, disponível, vencendo (60 dias), vencida, gozada;
  - saldo e programação com no mínimo 5 dias;
  - **aprovação só humana** (`rh.aprovar_ferias`), registrando quem aprovou e quando.
- **Afastamentos, atestados, licenças e faltas:** com período e anexo cifrado, sem CID.
- **Ponto:** importação de CSV/XLSX (CPF ou matrícula, data, entradas/saídas) que **não duplica**, porque une as marcações do dia. Gera o resumo mensal de horas. **Não é REP/AFD certificado** e não calcula hora extra.
- **Aviso de tarefa por WhatsApp para o colaborador:** **desligado por padrão** (só o administrador liga). Envio com ritmo limitado (1 a cada 20 s, 30 por hora) e registro de cada envio.
- **Fica para depois:** folha de pagamento, eSocial e holerite.
- **Guarda dos dados (LGPD):** os dados de RH não são anonimizados nem apagados. O prazo de guarda depende do contador e do jurídico (P-17).

### 4.8.3 Jurídico (botão ⚖️)

Detalhes em docs/JURIDICO.md.
- **Processos e casos:** número CNJ conferido pelo dígito verificador (ou outro número: administrativo, AIT, notificação), tipo (cível, trabalhista, criminal, administrativo, juizado, extrajudicial, trânsito), polo da empresa, partes ligadas ao cliente do CRM, ao colaborador do RH ou em texto livre, empresa do grupo, tribunal/vara/comarca, advogado interno ou externo (OAB), valor da causa, risco **só informativo**, ligação com contrato, sinistro e multa. Situação: ativo, suspenso, arquivado, encerrado com resultado. Nada se apaga.
- **Prazos** (com tarefa opcional para o responsável), **audiências** e **andamentos** lançados à mão. Alerta de prazos vencidos e vencendo em 7 dias e de audiências da semana (aba, botão e Painel). O sistema não calcula dias úteis.
- **Custos e honorários:** acordo e condenação exigem confirmação humana; lançamento opcional no Financeiro **sempre em aberto** (`source = juridico`, exige `financeiro.editar`, nunca pago sozinho).
- **Documentos** cifrados e **modelos** com campos `{{...}}` (mesmo motor do contrato, tudo escapado) que geram um documento congelado para imprimir. **Nada é enviado automaticamente.**
- **Sem integração com tribunais** (PJe e outros): não há API disponível.
- **Gestão (096, `src/juridico-gestao.js`, abas 📑 Contratos, 📨 Notificações, 📊 Carteira e provisão):**
  - **Contratos com terceiros** (fornecedores, prestadores, locação de imóveis, software): vigência, renovação automática, aviso prévio (último dia para avisar), data-base do reajuste, responsável, anexos cifrados, histórico de renovação/aditivo/reajuste com antes e depois, alertas e tarefa opcional.
  - **Notificação extrajudicial de cobrança** a partir das contas de clientes vencidas no Financeiro, com modelo do Jurídico: rascunho → **aprovação de uma pessoa** → envio (e-mail pelo servidor configurado ou registro manual: Correios com AR, cartório, em mãos). Confere se as contas continuam em aberto antes de aprovar e de enviar. Exige também ver o Financeiro.
  - **Risco classificado por pessoa** com histórico (quem, quando, estimativa, fundamento); **provisão sugerida pelo CPC 25** (provável = provisionar; possível = divulgar; remoto = nada; empresa autora = não reconhecer); **relatório para a diretoria** para imprimir.
  - **Alertas diários** por e-mail/WhatsApp para o responsável (prazos, audiências, contratos), desligados até alguém ativar; só para quem tem permissão do Jurídico.

### 4.8.4 Contabilidade (botão 📒)

Detalhes em docs/CONTABILIDADE.md. É contabilidade **gerencial**: não substitui o contador e não transmite nada (sem SPED, ECD ou ECF).
- **Plano de contas:** um plano para o grupo, e cada lançamento leva o CNPJ. Código hierárquico (1, 1.1, 1.1.01), tipo, natureza, analítica/sintética, ativa e código do contador. Há um **plano sugerido para locadora**, que só entra quando uma pessoa clica e precisa ser revisado com o contador. Importar/exportar CSV. Nada se apaga: a conta é desativada.
- **Lançamentos:** partidas dobradas (débitos = créditos, sempre conferido). Rascunho → lançado. **Lançado não se altera:** corrige-se com **estorno** (lançamento inverso ligado ao original).
- **Gerar do Financeiro:** cria **rascunhos** a partir de faturas, cobranças/pagamentos, baixas sem conta e movimentações de caixa, usando o **de-para** (categoria, conta bancária, origem da cobrança → conta contábil). É idempotente (a mesma origem nunca gera dois lançamentos). Lista pendências (sem regra, mês fechado) e divergências (origem cancelada depois). **Nada é lançado sozinho:** uma pessoa revisa e lança.
- **Fechamento do mês** por CNPJ: trava lançar, estornar e gerar. Reabrir só o administrador, com motivo registrado.
- **Relatórios:** balancete de verificação, DRE gerencial e razão (imprimir, CSV e Excel). Exportação genérica ao contador (CSV/XLSX). O layout do sistema do contador e o plano oficial dependem dele (P-18).

### 4.8.5 Fiscal (botão 🧾)

Detalhes em docs/FISCAL.md. Tudo é **ESTIMATIVA gerencial** para o contador conferir: o sistema **não emite NFS-e** (bloqueado — P-11), **não gera DAS/DARF** e **não transmite nada**.
- **Apuração** mensal ou trimestral por CNPJ, conforme o regime cadastrado para o período (Ajustes › Empresas): receita das faturas por tipo, RBT12 e alíquota efetiva do Simples; PIS/COFINS/ISS e IRPJ/CSLL trimestrais do Presumido; Real só como referência a partir do resultado da Contabilidade. Pode ser salva como **rascunho** e **conferida** por uma pessoa — nunca fica "paga".
- **Guias pagas** registradas à mão (comprovante cifrado) e **diferença** estimado × pago.
- **Tabelas** versionadas por "vale a partir de" (Simples, Presumido, Real, ISS por município, IBS/CBS). A referência só entra por clique, com a fonte legal, marcada "conferir com o contador"; o que não é certo fica em branco e não é calculado.
- **Tipos de receita**: locação (em geral sem ISS — Súmula Vinculante 31), serviços, venda de ativo, reembolsos; cada um diz se compõe a receita bruta (sim/não/a definir).
- **Reforma IBS/CBS**: só simulação sobre os últimos 12 meses. **Obrigações**: calendário configurável com alerta no Painel.

### 4.8.6 Orçamento e BI (botão 📊)

Detalhes em docs/ORCAMENTO-BI.md.
- **Centros de custo:** código único, nome, centro-mãe e unidade opcional; desativa, nunca apaga. Na movimentação de caixa, o campo de texto "Centro de custo" é ligado ao centro pelo **código** ou **nome**.
- **Orçamento anual:** por ano e CNPJ (opcional), em versões. Linhas mês × categoria gerencial × centro de custo, valores positivos (receita/despesa vem da categoria). Nasce em branco, do **realizado do ano anterior (caixa) ± %** ou copiando outra versão; importa/exporta Excel. **Rascunho → aprovado** só por quem tem "Aprova orçamento", conferindo o total; o aprovado fica **travado** — para mudar, **Revisar** cria nova versão, e a anterior vira "substituída" quando a revisão é aprovada.
- **Orçado × realizado:** base **caixa** (movimentações, sem transferências; estorno anula) ou **competência** (lançamentos contábeis lançados, via de-para categoria → conta). O realizado vai para a linha orçada mais próxima (categoria-mãe/centro-mãe); o resto aparece como "não orçado". Variação R$ e % no mês e no acumulado; estouro = despesa acima ou receita abaixo. Drill-down só com permissão do Financeiro (caixa) ou da Contabilidade (competência).
- **Relatórios:** faturamento, contas a receber/pagar, fluxo de caixa, movimentações, rentabilidade, ocupação, OS, compras, sinistros, multas, combustível, RH (headcount), prazos jurídicos, DRE e orçado × realizado, em CSV/XLSX. Cada um exige a permissão do próprio módulo, além de "Relatórios".
- **Painel:** cartão com a variação das despesas do mês contra o orçamento aprovado do ano.

### 4.8.7 Precificação inteligente (🦁 Comercial › 💡 Precificação)

Detalhes em docs/PRECIFICACAO.md.
- **O sistema só sugere.** A diária publicada só muda quando uma pessoa com "Aprova preços" aceita a sugestão. O aceite grava na mesma Tabela de preços e fica no histórico (antes → depois, quem, quando, motivo). Cotações e pedidos já feitos mantêm o preço.
- **Custo por categoria:** carros da Frota com a mesma categoria (código, nome ou apelidos), com os custos da rentabilidade (manutenção, combustível, pedágio, custo fixo com seguro/IPVA, multas não cobradas) ÷ dias × 30, mais a depreciação mensal informada pela empresa. Sem carros, usa o custo mensal dos veículos da Tabela de preços.
- **Equilíbrio** = custo mensal ÷ (30 × ocupação esperada). **Piso** = equilíbrio × (1 + margem mínima), nunca violado. **Sugerida** = equilíbrio × (1 + margem alvo) × (1 + ajustes de ocupação e sazonalidade), limitada ao teto. Semanal/mensal com desconto; antecedência só no simulador.
- **Ocupação:** 30/90 dias, mês a mês, mesmo mês do ano passado e futura (pedidos confirmados). **Impacto** na receita é estimativa.
- Sem preço de concorrente (precisa de fonte externa). Faixas, temporadas e percentuais começam vazios. Cartão no Painel e relatório no hub.

### 4.8.8 Compliance e riscos (🛡️ Compliance) e verificação em duas etapas

Detalhes em docs/COMPLIANCE.md.
- **Riscos:** probabilidade 1–5 × impacto 1–5 = pontuação. Nível: baixo 1–4, médio 5–9, alto 10–19, crítico 20–25.
  - Cada risco tem responsável, controles, situação, revisão a cada N meses (vencida = alerta) e tarefa de mitigação em 📋 Tarefas.
  - Mapa de calor 5×5 e histórico. Nada se apaga (encerrar/descartar).
  - Nenhum risco vem pronto: as sugestões genéricas entram como rascunho, sem avaliação, e só contam depois de aceitas por uma pessoa.
- **Retenção:** prazo, base legal e ação ao vencer por categoria de dado (clientes, conversas, documentos, financeiro/fiscal, RH, jurídico, logs, anexos).
  - Começa **vazia** (P-17: o contador e o jurídico confirmam).
  - O relatório **só conta e lista** o que passou do prazo. Nunca apaga, anonimiza nem arquiva sozinho.
  - Anonimizar cliente continua a ser a ação do CRM, um por vez, com confirmação.
- **Incidentes de segurança/LGPD:** registro com dados afetados, titulares, medidas e comunicação à ANPD/titulares (sim/não/data). Só registro: nada é enviado.
- **Verificação em duas etapas:** opcional por pessoa e **desligada por padrão**. Cada pessoa liga em seu nome › 🔐 Segurança, com um aplicativo autenticador (código de 6 dígitos, TOTP).
  - Recebe 10 códigos de recuperação, cada um vale uma vez.
  - Quem **não** ligou entra só com usuário e senha, como sempre. O login do site (Minha conta) não muda.
  - O administrador vê quem tem e pode **zerar** a de quem perdeu o celular (com a própria senha, fica na auditoria).
  - A regra "exigir 2FA" vem desligada; ligada, só convida a configurar, sem trancar ninguém.
- **Painel:** riscos críticos/altos, revisões vencidas, incidentes abertos e % da equipe com 2FA.

### 4.8.9 Central de integrações (🔌 Integrações)

Uma tela com o status, as credenciais (cofre cifrado; o valor nunca volta para a tela nem para o Lion) e os logs de todas as integrações; as da M24 aparecem como "bloqueada — aguardando P-xx", sem simular nada. Só administrador (ou "Integrações: gerenciar"). Detalhes em docs/INTEGRACOES.md.

Os **webhooks de saída** (Ajustes › 🔗 Webhooks de saída, permissão "Webhooks de saída: gerenciar") enviam os eventos da plataforma (por enquanto, os do atendimento) para URLs https cadastradas pela empresa. Cada envio vai assinado com HMAC-SHA256 e passa por uma fila com reenvio automático. Catálogo de eventos em docs/WEBHOOKS.md.

### 4.8.9.1 Atendimento: SLA, distribuição, motivos e relatório (Ajustes › ⏱️ SLA, filas e motivos)

O que foi acrescentado ao atendimento do WhatsApp e do chat do site. Tudo começa desligado, e o recebimento e o envio de mensagens não mudaram:

- **Prazos (SLA) por setor:** 1ª resposta e resolução, contados da entrada na fila. Quando estouram, avisam por push quem tem "Atendimento: gerir" e o WhatsApp do supervisor.
- **Distribuição automática:** por rodízio ou por menor carga, só para atendentes online do setor, com limite de conversas por pessoa.
- **Motivo de encerramento:** pode ser obrigatório.
- **Respostas rápidas por setor,** com variáveis como {nome} e {saudacao}.
- **Relatório** por atendente, canal, setor e motivo, exportável em CSV.

Detalhes em docs/ATENDIMENTO.md.

### 4.8.10 Qualidade e treinamento (🏅 Qualidade)

Materiais (texto, link, PDF ou vídeo curto) por setor/cargo com versão e questionário opcional, trilhas com prazo pela admissão do RH, registro de capacitação ("li e entendi", cada um conclui só por si), treinamentos externos com certificado e validade, POPs com aceite obrigatório de cada versão nova, não conformidades com tarefa e eficácia, e indicadores; nada vem pré-cadastrado. Detalhes em docs/QUALIDADE.md.

### 4.8.11 Licenciados e franquias (🤝 Licenciados, só na matriz SAL)

Cada licenciado/franqueado ganha uma **empresa própria e isolada** no modelo de multiempresa, criada sem usuários (a empresa 1 nunca muda). Cadastro com CNPJ, contato, responsável **cifrado** (fora do audit e dos logs), situação (prospecção, ativo, suspenso, encerrado) com histórico, contrato e documentos cifrados. Planos com módulos incluídos e limites (usuários, carros, unidades). Os **valores** (adesão, mensalidade, royalty) ficam **vazios, "definir (P-22)"**: nada é inventado. Territórios por cidade/UF com **aviso de conflito** entre licenças ativas, indicadores de uso × limites (somente leitura) e relatório do que seria devido, **sem gerar cobrança**. Desde a migração 111 o licenciado tem login (equipe presa à empresa dele) e a matriz pode liberar a uma pessoa o acesso a outra empresa, com **troca de empresa ativa** no topo (por sessão, auditada; `companyOf(req.user)` respeita a empresa ativa). O atendimento do WhatsApp continua só da empresa principal: com outra empresa ativa, as rotas das conversas dão 403 e o tempo real é recusado (docs/EMPRESAS.md). Migração 126 (`src/licenciamento-regras.js`, aba 🛡️ Regras): **opções desligadas por padrão** — limite do plano "só avisar" ou "bloquear novos cadastros" (por plano, nas rotas de criação de usuário, carro e unidade da empresa licenciada, com exceção liberada pelo administrador da SAL com motivo e auditoria), exclusividade territorial "avisar" ou "bloquear" (território por UF + municípios ou UF inteira, relatório de sobreposições) e bloqueio dos módulos fora do plano (`moduleAllowed`) para a equipe do licenciado; nunca afetam a empresa principal nem o atendimento (P-22 decide se liga). Desde a 127 o limite vale também ao reativar usuário, na migração de dados (lote de veículos) e linha a linha na planilha da frota ("bloquear" recusa só o excedente e informa; "avisar" segue com aviso), e, com o bloqueio de módulos ligado, o painel de módulos esconde da equipe do licenciado os cartões fora do plano (`GET /api/licenciamento/meu-plano`, `esconder_modulos`). Só a matriz (empresa 1) ou o superadministrador, com "Licenciamento: ver/gerenciar"; o administrador de outra empresa não vê. Detalhes em docs/LICENCIAMENTO.md.

### 4.8.12 Patrimônio (🗄️ Patrimônio)

Bens não veiculares (equipamentos, móveis, informática, imóveis/benfeitorias, ferramentas) com código PAT-00001 por empresa, CNPJ dono, unidade, responsável e anexos cifrados; depreciação linear mensal (vida útil e residual por bem, padrão por categoria; taxas da IN RFB 1.700/2017 só como referência, P-18) com tabela mês a mês e lançamentos de depreciação criados como **rascunho** na Contabilidade só quando uma pessoa clica (idempotente por bem/mês); baixa/venda com ganho/perda de capital, sem apagar; transferência com termo de responsabilidade; inventário por unidade e etiquetas com QR; "Patrimônio: ver/gerenciar" (gerenciar só de pessoas; o Lion só consulta). Detalhes em docs/PATRIMONIO.md.

### 4.8.13 Marketing (📣 Marketing)

Campanhas (canal, período, investido informado, código, link com UTM e `?cupom=` para copiar), cupons (% ou valor, validade, limite, categorias; uso registrado e desconto só SUGERIDO, a equipe aplica onde couber) e origem dos leads (automática pelo endereço da página do chat/formulários do site e pelo código na 1ª mensagem do WhatsApp, ou marcada pela equipe), com relatório de leads, pedidos, contratos e receita por origem/campanha e custo por lead = investido ÷ leads; `marketing.ver/gerenciar` (gerenciar só pessoas), Lion só consulta. Migração 098 (`src/marketing-crescimento.js`): histórico de **consentimento** com evidência (SAIR revoga sozinho), **envio de campanha** (campanha + segmento do CRM → Disparo só para quem autorizou, com as travas do motor limitadas a ≤ 400/dia, 8h–20h, intervalo ≥ 25 s), **indicação** (código IND-XXXXX, conversão pelo contrato, benefício aprovado por `marketing.desconto.aprovar` nas alçadas), **NPS automático** por WhatsApp depois da devolução (desligado por padrão, horário, limite, SAIR), **calendário editorial**, cupom aplicado só com aprovação pela alçada, ROI por campanha e UTM + autorização opcional no pré-cadastro do site. Detalhes em `docs/MARKETING.md`.

### 4.8.14 Alçadas de aprovação (✍️ Alçadas)

Regras por empresa (migração 067, `governanca.alcadas`, só pessoas) para OS de manutenção, compras, orçamento anual e aceite de preço: faixa de valor, 1 ou 2 aprovações por níveis (usuários ou permissão) e autoaprovação proibida por padrão; `checkAlcada` no ponto de aprovação de cada módulo só conclui quando as etapas forem cumpridas, com histórico (quem, nível, quando, decisão, comentário) e fila "Aguardando minha aprovação"; sem regra nada muda e o Lion nunca aprova (docs/ALCADAS.md).

### 4.8.15 Documentos da empresa (🗂️ Documentos · SAL DOCS)

Repositório central (migração 090) para os documentos que não moram em outro módulo (contratos com fornecedores, imóveis, licenças, apólices não veiculares, laudos, políticas, atas): pastas, número DOC-00001, versões (a anterior fica guardada), validade com aviso por documento e tarefa de renovação, etiqueta de confidencialidade (público, interno, confidencial, restrito), trilha de quem viu/baixou/teve acesso negado, arquivar com motivo (nada é apagado), modelos com campos que geram PDF guardado com SHA-256 (nenhum modelo vem pronto) e relatório de retenção pela política do Compliance (só relata). A **busca única** e os **vencimentos** consultam também Empresas, RH, Licitações, Sinistros/apólices, Jurídico, clientes, Patrimônio, OS e Compras sem copiar nada, cada um com a permissão do próprio módulo. `ged.ver/gerenciar/confidencial`, só pessoas. Detalhes em `docs/SAL-DOCS.md`.
### 4.8.15 Governança (🧭 Governança, SAL GOVERNANCE)

Migração 099 (`src/governanca.js`, `src/etica.js`): fila única "aguardando minha decisão" de todos os módulos (só lista e leva ao módulo; respeita permissões, alçadas, segregação e unidade), SLA das aprovações (prazo por tipo definido pela empresa; indicadores de tempo médio, mediana e % no prazo), reuniões e atas (aprovação trava o texto com hash SHA-256, retificação, ciência dos participantes), plano de ação 5W2H com tarefa (origem reunião, risco ou avulsa), calendário de obrigações societárias cadastradas pela empresa (sem prazo legal presumido; repetição e alerta) e canal de ética (anônimo sem autor, sem horário exato e sem auditoria do envio; conteúdo cifrado; impedidos por caso). Permissões `governanca.ver`, `governanca.gerenciar` e `governanca.etica`, todas só de pessoas; o Lion nunca acessa (docs/GOVERNANCA.md).

### 4.9 Automações (🔔 Ajustes › Avisos automáticos)

- **Regras gerais:**
  - Chave geral (vem desligada) e horário de envio (padrão das 9h às 18h).
  - Cada aviso tem chave e texto próprios.
  - Vai **uma vez por caso**.
  - Quem pediu "SAIR" nos disparos não recebe.
- **Avisos disponíveis:**
  - Devolução chegando (ligado).
  - Devolução atrasada.
  - Revisão do carro que está com o cliente (ligado).
  - CNH vencendo.
  - Aniversário.
  - Multa: lembrete do prazo para indicar o condutor (ligado).
  - Solicitação do site esperando o cliente (ligado).
  - **Cobrança 3 dias antes do vencimento** (ligado), com Pix, link e boleto anexado.
  - **Cobrança vencida**, 1 dia depois (ligado).
  - Contrato terminando: oferecer renovação (5 dias antes do fim; vem desligado).

### 4.10 Backup e segurança

**Backup:**
- O **banco** é copiado todo dia às 3h: 14 cópias ficam no servidor e uma por dia do mês vai para o Dropbox.
- Os **arquivos** (fotos, documentos, boletos, mídias das conversas) vão logo depois, **cifrados** e só o que é novo, para a pasta "arquivos" do Dropbox.
- **Chaves de recuperação:**
  - Sem elas, os arquivos não abrem numa restauração.
  - O administrador baixa em Ajustes › Backup e guarda fora do Dropbox.
  - Existe script de restauração.

**Segurança:**
- Bloqueio de 15 minutos após 5 senhas erradas e registro de acessos.
- Documentos e anexos criptografados.
- No banco, códigos e senhas ficam guardados só como hash.
- LGPD: consentimento registrado, relatório do titular e anonimização.

---

## 5. FLUXOS DE PONTA A PONTA (exemplos)

1. **Cliente com avaria:**
   1. Abre "Avaria" na Área do cliente (ou na Minha conta, já logado) e recebe protocolo e chave.
   2. A equipe vê em 📥 Solicitações, assume, responde (aparece no site e no WhatsApp) e resolve.
   3. O cliente acompanha em "Meus pedidos".
2. **Locação completa:**
   1. Conversa no WhatsApp → cotação (atendente ou Lion) → pedido de reserva → aprovação humana → link de pagamento → confirmação → contrato com aceite.
   2. Na frota: **saída** com vistoria e fotos → devolução prevista avisada automaticamente → **devolução** com vistoria comparativa enviada ao cliente.
   3. Se chegar **multa:** o sistema acha o cliente, pede a indicação do condutor pelo site, lembra o prazo e controla o repasse.
   4. **Cobrança** no Financeiro → lembrete automático → cliente paga pelo Pix ou link da Minha conta → baixa.
   5. Tudo alimenta a **rentabilidade da placa** e o **painel do gestor**.
3. **Fornecedor (ex.: oficina):**
   1. Cadastra-se pelo site (ou faz pré-cadastro na Minha conta) e fica em análise.
   2. Compras aprova e o fornecedor é avisado.
   3. Ele envia propostas e documentos pela Minha conta e vê os pagamentos a receber na aba Financeiro.
4. **Licitação:**
   1. É cadastrada no funil, com alerta da sessão.
   2. "Ganhamos" cria o contrato público.
   3. Notas mensais são lançadas e o atraso do órgão é controlado.
   4. Há alertas de prorrogação, reajuste, garantia e certidões.

---

**⛽ Combustível e pedágio / 🚚 Entregas e retiradas** (docs/COMBUSTIVEL-LOGISTICA.md):
- **Abastecimentos** por placa: data/hora, km (sobe o km do carro se maior), litros, valor, combustível, posto, pagamento/cartão, quem abasteceu e tanque cheio.
  - Consumo km/l só entre tanques cheios.
  - Alertas: consumo fora da média (25%, com 3 ou mais medições), km regressivo, litros acima do tanque (capacidade opcional no carro).
  - "Pago pelo cliente" entra só no consumo.
- **Pedágios**: o sistema acha quem estava com o carro na data. Se era locação de cliente, fica "repassar ao cliente".
  - A conta a receber só nasce quando uma pessoa com Edita frota + Financeiro lança: em aberto, oculta na Minha conta, `source='pedagio'`, uma por cliente e placa. Nunca é cobrada sozinha.
- **Importação** CSV/XLSX do arquivo exportado pela operadora:
  - colunas pelo título;
  - conferir antes;
  - sem duplicar (placa + data/hora + valor);
  - relatório das linhas com erro;
  - placa desconhecida não é cadastrada sozinha.
  Sem integração com Sem Parar, ConectCar, Veloe, Ticket Log etc.
- **Rentabilidade**: combustível e pedágios entram só pela aba ⛽, um caminho só. Conta a pagar `combustivel`/`pedagio` não conta de novo. O repasse vira receita só com a conta a receber.
- **Entregas e retiradas**:
  - agenda por dia com motorista (colaborador, usuário ou nome);
  - agendada → em rota → concluída (km e combustível opcionais; liga a vistoria do dia) / cancelada com motivo;
  - sugestões das reservas aprovadas/confirmadas e das devoluções previstas (nada é agendado sozinho);
  - tarefa opcional para o motorista.
- Nada é apagado: lançamentos errados são cancelados com motivo. Cartão no Painel: combustível do mês, pedágios a repassar, entregas de hoje.

## 6. PERMISSÕES (quem vê o quê)

| Permissão | Quem tem |
|---|---|
| Atendimento, CRM, solicitações, ver frota | Todo atendente |
| Portais do site (ligar cliente de frota/proprietário, liberar motorista) | Quem edita o CRM (`crm.editar`); proprietário do carro: quem edita a frota (`frota.editar`). Só pessoas, nunca robô |
| Aprova reservas (inclui conferir documentos, emitir contrato, liberar pagamento e ver o painel executivo) | Admin e quem for marcado em Usuários |
| Aprova fornecedores | Admin e quem for marcado |
| Edita frota | Admin e quem for marcado |
| Licitações | Admin e quem for marcado (só pessoas, nunca robô) |
| Financeiro | Admin e quem for marcado (só pessoas, nunca robô) |
| Rentabilidade | Admin e quem tem Aprova reservas ou Financeiro |
| Manutenção (OS): ver e editar ordens de serviço | Admin e quem for marcado (só pessoas, nunca robô) |
| Aprova OS (aprovar orçamento de manutenção) | Admin e quem for marcado (só pessoas, nunca robô) |
| Sinistros: ver, registrar e editar sinistros e apólices | Admin e quem for marcado (só pessoas, nunca robô) |
| Decide sinistros (indenização da seguradora, cobrar o cliente) | Admin e quem for marcado (só pessoas, nunca robô) |
| Estoque: ver, cadastrar itens/locais, entradas, saídas, transferências, receber compras | Admin e quem for marcado (só pessoas, nunca robô) |
| Ajusta estoque (inventário e autorizar saldo negativo) | Admin e quem for marcado (só pessoas, nunca robô) |
| Pede compras (abrir requisição) | Admin e quem for marcado (só pessoas, nunca robô) |
| Comprador (cotações, pedido de compra) | Admin e quem for marcado (só pessoas, nunca robô) |
| Aprova compras | Admin e quem for marcado (só pessoas, nunca robô) |
| RH (ver): lista de colaboradores sem dados sensíveis, férias e afastamentos | Admin e quem for marcado (só pessoas, nunca robô) |
| RH (gerenciar): CPF, salário, dados bancários, documentos, admissão/desligamento, programar férias, afastamentos, ponto | Admin e quem for marcado (só pessoas, nunca robô) |
| Aprova férias | Admin e quem for marcado (só pessoas, nunca robô) |
| Jurídico (ver): processos, prazos, audiências, custos, documentos e modelos | Admin e quem for marcado (só pessoas, nunca robô) |
| Jurídico (gerenciar): cadastrar e alterar processos, prazos, custos (acordos e condenações), documentos e modelos | Admin e quem for marcado (só pessoas, nunca robô) |
| Contabilidade (ver): plano de contas, lançamentos, balancete, DRE, razão e exportação ao contador | Admin e quem for marcado (só pessoas, nunca robô) |
| Contabilidade (lançar): criar e lançar lançamentos, gerar rascunhos do Financeiro, estornar, plano de contas e de-para | Admin e quem for marcado (só pessoas, nunca robô) |
| Fecha mês contábil (por CNPJ; reabrir só o administrador, com motivo) | Admin e quem for marcado (só pessoas, nunca robô) |
| Combustível e pedágio: ver | Todo atendente (permissão "ver frota") |
| Combustível e pedágio: lançar, cancelar, importar, mudar destino do pedágio | Quem tem Edita frota |
| Repasse de pedágio (conta a receber em aberto) | Quem tem Edita frota **e** Financeiro (lançar) |
| Logística (ver): agenda de entregas e retiradas; o motorista inicia/conclui a sua | Admin e quem for marcado (só pessoas, nunca robô) |
| Logística (gerenciar): agendar, escolher motorista, mudar situação, cancelar, criar tarefa do motorista | Admin e quem for marcado (só pessoas, nunca robô) |
| Fiscal (ver): apuração estimada, guias pagas, tabelas tributárias, simulação IBS/CBS e obrigações | Admin e quem for marcado (só pessoas, nunca robô) |
| Fiscal (gerenciar): tabelas e tipos de receita, salvar e conferir apurações estimadas, registrar guias e obrigações | Admin e quem for marcado (só pessoas, nunca robô) |
| Orçamento (ver): versões, orçado × realizado e centros de custo | Admin e quem for marcado (só pessoas, nunca robô) |
| Orçamento (editar): montar e alterar rascunhos, importar planilha, revisar, descartar e cadastrar centros de custo | Admin e quem for marcado (só pessoas, nunca robô) |
| Aprova orçamento (a versão aprovada fica travada) | Admin e quem for marcado (só pessoas, nunca robô) |
| Relatórios: hub de BI e exportação CSV/XLSX (cada relatório exige também a permissão do módulo dele) | Admin e quem for marcado (só pessoas, nunca robô) |
| Precificação (ver): custo por categoria, equilíbrio, ocupação, sugestões de preço, simulador e histórico; gerar sugestões (não muda preço) | Admin e quem for marcado (só pessoas, nunca robô) |
| Aprova preços: alterar regras e temporadas da precificação e aceitar/rejeitar sugestões (o aceite muda a diária publicada) | Admin e quem for marcado (só pessoas, nunca robô) |
| Compliance (ver): matriz de riscos, políticas e relatório de retenção, incidentes e quem da equipe tem verificação em duas etapas | Admin e quem for marcado (só pessoas, nunca robô) |
| Compliance (gerenciar): cadastrar e revisar riscos, aceitar sugestões, tarefa de mitigação, salvar políticas de retenção (só relata), registrar incidentes (nada é enviado) | Admin e quem for marcado (só pessoas, nunca robô) |
| Integrações: ver status e logs de todas as integrações e gravar, rotacionar ou revogar credenciais do cofre (o valor nunca volta para a tela) | Admin e quem for marcado (só pessoas, nunca robô) |
| Qualidade (ver): trilhas e progresso de todos, registros de capacitação e certificados, aceites dos POPs, não conformidades e indicadores | Admin e quem for marcado |
| Qualidade (gerenciar): cadastrar materiais, trilhas e POPs, registrar treinamentos externos e tratar não conformidades | Admin e quem for marcado (só pessoas, nunca robô) |
| Licenciamento (ver): licenciados (com o responsável), planos, territórios, indicadores, relatório do que seria devido e documentos | Admin da matriz (SAL) e quem da matriz for marcado (só pessoas, nunca robô; outra empresa nunca) |
| Licenciamento (gerenciar): cadastrar e alterar licenciados, planos, territórios, situação e documentos (nenhuma cobrança é gerada) | Admin da matriz (SAL) e quem da matriz for marcado (só pessoas, nunca robô) |
| Documentos da empresa (ver): repositório, versões, vencimentos, modelos e busca única (cada módulo continua exigindo a própria permissão) | Admin e quem for marcado em 🗂️ Documentos › Quem acessa (só pessoas) |
| Documentos da empresa (gerenciar e confidencial): cadastrar, versões, arquivar, modelos/PDF, trilha de acesso; ver os confidenciais | Admin e quem for marcado (só pessoas, nunca robô) |
| Ver e concluir as próprias trilhas, aceitar POPs | Cada pessoa, para si |
| Verificação em duas etapas da própria conta (ligar, desligar, novos códigos) | Cada pessoa, para si (opcional) |
| Zerar a verificação em duas etapas de outra pessoa; regra "exigir 2FA" | Só administrador (com a própria senha; auditado) |

O robô (Lion) **nunca** aprova reserva, nunca emite contrato, nunca aprova orçamento de manutenção, nunca decide nada em sinistros, nunca aprova compra nem movimenta estoque, nunca vê dados de colaboradores nem aprova férias, nunca vê processos do Jurídico, nunca vê nem lança na Contabilidade, nunca vê nem confere nada do Fiscal (nem aprova operação contábil/fiscal), nunca vê combustível, pedágio ou a agenda de entregas (nem cobra pedágio), nunca vê nem aprova orçamento nem abre os relatórios, nunca vê nem aceita sugestões de preço, nunca vê nem altera o Compliance (riscos, retenção, incidentes, 2FA), nunca lê o cofre de credenciais da Central de integrações, nunca conclui treinamento nem aceita POP por ninguém (na Qualidade só consulta materiais e contadores), nunca vê os dados dos licenciados nem altera planos ou territórios (no Licenciamento só consulta os contadores da matriz) e nunca mexe em licitação ou financeiro.

---

## 7. REGRAS DO DONO (obrigatórias em qualquer mudança)

1. **Confirmar comigo antes de:** mudar DNS, alterar a configuração do servidor do ZapDesk, apagar qualquer arquivo ou cancelar serviços.
2. **Locaweb: NÃO CANCELAR NADA** (o e-mail e o DNS estão lá).
3. Não afetar o ZapDesk em produção: não reiniciar nem alterar a configuração dele sem necessidade. Configuração nova é validada antes de recarregar.
4. Nunca pedir nem digitar senhas no chat. Usar as conexões já configuradas ou pedir que eu faça o login.
5. Dados pessoais de clientes não vão para o código nem para documentos públicos.
6. Instruções manuais sempre em passos numerados (onde clicar, o que colar).
7. Toda mudança precisa passar nos testes automáticos antes de entrar no ar.

---

## 8. O QUE ESTÁ EM ABERTO OU FOI SUGERIDO (ainda não feito)

- **Pix com baixa automática**, por meio de um gateway (Asaas, Efí, Mercado Pago…). Depende da escolha e de conta no gateway.
- **Integração com o sistema de gestão/locação** usado hoje, para importar frota e financeiro automaticamente em vez de planilha. Depende de saber qual sistema é e se tem API.
- **Lion responder financeiro no WhatsApp** ("quanto devo?", "2ª via do boleto").
- **Retirada digital:** o cliente envia a CNH, aceita o contrato e paga a caução antes, pela Minha conta.
- **Oficinas pelo portal do fornecedor:** orçamento e nota ligados à manutenção do carro, com aprovação e pagamento.
- **Chat do site:** existe, mas não está colocado nas páginas do site.
- Configurar o **e-mail (SMTP)** para enviar códigos de login por e-mail (hoje só WhatsApp).
- 129 pastas de clientes no Dropbox aguardam revisão manual de nome ("CPF/CNPJ - NOME").
- Preencher o custo fixo mensal dos carros e o valor das locações, para a rentabilidade ficar real.

---

## 8.1 GESTÃO DO PROJETO

A evolução para a Plataforma SAL é controlada na pasta `sal/` do repositório:
- `LEIA-ME-PRIMEIRO.md`;
- `CATALOGO-MODULOS.md` (status de cada funcionalidade e a base do percentual);
- `MISSOES.md`, `PENDENCIAS.md`, `PUBLICACAO.md` (janelas de publicação no horário de Cuiabá);
- `relatorios/` (um relatório a cada 2 dias).

## 9. COMO VOCÊ (IA) DEVE TRABALHAR COMIGO DAQUI EM DIANTE

1. Quando eu trouxer uma ideia: diga se já existe (e onde), se existe em parte ou se é nova.
2. Se for nova: avalie impacto e esforço, aponte riscos (LGPD, bloqueio do WhatsApp, segurança) e escreva o **PEDIDO DE MELHORIA** no formato da seção 0.
3. Quando eu trouxer a resposta do Claude Code: confira com o pedido e me diga o que testar (passo a passo, como usuário) e o que ficou faltando.
4. Mantenha uma lista de prioridades atualizada sempre que eu pedir ("qual o próximo passo?").

- **Ajustes de 17/12/2026:** fatura com estorno de baixa (motivo obrigatório, recibo estornado mantém o número) e envio ao cliente por WhatsApp/e-mail com link da página (90 dias, revogável); Jurídico calcula o prazo em dias úteis (feriados nacionais, recesso, prazo em dobro, feriados locais cadastrados) — sempre conferir no tribunal; Compras avalia fornecedores (notas por critério ao receber pedido ou concluir OS).
- **Migração de dados (118, M25):** importador genérico de planilhas (📥 Migração, grupo Gestão): um arquivo XLSX/CSV por entidade (clientes, veículos, contratos, faturas, recibos, contas a receber/pagar, multas, manutenções), mapeamento coluna → campo salvo e reaproveitável (coluna sem par vira observação), simulação obrigatória com relatório por linha (importaria/recusada e por quê/duplicada), importação com confirmação e id do lote em cada registro, desfazer do lote enquanto nada mudou, continuação da numeração (último contrato 3218 → 3219/1; última fatura/recibo por CNPJ) e conferência lado a lado. Contratos/faturas/recibos do sistema antigo entram como histórico. `migracao.ver`/`migracao.importar`, só pessoas. Detalhes em `docs/MIGRACAO.md`.
