# ZapDesk: atendimento WhatsApp da equipe

Um número de WhatsApp atendido por vários usuários num painel web, com Claude ajudando a responder.

## O que tem

- Conexão do número por **QR Code** (igual ao WhatsApp Web). O celular continua funcionando normalmente.
- **Usuários ilimitados** com login e senha (perfis Administrador e Atendente).
- Abas **Fila / Minhas / Todas / Fechadas**: atendente assume, transfere, devolve para a fila e finaliza. Se o cliente voltar a escrever, a conversa reabre na fila.
- Aba **Web** (só administrador): todas as conversas, de qualquer status ou atendente, na ordem em que acontecem, para acompanhar o que cada um está fazendo.
- **Agendamento de manutenção** (robô): um setor marcado como "Agendar manutenção" coleta problema, se o carro roda, placa, km, local e contato, gera o protocolo (MNT-000001) e encaminha para o número ou grupo configurado em Ajustes › Setores e robô. Na anonimização LGPD do cliente, a solicitação perde nome, telefone, local, descrição do problema e o vínculo com a conversa; protocolo, categoria, placa e km ficam como histórico do veículo. O relatório do titular lista essas solicitações.
- Assinatura automática com o nome do atendente (`*Ana:*`), que pode ser desligada.
- Recebe e envia texto, imagens, áudio, vídeo, documentos e figurinhas. Localização e contatos chegam como texto.
- Respostas rápidas cadastradas pelo administrador.
- **Notas internas** dentro da conversa: recados que só a equipe vê, com fundo amarelo. O cliente nunca recebe.
- **Tarefas da equipe** (botão 📋 Tarefas): responsável, setor, prazo, prioridade, vínculo com cliente/placa/contrato, comentários, histórico e avisos. Veja docs/TAREFAS.md.
- **Contas, caixa e fluxo projetado** (💰 Financeiro › 🏦 Contas e caixa, 🔄 Conciliação, 📈 Fluxo de caixa): contas bancárias e caixa com saldo, entradas/saídas com categoria e centro de custo, transferências, estorno sem apagar, baixa de cobranças escolhendo a conta, importação de extrato OFX/CSV/XLSX com conciliação sugerida e fluxo de caixa projetado com alerta de saldo negativo. Veja docs/CAIXA.md.
- **Faturamento** (botão 🧾 Faturamento): faturas numeradas por CNPJ (continua a sequência do sistema antigo), recibos com numeração própria, registro de notas fiscais já emitidas (PDF/XML cifrado), baixa e ligação com o Financeiro. Veja docs/FATURAMENTO.md.
- **Empresas do grupo e unidades** (Ajustes › 🏢 Empresas e unidades): CNPJs do grupo com empresa padrão, regime tributário por período, quadro societário, documentos societários com vencimento (arquivo cifrado) e unidades/filiais com os funcionários de cada uma. Veja docs/EMPRESAS.md.
- **Menu de setores (robô):** na primeira mensagem o cliente escolhe o setor (1 Comercial, 2 Licitação, 3 Financeiro, 4 Frota, 5 RH, 6 Jurídico) e a conversa vai para a fila daquele setor. Cada atendente pode ser ligado a um ou mais setores (Configurações › Usuários).
- **Grupos por setor** (Configurações › Setores e robô): cada setor tem prefixo de protocolo (COM, LIC, FIN…), grupo do WhatsApp e responsável. A caixa de saída mostra cada mensagem como pendente, enviada, entregue ou falhou, e só marca como entregue com o recibo do WhatsApp.
- **Mensagens automáticas:** aviso fora do horário de atendimento e mensagem de encerramento (Configurações › Setores e robô).
- **Backup diário:** cópia das conversas e configurações todo dia às 3h (últimos 14 dias no servidor) e envio opcional para o Dropbox (Configurações › Backup).
- **Pesquisa de satisfação:** ao finalizar, o cliente recebe um pedido de nota de 1 a 5, que vai para os relatórios.
- **Avaliação no Google** (Ajustes › Setores e robô › Avaliação no Google): quem dá nota alta (4 ou 5, configurável) recebe o link para avaliar a empresa no Google, no máximo 1 vez a cada 90 dias por cliente.
- **Relatórios** (Configurações › Relatórios): fila agora, atendimentos por atendente e por setor, tempo até a 1ª resposta e nota média.
- **Alerta de cliente esperando:** selo ⏱ com o tempo sem resposta (vermelho depois do limite) e notificação no celular.
- **Ficha do cliente e etiquetas** (botão 🪪 Ficha): CPF/CNPJ, placa, contrato, empresa, e-mail, observações e etiquetas. A busca encontra por esses dados.
- **Atalho /** no campo de mensagem para escolher uma resposta rápida.
- **Responder citando** uma mensagem (botão ↩ na mensagem).
- **Mensagens agendadas** (botão ⏰ Agendar): o sistema envia sozinho na data e hora marcadas.
- **Segurança:** bloqueio de 15 min após 5 senhas erradas e registro de acessos (Configurações › Acessos).
- **Fiscalização** (Configurações › Fiscalização): a IA dá uma nota de 0 a 10 para cada atendimento finalizado, com resumo e pontos a melhorar. Nota baixa da IA, nota baixa do cliente e cliente esperando demais geram um alerta com o histórico da conversa no WhatsApp pessoal do gestor. Também envia um resumo diário da equipe.
- **Chat da equipe** (botão 👥): canal Geral e conversas diretas entre atendentes, com notificação.
- Iniciar conversa com um número novo (confere se o número tem WhatsApp e acerta o 9º dígito).
- Atualização em tempo real e notificação no navegador.
- Funciona no celular (layout responsivo).
- **Claude**:
  - **✨ Sugerir resposta**: lê a conversa e escreve um rascunho no campo de mensagem. O atendente revisa antes de enviar. Dá para orientar, por exemplo: "oferecer visita no sábado".
  - **✨ Resumir**: resumo rápido para quem pega uma conversa já em andamento.
  - A IA usa o texto em **Configurações › IA e geral** (horários, serviços, preços, regras). Quanto mais completo esse texto, melhores as respostas.

> ⚠️ A conexão por QR Code **não é oficial**. O WhatsApp pode banir números que mandam mensagens em massa ou recebem muitas denúncias. Para atendimento normal o risco é baixo, mas não use para disparos em massa.

## Instalação automática na Oracle Cloud (grátis)

1. Na Oracle, crie uma instância **Oracle Linux 9** (ou Ubuntu) do tipo **VM.Standard.A1.Flex** (ARM, Always Free).
2. Em **Opções avançadas › Gerenciamento**, cole o conteúdo de `deploy/oracle-cloud-init.sh`, trocando antes a `SENHA_ADMIN`.
3. Na rede (VCN › Security List), libere a entrada TCP nas portas **80** e **443**.
4. Aguarde uns 10 minutos e acesse `https://IP-COM-TRACOS.sslip.io`. Exemplo: para o IP 150.1.2.3, o endereço é `https://150-1-2-3.sslip.io`.
5. Entre com `admin` e a senha que você definiu. Depois cadastre a chave da Claude em **Configurações › IA e geral**.

## Instalação num servidor (VPS)

Você precisa de um VPS Linux com 1 a 2 GB de RAM (Hostinger, Contabo, DigitalOcean etc., cerca de R$ 25 a 40/mês) e de um domínio ou subdomínio apontando para o IP dele.

```bash
# 1. Instale o Docker (uma vez só)
curl -fsSL https://get.docker.com | sh

# 2. Copie esta pasta para o servidor e entre nela
cd zapdesk

# 3. Configure
cp .env.example .env
nano .env        # preencha DOMINIO e ADMIN_PASSWORD

# 4. Suba
docker compose up -d --build
```

Depois:

1. Acesse `https://SEU_DOMINIO` e entre com `admin` e a senha do `ADMIN_PASSWORD`.
2. Abra **⚙ Configurações › WhatsApp** e leia o QR Code com o celular do número da empresa (WhatsApp › Dispositivos conectados › Conectar dispositivo).
3. Em **Usuários**, cadastre os atendentes.
4. Em **IA e geral**, cole a chave da API da Claude e descreva a empresa.

Comandos úteis:

```bash
docker compose logs -f zapdesk       # ver o que está acontecendo
docker compose restart zapdesk       # reiniciar
git pull && docker compose up -d --build   # atualizar
```

**Backup:** tudo fica na pasta `data/` (banco de dados, sessão do WhatsApp e arquivos). Copie essa pasta regularmente.

## Instalar como aplicativo no celular

- **iPhone:** abra o endereço do painel no **Safari**, toque em **Compartilhar** (quadrado com seta) e depois em **Adicionar à Tela de Início**.
- **Android:** abra no **Chrome**, toque em **⋮** e depois em **Instalar app** (ou "Adicionar à tela inicial").
- **Computador:** no Chrome ou no Edge, clique no ícone de instalar na barra de endereço.

### Notificações com o app fechado

Toque no **sino 🔕** no topo do painel e permita as notificações. Ele vira 🔔.
- **iPhone:** só funciona com o app instalado na Tela de Início (iOS 16.4 ou mais novo). Abra pelo ícone e toque no sino.
- Mensagens de conversas **na fila** avisam todos os atendentes. Conversas **com dono** avisam só o responsável.

## Rodar no seu computador (teste)

Precisa do Node.js 22 ou mais novo.

```bash
npm install
ANTHROPIC_API_KEY=sua-chave npm start
# abra http://localhost:3000  (usuário admin, senha admin123)
```

## Custos da IA

A chave da Claude é criada em console.anthropic.com e você paga pelo uso. Cada clique em "Sugerir" ou "Resumir" é uma consulta. Em **Configurações › IA e geral** você escolhe o modelo:

- **Econômico (Claude Haiku):** menos de US$ 0,001 por clique. É o padrão.
- **Mais inteligente (Claude Opus):** cerca de US$ 0,01 a 0,03 por clique.

## Estrutura

```
src/server.js     rotas da API, login, tempo real (Socket.io)
src/whatsapp.js   conexão com o WhatsApp (biblioteca Baileys)
src/chats.js      regras de conversa (fila, atribuição, gravação)
src/ai.js         integração com a Claude
src/db.js         banco SQLite (arquivo em data/zapdesk.db)
public/           painel web (HTML/CSS/JS puro)
```

## ZAPDESK EVOLUTION — módulo comercial 🦁

- **🦁 Comercial** (barra lateral) e **💰 Cotar** (dentro da conversa): cotação calculada no servidor, pedido de reserva, aprovação humana obrigatória e liberação do pagamento.
- **📇 Clientes (CRM)** (barra lateral; no celular em ☰ Mais): cadastro único PF/PJ sem duplicidade, funil de vendas, lembretes, condutores e LGPD. Na conversa: 🪪 Ficha › "Abrir cadastro no CRM".
- **🔭 Ficha 360º e 🎯 Segmentos do CRM**: na ficha do cliente, conversas, reservas, contratos, faturas/saldo, multas, solicitações, tarefas e avaliações numa linha do tempo (cada bloco conforme a permissão); segmentos salvos com contagem, CSV e uso como público de um Disparo (sem quem respondeu SAIR). Veja [docs/CRM.md](docs/CRM.md).
- **🪪 Documentos (LION DOCS)**: na ficha do cliente no CRM e no botão 🪪 dos arquivos da conversa. Guardados criptografados, conferidos por um funcionário autorizado. Ver `docs/LION-DOCS.md`.
- **🦁 Lion cotando no WhatsApp** (desligado por padrão): Comercial › Tabela de preços › Configurações. Ver `docs/LION-COTACAO.md`.
- **🤖 LION FLOW**: editor visual do robô (Ajustes › Robô). Ver `docs/LION-FLOW.md`.
- **📄 Contratos**: emitidos a partir da reserva aprovada, com aceite por link ou papel assinado (Comercial › Contratos). Numeração base/renovação (3218/1 → 3218/2), lista **⏰ A vencer** com o botão **Renovar** (novo pedido de reserva, com aprovação normal) e **aditivos contratuais** como documento próprio, com aceite por link ou papel. Ver `docs/CONTRATOS.md`.
- **📥 Solicitações do site**: Área do cliente e página de fornecedores no site enviam pedidos com protocolo; a equipe atende na aba 📥. Ver `docs/PORTAL.md`.
- **Tabela de preços** (administrador): categorias, veículos, pacotes de km, proteções Bronze/Prata/Ouro e adicionais.
- **📊 Painel** (Comercial): vendas, contratos, CRM, atendimento do WhatsApp e **Site e operação** (solicitações do site sem resposta e atrasadas, pré-cadastros, pedidos de acesso, fornecedores em análise, manutenção e convites para avaliar no Google).
- **🚗 Frota**: veículos por placa, com quem está cada carro (saída/devolução e reservas), manutenções e custos, próxima revisão por km ou data, vencimento de IPVA, licenciamento e seguro, pendências, agenda e importação da planilha do sistema de locação. Veja [docs/FROTA.md](docs/FROTA.md).
- **🧾 Multas** (Frota): lança a multa pela placa e data, acha quem estava com o carro, controla o prazo para indicar o condutor, abre a solicitação para o cliente indicar pelo site e controla o repasse. Veja [docs/MULTAS.md](docs/MULTAS.md).
- **📸 Vistoria com fotos** (Frota, também no celular): checklist, combustível, km e fotos por posição na saída e na devolução; compara a devolução com a saída (avarias novas, km, combustível, fotos lado a lado) e manda o resumo com fotos no WhatsApp do cliente. Veja [docs/VISTORIA.md](docs/VISTORIA.md).
- **🏛️ Licitações e contratos públicos**: funil de licitações, contratos com órgãos (vigência, aditivos, reajuste anual, garantia), notas fiscais com controle de pagamento atrasado e certidões com validade; pendências no painel do gestor. Veja [docs/LICITACOES.md](docs/LICITACOES.md).
- **💰 Financeiro na Minha conta**: cobranças de clientes e pagamentos a fornecedores por CPF/CNPJ, com boleto/nota, Pix copia e cola e link de pagamento, importação de planilha e aviso no WhatsApp; o cliente/fornecedor vê tudo (e multas e reservas a pagar) na Minha conta do site. Veja [docs/FINANCEIRO.md](docs/FINANCEIRO.md).
- **🔧 Ordens de serviço de manutenção** (Frota › Ordens de serviço): OS por veículo com oficina (fornecedor), orçamento com peças e serviços, aprovação só por pessoa autorizada (registra quem e quando; o Lion nunca aprova), carro indisponível enquanto está na oficina, anexos cifrados, custo indo para a rentabilidade e conta a pagar opcional em aberto no Financeiro. Veja [docs/MANUTENCAO.md](docs/MANUTENCAO.md).
- **📦 Compras e estoque** (botão 📦 Compras): itens (peças, pneus, óleo, acessórios, limpeza, escritório) com saldo por local, custo médio ponderado e estoque mínimo com alerta; entradas, saídas (inclusive peça usada numa OS de manutenção, com custo no carro), devoluções, ajuste de inventário e transferências, sem saldo negativo sem autorização; compras com requisição, cotações de fornecedores, aprovação só por pessoa autorizada (o Lion nunca aprova), pedido de compra (PC-00001), recebimento total ou parcial e conta a pagar opcional em aberto. Anexos cifrados. Veja [docs/COMPRAS-ESTOQUE.md](docs/COMPRAS-ESTOQUE.md).
- **👥 RH e departamento pessoal** (botão 👥 RH):
  - Colaboradores com cargo, setor, empresa empregadora, unidade, vínculo, admissão e desligamento (o cadastro fica guardado), WhatsApp e ligação ao usuário do sistema.
  - CPF, salário e dados bancários (cifrados) só aparecem para quem gerencia o RH.
  - Documentos (CNH, ASO, contrato) cifrados, com validade e alerta.
  - Férias com períodos aquisitivos, saldo e aprovação só humana; afastamentos, atestados e faltas.
  - Importação do ponto (CSV/XLSX) sem duplicar, com resumo de horas. Não é REP certificado.
  - Aviso de tarefa por WhatsApp para o colaborador, desligado por padrão.
  - Folha de pagamento fica para depois.
  - Veja [docs/RH.md](docs/RH.md).
- **⚖️ Jurídico** (botão ⚖️ Jurídico): processos e casos com número CNJ conferido (dígito verificador), partes ligadas ao cliente do CRM ou ao colaborador do RH, empresa do grupo, advogado interno ou externo (OAB), valor da causa, risco informativo e ligação com contrato, sinistro e multa; andamentos, audiências e prazos com alerta (vencidos e em 7 dias) e tarefa opcional para o responsável; custos, honorários, acordos e condenações com lançamento opcional e em aberto no Financeiro; documentos cifrados; modelos com campos `{{...}}` para gerar documentos para imprimir (nada é enviado). Sem integração com tribunais. Só pessoas com permissão; o Lion não vê processos. Veja [docs/JURIDICO.md](docs/JURIDICO.md).
- **📒 Contabilidade** (botão 📒 Contabilidade): contabilidade **gerencial** com plano de contas hierárquico (um plano sugerido para locadora entra só por clique, para revisar com o contador; importar/exportar CSV), lançamentos em partidas dobradas (débitos = créditos sempre conferidos; rascunho → lançado; correção só por estorno, nada é apagado), geração assistida de **rascunhos** a partir de faturas, Financeiro e caixa com de-para configurável (idempotente; uma pessoa revisa e lança, um a um ou em lote), fechamento do mês por CNPJ (reabrir só o administrador, com motivo), balancete, DRE e razão (imprimir, CSV e Excel) e exportação genérica ao contador. Não substitui o contador e não transmite nada (sem SPED/ECD/ECF). Só pessoas com permissão; o Lion não vê nem lança. Veja [docs/CONTABILIDADE.md](docs/CONTABILIDADE.md).
- **🧾 Fiscal** (botão 🧾 Fiscal): **estimativa gerencial** de tributos para conferência com o contador — apuração mensal/trimestral por CNPJ conforme o regime do período (Simples com RBT12 e alíquota efetiva; Presumido com PIS/COFINS/ISS e IRPJ/CSLL trimestrais; Real só como referência a partir da Contabilidade), tabelas tributárias versionadas (referência só por clique, com a fonte legal e marcada "conferir com o contador"), tipos de receita, fotografia rascunho → conferido por pessoa (nunca "pago"), guias pagas com comprovante cifrado e diferença, simulação IBS/CBS e calendário de obrigações. **Não emite NFS-e (bloqueado — P-11), não gera DAS/DARF e não transmite nada.** Só pessoas com permissão; o Lion não vê nem confere. Veja [docs/FISCAL.md](docs/FISCAL.md).
- **📊 Orçamento e BI** (botão 📊 Orçamento e BI): **centros de custo** hierárquicos (com unidade opcional; ligados ao campo de centro de custo do caixa pelo código ou nome), **orçamento anual** por versões (mês × categoria × centro de custo; em branco, do realizado do ano anterior ± % ou copiando outra versão; importar/exportar Excel; rascunho → **aprovado só por pessoa** com permissão, que confere o total; aprovado fica travado e a revisão cria nova versão), **orçado × realizado** em regime de caixa ou competência (variação R$ e % no mês e no acumulado, estouros destacados, gráfico, lista das movimentações) e um **hub de relatórios** exportáveis (CSV/XLSX) de todos os módulos, mostrando só os dos módulos que a pessoa pode ver. Cartão no Painel com a variação do mês. O Lion não vê nem aprova. Veja [docs/ORCAMENTO-BI.md](docs/ORCAMENTO-BI.md).
- **💡 Precificação inteligente** (aba do 🦁 Comercial): custo mensal por carro de cada categoria (Frota/rentabilidade + depreciação informada), **ponto de equilíbrio**, ocupação (30/90 dias, mês a mês, mesmo mês do ano passado e futura pelos pedidos confirmados), regras por categoria (margem alvo, **piso** que nunca é violado, teto, faixas de ocupação, temporadas/feriados, antecedência, descontos semanal/mensal), sugestão explicada com impacto estimado e simulador. **O sistema só sugere**: a diária publicada muda só quando uma pessoa com "Aprova preços" aceita, pela mesma Tabela de preços, com histórico (antes → depois, quem, quando, motivo). Cotações já feitas mantêm o preço; o Lion não vê nem aprova. Veja [docs/PRECIFICACAO.md](docs/PRECIFICACAO.md).
- **🛡️ Compliance e riscos** (botão 🛡️ Compliance): **matriz de riscos** (probabilidade × impacto, nível, mapa de calor 5×5, revisão periódica com alerta, tarefa de mitigação, histórico; sugestões genéricas só como rascunho), **políticas de retenção** por categoria de dado (começam vazias; o sistema **só relata** o que passou do prazo e nunca apaga ou anonimiza sozinho), **registro de incidentes** de segurança/LGPD (comunicação à ANPD só anotada) e **verificação em duas etapas** da equipe: opcional, cada pessoa liga em 🔐 Segurança no próprio perfil, com aplicativo autenticador e 10 códigos de recuperação; o administrador zera a de quem perdeu o celular. Quem não liga entra como sempre. Veja [docs/COMPLIANCE.md](docs/COMPLIANCE.md).
- **🔌 Central de integrações** (botão 🔌 Integrações, só administrador ou quem tiver "Integrações: gerenciar"): status de todas as integrações (WhatsApp, canal oficial, API do Claude, Dropbox, e-mail, avaliação no Google, chat do site, portal, MCP, notificações e importações), lido só do que o sistema já sabe; **cofre** de credenciais cifrado por empresa (o valor nunca volta para a tela: só data, autor e até 4 últimos caracteres; rotacionar e revogar com auditoria); **logs** de sucesso/erro com filtro; as integrações futuras (gateway, rastreamento, Clicksign, WhatsApp oficial, e-mail, NFS-e, SENATRAN/DETRAN, plataformas de reserva) aparecem como "bloqueada — aguardando P-xx". Veja [docs/INTEGRACOES.md](docs/INTEGRACOES.md).
- **🏅 Qualidade e treinamento** (botão 🏅 Qualidade, todo usuário logado vê as próprias trilhas): **materiais** (texto, link, PDF ou vídeo curto, cifrados) por setor/cargo com versão, data de revisão e questionário opcional com nota mínima; **trilhas** obrigatórias ou opcionais com prazo contado da admissão do RH; **registro de capacitação** ("li e entendi", cada pessoa conclui só por si); **treinamentos externos/presenciais** com certificado e aviso de vencimento; **POPs** versionados com aceite obrigatório de cada versão nova; **não conformidades** com tarefa e verificação de eficácia; indicadores e cartão no Painel. Nada vem pré-cadastrado. Veja [docs/QUALIDADE.md](docs/QUALIDADE.md).
- **🤝 Licenciados e franquias** (botão 🤝 Licenciados, só na matriz SAL, com "Licenciamento: ver/gerenciar"): cada licenciado ganha uma **empresa própria e isolada** (sem usuários por enquanto); cadastro com CNPJ, responsável cifrado, situação com histórico, contrato e documentos cifrados; **planos** com módulos e limites, valores **"definir (P-22)"** (nada inventado); **territórios** com aviso de conflito entre licenças ativas; **indicadores** de uso × limites; relatório do que seria devido, **sem gerar cobrança**. Veja [docs/LICENCIAMENTO.md](docs/LICENCIAMENTO.md).
- **🗄️ Patrimônio** (botão 🗄️ Patrimônio, com "Patrimônio: ver/gerenciar"): bens não veiculares com **código patrimonial** sequencial, CNPJ dono, unidade, responsável, localização, nota/fornecedor e anexos cifrados; **depreciação linear mensal** (vida útil e residual por bem, padrão por categoria, taxas da Receita só como referência a conferir com o contador) com tabela mês a mês e botão **"Gerar lançamentos do mês"** (rascunhos na Contabilidade, idempotente); **baixa/venda** com ganho/perda de capital, sem apagar; **transferência** com termo de responsabilidade imprimível; **inventário** por unidade e **etiquetas com QR**; relatórios CSV e cartão no Painel. Veja [docs/PATRIMONIO.md](docs/PATRIMONIO.md).
- **📣 Marketing** (botão 📣 Marketing, com "Marketing: ver/gerenciar"): **campanhas** com canal, período, orçamento investido informado, código e **link com UTM** pronto para copiar (com `?cupom=`, que o formulário de reserva do site já preenche); **cupons de desconto** (% ou valor, validade, limite de usos, categorias de carro) com uso registrado no pedido e desconto **só sugerido** (a equipe aplica onde couber; o sistema não muda preço); **origem dos leads** capturada automaticamente do endereço da página do chat e dos formulários do site (utm_*, cupom, gclid/fbclid) e do código da campanha na 1ª mensagem do WhatsApp, ou marcada pela equipe; **relatório** de leads, pedidos, contratos e receita por origem e campanha, com custo por lead = investido ÷ leads. Veja [docs/MARKETING.md](docs/MARKETING.md).
- **✍️ Alçadas de aprovação** (botão ✍️ Alçadas; configurar com "Governança: alçadas"): níveis (gestor, controladoria, diretoria… mapeados a pessoas ou a uma permissão) e **regras por tipo e faixa de valor** para OS de manutenção, compras, orçamento anual e aceite de preço, com **1 ou 2 aprovações** e **autoaprovação proibida por padrão**; o módulo só conclui a aprovação quando as etapas forem cumpridas; fila "Aguardando minha aprovação" e histórico de decisões. **Sem regra cadastrada nada muda**; o Lion nunca aprova. Manual: [docs/ALCADAS.md](docs/ALCADAS.md).
- **🏛️ Painel da diretoria** (botão 🏛️ Diretoria no computador, ☰ Mais › 🏛️ Painel da diretoria no celular, ou o endereço `/#diretoria`; permissão "Diretoria: ver o painel", só administrador por padrão): números consolidados do grupo ou por CNPJ/unidade, com filtro de mês, ano ou datas e comparação com o período anterior e o mesmo período do ano anterior: receita faturada e recebida, despesas, resultado (DRE), caixa e projeção 30/60/90 dias, inadimplência e aging, ocupação, rentabilidade e diária média da frota, ticket médio, orçado × realizado e pendências críticas (aprovações, integrações com erro, riscos altos, prazos jurídicos, treinamentos/NC atrasados, obrigações fiscais). Tudo vem das funções dos próprios módulos; cada bloco exige também a permissão do módulo de origem e mostra "sem dados" quando o módulo ainda está vazio. Tela de cartões grandes, boa no celular, com atalho para instalar como app e exportação CSV/XLSX. O Lion não vê. Manual: [docs/DIRETORIA.md](docs/DIRETORIA.md).
- **🛡️ Sinistros e seguros** (Frota › Sinistros e seguros): apólices por veículo ou de frota (seguradora, corretor, vigência, coberturas, franquia, prêmio) com alerta de vencimento; sinistros (SIN-00001) com B.O., terceiros, cliente/contrato, andamento até a indenização, carro "Sinistrado" na Frota, OS do conserto e anexos cifrados. Decisões com dinheiro (indenização, cobrar o cliente) só por pessoa autorizada; nada é pago ou cobrado sozinho. Sem integração com seguradoras. Veja [docs/SINISTROS.md](docs/SINISTROS.md).
- **⛽ Combustível, pedágio e 🚚 entregas** (Frota): abastecimentos por placa com consumo (km/l entre tanques cheios) e alertas (consumo fora da média, km regressivo, acima do tanque); pedágios ligados a quem estava com o carro, com "repassar ao cliente" (a conta a receber é lançada por pessoa, em aberto, nunca cobrada sozinha); importação CSV/XLSX do arquivo da operadora sem duplicar e com relatório de erros; agenda de entregas e retiradas com motorista e situação. Sem integração com operadoras de cartão/tag. Veja [docs/COMBUSTIVEL-LOGISTICA.md](docs/COMBUSTIVEL-LOGISTICA.md).
- **🚚 Portais de frota, motorista e proprietário** (Minha conta do site, mesmo login por CPF/CNPJ): o **cliente de frota** vê os carros que estão com ele, contratos e renovações, faturas e recibos visíveis, multas, pedágios repassados, agenda, relatório de uso em CSV e cadastra os próprios motoristas (CNH cifrada), liberando ou revogando o acesso de cada um; o **motorista** vê o carro atribuído e comunica ocorrências, que viram solicitação para a equipe (nada é decidido sozinho); o **proprietário/investidor** vê a rentabilidade só dos carros dele (repasse a definir, P-19). A equipe liga os perfis no CRM e o proprietário no veículo. Veja [docs/PORTAIS.md](docs/PORTAIS.md).
- **📈 Rentabilidade por carro** (Frota): receita, custos (manutenção, fornecedores, multas, custo fixo, combustível e pedágios), ocupação e resultado por placa, com alertas de prejuízo e ocupação baixa. Veja [docs/RENTABILIDADE.md](docs/RENTABILIDADE.md).
- **🗄️ Backup dos arquivos**: fotos, documentos, boletos e mídias vão cifrados e incrementais para o Dropbox junto com o banco; chaves de recuperação e script de restauração. Veja [docs/BACKUP.md](docs/BACKUP.md).
- **🔔 Avisos automáticos** (Ajustes): WhatsApp automático de devolução chegando ou atrasada, revisão do carro locado, CNH vencendo, aniversário e solicitação do site esperando o cliente; uma vez por caso, só no horário e respeitando quem pediu SAIR. Veja [docs/AVISOS.md](docs/AVISOS.md).
- **Ajustes → Usuários → "Aprova reservas"**: define quem pode aprovar pedidos.

Documentação em [`docs/`](docs/): [diagnóstico](docs/DIAGNOSTICO.md), [missões](docs/MISSOES.md), [arquitetura](docs/ARQUITETURA.md), [regras de preço](docs/REGRAS-DE-PRECIFICACAO.md), [aprovação e pagamentos](docs/APROVACAO-E-PAGAMENTOS.md), [API](docs/API.md), [segurança e testes](docs/SEGURANCA-E-TESTES.md), [contratos](docs/CONTRATOS.md), [portal do cliente e do fornecedor](docs/PORTAL.md).

Testes: `npm test`.
