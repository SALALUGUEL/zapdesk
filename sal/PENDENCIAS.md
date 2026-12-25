# Pendências e aprovações

Este arquivo responde a uma pergunta: **o que falta, e de quem depende?** Cada pendência (P-xx) aparece **uma vez só** em uma das quatro listas de situação: aberta com o dono, aberta com terceiros, aberta com o desenvolvimento ou resolvida. O texto original de cada frente está preservado no fim, em "Histórico por frente".

## Quadro-resumo

Situação em **23/12/2026** (frente 205), conferida no código, nos testes e no histórico.

| Situação | Quantidade |
|---|---|
| Abertas — dependem do dono | 142 |
| Abertas — dependem de terceiros | 33 |
| Abertas — desenvolvimento | 10 |
| Resolvidas | 185 |
| **Total de pendências** | **370** |

Dentro de "dependem do dono":

| Grupo | Quantidade |
|---|---|
| Ações do dono (com passo a passo) | 22 |
| Decisões do dono | 87 |
| Contratações e credenciais | 6 |
| Adiadas pelo dono | 3 |
| Tarefas da equipe | 15 |
| Testes com aparelho ou conta real | 9 |

Como ler: **"não confirmado"** quer dizer que não deu para provar no código nem nos testes (por exemplo, o que só existe no servidor, no Dropbox ou numa conta de terceiro); nesses casos a pendência continua aberta. Regra de sempre: nenhuma senha ou chave vai no WhatsApp, no e-mail ou na conversa — é digitada pelo dono na tela do painel.

A coerência deste arquivo é conferida por `test/202-pendencias.test.js`: cada código em exatamente uma lista, e as contagens do quadro batendo com as listas.

## Abertas — dependem do dono

Em ordem de impacto. Enquanto uma decisão não vem, o sistema segue no padrão descrito na última coluna.

### 1. Ações do dono

| Código | O que é | Enquanto não fizer |
|---|---|---|
| **P-14** | Baixar as chaves de recuperação da cópia de segurança e guardar fora do Dropbox. | Se o servidor se perder, a cópia do banco e os arquivos do Dropbox não abrem. Não confirmado se já foi feito (só dá para ver no painel). |
| **P-50** | Guardar, junto com as chaves acima, a chave dos documentos do servidor. | Ao restaurar o banco sem ela, as senhas e chaves guardadas no painel (e-mail, WhatsApp oficial) precisam ser digitadas de novo. O arquivo baixado na P-14 já traz essa chave. |
| **P-75** | Ligar a proteção (cifra) da cópia diária do banco no Dropbox — só depois da P-14. | A cópia diária, com nome, CPF, telefone e conversas de clientes, sobe legível para o Dropbox. A proteção está pronta e desligada. |
| **P-178b** | Aplicar os perfis "Gerente comercial", "Gerente financeiro" e "Diretoria" às pessoas certas. | Sem perfil aplicado, só o administrador concede desconto acima de 10% — inclusive quem antes aprovava pelo Fleet. As demais funções novas também ficam só com o administrador. |
| **P-05** | Asaas: a conta da empresa 1 já está ativa na plataforma desde 22/12/2026 (chave e aviso de pagamento cadastrados pelo dono). **Falta:** fazer um Pix de teste de valor baixo e conferir a baixa automática; e repetir o cadastro para os demais CNPJs, se forem cobrar pelo Asaas. | Até o teste, a baixa automática não está comprovada com dinheiro de verdade; os demais CNPJs seguem com baixa manual. |
| **P-76** | Republicar o site (uma vez só resolve também a P-187c e a P-193d). | O site continua na versão anterior: sem a marca padronizada e os banners novos. Não confirmado se já foi feito (só dá para ver no ar). |
| **P-187c** | Republicar o site — mesma ação da P-76. | A aba "Requisições" não aparece na área do fornecedor no site. |
| **P-193d** | Republicar o site — mesma ação da P-76. | A explicação do acréscimo de tarifa em "Minhas reservas" e a aba "Requisições" do fornecedor não aparecem no site. |
| **P-23** | Abrir a conversa de WhatsApp com o suporte do LOCAVIA e com a contabilidade (Agilize) e enviar o pedido de exportação à InfoSistemas. | A migração do LOCAVIA (P-04) e os ajustes com a contabilidade não andam. |
| **P-16** | Cadastrar os demais CNPJs do grupo, o regime tributário de cada um, os sócios, os documentos e as unidades com os funcionários. | Só existe a empresa padrão (SAL). Faturamento por CNPJ e fiscal ficam sem dados reais. |
| **P-196b** | Decidir se liga a restrição por carteira (cada vendedor só vê os próprios clientes) e marcar quem fica restrito; dizer se notas, documentos e oportunidades do cliente de outra carteira continuam abertos ao atendimento. | A regra está pronta e desligada: todos veem todos os clientes, como sempre. |
| **P-73** | Conferir no servidor, sem alterar nada, que a senha inicial do administrador foi trocada e que o servidor da frente (proxy) está configurado como o relatório de segurança pede. | Risco de segurança apontado e não conferido (itens R7 e R8 do relatório de segurança). |
| **P-173a** | Mandar um e-mail de teste real e conferir o logo no Gmail e no Outlook do celular. | O e-mail com a marca foi testado só em simulação. |
| **P-172d** | Conferir, em Ajustes, os padrões aplicados pelas decisões de 21/12. | Os padrões já valem; falta só o administrador olhar se estão como quer. |
| **P-178a** | Conferir os padrões aplicados pelas decisões de 22/12 (franquia proporcional, faixas de desconto, e-mail de compras). | Os padrões já valem; falta só o administrador olhar se estão como quer. |
| **P-29** | Nomear o encarregado de dados (DPO) e dizer qual é o canal do titular no site. | O prazo interno de 15 dias para responder pedidos de LGPD já está proposto; sem o encarregado nomeado, a conformidade com a LGPD fica incompleta. |
| **P-39** | Nomear as pessoas do comitê de ética, decidir se o canal de ética é público e cadastrar as obrigações societárias com data e fonte. | Só o administrador usa a Governança; a lista de obrigações fica vazia. |
| **P-43** | Preencher as premissas dos cenários de caixa, os centros de custo, os cartões corporativos e dizer quem aprova as despesas da equipe. | Os cenários de caixa ficam vazios e as despesas da equipe ficam sem aprovador. |
| **P-28** | Informar as faixas salariais dos cargos (a Agilize confirma o formato do arquivo mensal do RH). | Não há alerta de salário fora da faixa; a exportação do RH segue em formato genérico. |
| **P-32** | Cadastrar os planos de revisão preventiva (intervalos de cada modelo, do manual do fabricante) e a política de renovação da frota. | A agenda de revisões preventivas fica vazia. |
| **P-51** | Cadastrar a regra de repasse de cada carro de parceiro e marcar quais documentos o proprietário vê; definir uma cópia do banco para a importação de teste do LOCAVIA. | O portal do proprietário mostra "a definir". |
| **P-01** | Entregar o documento detalhado do escopo SAL (colocar em `sal/escopo/` ou colar na conversa). | O catálogo de módulos segue a lista da Missão Mestra; o percentual de conclusão não reflete o escopo original. |

#### Passo a passo

**Chaves de recuperação e chave dos documentos (P-14 e P-50)** — fonte: `docs/BACKUP-RECUPERACAO.md`
1. No painel, clique em **⚙️** e na aba **Backup** (o Dropbox precisa estar conectado).
2. Desça até **🔑 Chaves de recuperação**.
3. Clique em **🔑 Baixar chaves de recuperação**. Baixa o arquivo `zapdesk-sal-chaves-de-recuperacao.txt`.
4. Abra o arquivo e confira que ele mostra a linha `DOCS_ENCRYPTION_KEY=` (é a chave dos documentos da P-50).
5. Guarde **fora do Dropbox** (gerenciador de senhas ou pen drive no cofre). Nunca mande por WhatsApp ou e-mail.

**Proteção da cópia do banco (P-75)** — só depois do passo acima; fonte: `docs/BACKUP-RECUPERACAO.md`, seção 1.6
1. **⚙️** › aba **Backup**.
2. Em **🔒 Cifra da cópia do banco**, marque **"Já baixei e guardei as chaves de recuperação fora do Dropbox — cifrar a cópia do banco"**.
3. Clique em **🔒 Ligar a cifra do banco**. Deve aparecer **"🔒 Ligada por (seu nome) em (data)"**.
4. Para conferir na hora: clique em **Fazer backup agora** e veja no Dropbox o arquivo `zapdesk-dia-DD.db.zde` do dia.
5. Depois de ver os arquivos `.db.zde` chegando, decida se apaga à mão, no Dropbox, as cópias antigas `zapdesk-dia-DD.db` (sem proteção). O sistema não apaga nada lá.

**Perfis das pessoas (P-178b)** — fonte: `docs/MANUAL-ADMINISTRATIVO.md`, seção 1.3
1. Abra **🛡️ Compliance** › **👥 Perfis e acessos**.
2. Em **👥 Perfis de permissão**, confira a lista de permissões do perfil ("Gerente comercial", "Gerente financeiro" ou "Diretoria").
3. Na linha **Aplicar … a …**, escolha o perfil na primeira caixa e a pessoa na segunda, e clique em **Aplicar**. As permissões avulsas da pessoa passam a ser exatamente as do perfil (fica na auditoria, com o antes e o depois).
4. Confira em **Quem tem acesso a quê**.

**Asaas (P-05)** — fonte: `docs/MANUAL-ADMINISTRATIVO.md`, seção 4.2, e `docs/PAGAMENTOS.md`
1. Crie a conta de testes em **sandbox.asaas.com**.
2. No Asaas: menu do usuário › **Integrações** › **Chaves de API** › **Gerar chave de API** (nome: "Plataforma SAL") e copie a chave (aparece uma vez só).
3. Na SAL: **🔌 Integrações** › linha **Gateway de pagamento — Asaas** › **Ambiente: Sandbox** › cole a chave em **Chave de API do Asaas** › **💾 Guardar** › **Testar a chave** (deve aparecer "Chave conferida").
4. Na mesma linha: **🔑 Gerar token do webhook** e copie o token e o **Endereço do webhook**.
5. No Asaas: **Integrações › Webhooks › Adicionar webhook** — cole o endereço e o token, versão v3, fila de sincronização ativada, envio sequencial, eventos de **Cobranças** (no mínimo recebida, confirmada, removida, estornada, vencida).
6. Teste: gere uma cobrança Pix numa fatura de teste e use "Confirmar pagamento" no sandbox; a fatura deve ficar paga sozinha.
7. Produção: conta real com o CNPJ que recebe, chave real na mesma tela (troca a de testes), **Ambiente: Produção**, token novo e webhook na conta real.
8. Peça ao Asaas o enquadramento **MCC 7512** (locação de veículos) e o **prazo estendido de pré-autorização** para a caução no cartão.

**Republicar o site (P-76, P-187c e P-193d)** — fonte: `site-aluguenasal/LEIA-ME.md`; é o mesmo comando já usado na P-13 e na P-70
1. Entre no **hPanel** da Hostinger e abra o **terminal do navegador** do servidor.
2. Cole e rode: `curl -fsSL https://raw.githubusercontent.com/SALALUGUEL/zapdesk/claude/compassionate-meitner-msxhq6/site-aluguenasal/deploy/no-servidor.sh | bash -s arquivos`
3. Esse modo só troca os arquivos do site; não mexe no painel nem no servidor da frente.
4. Abra o site no celular e confira: a página inicial com os banners novos, "Minhas reservas" e a área do fornecedor com a aba **Requisições**.

**Conversas com o LOCAVIA e a contabilidade (P-23)**
1. Tenha em mãos os números de WhatsApp do suporte do LOCAVIA e da contabilidade (Agilize).
2. Envie a **primeira mensagem** pelo painel (isso abre a conversa). Para a InfoSistemas, o texto pronto está em `sal/PEDIDO-INFOSISTEMAS.md`.
3. Gere a chave de ação em **⚙️ › Canal oficial › Chaves do Claude (MCP)**. Cada mensagem proposta só sai depois que um administrador aprova no painel.

**Empresas do grupo (P-16)** — fonte: `docs/MANUAL-ADMINISTRATIVO.md`, seção 2.1
1. **⚙️ › 🏢 Empresas e unidades**.
2. **➕ Nova empresa (CNPJ)**: razão social, CNPJ, nome fantasia, inscrições, atividade e endereço.
3. **Regime tributário por período**: uma linha por regime, "a partir de" uma data.
4. **Quadro societário** (a soma vai até 100%).
5. **Documentos societários**, com validade.
6. Na mesma tela, as **unidades** de cada CNPJ e os **funcionários** de cada unidade.

**Restrição por carteira (P-196b)** — fonte: `docs/CARTEIRA-RESTRICAO.md`
1. Abra **📇 Clientes › 🗂️ Tabelas e regras** (bloco "Carteira de vendedores") ou **📇 Clientes › 💼 Carteira de vendedores**.
2. Clique em **🔒 Restrição por carteira**. A janela mostra se a regra está ligada.
3. Clique em **Ligar a regra** e, em **Alcance da regra**, escolha "não vê nem altera" (padrão) ou "vê, mas não altera".
4. Na lista de pessoas, marque a caixa **só a própria carteira** de quem fica restrito. Administrador e gerência não são restritos.

**Conferência no servidor (P-73)** — só leitura; se algo estiver diferente, a correção é mudança no servidor e só é feita com a autorização do dono
1. Confirmar que a porta interna do painel não está aberta para fora.
2. Confirmar que o servidor da frente (Caddy) não repassa o endereço informado pelo visitante.
3. Confirmar que a senha inicial do administrador está definida e já foi trocada no primeiro acesso.
4. Confirmar que as chaves do servidor existem e estão guardadas também fora dele (é a P-14).

### 2. Decisões do dono

Nenhuma destas trava o uso: o sistema segue no padrão da última coluna até a decisão.

| Código | O que decidir | Padrão aplicado hoje |
|---|---|---|
| **P-192a** | No fechamento da locação, a hora de devolução sugerida deve ser a hora registrada na devolução do carro, em vez do horário previsto? | Sugere o horário previsto de término; a pessoa pode informar a devolução real à mão. Mudar altera a conta das diárias extras. |
| **P-192b** | No Fleet, quem gera o rascunho de fatura pode também aprovar e emitir? | Pode. Separar seria regra nova. |
| **P-195a** | O painel do gestor e o cartão de orçamento devem esconder, para quem é restrito a uma unidade, os totais da empresa toda (jurídico, contabilidade, fiscal, orçamento, preços)? | Esses cartões somam a empresa toda para todos. Os relatórios já respeitam a unidade. |
| **P-197a** | As telas de gestão (faturamento por cliente, painel executivo, filas da governança, LGPD e inadimplência) devem respeitar a restrição por carteira? | Não filtram: quem tem a permissão dessas telas vê todos os clientes. |
| **P-196d** | Cada CNPJ precisa de um e-mail de envio próprio? | Há um e-mail de envio do sistema e a caixa de cada pessoa; os avisos saem em nome da SAL. |
| **P-171d** | Na migração, os contratos de locação diária abertos no dia do corte entram como "uso aberto" na Frota e são encerrados e faturados à mão. Isso basta? | É assim que o ensaio da migração está montado. |
| **P-174c** | No quadro de reservas, "Aguardando confirmação" fica separada de "Confirmadas"? | Ficam separadas. |
| **P-178c** | A franquia de km proporcional vale também na devolução antes do fim do período? | Vale (franquia proporcional aos dias cobrados). |
| **P-178e** | A empresa Pantanal também deve usar a franquia proporcional e as faixas de desconto? | Recebeu as duas, como a SAL. O e-mail de compras é só da SAL. |
| **P-181g** | Quem pode editar a frota pode passar um carro "inativo" para "disponível" pela entrada inicial? | Pode. |
| **P-181h** | O limite geral de desconto da locação diária vale para quem não tem limite próprio no perfil? | Vale. |
| **P-182b** | Acordo de diária fixa por categoria (ou para todas) deve ser comparado com a MAIOR diária de tabela para medir o desconto? | Compara com a maior — é a escolha mais cautelosa. |
| **P-182c** | Crédito avulso no fechamento, sem nenhuma cobrança sugerida para comparar, conta como 100% de desconto? | Conta: só passa com aprovação acima da alçada. |
| **P-182d** | Fatura antecipada do contrato master cancelada depois de o adiantamento já ter sido abatido em outra fatura: o que fazer? | Só desfaz o adiantamento se ele ainda não foi abatido; se já foi, fica um aviso no histórico. |
| **P-183d** | O acréscimo de calendário (fim de semana, feriado) entra na base do desconto progressivo? | Entra, igual à diária e à temporada. |
| **P-183e** | Locação cobrada por tarifa semanal ou mensal recebe acréscimo de calendário? | Não recebe. |
| **P-183f** | As Temporadas da Precificação e o acréscimo de calendário podem valer juntos? | Se as duas estiverem ligadas, os dois ajustes se somam na cotação (a tela avisa). |
| **P-183g** | Diárias extras por atraso recebem acréscimo de calendário? E as diárias a mais de uma prorrogação? | Atraso não recebe; prorrogação usa a regra do dia da venda. |
| **P-183i** | Quando o cliente troca de carro no meio da locação, a receita da reserva paga online fica toda no primeiro carro? | Fica no carro da primeira saída. |
| **P-183k** | Incluir feriados estaduais, municipais e Corpus Christi no calendário de tarifas? | Não estão no padrão; o administrador cadastra na tela se quiser. |
| **P-184c** | Avaria de locação diária pode virar rascunho de cobrança pela vistoria, ou só pelo fechamento da locação? | Só pelo fechamento da locação. |
| **P-186a** | A ordem de serviço e a ordem de compra devem nascer sozinhas na aprovação? | Só nascem por ação de uma pessoa. |
| **P-186b** | A saída (autorização) do carro deve ser automática ao gravar o contrato? | É um ato separado. |
| **P-186c** | Quer hora extra e faixa de dias na tarifa, adicional em percentual e reajuste de tarifa em lote, como no LOCAVIA? | Não foram construídos porque mudam regra comercial já aprovada. |
| **P-186d** | Pedir a senha de novo ao conceder desconto no faturamento? | Não pede a senha de novo. |
| **P-186e** | Qual a regra de comissão de vendas e por mídia (seminovos)? | Não há comissão calculada. |
| **P-187d** | Aplicar a tarifa de balcão por canal automaticamente ao Lion e ao site? | Só uma pessoa escolhe a tarifa na cotação. |
| **P-187f** | Avisar a oficina (ou desligar): "exigir etapas do orçamento" e "implemento acompanha o trator" entram ligadas. | Ligadas, como no LOCAVIA: gerar a compra pela ordem de serviço exige as datas do orçamento solicitado e recebido. O administrador desliga em Cadastros LOCAVIA › Ordens de serviço. |
| **P-189a** | O atualizador do servidor deve tentar de novo sozinho quando a montagem de uma versão falha? (mexe na configuração do servidor: precisa da sua autorização) | Não tenta de novo; uma falha custa uma publicação até a próxima versão. |
| **P-193c** | Orçado × realizado e as pendências da Diretoria devem ter unidade? | Não têm unidade: com a regional escolhida continuam mostrando a empresa toda (a tela avisa). |
| **P-195b** | No Fleet, com carro substituído, a trava contra avaria em dobro deve ser por carro? | É por contratinho: um rascunho de avaria de qualquer carro do contratinho impede outra avaria no encerramento. |
| **P-197d** | Quem é restrito à própria carteira deve ficar sem a ferramenta de migração? | Fica sem (escolha cautelosa). |
| **P-197e** | No balcão, registros já existentes continuam visíveis com o nome do cliente de outra carteira? | Continuam visíveis; pedido novo para cliente de outra carteira é recusado, dizendo de quem é a carteira. |
| **P-199a** | Indicação registrada pelo código do indicador deve ser recusada quando o indicador é de outra carteira? | É aceita; a resposta sai sem o nome do indicador. |
| **P-199b** | Na lista de indicações, o restrito vê a linha em que só um dos lados é da carteira dele? | Vê, com o outro lado como "Cliente de outra carteira". |
| **P-200a** | No sinistro, o CPF de quem está com o carro vem preenchido; se for de cliente de outra carteira, aceitar esse vínculo? | O sistema recusa e a pessoa restrita precisa apagar o CPF. |
| **P-201a** | "Ver detalhe técnico" da Auditoria deve aparecer só para o administrador? | Aparece para todos que têm "Segurança: ver". |
| **P-168a** | Conferir as escolhas técnicas do faturamento completo: base da taxa administrativa de 20%, repasse de multa ao órgão e prazo de bloqueio. | Valem as escolhas feitas na frente 168. |
| **P-186j** | Mostrar print ou explicar o que fazem, no LOCAVIA: relatórios de ativos e do sistema, aba Faturas do contrato, base do plano pela data da compra e "confirmar leitura". | Não foram construídos: não deu para saber o que a tela faz. |
| **P-169a** | Mostrar print da aba "Configurações Fiscais" do cadastro no LOCAVIA. | A carteira de vendedores e os anexos do condutor já existem (frente 174); essa aba não foi construída por não estar nos prints. |
| **P-08** | Autorizar (ou não) um servidor separado só para testes (homologação). Pode ter custo. | Cada versão é testada por testes automáticos e navegador antes de publicar; não há ambiente separado. |
| **P-203a** | A equipe deve poder recuperar a própria senha sozinha ("esqueci minha senha")? Por qual canal: WhatsApp ou e-mail? | Não existe: quem esquece pede ao administrador, que troca a senha na Equipe. |
| **P-203d** | Mostrar o "adiantamento de clientes" em alguma tela do painel de indicadores? | O cálculo por unidade está pronto; aparece só na Diretoria. |
| **P-204c** | No pedido de cotação enviado ao fornecedor por e-mail, mostrar ou esconder o "Total estimado" (o preço que a empresa estimou)? | O PDF do fornecedor já sai sem as cotações dos concorrentes e sem as assinaturas internas, mas ainda mostra o total estimado. |
| **P-207a** | Reserva feita com antecedência e sem pagamento online: a aprovação vale 48 horas. Qual deve ser a validade de quem reserva para daqui a 2 ou 3 semanas? | No ensaio, um pedido feito em 02/12 para retirar em 20/12 estava vencido na retirada e a equipe teve de refazer pedido, aprovação e contrato. |
| **P-207b** | Atraso na devolução além da tolerância: cobrar por hora (hora extra) ou a diária inteira? No Fleet o atraso já é cobrado por hora extra (decisão de 22/12); na locação diária não existe preço por hora. | Cobra uma diária inteira mais pacote de km e proteção (no ensaio, 5 h de atraso custaram R$ 451,80 num contrato de R$ 1.147,50). |
| **P-207c** | A taxa administrativa de 20% no fechamento deve incidir sobre todas as cobranças ou só sobre repasses (multa, combustível, avaria)? | Incide sobre todas, inclusive diária extra, km excedente, lavagem e taxa de entrega (R$ 80,00 de entrega viram R$ 96,00). |
| **P-207d** | A receita do Fleet deve entrar na rentabilidade por carro? E a receita deve contar pela data de emissão ou de vencimento? | A fatura mensal do Fleet não tem placa e fica fora (no ensaio, R$ 13.380,00); a receita conta pelo vencimento. Os carros do Fleet aparecem com receita zero e ocupação de 100%. |
| **P-207f** | O recibo parcial de fatura deve escolher a conta do Caixa em que o dinheiro entrou? | O valor consta como recebido, mas não entra em nenhuma conta do Caixa; a conciliação só fecha descontando esse valor. |
| **P-207g** | A caução em dinheiro deve movimentar o Caixa (entrada ao reter, saída ao devolver)? | É só um registro: o caixa físico fica diferente do sistema enquanto a caução está retida. |
| **P-207h** | Quando o pedido vence ou o cliente não aparece, o contrato deve ser cancelado junto, automaticamente? | O contrato continua ativo e a conferência de integridade pede o cancelamento manual. |
| **P-207i** | Pedido com entrega no endereço do cliente: tornar obrigatória a unidade responsável? | O pedido e o contrato ficam sem unidade e fora dos relatórios por unidade. |
| **P-207j** | "Inadimplência" aparece com contas diferentes no painel de indicadores e na Diretoria. Qual conta vale? | No ensaio, os mesmos R$ 1.654,49 vencidos deram 4,76% numa tela e 9% na outra. |
| **P-207k** | Aprovar o ajuste dos perfis prontos de acesso. A frente 208 testou os 10 perfis em 52 tarefas (tabela em docs/ENSAIO-GERAL-208.md). Proposta: (1) Balcão passa a registrar saída, devolução e vistoria; (2) Gerente comercial passa a fechar locação e gerar link de pagamento; (3) criar um perfil "Fleet", ou dividir: comercial cria e altera contrato e troca carro, financeiro mede, fecha e aprova a fatura; (4) Gerente financeiro passa a aprovar reajuste anual e fechar o mês contábil; (5) Gestor e Gerente financeiro veem os alertas de integridade; (6) decidir se Frota vê rentabilidade; (7) decidir quem usa a faixa de desconto de 15% a 20% (o perfil Diretoria é só leitura). | Nada foi alterado. Hoje só o administrador opera o Fleet, aprova reajuste e fecha o mês contábil; entregar o carro exige duas pessoas (Balcão e Frota); quem aprova a reserva não gera o link de pagamento. |
| **P-207l** | A ocupação da frota deve contar o dia da retirada e o da devolução como dias locados? | Conta os dois: no ensaio foram cobradas 95 diárias e a ocupação mostrou 119 carro-dias. |
| **P-206a** | O perfil pronto "Balcão" deve passar a registrar saída, devolução e vistoria do carro? (Liga-se à P-207k.) | O perfil não tem essa permissão; o Manual orienta marcar "Edita frota" à parte para quem fica no balcão. |
| **P-206b** | Criar perfis prontos de Compras e de Faturamento? | Não existem; o Manual explica quais permissões marcar para cada função. |
| **P-208a** | Pagamento parcial de reserva pelo gateway: onde o valor recebido deve aparecer? | A reserva não confirma (certo), mas o valor não aparece no Financeiro, no Caixa nem na conciliação (no ensaio: cobrança de R$ 627,20, chegaram R$ 313,60). |
| **P-208b** | Criar o botão "devolver pagamento" para cancelar reserva já paga? | Só dá para cancelar pelo estorno no painel do gateway. |
| **P-208c** | Pagamento que chega depois de a aprovação vencer: ao conciliar, deve cancelar o adiantamento? | Vai para a conciliação; depois de conciliado continua como "pago" e a rentabilidade segue mostrando o valor como adiantamento (R$ 627,20 no ensaio). |
| **P-208d** | A tarifa do gateway deve ser lançada sozinha como despesa? | O Caixa recebe o valor bruto e a tarifa fica só anotada (R$ 15,92 no mês do ensaio, com tarifas fictícias). |
| **P-208e** | Boleto pago com juros (valor a mais): baixar sozinho, lançando os juros? | Não baixa sozinho; alguém precisa baixar à mão (R$ 8.880,00 + R$ 44,40 no ensaio). |
| **P-208f** | Fatura estornada no gateway deve reabrir sozinha? | O Caixa devolve na hora, mas a fatura fica "paga" até alguém clicar em "Estornar baixa". |
| **P-208g** | Pagamento em dobro: a baixa à mão deve cancelar o Pix em aberto, e o segundo pagamento deve ser registrado? | A baixa à mão não cancela o Pix; o segundo pagamento fica no gateway sem registro na plataforma (R$ 1.809,98 no mês do ensaio). |
| **P-208h** | Caução no cartão capturada deve virar recebimento e abater a fatura de encerramento? | Não gera lançamento nem abate (capturados R$ 100,00; a fatura de R$ 288,00 foi cobrada inteira). |
| **P-208i** | Criar "desconto ao receber", com alçada? | Receber a menos é recusado (R$ 323,33 numa parcela de R$ 333,33); receber a mais é aceito como juros. |
| **P-208k** | Reajuste anual aprovado depois de gerar a fatura do mês: refazer o mês corrente? | O mês já gerado fica no valor antigo (R$ 3.500,00); só o seguinte sai reajustado (R$ 3.657,50). |
| **P-208l** | Confirmar: a sobra de centavos do parcelamento vai toda na primeira parcela. | R$ 100,00 em 7 vezes = R$ 14,32 + 6 × R$ 14,28. |
| **P-208m** | A simulação do fechamento da locação deve ficar restrita a quem fecha locação? | Quem só vê reservas também abre a simulação; ela não grava nada. |
| **P-209a** | Migração: quais palavras de situação do cliente o LOCAVIA usa e quais devem bloquear o cliente? (Depende também do arquivo real, P-23.) | A situação escrita "Inadimplente" entra livre, só com aviso; "em débito" e "bloqueado" entram bloqueados. |
| **P-209b** | Migração: carro que vem como "Disponível" mas tem contrato aberto deve virar "Locado" sozinho? | A prévia avisa e não muda a situação do carro. |
| **P-209c** | Contrato que veio aberto na migração e é faturado com a placa conta em dobro na rentabilidade do carro (no ensaio, R$ 450,00 viraram R$ 900,00). Qual das duas receitas deve valer? | Conta nas duas. Contorno: não preencher a placa na fatura desse contrato. |
| **P-209d** | Títulos em aberto migrados com placa devem contar como receita do carro no mês do vencimento? | Contam: no ensaio, janeiro começou com R$ 12.609,13 de receita vinda de títulos migrados. |
| **P-209f** | Migração: cliente com e-mail, telefone ou UF inválidos deve entrar sem o campo, com aviso? | O cliente inteiro é recusado e, com ele, seus contratos e títulos (99 clientes e 29 registros no ensaio). |
| **P-209g** | Migração: como tratar caução, saldo a favor do cliente e saldo de banco no dia da virada? | O importador não traz esses três; teriam de ser lançados à mão. |
| **P-210a** | A busca de origens do Marketing deve respeitar a unidade de quem é restrito por unidade? | Quem é restrito por unidade e gerencia o Marketing vê reservas de outra unidade nessa busca. |
| **P-210c** | O atendente deve ver só o nome e o setor dos colegas? | Qualquer pessoa logada vê o usuário de entrada e as permissões dos colegas. |
| **P-210e** | Recusar arquivo SVG no anexo do pedido de compra e no anexo da multa? | São aceitos e saem só como documento isolado, para baixar. |
| **P-211b** | Régua de cobrança: criar o botão "enviar agora"? | A régua envia no horário dela; a tela tem a prévia "Ver o que seria enviado agora", que não envia nada. |
| **P-214a** | Trocar a frase "Opção inválida" do robô quando o setor escolhido no menu não tem opções? | O robô responde "Opção inválida" e repete o menu, por desenho: ele nunca passa a conversa para a fila sozinho. |
| **P-212a** | Aviso de ficha "alterada por outra pessoa": avisar uma vez e deixar gravar por cima, ou obrigar a reabrir a ficha? | Avisa uma vez; se a pessoa salvar de novo sem reabrir, grava por cima. Exemplo: Ana muda a CNH e salva; Bia, com a ficha aberta, muda o bairro e salva: vê o aviso; se salvar de novo, a CNH volta ao valor antigo. |
| **P-212b** | Criar uma trava no banco para o número do contrato nunca repetir? | O número é contado; no ensaio de uso simultâneo não repetiu nem pulou, mas não há essa rede de proteção. |
| **P-213c** | Diminuir a perda máxima de dados em caso de desastre? | A cópia de segurança é diária (a partir das 3h): o que foi lançado depois da última cópia se perde, até 24 horas. Diminuir exige cópia mais frequente, que não está construída. |
| **P-217d** | Trocar o texto fixo de tela que cita a SAL (exemplos de e-mail com o domínio, sigla em rótulos, marca na entrada) pelo nome da empresa cadastrada? | Só importa se a plataforma for licenciada a outras empresas; para a SAL está certo como está. Também na página do fornecedor no site e em Licenciados › Regras (frente 223). |
| **P-226a** | Rever o que foi decidido por padrão no reajuste da tarifa base em lote (frente 226): quem propõe é quem gerencia ou aprova preços; desconto abaixo de 100% e acréscimo até 100%; arredondamento em R$ 1, 5 ou 10; não mexe em carro com diária própria nem em tarifa semanal e mensal. E decidir se o plano de manutenção deve usar a data da compra como base quando o carro não tem histórico (falta o km da compra no cadastro). | O lote só cria propostas; a diária só muda quando quem aprova preços aceita. O plano hoje não usa a data da compra. |
| **P-228b** | Rever três pontos de acesso: (1) a CNH de motorista de cliente passou a respeitar a restrição por carteira (frente 227); (2) o Lion continua lendo, por decisão registrada, os resumos de Licenciamento, Marketing, Patrimônio e Qualidade e as listas de bens e de materiais; (3) marcar a situação patrimonial de um veículo não confere o autor por dentro, porque conferir mudaria o que pessoas conseguem fazer hoje. | Tudo isso continua protegido pela conferência da rota. |
| **P-229b** | Decidir se o Lion continua podendo ler os condutores de um cliente (nome, CPF, CNH e telefone) e a situação do acesso de um cliente ao portal. Hoje a permissão "ver clientes" do Lion alcança as duas leituras, mas o Lion não usa nenhuma delas. | Nada muda até a decisão; fechar é uma linha em cada função. |

### 3. Contratações e credenciais (cadastro fora do sistema; podem ter custo)

Para cada uma: o dono contrata ou obtém o acesso, entrega ao desenvolvimento a documentação (nunca a senha) e digita a credencial em **🔌 Integrações**. Depois disso o desenvolvimento ainda precisa construir a ligação.

| Código | O que é | Enquanto não fizer |
|---|---|---|
| **P-06** | Dizer qual é o fornecedor do rastreador já contratado e entregar a documentação e o acesso. | Sem rastreamento nem telemetria no sistema. |
| **P-07** | Abrir conta na Clicksign e gerar o acesso (ambiente de testes primeiro). | Contrato segue por aceite no link ou em papel; sem assinatura digital. |
| **P-12** | Obter convênio ou credencial do SENATRAN/DETRAN para consulta de multas. | As multas são lançadas à mão. |
| **P-36** | Obter as credenciais das plataformas de licitação (ComprasNet e outras) e de certidões/SICAF. | Propostas e certidões seguem manuais. |
| **P-169b** | Decidir se contrata consulta automática da FIPE e de birô de crédito (Serasa/SPC). | Valor de mercado e análise de crédito são informados à mão. |
| **P-78** | Decidir se compra a licença da fonte Neo Sans Std para usar nos textos (opcional, tem custo). | Banners e vídeo já estão na marca oficial; os textos usam a fonte atual. |

### 4. Adiadas pelo dono (nada a fazer até o dono retomar)

| Código | O que é | Situação |
|---|---|---|
| **P-19** | Regras do repasse ao proprietário/investidor do carro. | Adiada por você em 17/12. Há um padrão proposto em 21/12 (mensal até o dia 10, sobre a receita recebida menos custos diretos, taxa de 20%), ainda NÃO aplicado: depende do contrato com cada parceiro. O portal mostra "Repasse a definir". |
| **P-21** | Quais plataformas de reserva externas a SAL quer usar. | Adiada por você em 17/12 ("veremos depois"). Aparecem como bloqueadas na Central de integrações. |
| **P-22** | Modelo comercial do licenciamento/franquia (valores de adesão, mensalidade, royalty, contrato padrão). | Adiada por você em 17/12 (foco em uso próprio). Há três planos propostos em 21/12 sem valores; nenhuma cobrança é gerada. |

### 5. Tarefas da equipe (o dono manda fazer)

| Código | O que fazer | Enquanto não fizer |
|---|---|---|
| **P-65** | Frota: revisar o custo fixo mensal dos carros com aviso (tirar seguro e IPVA, que agora vêm dos documentos) e clicar "Já revisei". Tela: Frota › ✅ Revisão em lote. | Esses carros contam seguro e IPVA duas vezes no custo. |
| **P-69** | Frota: nos carros com documento de seguro e também apólice, clicar "Ligar à apólice"; cadastrar a lista de carros da apólice de frota. Mesma tela da P-65. | Os dois valores contam no custo até alguém ligar. |
| **P-72** | Frota/Financeiro: conferir as parcelas do prêmio sugeridas e clicar "Ligar à apólice". Mesma tela da P-65. | As parcelas contam duas vezes no custo do carro. |
| **P-176c** | Avisar as pessoas da regra de senha nova (letra e número, sem repetir as 5 últimas). | A regra vale na próxima troca de senha de cada um; ninguém foi avisado pelo sistema. |
| **P-178d** | Concluir à mão a tarefa antiga "Cadastrar o e-mail do setor de compras" (o e-mail já foi cadastrado). | A tarefa continua aparecendo como aberta. |
| **P-175b** | Olhar o histórico dos contratos master cujas faturas foram substituídas (a atualização da frente 175 religou os ciclos). | Nada quebra; é só conferência. |
| **P-180d** | Financeiro: conferir, em carros financiados, que as parcelas do banco e a conta da compra do carro não são pagamento em dobro. | As duas contas podem existir para o mesmo carro. |
| **P-174b** | Fiscal: quando uma fatura substituída já tinha nota fiscal, cancelar ou substituir a nota no emissor da prefeitura. | O sistema só registra; a nota no emissor externo não muda sozinha. |
| **P-171e** | No dia do corte: conferir os contratos master importados antes de religar o faturamento automático. | O faturamento automático dos importados fica desligado até alguém conferir. |
| **P-177d** | No dia do corte: conferir a numeração dos contratos novos e religar o faturamento automático (roteiro em docs/ENSAIO-MIGRACAO-177.md). | Vale para o dia da migração. |
| **P-15** | Revisar o nome de 129 pastas de clientes no Dropbox. | Essas pastas ficam sem vínculo com o cliente. |
| **P-62** | Comercial: reenviar como arquivo as fotos de modelo marcadas "foto por endereço" na Tabela de preços. | Impacto baixo (segurança); as fotos continuam aparecendo. |
| **P-209h** | Depois da migração: completar a CNH do cliente na primeira locação (o cadastro migrado não traz a CNH). Tela: Clientes › ficha do cliente. | O contrato é recusado até a CNH ser preenchida. |
| **P-213b** | Repetir o roteiro `docs/RESTAURACAO.md` num servidor de teste com Docker, usando o arquivo de chaves guardado (cerca de 30 minutos, uma vez por semestre). | O ensaio provou a restauração com as ferramentas rodando direto; os comandos Docker do roteiro foram só conferidos contra os arquivos, não executados. Confirma na prática a P-14 e a P-50. |
| **P-213d** | Depois de ligar a cifra (P-75), apagar do Dropbox as cópias antigas sem cifra (`zapdesk-dia-DD.db`). | Ao ligar a cifra, a cópia sem cifra do mesmo dia do mês continua na pasta. |

### 6. Testes com aparelho ou conta real (o dono ou a equipe)

| Código | O que testar | Situação hoje |
|---|---|---|
| **P-185b** | Fazer, com uma pessoa de cada área, os fluxos do Manual de ponta a ponta com dados (vistoria, caução, prorrogação e troca, lista de espera, contrato de balcão, Fleet, compras, licitações e as abas novas do Cadastros LOCAVIA). | O Manual foi escrito com os nomes reais das telas, mas esses fluxos não foram executados com dados reais. Em 23/12 a frente 206 conferiu por roteiro automático os 278 capítulos na tela e executou 46 fluxos de ponta a ponta com dados fictícios; falta só a conferência com as pessoas de cada área. |
| **P-192f** | Testar com o WhatsApp da empresa conectado: envio do PDF da vistoria e da reserva e a entrada do fornecedor por código. A caução no cartão depende do Asaas (P-05). | Só foi testado com envio simulado. |
| **P-184f** | Testar "Enviar PDF pelo WhatsApp" da vistoria com o WhatsApp real (faz parte da P-192f). | Só foi testado com envio simulado. |
| **P-200f** | Emitir de verdade o que não pôde ser testado por falta de dado: recibo, medição do Fleet, impressos de sinistro e de venda, licenciamento devido, razão contábil, e a caução no cartão (com Asaas). | Essas saídas foram conferidas só pelo código. |
| **P-191c** | Clicar de ponta a ponta "Encerrar contrato" do Fleet com avaria quando já existe rascunho da vistoria. | A mensagem foi conferida por teste automático, não pela tela inteira. |
| **P-191b** | Conferir num celular de verdade o seletor de abas e os cartões do Cadastros LOCAVIA. | Conferido só no simulador de celular. |
| **P-201e** | Conferir, num aparelho em português, o campo de data e hora (ele segue o idioma do aparelho). | Conferido só no simulador. |
| **P-203e** | Com o e-mail de envio configurado, enviar de verdade cada um dos cinco documentos (ordem de serviço, fechamento, contrato, carta de multa, requisição de compra) e conferir o que chega. | Só foi testado com envio simulado; nenhum e-mail real saiu. |
| **P-205a** | Repetir num celular de verdade a conferência das fichas e janelas de detalhe (carro, cliente, pedido, fatura, contrato do Fleet), com o teclado na tela e nos dois temas. | Medido só com navegador automatizado, a 390 px e 360 px: 2.086 telas sem defeito (`docs/QA-TELAS.md`). |

## Abertas — dependem de terceiros

Agrupadas por quem precisa responder. O dono só precisa cobrar ou levar a pergunta.

### InfoSistemas (suporte do LOCAVIA)

O pedido pronto está em `sal/PEDIDO-INFOSISTEMAS.md`; quem envia é o dono (P-23). Quando a exportação chegar e a migração for feita, o administrador liga o que ficou "para depois da migração": tarifa semanal/mensal (P-31, P-41), temporadas (P-46), disponibilidade pela frota real (P-71) e taxas de devolução (P-24). As tarefas já estão criadas no sistema.

| Código | O que falta | Enquanto não vem |
|---|---|---|
| **P-04** | Último número de contrato e de fatura de cada CNPJ no LOCAVIA e a exportação dos dados. | A migração está em andamento desde 17/12, parada no inventário. As numerações novas não continuam as do LOCAVIA. |
| **P-171a** | O formato real de cada arquivo da exportação do LOCAVIA e os anexos em lote. | O importador foi feito pelos manuais e por dados fictícios. |
| **P-179a** | Uma amostra real da exportação com os itens do contrato master e os serviços adicionais. | O ensaio da migração precisa ser refeito com a amostra real. |
| **P-177a** | Se a exportação vier em planilha antiga (.xls), salvar como .xlsx ou .csv. | O leitor não abre .xls antigo. |
| **P-177b** | Com a amostra em mãos, decidir como ler valores como "1.500" (ponto sem vírgula). | Esses valores são recusados na importação, em vez de adivinhados. |
| **P-167c** | Confirmar se o "Tipo pró-rata" do LOCAVIA tem outras opções além de "30 dias" e "dias do mês". | O sistema tem essas duas opções. |

### Contador (Agilize)

Roteiro sugerido para a reunião: P-18 → P-66 → P-40 → P-11 → P-52/P-53 → P-28/P-42 → P-17.

| Código | O que falta | Enquanto não vem |
|---|---|---|
| **P-18** | Sistema contábil usado e formato de importação; plano de contas oficial de cada CNPJ; datas de reconhecimento; juros e descontos na baixa; depreciação e provisões. | A Contabilidade exporta em formato genérico e usa um plano de contas sugerido. |
| **P-11** | Dados fiscais de cada CNPJ (regime, tabelas, ISS, tipos de receita, calendário de obrigações) e certificado digital para a NFS-e. A NFS-e foi adiada pelo dono em 17/12 ("NFS depois vejo"). | O Fiscal funciona como estimativa marcada "conferir"; não há emissão de NFS-e. |
| **P-66** | Confirmar as contas sugeridas para juros e descontos na baixa e definir a conta de adiantamentos a funcionários. | O resultado bate, mas a demonstração de resultado infla receita e despesa nos adiantamentos. |
| **P-40** | Regras de retenção de tributos, taxas de depreciação e como dar baixa no carro vendido. | Os rascunhos ficam sem taxa até informar. |
| **P-52** | Dizer "sim" ao tratamento do recibo parcial (movimento no caixa e baixa parcial do cliente pelo valor recebido). | O recibo parcial não vira movimento no Caixa nem lançamento contábil; o saldo de Clientes no balancete pode divergir. |
| **P-53** | Dizer como fica o lançamento contábil quando uma cobrança já faturada entra em acordo. | A regra da fatura já vale (fica "em acordo", sem cancelar). O lançamento contábil não é refeito. |
| **P-183b** | Classificar "adiantamento de clientes" (reserva paga online antes da retirada). | Nenhum lançamento contábil foi criado para isso. |
| **P-168b** | Ajuste contábil das cobranças substituídas que já estavam contabilizadas. | Sem ajuste automático. |
| **P-167d** | Recibo ou nota de débito na locação? | Falta a regra do contador; nada foi mudado por conta própria. |
| **P-170-01** | Regras fiscais da nota de entrada (situação tributária, alíquotas, natureza por item). | O sistema guarda os valores do documento e não calcula imposto. |
| **P-170-06** | Nota de venda do carro e transferência no Detran (com o despachante). | A venda é registrada no sistema; a nota e a transferência são feitas fora. |
| **P-186f** | Formato do "Excel Contábil" das notas de entrada. | Não foi construído. |
| **P-42** | Com o médico do trabalho: de quanto em quanto tempo cada cargo faz o exame (ASO); descanso mínimo nas escalas; a Agilize confirma a conta das férias coletivas. | Os alertas de exame são limitados e as férias coletivas são estimativa. |
| **P-207e** | Combustível e peças do estoque usadas nas ordens de serviço não chegam à Contabilidade (no ensaio, a DRE mostrou R$ 2.130,00 de custos e a rentabilidade R$ 3.352,70). Definir com o contador como lançar. | Os custos da DRE ficam menores que os da rentabilidade por carro. |

### Jurídico (advogado) e encarregado de dados (DPO)

| Código | O que falta | Enquanto não vem |
|---|---|---|
| **P-172b** | Conferir a cláusula de multa de 2% e juros de 1% ao mês. | Nenhum encargo por atraso é calculado até uma pessoa confirmar em Financeiro › Régua › Encargos. |
| **P-17** | Definir, com o contador, por quanto tempo guardar cada tipo de dado (clientes, conversas, documentos, financeiro, RH, jurídico, registros). | Os prazos estão vazios de propósito; o sistema só relata o que passou do prazo e nunca apaga sozinho. Há uma proposta de prazos de 21/12 para o advogado conferir. |
| **P-180a** | Decidir o que é guarda obrigatória e o que deve ser limpo na anonimização: contratos master, partes do contrato, pessoas de sinistro e o histórico importado. | A anonimização não toca nesses registros. |
| **P-184b** | Prazo de guarda da assinatura do cliente na vistoria e do documento informado. | São apagados na anonimização; fotos e nome do condutor na vistoria não. |
| **P-184a** | Revisar a frase da assinatura da vistoria e dizer se a assinatura na tela basta como prova. | Vale a frase atual ("Declaro que acompanhei a vistoria e confiro o estado do veículo descrito acima."). |
| **P-185d** | O mesmo da P-184a (o Manual avisa que a frase precisa de revisão). | Vale a frase atual. |
| **P-30** | Revisar a cláusula de devolução antecipada e de franquia de avaria. | A regra proposta em 21/12 (cobra os dias usados, sem multa; franquia do plano de proteção) NÃO foi aplicada; os valores são informados à mão no fechamento. |
| **P-34** | Escrever o modelo de notificação de cobrança. | Sem modelo aprovado não há notificação. |
| **P-168c** | Conferir o texto da nota de débito e o modelo da medição. | Valem os textos atuais. |
| **P-186g** | Com o contador: modelo legal de duplicata e nota promissória. | Não foram construídos. |
| **P-33** | Dizer se a SAL pode usar a consulta de processos do CNJ (Datajud), cujo termo de uso diz "não comercial". | Recomendação: não usar. Os andamentos dos processos continuam manuais. |
| **P-46** | Advogado: validar o WhatsApp como meio de notificação extrajudicial. Contador: contas de cada tributo retido. Gestor do atendimento: escrever as mensagens de fora do horário. | As demais opções desta pendência já foram decididas e aplicadas em 21/12; as mensagens de fora do horário vêm desligadas. |

### Meta (WhatsApp oficial)

Passos do dono em `docs/WHATSAPP-OFICIAL.md`, seção 3.

| Código | O que falta | Enquanto não vem |
|---|---|---|
| **P-09** | A Meta aprovar a verificação da empresa (enviada pelo dono em 21/12, "Em revisão"). | O WhatsApp funciona pelo celular conectado. Sem o canal oficial, a pesquisa de satisfação automática e a cópia do pedido de compra pelo WhatsApp ficam desligadas. |

## Abertas — desenvolvimento

O que ainda dá para construir sem depender de ninguém, em ordem de valor para o dia a dia. Nenhuma trava o uso.

| Código | O que é | Como está hoje |
|---|---|---|
| **P-170-02** | Conferir o código da operação fiscal (CFOP) da nota de entrada contra a tabela oficial. Fonte localizada (Convênio s/nº de 1970, Anexo II, e a tabela do Portal da NF-e); a lista não foi conferida código a código. | Só o formato (4 dígitos) é conferido. |
| **P-197f** | Avaliar um registro interno quando alguém tenta abrir a ficha de cliente de outra carteira. | A tentativa não fica na auditoria (de propósito, para não revelar que o cliente existe). |
| **P-184e** | Declarar o componente que reduz as fotos do laudo da vistoria ("sharp"). Conferido na frente 204: ele não está entre as dependências declaradas; só existe na pasta de instalação porque outro componente o traz como opcional. Declarar é dependência nova e pede decisão. | Sem ele, as miniaturas do laudo entram sem redução (arquivo maior). Nada foi instalado. |
| **P-196f** | Endurecer a política de estilos da página (trabalho grande, ganho pequeno). | Segue como está. |
| **P-210f** | Rotas de máquina (webhooks, MCP) respondem erro curto em inglês. | É o protocolo de quem chama; nenhuma pessoa vê. |
| **P-213a** | Conferir o envio da cópia em partes contra o Dropbox de verdade antes de o banco passar de 140 MB. | Só foi testado contra Dropbox simulado. Depende de a base crescer ou de autorização do dono para um envio de teste. |
| **P-216a** | Medir no servidor de produção os tempos de docs/DESEMPENHO-216.md e o tempo da migração dos índices. | A parte de desenvolvimento foi feita na frente 225: "Gerar do Financeiro" de um mês cheio caiu de cerca de 50 s para menos de 1 s e "lançar em lote" de 1.000 para 0,2 s, com os mesmos lançamentos linha a linha. |
| **P-216b** | A cópia cifrada do banco tem teto de 64 GiB (limite da cifra); acima de 60 GB o teste de restauração pula a cifra e avisa. Precisa de outro desenho se o banco chegar perto. | Longe: a base de ensaio tem 639 MB. |
| **P-225a** | "Gerar do Financeiro" passa de 0,5 s quando há dezenas de milhares de lançamentos (0,98 s com 69 mil), porque a conferência de divergências confere todos os lançamentos da empresa a cada geração. Reduzir exige decidir o que conferir (por exemplo, só o período): decisão de regra, do dono com o contador. | Segue conferindo todos. |
| **P-231a** | Criar e alterar lançamento financeiro continuam exigindo por dentro só que o autor seja pessoa (26 e 20 pontos de chamada, mais de catorze permissões, rotinas e gateway aceitos de propósito): fechar exigiria passar a permissão da operação em cada ponto. O envio por e-mail das operações da frente 231 e o robô de manutenção pela conversa inteira não são executados por teste. docs/ACESSO-FUNCOES-229.md descreve dez funções com a regra anterior à 231. 42 imagens do Manual diferem da tela só na data. | A permissão segue conferida pela rota ou pela operação que chama. |

## Resolvidas

Inclui o que foi decidido e aplicado, o que foi encerrado por decisão do dono e os registros que não pedem ação.

| Código | Resolvida em (frente/data) | Prova (arquivo/teste) |
|---|---|---|
| **P-02** | 16/12/2026 | `.github/workflows/testes.yml` roda com sucesso |
| **P-03** | 16/12/2026 (decisão do dono: 3218/1, 3218/2…) | numeração de contratos (M03) |
| **P-10** | 21/12/2026 (decisão D5: caixas configuradas pelo dono) | `docs/DECISOES-2026-12-21.md` D5; o envio real é conferido na P-173a |
| **P-13** | 19/12/2026 (dono publicou o site) | conferido no ar |
| **P-20** | 21/12/2026 (decisão D6) | `docs/DECISOES-2026-12-21.md` D6 |
| **P-24** | 21/12/2026, frente 172 (tolerância de 1 h; combustível e lavagem vêm com a migração) | `src/decisoes-172.js`, `test/frente172-decisoes.test.js` |
| **P-25** | 21/12/2026, frente 172 (2% e 1% a.m. gravados; falta o jurídico: P-172b) | `src/decisoes-172.js`, `src/cobranca.js` |
| **P-26** | 21/12/2026, frente 172 (modelos de perfil; aplicar às pessoas: P-178b) | `src/seguranca.js` (perfis-modelo) |
| **P-27** | 21/12/2026, frente 172 (fidelidade desligada; tarefa para 22/03/2027) | `src/decisoes-172.js` |
| **P-31** | 21/12/2026, frente 172 (chave pronta; ligar após a migração) | `src/decisoes-172.js` |
| **P-35** | 21/12/2026, frentes 171 e 172 | `src/compras.js` (justificativa obrigatória), `src/alcadas.js` (ajuste de inventário) |
| **P-37** | 21/12/2026, frente 172 | `src/decisoes-172.js`, `src/marketing-crescimento.js` |
| **P-38** | 21/12/2026, frente 172 | `src/decisoes-172.js`, `src/atendimento-avancado.js` |
| **P-41** | 21/12/2026, frente 172 (chaves prontas; ligar após a migração) | `src/decisoes-172.js` |
| **P-44** | 21/12/2026, frente 172; feriado estadual conferido na frente 200 | `src/core/horas-uteis.js`, `test/200-homologacao.test.js` |
| **P-45** | 21/12/2026, frente 172 | `src/marketing-beneficios.js` |
| **P-47** | 19/12/2026 | `test/multiempresa-ativa.test.js` |
| **P-48** | 21/12/2026, frente 172 | `src/fin-reajuste.js` |
| **P-49** | 21/12/2026, frente 172 | `src/core/canal-empresa.js` |
| **P-54** | 22/12/2026, frente 183 (decisão do dono) | `test/183-reserva-online-rentabilidade.test.js` |
| **P-55** | 21/12/2026, frente 172 | `src/core/escopo-p55.js` |
| **P-56** | 22/12/2026 — encerrada por decisão do dono: não cadastrar a chave do Claude; não cobrar de novo | registro no histórico abaixo |
| **P-57** | 20/12/2026, frente 149 (decisão do dono) | `test/frente149-custo-documentos.test.js` |
| **P-58** | 20/12/2026 (decisão do dono) | permissão `lion.faq.revisar` em `src/core/permissions.js` |
| **P-59** | 21/12/2026, frente 172 | `src/seguranca.js` (modelo Diretoria) |
| **P-60** | 21/12/2026, frente 172 | `src/core/permissions.js` (modelo "CRM: somente ver") |
| **P-61** | 21/12/2026, frente 172 | `src/licitacoes/reserva.js` |
| **P-63** | 20/12/2026 (decisão do dono) | `src/precificacao.js`, `test/precificacao.test.js` |
| **P-64** | 21/12/2026, frente 150 (decisão do dono) | `test/frente150-apolice-coletiva.test.js` |
| **P-67** | 21/12/2026, frente 172 | `src/core/setores-empresa.js` |
| **P-68** | 21 e 22/12/2026, frentes 172, 178 e 200 (e-mail do setor informado; cópia no WhatsApp depende da P-09) | `src/decisoes-172.js`, `public/compras.js`, `test/200-homologacao.test.js` |
| **P-70** | 21/12/2026 12h41 (dono publicou o site) | conferido no ar |
| **P-71** | 21/12/2026, frente 172 (chave pronta; ligar após importar a frota) | `src/decisoes-172.js` |
| **P-74** | 21/12/2026 | nodemailer 10.6.8 em `package.json` |
| **P-77** | 21/12/2026, frente 164 (decisão do dono) | `test/163-marca-documentos.test.js`, `public/css/marca.css` |
| **P-167a** | 22/12/2026 (decisão delegada; nada a gravar) | `test/frente178-decisoes.test.js` |
| **P-167b** | 22/12/2026, frente 178 | `src/fleet-master/calc.js`, `test/frente178-decisoes.test.js` |
| **P-167e** | 21/12/2026, frente 171 | `docs/FLEET-MASTER.md`, `test/171-amarracoes.test.js` |
| **P-167f** | 21/12/2026, frente 171 | `test/171-migracao-locavia.test.js` |
| **P-168d** | 21/12/2026, frente 174 | `src/faturamento-174.js`, `test/174-faturamento.test.js` |
| **P-170-05** | 21/12/2026, frente 171 | `src/frota/desmob-170.js`, `src/frota/sinistros-170.js` |
| **P-171b** | 22/12/2026, frente 178 | `src/desconto-alcada.js`, `test/frente178-decisoes.test.js` |
| **P-171c** | 22/12/2026 (decisão delegada; nada a gravar) | `src/core/inadimplencia.js`, `test/frente178-decisoes.test.js` |
| **P-172a** | 22/12/2026, frente 178 (e-mail informado pelo dono) | `src/decisoes-178.js` |
| **P-172c** | 22/12/2026, frente 200 (Lei Estadual 7.879/2002: só o 20/11, que já é nacional) | `src/core/horas-uteis.js`, `test/200-homologacao.test.js` |
| **P-174a** | 21/12/2026, frente 175 | `test/175-fatura-master.test.js` |
| **P-174d** | 21/12/2026, frente 175 | `test/175-reserva-docs.test.js` |
| **P-174e** | 22/12/2026, frente 176 (e-mail por CNPJ ficou na P-196d) | `src/sistema-176.js`, `test/176-sistema.test.js` |
| **P-175a** | 22/12/2026, frente 176 | `src/reservas-176.js`, `test/176-acabamentos.test.js` |
| **P-176a** | 22/12/2026, frente 179 | `test/179-logo-proprio.test.js` |
| **P-176b** | 22/12/2026, frente 183 | `test/183-regional-filtro.test.js` |
| **P-177c** | 22/12/2026, frente 179 | `test/177-ensaio-migracao.test.js` |
| **P-177e** | 22/12/2026 — registro (regra do roteiro do corte, nada a fazer) | `docs/ENSAIO-MIGRACAO-177.md` |
| **P-180b** | 22/12/2026, frente 182 | `test/182-decisoes-delegadas.test.js` |
| **P-180c** | 22/12/2026, frente 181 | `test/181-faturamento.test.js` |
| **P-180e** | 22/12/2026, frente 181 | `test/181-patrimonio.test.js` |
| **P-180f** | 22/12/2026, frente 197 | `test/197-carteira-leitura.test.js` |
| **P-180g** | 22/12/2026, frente 181 | `test/181-crm-rac.test.js`, `test/181-faturamento.test.js`, `test/181-patrimonio.test.js`, `test/181-telas.test.js` |
| **P-181a** | 22/12/2026, frente 182 | `test/182-decisoes-delegadas.test.js` |
| **P-181b** | 22/12/2026, frente 182 | `test/182-decisoes-delegadas.test.js` |
| **P-181c** | 22/12/2026, frente 182 | `test/182-decisoes-delegadas.test.js` |
| **P-181d** | 22/12/2026, frentes 196 e 197 | `test/196-carteira-restricao.test.js`, `test/197-carteira-leitura.test.js` |
| **P-181e** | 22/12/2026, frente 182 | `src/frota/alienacao.js`, `test/182-decisoes-delegadas.test.js` |
| **P-181f** | 22/12/2026, frente 196 (conferida, sem defeito) | `test/196-sinistro-cobranca-escopo.test.js` |
| **P-181i** | 22/12/2026, frente 184 | `public/css/184.css` (conferência visual; sem teste automático) |
| **P-181j** | 22/12/2026, frente 196 (conferida, sem defeito) | registro da frente 196 (sem teste próprio) |
| **P-182a** | 22/12/2026, frentes 196 e 197 | `src/crm/carteira-197.js`, `docs/CARTEIRA-RESTRICAO.md` |
| **P-182f** | 22/12/2026, frente 184 | `test/184-vistoria.test.js` |
| **P-182g** | 22/12/2026, frente 184 | `public/css/184.css` (conferência visual; sem teste automático) |
| **P-183a** | 22/12/2026, frente 193 | `test/193-regional-blocos.test.js` |
| **P-183h** | 22/12/2026, frente 193 | `test/193-composicao-calendario.test.js` |
| **P-184d** | 22/12/2026, frente 191 | `test/191-avaria-trava.test.js` |
| **P-185a** | 22/12/2026 — regra permanente em vigor | `test/185-manual.test.js` (falha quando aba nova fica sem capítulo) |
| **P-185c** | 22/12/2026, frente 198 | `public/manual/img/`, `test/185-manual.test.js` |
| **P-185e** | 22/12/2026, frente 191 | `public/contratos-extra.js`, `public/app.js` |
| **P-185f** | 22/12/2026, frente 191 | `public/css/191.css`, `test/191-locavia-abas.test.js` |
| **P-186i** | 22/12/2026, frente 187 | `docs/LOCAVIA-187.md`, `test/187-a-registros.test.js` a `test/187-f-portal-fornecedor.test.js` |
| **P-187b** | 22/12/2026, frente 191 | `public/rent.js`, `docs/LOCAVIA-187.md` |
| **P-187e** | 22/12/2026, frente 191 (reconferida na 202: 216/17/0/7/34 = 274) | `test/191-comparativo-locavia.test.js` |
| **P-187g** | 22/12/2026, frente 191 | `test/191-locavia-abas.test.js` |
| **P-189e** | 22/12/2026, frente 189 | `test/apoio-relogio.js`, `test/189-apoio-relogio.test.js` |
| **P-190a** | 22/12/2026, frente 192 (conferida no navegador) | `test/192-homologacao.test.js` |
| **P-190b** | 22/12/2026, frente 192; teste na 202 | `public/manual/solicitacoes.json`, `test/202-apresentacao.test.js` |
| **P-190c** | 22/12/2026, frente 192 | `test/185-manual.test.js` ("192: as permissões do módulo Cadastros LOCAVIA…") |
| **P-191a** | 22/12/2026, frente 195 | `test/195-avaria-trava-troca.test.js` |
| **P-191d** | 22/12/2026 — regra permanente em vigor | `docs/MANUAL.md` |
| **P-192c** | 22/12/2026, frente 195 | `test/195-textos-de-tela.test.js` |
| **P-192d** | 22/12/2026, frente 195 | `public/rent.js`, `public/cadastros-169.js`, `test/195-textos-de-tela.test.js` |
| **P-192e** | 22/12/2026, frente 195 | `src/frota/os-170.js`, `public/patrimonio-170.js` |
| **P-193a** | 22/12/2026, frente 195 | `test/195-relatorios-escopo.test.js` |
| **P-193b** | 22/12/2026, frente 195 | `test/195-bi-agendado-escopo.test.js` |
| **P-195c** | 22/12/2026, frentes 199 e 200 (restou a caução no cartão, que está na P-200f) | `test/200-homologacao.test.js`, `test/199-textos-decisoes.test.js` |
| **P-195d** | 22/12/2026, frente 198 | registro da frente 198 (roteiro do QA; sem teste próprio no repositório) |
| **P-196a** | 22/12/2026, frente 197 | `test/197-carteira-leitura.test.js` |
| **P-196c** | 22/12/2026, frente 197 | `public/carteira-196.js`, `docs/CARTEIRA-RESTRICAO.md` |
| **P-196e** | 22/12/2026, frente 200 | `src/core/horas-uteis.js`, `test/200-homologacao.test.js` |
| **P-197b** | 22/12/2026, frente 199 | `test/199-carteira-vinculos.test.js` |
| **P-197c** | 22/12/2026, frente 199 | `test/199-carteira-vinculos.test.js` |
| **P-198a** | 22/12/2026, frente 199 | `test/199-datas-na-tela.test.js` |
| **P-198d** | 22/12/2026, frente 202 | `src/manual.js`, `public/manual.js`, `test/202-apresentacao.test.js` |
| **P-199c** | 22/12/2026, frente 200 | `test/200-homologacao.test.js` |
| **P-199d** | 22/12/2026, frente 200 | `public/compras.js`, `test/200-homologacao.test.js` |
| **P-199e** | 22/12/2026 — registro (nada a fazer) | migração `199_tarefas_decisao_texto`, `test/199-textos-decisoes.test.js` |
| **P-200b** | 22/12/2026, frente 201 | `test/201-linguagem-de-tela.test.js` |
| **P-200c** | 22/12/2026, frente 201 | `test/201-linguagem-de-tela.test.js` |
| **P-200d** | 22/12/2026, frente 201 | `test/201-linguagem-de-tela.test.js` |
| **P-200e** | 22/12/2026, frente 201 | `test/201-linguagem-de-tela.test.js` |
| **P-201c** | 22/12/2026, frente 202 | `src/locavia-186.js`, `src/seguranca.js`, `test/202-apresentacao.test.js` |
| **P-201d** | 22/12/2026, frente 202 | `src/core/auditoria-acoes-202.js`, `public/ds-guia.js`, `test/202-apresentacao.test.js` |
| **P-186h** | 22/12/2026, frente 203 (envio de documentos por e-mail) | `src/docs-email-203.js`, `test/203-a-docs-email.test.js` |
| **P-187a** | 22/12/2026, frente 203 (requisição de compra por e-mail) | `src/docs-email-203.js`, `test/203-a-docs-email.test.js` |
| **P-200g** | 22/12/2026, frente 203 (chamado da Assistência ligado ao cadastro) | `src/frota/assistencia.js`, testes 203 |
| **P-182e** | 22/12/2026, frente 203 (migração confere dias de débito e débito automático) | `src/migracao.js`, testes 203 |
| **P-183l** | 22/12/2026, frente 203 (rentabilidade com a unidade de quem pede) | `src/bi.js`, `src/diretoria.js`, testes 203 |
| **P-179b** | 22/12/2026, frente 203 (e-mails do portal com a empresa do contexto) | `src/core/email-empresa-203.js` |
| **P-199f** | 22/12/2026, frente 203 (tela do carro reservado para cliente) | `src/frota/reservado-203.js`, testes 203 |
| **P-203b** | 22/12/2026, frente 204 (cartas enviadas por e-mail aparecem na ficha da multa) | `src/docs-email-203.js` (`enviosDoDocumento`), `public/frente-203.js`, `test/204-a-envio-documentos.test.js` |
| **P-203c** | 22/12/2026, frente 204 (ficha do carro e demais fichas sem transbordo a 390 px e 360 px) | `public/css/204.css`, `test/204-b-celular.test.js`, medição em `docs/FRENTE-204.md` |
| **P-179d** | 22/12/2026, frente 204 (relatório da contabilidade na largura do celular) | `src/contabilidade.js` (`reportFile`), `test/204-b-celular.test.js` |
| **P-193e** | 22/12/2026, frente 204 (PDF e e-mail da reserva abertos e lidos; sinal do desconto corrigido no PDF) | `src/ged/pdf.js`, `test/204-a-envio-documentos.test.js`, conferência em `docs/FRENTE-204.md` |
| **P-204d** | 23/12/2026, frente 205 (QA de telas no repositório: módulos, abas e fichas a 1366, 390 e 360 px, claro e escuro) | `scripts/qa-telas/rodar.mjs`, `docs/QA-TELAS.md`, `test/205-b-telas.test.js` |
| **P-204a** | 23/12/2026, frente 205 (links de texto das janelas com 40 px de toque no celular) | `public/css/205.css`, `test/205-b-telas.test.js` |
| **P-204b** | 23/12/2026, frente 205 (nome fantasia no lugar de "Empresa principal" na Frota, no RH, no painel executivo, no Lion e na troca de empresa) | `src/core/email-empresa-203.js` (`nomeDeTela`), `test/205-a-empresa.test.js` |
| **P-198c** | 23/12/2026, frente 205 (variável `ZAPDESK_DEMO=1`: banco novo nasce com empresa fictícia; sem ela nada muda) | `src/contracts/store.js` (`EMPRESA_DEMO`), `test/205-a-empresa.test.js`, `docs/QA-TELAS.md` |
| **P-198b** | 23/12/2026, frente 206 (imagem em 267 de 278 capítulos do Manual, todas refeitas com dados fictícios; os 11 capítulos restantes seguem em P-206d) | `public/manual/img/` (290 imagens), `scripts/manual-capturas-roteiro.mjs`, `test/206-manual.test.js` |
| **P-207m** | 23/12/2026, frente 208 (segunda parte do ensaio: pagamento online com gateway simulado local, parcelamento de fatura e números dos PDFs conferidos) | `scripts/ensaio-mes-parte2.mjs`, `test/208-ensaio.test.js`, `docs/ENSAIO-GERAL-208.md` |
| **P-179c** | 23/12/2026, frente 209 (a trava do "desfazer lote" da migração passa a enxergar alteração feita no mesmo segundo da importação) | `src/migracao.js`, `test/209-migracao.test.js` |
| **P-208j** | 23/12/2026, frente 211 (alerta de integridade "multa cobrada do cliente sem conta a pagar ao órgão") | `src/core/integridade.js`, `test/211-a-integridade-multa.test.js` |
| **P-208n** | 23/12/2026, frente 211 (impressos com ponto de milhar; PDF do relatório salvo dos indicadores para baixar; prévia da régua fácil de achar ("nada foi enviado"); o "enviar agora" da régua virou a P-211b) | `test/211-b-impressos-bi-regua.test.js` |
| **P-206c** | 23/12/2026, frente 211 ("Abrir esta tela" do Manual espera o módulo e as abas que chegam depois) | `public/manual.js`, `test/211-c-manual-abrir.test.js` |
| **P-206f** | 23/12/2026, frente 211 (duas causas corrigidas: um teste e o apoio dos testes de ponta a ponta abriam o banco sem pasta temporária; trava nova) | `test/e2e-servidor.js`, `test/211-e-testes-pasta-temporaria.test.js` |
| **P-206g** | 23/12/2026, frente 211 (conferência do selo "Sem acesso" do Manual com a atendente padrão no repositório) | `test/211-d-manual-selo.test.js` |
| **P-205b** | 23/12/2026, frente 211 (as duas regras de estilo corrigidas na origem e o contorno removido) | `public/css/financeiro.css`, `public/css/pessoas.css`, `test/205-b-telas.test.js` |
| **P-201b** | 23/12/2026, frente 211 (nome comum ao lado dos identificadores de integração (avisos automáticos, variáveis de modelos, permissões do Dropbox, eventos dos webhooks)) | `test/211-f-nome-comum.test.js` |
| **P-189b** | 23/12/2026, frente 211 (esperas fixas dos testes trocadas por espera de condição) | `test/apoio-espera.js`, `test/211-g-*.test.js` |
| **P-189c** | 23/12/2026, frente 211 (testes de troca de senha validados em datas futuras, com o relógio simulado alcançando o banco) | `test/apoio-relogio.js`, `test/211-g-*.test.js` |
| **P-170-07** | 23/12/2026, frente 211 (regra do dígito verificador da chave da nota confirmada no Manual de Orientação do Contribuinte 7.0 (Portal da NF-e); o código já seguia a regra) | `test/211-h-chave-nfe.test.js` |
| **P-211a** | 23/12/2026, frente 214 (caminho de tela para o rascunho da conta a pagar da multa já cobrada: Faturamento › Rascunhos e ficha da multa) | `src/faturamento-completo.js`, `public/frente-214.js`, `test/214-b-multa-conta-pagar.test.js` |
| **P-211c** | 23/12/2026, frente 214 (telefone, nome e site lidos do cadastro da empresa; o texto antigo é só o valor de partida) | `src/core/dados-empresa-214.js`, `docs/EMPRESA-DADOS-214.md`, `test/214-a-empresa-robo.test.js` |
| **P-211d** | 23/12/2026, frente 214 (Auditoria em português, com teste que falha se surgir ação, entidade ou campo sem nome) | `src/core/auditoria-rotulos-214.js`, `test/214-e-auditoria-rotulos.test.js` |
| **P-211e** | 23/12/2026, frente 214 (investigado: não é defeito; setor sem opções devolve "Opção inválida" e o menu, por desenho; a troca da frase virou a P-214a) | `test/214-a-empresa-robo.test.js`; Manual, Ajustes › Setores e robô |
| **P-209e** | 23/12/2026, frente 214 (clientes com "Carregar mais" e exportação completa; Financeiro avisa a lista cortada e exporta tudo; leitores de CSV escolhem o separador pela primeira linha) | `src/core/csv-separador.js`, `test/214-c-*.test.js`, `test/214-d-*.test.js` |
| **P-209i** | 23/12/2026, frente 214 (inadimplência dos indicadores soma os títulos migrados, com a conta explicada na tela; diferença para a Diretoria documentada) | `src/bi.js`, `docs/BI.md` |
| **P-210b** | 23/12/2026, frente 214 (as duas rotas respondem com o código de "sem permissão") | `test/214-f-acesso.test.js` |
| **P-210g** | 23/12/2026, frente 214 (o teste antigo de segurança de rotas roda pelo servidor sem rede) | `test/seguranca-rotas.test.js` |
| **P-189d** | 23/12/2026, frente 213 (as 47 datas simuladas que faltavam rodaram a suíte inteira sem falha; 60 de 60) | relatório da frente 213; scripts/testes-em-datas.mjs |
| **P-212c** | 23/12/2026, frente 215 (Faturas, Pedidos, Multas, Ordens de serviço, Inadimplentes, Contratos, Relatório de atendimento e Rateio avisam "Mostrando X de Y"; o que sobrou virou P-215a) | test/215-a-listas-teto.test.js |
| **P-212d** | 23/12/2026, frente 215 (trava no "Atualizar" da caução; CSV do Financeiro registrado na auditoria; trava entre processos só descrita, por decisão) | test/215-b-travas-auditoria.test.js |
| **P-212e** | 23/12/2026, frente 216 (sete consultas de 0,3–1,7 s para 70–215 ms e portal do proprietário abaixo de 30 ms, na máquina de desenvolvimento, com resposta idêntica; Contabilidade e Portal ensaiados com volume) | docs/DESEMPENHO-216.md; test/216-a |
| **P-213e** | 23/12/2026, frente 216 (cifra, envio e restauração do banco em fluxo, mesmo formato de arquivo) | test/216-b-cifra-fluxo.test.js |
| **P-206e** | 23/12/2026, frente 217 (as 300 imagens do Manual abertas em tamanho real: 177 certas, 49 com legenda corrigida, 52 recapturadas, 22 com problema registrado) | docs/MANUAL-IMAGENS-217.md |
| **P-214b** | 23/12/2026, frente 217 (conferidor separa ênfase de regra de nome de tela; 64 falsos "não achado" zerados, 2 eram erro do Manual e foram corrigidos) | scripts/manual-conferir-enfase.json; test/217 |
| **P-206d** | 23/12/2026, frente 217 (45 telas vazias ganharam dados fictícios; o que sobrou virou P-217a e P-217b) | scripts/manual-capturas-dados.mjs |
| **P-215a** | 23/12/2026, frente 219 (26 listas a mais avisam "Mostrando X de Y"; o que sobrou virou P-219a) | test/219-b-demais-listas-teto.test.js |
| **P-215b** | 23/12/2026, frente 219 (filtro de unidade na consulta em Pedidos, Contratos, Multas, Ordens de serviço, Abastecimentos e Pedágios: a pessoa restrita vê e conta todos os registros das suas unidades) | test/219-a-escopo-e-acento.test.js |
| **P-215c** | 23/12/2026, frente 219 (procura sem acento em Pedidos, Contratos, Faturas, Recibos, Multas, Ordens de serviço, Abastecimentos e Pedágios) | test/219-a |
| **P-215d** | 23/12/2026, frente 219 (medido com a base grande: nada acima de 0,5 s; nenhum índice necessário) | docs/ENSAIO-CARGA-212.md, seção "Frente 219" |
| **P-217c** | 24/12/2026, frente 218 (13 defeitos de tela corrigidos e 2 confirmados como efeito da captura; o 16º era o nome do Compliance no Manual, também acertado) | test/218-a, 218-b, 218-c; docs/MANUAL-IMAGENS-217.md |
| **P-219a** | 24/12/2026, frente 221 (Conversas, fila de decisões, A faturar, Fechamentos, Mapa de reservas, Carteira, Tarefas, Documentos e outras: 77 de 115 consultas avisam, 7 são painel por desenho, 3 não têm tela; as 28 que sobraram viraram P-221a) | test/221-a-listas-prioritarias.test.js; test/221-b-demais-listas.test.js |
| **P-218a** | 24/12/2026, frente 220 ("Abrir esta tela" alcança as abas quando a janela troca a barra por seletor no celular; 254 de 254 atalhos em 1366, 390 e 360 de largura) | test/220-a-manual-e-nomes.test.js; docs/MANUAL.md |
| **P-218b** | 24/12/2026, frente 220 (telas conferidas; citação de arquivo em Contabilidade › Fechamento, campo sem rótulo na venda e opções espremidas em Cadastros LOCAVIA corrigidos; falta de permissão mostra o nome, não o código) | test/220-a-manual-e-nomes.test.js |
| **P-219b** | 24/12/2026, frente 220 (procura e período em Fleet › Medições, Rascunhos e faturas e Governança › Reuniões) | test/220-b-listas.test.js |
| **P-219c** | 24/12/2026, frente 220 (totais de Abastecimentos, Pedágios e Custos do jurídico somados no banco quando a lista é cortada) | test/220-b-listas.test.js |
| **P-219d** | 24/12/2026, frente 220 (procura sem acento em RH, jurídico, patrimônio, compras, Fleet, lançamentos contábeis e Qualidade) | test/220-b-listas.test.js |
| **P-217a** | 24/12/2026, frente 223 (os 2 capítulos do Site com imagem; página servida dentro do navegador das capturas, pedidos externos bloqueados; nenhum capítulo sem imagem) | scripts/manual-capturas-roteiro.mjs; test/211-i-manual-imagens.test.js |
| **P-217b** | 24/12/2026, frente 223 (as 17 telas vazias ganharam dado fictício e imagem nova; outras 13 refeitas; 32 abertas uma a uma) | scripts/manual-capturas-dados.mjs; docs/MANUAL-IMAGENS-217.md; test/217-manual-imagens.test.js |
| **P-217f** | 24/12/2026, frente 223 (361 diferenças olhadas: 6 corrigidas no Manual, 96 exceções com motivo, 259 eram alarme falso do conferidor, corrigido) | scripts/manual-conferir.mjs; scripts/manual-conferir-enfase.json |
| **P-221a** | 24/12/2026, frente 222 (as 28 listas restantes: 26 avisam, 2 não têm tela; das 115 consultas, 103 avisam, 5 sem tela, 7 por desenho; filtro de unidade antes do corte em contratos a vencer, fechamentos com pagamento, ordens encerradas, alienação e assistência) | test/222-a; test/222-b; docs/ENSAIO-CARGA-212.md |
| **P-221b** | 24/12/2026, frente 222 (tempos na base grande, nenhum acima de 0,5 s; "falha antes" de test/221-b registrada; 22 telas abertas no computador e no celular com lista cortada) | docs/DESEMPENHO-216.md, seção "Frente 222" |
| **P-221c** | 24/12/2026, frente 222 (procura de Conversas sem acento; descontos e indicações do Marketing na fila das Alçadas informam corte) | test/222-b |
| **P-220a** | 24/12/2026, frente 222 (listas de escolha de cliente e colaborador do Jurídico ignoram acento) | test/222-b |
| **P-222a** | 25/12/2026, frente 224 (causa: consulta preparada a cada par garantia × ordem; preparadas uma vez, tetos com total e aviso; resultado idêntico em volume normal; 1.003 × 606 num carro responde em menos de 0,2 s) | test/224-a-garantia-cruzamento.test.js; docs/DESEMPENHO-216.md |
| **P-222b** | 25/12/2026, frente 224 (Garantias e Carteira com lista cortada vistas no computador e no celular; nova tentativa nos roteiros de ensaio; medição com volume e como pessoa restrita; Origem dos leads de 711 para 135 ms) | docs/DESEMPENHO-216.md, seção "Frente 224" |
| **P-223a** | 25/12/2026, frente 224 (CNPJ e CPF com pontuação, "registro de auditoria", texto de Pendências, botão Marcar origem, "Nova resposta" só com resposta de verdade; o plural da unidade na área do fornecedor depende de o dono republicar o site) | test/224-b-telas.test.js |
| **P-223b** | 25/12/2026, frente 224 (era defeito de tela: resposta atrasada de uma aba escrevia por cima da outra em Cadastros LOCAVIA; cada abertura tem a sua área) | test/224-b-telas.test.js; test/191-locavia-abas.test.js |
| **P-224b** | 25/12/2026, frente 225 (é regra de propósito, decisão P-55: quem é restrito a unidades não vê o Jurídico; a tela e a recusa passaram a explicar o motivo, com o nome da permissão e onde o administrador libera) | test/225-a-acesso.test.js |
| **P-224a** | 25/12/2026, frente 225 (listas medidas com dados; relatório de medições em 0,1 s; atribuição de origem medida em 80 ms e deixada como está) | docs/DESEMPENHO-216.md, seção "Frente 225" |
| **P-219e** | 25/12/2026, frente 225 (Relatório de atendimento com 30.000; RH, Jurídico, Patrimônio, Compras, Recibos e Contabilidade com dados; 45 respostas acima de 0,5 s viraram 2; planilha de Faturas em 0,38 s; sete índices) | src/core/indices-225.js; test/225-b-desempenho.test.js |
| **P-226b** | 25/12/2026, frente 227 (cinco relatórios e quadro de faturas abertos no computador e no celular; corrigido o valor do gráfico de seminovos, que saía dividido por 100, a coluna Total cortada e o detalhe da linha no celular; o QA de telas passou a abrir essas telas; duas imagens no Manual) | test/227-c-telas.test.js; scripts/qa-telas/roteiro.mjs |
| **P-225b** | 25/12/2026, frente 227 (arquivo de medições de 2,3 s para 0,33 s; lista de lotes contábeis de 7,6 s para 0,01 s; inventários e avaliações medidos com volume; 60 de 60 respostas idênticas byte a byte) | test/227-b-desempenho.test.js; docs/DESEMPENHO-216.md |
| **P-210d** | 25/12/2026, frentes 225 e 227 (14 funções com dado ou arquivo restrito conferem pessoa e permissão por dentro; lista fechada de 186 para 172; o exame das demais ficou na P-227a) | test/225-a-acesso.test.js; test/227-a-acesso.test.js |
| **P-227a** | 25/12/2026, frente 228 (163 das 305 imagens do Manual refeitas; eixo do gráfico de barras mostra só as marcas que cabem no celular; 55 funções de acesso examinadas uma a uma e nove passaram a conferir pessoa e permissão por dentro; o que sobrou foi para P-228a e P-228b) | test/228-a-acesso.test.js; test/228-b-grafico.test.js; test/228-c-manual.test.js; docs/ACESSO-FUNCOES-228.md |
| **P-228a** | 25/12/2026, frente 229 (as 117 funções examinadas uma a uma: 23 já conferiam, 12 auxiliares, 7 do Lion por regra, 75 passaram a conferir pessoa e permissão por dentro — 21 delas de operação financeira, contratual ou de acesso; lista fechada de 166 para 93; ordem fixa nas duas capturas do Manual e desempate na tela de Pedidos de reserva) | test/229-a-acesso.test.js; test/229-b-ordem.test.js; docs/ACESSO-FUNCOES-229.md |
| **P-229a** | 25/12/2026, frente 230 (mapa dos 156 pontos que chamam as 75 funções; nove funções com teste de dados válidos; importação da listagem do portal exige administrador por dentro; ensaios rodados de novo sem recusa nova; o que sobrou foi para P-230a) | test/230-a-nove.test.js; test/230-b-operacoes.test.js; test/230-c-mapa.test.js; docs/ACESSO-CHAMADAS-230.md |
| **P-230a** | 25/12/2026, frente 231 (sete operações, venda de veículo, alienação e aprovação de rascunho exercitadas pela rota sem defeito achado; o alerta de multa do ensaio do mês está certo e passou a ser esperado; conferência de retenção do ensaio de desastre vale em qualquer data; dez funções exigem permissão por dentro; o que sobrou foi para P-231a) | test/231-a-operacoes.test.js; test/231-b-doze.test.js; test/231-c-rotacao.test.js; docs/ACESSO-OPERACOES-231.md |

## Histórico por frente

Texto original de cada frente, preservado como foi escrito (só os títulos desceram um nível). **A situação que vale é a das listas acima**: uma linha escrita aqui como "aberta" pode já estar resolvida.

### Pendências iniciais (P-01 a P-23)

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

### Novas pendências da onda 1 das frentes (19/12/2026)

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


### Pendências das frentes 167–173 (21/12/2026)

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

### Pendências das frentes 176–178 (22/12/2026)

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

### Frente 181 — segunda parte da revisão (22/12/2026)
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

### Frente 182 — decisões delegadas, segunda rodada (22/12/2026)
- P-182a (dono): a decisão da carteira não pôde ser aplicada — o sistema não tem restrição de carteira. Definir quem só enxerga a própria carteira (permissão, perfil ou marca no usuário) para aplicar no CRM inteiro, incluindo acordos, taxa administrativa, ficha e dados de origem da migração. P-181d e P-180f continuam abertas.
- P-182b (dono): acordo de diária fixa por categoria ou para todas as categorias compara com a MAIOR diária de tabela alcançada — confirmar.
- P-182c (dono): crédito avulso sem nenhuma cobrança sugerida no fechamento conta como 100% de desconto — confirmar.
- P-182d (dono/financeiro): fatura ANTECIPADA do master cancelada só desfaz o adiantamento se ele ainda não foi abatido em outra fatura; se já foi, fica só o aviso no histórico — decidir o tratamento.
- P-182e (dev): o importador da migração grava dias de débito/débito automático direto na tabela, fora da nova conferência — avaliar.
- P-182f (dono) ✅ RESOLVIDA na frente 184: vistoria não tem assinatura do cliente, PDF/laudo nem cobrança de avaria (só o nome de quem acompanhou e o resumo pelo WhatsApp) — o dono decide se quer.
- P-182g (dev) ✅ RESOLVIDA na frente 184: no celular, Frota › Checklist (tabela mais larga que a tela) e a lista de vistorias da ficha do carro (colunas Fotos e Checklist cortadas).

### Frente 183 — regional, receita de reserva e tarifa por calendário (22/12/2026)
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

### Frente 184 — vistoria: assinatura, laudo em PDF e rascunho de avaria (22/12/2026)
- P-184a (jurídico): revisar a frase da assinatura da vistoria ("Declaro que acompanhei a vistoria e confiro o estado do veículo descrito acima.") e dizer se a assinatura na tela basta como prova.
- P-184b (jurídico/DPO): prazo de guarda da assinatura e do documento informado. Hoje são apagados na anonimização; fotos e nome do condutor na vistoria não são tocados.
- P-184c (dono): avarias de locação RAC continuam só pelo fechamento da locação, ou também podem virar rascunho pela vistoria?
- P-184d (dev): risco de cobrar duas vezes a mesma avaria quando a devolução gera rascunho e o encerramento do fleet-master lança avaria manual — hoje só há aviso na tela; falta a trava.
- P-184e (dev): "sharp" não é dependência declarada; sem ele as miniaturas do laudo entram sem redução.
- P-184f (operação): testar "Enviar PDF pelo WhatsApp" com o WhatsApp real de uma empresa (só testado com remetente simulado).

### Frente 186 — reauditoria LOCAVIA × SAL e cadastros que faltavam (22/12/2026)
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

### Frente 187 — as 16 lacunas restantes das telas do LOCAVIA (22/12/2026)
- P-186i: ✅ resolvida pela frente 187 (16 itens construídos; docs/LOCAVIA-187.md).
- P-187a (terceiro, SMTP P-10): enviar por e-mail a requisição de compra e a carta de multa direto do sistema. Hoje gera PDF e texto.
- P-187b (dev, melhoria): levar o registro da forma de pagamento para dentro da própria tela de fechamento da locação (hoje fica em Cadastros LOCAVIA › Contratos e encerramento).
- P-187c (dono, deploy do site): republicar o site pelo terminal da VPS; sem isso a aba "Requisições" do fornecedor não aparece na área do fornecedor.
- P-187d (dono, opcional): aplicar tarifa de balcão por canal automaticamente ao Lion e ao site. Hoje só uma pessoa escolhe na cotação.
- P-187e (dev): a tabela-resumo de docs/COMPARATIVO-LOCAVIA-SAL.md está 2 linhas abaixo da contagem real de "Coberto"; recontar.
- P-187f (dono, aviso à oficina): "exigir etapas do orçamento" e "implemento acompanha o trator" entram LIGADAS (padrão LOCAVIA); o "Gerar compra" da OS passa a exigir as datas de orçamento solicitado e recebido. O administrador desliga em Cadastros LOCAVIA › Ordens de serviço.
- P-187g (dev, corrigido antes de publicar): a frente 187 passou a entregar a área da aba a todas as abas do módulo e a aba Tabelas pedia uma tabela inexistente (404). Pego pelo QA de telas; corrigido em public/locavia-186.js. Falta um teste automático de tela para isso.

### Manual da plataforma — frentes 185, 188 e 190 (22/12/2026)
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

### Frente 189 — estabilidade da suíte de testes (22/12/2026)
- P-189a (dono, configuração do servidor — precisa de autorização): o atualizador do servidor não tenta de novo depois de um build que falha; qualquer instabilidade residual custa uma publicação até o próximo commit. Decidir se deve tentar de novo.
- P-189b (dev): testes com esperas fixas curtas que passaram sob carga, mas podem falhar em servidor muito mais lento — crm-segmentos (6,5 s), frente142-painel (3,3 s), integracoes-testar (2 s), robot/manutencao/inatividade (4 s), atendimento-canais, wa-meta, portal, 154-varredura-rotas (8 s por rota).
- P-189c (dev): 176-e2e-senha e 176-sistema não foram validados em datas futuras (a data da troca de senha vem do relógio do banco, que a simulação não troca).
- P-189d (dev): virada do dia amostrada em três pontos por arquivo; suíte validada em 11 datas simuladas (até 06/2030) e o subconjunto de calendário em 51 — não é o ano todo.
- P-189e (dev, corrigido): a suíte passaria a falhar em 01/01/2027 (frente150-apolice-coletiva, 177-ensaio-migracao) e em outras datas; corrigido com relógio fixo (test/apoio-relogio.js) e datas relativas.

### Frentes 191, 192 e 193 (22/12/2026)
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

### Frente 196 — restrição por carteira e auditoria do catálogo (22/12/2026)
- P-182a ✅ resolvida (parte "não altera"): restrição por carteira criada, desligada por padrão. P-181d, P-181f e P-181j ✅ (as duas últimas conferidas, sem defeito).
- P-196a (dev — a decisão do dono de 22/12 já diz "não vê nem altera"): esconder clientes de outra carteira na LEITURA (lista, busca, 360º, dados de origem da migração — P-180f). Hoje o restrito vê, mas não altera.
- P-196b (dono): ligar a restrição em Clientes › Tabelas e regras › Restrição por carteira e marcar quem é restrito; confirmar se notas, documentos e oportunidades do cliente de outra carteira continuam abertos ao atendimento.
- P-196c (dev): esconder Editar e os botões de alteração da ficha para quem está restrito (hoje aparece o selo e o servidor recusa).
- P-196d (dono): SMTP por CNPJ — decidir se é necessário (hoje o SMTP é por pessoa).
- P-196e (dev): feriado estadual de MT sem ato oficial conferido (src/core/horas-uteis.js); conferir fonte oficial e cadastrar.
- P-196f (dev, baixa): política de estilos sem "unsafe-inline" (grande, baixo ganho).

### Frente 195 — escopo de unidade nos relatórios, textos de tela e trava de avaria (22/12/2026)
Resolvidas: P-193a (relatórios do BI respeitam a unidade de quem pede; relatório sem unidade é recusado ao restrito com mensagem), P-193b (favorito, salvo e agendado guardam a regional), P-192c/d/e (códigos internos fora da tela, caução, Decidir, busca da OS), P-191a (trava de avaria cobre carro substituído e confirmação simultânea).
- P-195a (dono, média): o painel do gestor e o cartão-resumo de orçamento somam a empresa toda para o usuário restrito nos cartões de jurídico, contabilidade, fiscal, orçamento e precificação (regra explícita antiga no código). Manter ou bloquear como nos relatórios?
- P-195b (dono, baixa): com carro substituído no Fleet, a trava de avaria é por contratinho (um rascunho de avaria de qualquer carro do contratinho impede avaria no encerramento). Passar a ser por carro?
- P-195c (dev, baixa): conferir pela tela o que a frente não exercitou — favorito com regional, Decidir da troca, caução no cartão (depende do Asaas), aviso de fornecedor repetido; confirmar que os registros de decisões (src/decisoes-172.js / 178) não aparecem em tela com código interno.
- P-195d: RESOLVIDA em 22/12 — o roteiro do QA passou a percorrer o seletor de abas no celular (236 telas no celular na conferência da frente 198).

### Frente 197 — restrição por carteira na leitura (22/12/2026)
Resolvidas: P-196a, P-196c, P-180f. A regra continua desligada por padrão; ligada, tem alcance "não vê nem altera" (padrão, conforme a decisão do dono) ou "vê, mas não altera". Regra e varredura de rotas em docs/CARTEIRA-RESTRICAO.md.
- P-197a (dono): BI/faturamento por cliente, painel executivo, filas da governança, LGPD/conformidade e inadimplência NÃO filtram por carteira (telas de gestão com permissão própria). Devem filtrar?
- P-197b (dev): conferir a carteira ao trocar o cliente de uma reserva já existente.
- P-197c (dev): revisar o vínculo de cliente por código em sinistros, assistência, cadastro-locavia e fleet-master, e a indicação de marketing.
- P-197d (dono): o restrito por carteira fica sem a ferramenta de migração (decisão conservadora da frente). Confirmar.
- P-197e (dono): confirmar a fronteira do balcão — registros existentes continuam visíveis com o nome do cliente; pedido novo para cliente de outra carteira é recusado dizendo de quem é a carteira.
- P-197f (dev): a abertura recusada de ficha escondida não gera auditoria (para não distinguir de cliente inexistente); avaliar registro interno.

### Frente 198 — imagens das telas no Manual (22/12/2026)
Resolvida: P-185c (79 imagens das telas reais, com dados fictícios, nos capítulos mais usados).
- P-198a (dev, média): Faturamento › A faturar (origem "Contratos RAC encerrados") mostra na coluna Período o número interno da data (ex.: 1798214400 → 1798560000) em vez de dd/mm/aaaa. Corrigir e depois incluir a captura dessa tela no Manual.
- P-198b (dev, baixa): ao mudar uma tela, refazer as imagens do módulo com `node scripts/manual-capturas.mjs <módulo>`; capítulos ainda sem imagem (Funil de clientes, Rascunhos do Fleet e os módulos fora da lista) ganham captura quando houver dado de exemplo que preencha a tela. As três imagens do próprio Manual foram tiradas antes de os capítulos terem imagens.
- P-198c (dev, avaliar): o banco novo nasce com a pessoa jurídica real da SAL (CNPJ, telefone e e-mail) cadastrada; ambientes de demonstração e de captura precisam sobrescrever, como faz scripts/manual-capturas-dados.mjs.
- P-198d (dev, baixa): a pesquisa do Manual não busca no texto das legendas das imagens.

### Frente 199 — datas cruas, carteira nos vínculos e textos de decisão (22/12/2026)
Resolvidas: P-198a (Período em dd/mm/aaaa; varredura de datas cruas em telas e exportações), P-197b (troca do cliente de reserva existente confere a carteira), P-197c (vínculo de cliente em sinistros, assistência, carro reservado, contrato master e indicação), parte de P-195c (tarefas criadas pelo sistema sem código interno).
- P-199a (dono): indicação registrada pelo código IND-XXXXX não é recusada quando o indicador é de outra carteira (a resposta sai sem o nome dele). Manter ou recusar?
- P-199b (dono): na lista de indicações, o restrito vê a indicação em que só um dos lados é da carteira dele, com o outro lado como "Cliente de outra carteira". Manter ou esconder a linha inteira?
- P-199c (dev, baixa): a varredura de datas foi estática; conferir em tela os PDFs e as telas não exercitadas (multa › Defesa/recurso, Fechamentos LOCAVIA, Reajustes). Históricos antigos da alienação continuam com AAAA-MM-DD no texto já gravado.
- P-199d (dev, baixa): não há tela para cadastrar o e-mail do setor de compras (só API).
- P-199e (registro): a migração 199_tarefas_decisao_texto reescreve a descrição de até 6 tarefas criadas pelo sistema em produção (só as não editadas; texto anterior guardado na auditoria).
- P-199f (dev, baixa): o campo "carro reservado para cliente" não tem tela; a regra de carteira vale só pela API.

### Frente 200 — homologação pela tela das frentes 195–199 (22/12/2026)
Resolvidas: P-195c (restou só a caução no cartão, que depende do Asaas), P-199c, P-199d (tela do e-mail do setor de compras), P-196e (feriado estadual de MT conferido: Lei Estadual 7.879/2002 — 20/11, que já é nacional; nada a cadastrar).
- P-200a (dono): Sinistro — o formulário preenche sozinho o CPF de quem está com o carro; se esse cliente é de outra carteira, o servidor recusa o vínculo e a pessoa restrita precisa apagar o CPF. Aceitar esse vínculo herdado ou continuar recusando?
- P-200b (dev, baixa): Compliance › Auditoria (tela e exportação) mostra o detalhe em formato técnico, com datas AAAA-MM-DD e nomes internos; traduzir para leitura comum.
- P-200c (dev, baixa): telefones sem máscara em Cadastros LOCAVIA › Pessoas, detalhe do pedido e busca global.
- P-200d (dev, baixa): códigos internos restantes em tela — "rent_fechamento" (Contabilidade › Gerar do Financeiro), nomes de tabela na nota da gestão do Lion, "aguardando_qr" (Transmissão); Fiscal pede competência como "AAAA-MM".
- P-200e (dev, baixa): pergunta com campo de data e hora no padrão de janelas; estrela "☆ Favoritar" não reflete o favorito aberto no hub de relatórios.
- P-200f (QA): exportações não exercitadas por falta de dado (recibo, medição do Fleet, impressos de sinistro/venda, licenciamento devido, razão contábil) e caução no cartão com Asaas.
- P-200g (dev, baixa): Assistência 24h abre chamado sem vínculo ao cadastro do cliente (só placa/telefone/nome); avaliar ligar ao cadastro, o que traria a regra de carteira junto.

### Frente 201 — leitura comum nas telas (22/12/2026)
Resolvidas: P-200b (Auditoria em leitura comum), P-200c (telefone com máscara nas telas), P-200d (códigos internos), P-200e (estrela do favorito e pergunta com data e hora).
- P-201a (dono, baixa): "Ver detalhe técnico" da Auditoria aparece para todos com "Segurança: ver"; decidir se fica só para o administrador.
- P-201b (dev, baixa): identificadores que continuam em tela por serem literais de integração ou modelo (eventos dos Webhooks de saída, variáveis dos modelos, escopos do Dropbox, coluna codigo_referencial); avaliar um nome comum ao lado.
- P-201c (dev, baixa): exportações CSV/PDF com telefone sem máscara (Pessoas do LOCAVIA e outras) e rótulos de permissão com o número da frente na planilha da matriz.
- P-201d (dev, baixa): ampliar o dicionário de ações da auditoria (ações sem nome próprio saem com texto derivado, às vezes sem concordância) e incluir o tipo data+hora no guia vivo.
- P-201e (QA): o campo nativo de data e hora segue o idioma do aparelho; conferir em aparelho em português.

### Frente 203 — documentos por e-mail, Assistência ligada ao cliente, migração e rentabilidade por unidade (22/12/2026)
Resolvidas: P-186h, P-187a, P-200g, P-182e, P-183l, P-179b, P-199f.
- P-203a (dono): "esqueci minha senha" para a equipe — hoje só o administrador troca; decidir se haverá recuperação sozinha e o canal.
- P-203b (dev): a carta de multa enviada por e-mail não entra em histórico próprio da multa.
- P-203c (dev): a ficha do carro transborda na horizontal a 390 px (anterior à frente 203).
- P-203d (dono): mostrar ou não o "adiantamento de clientes" no painel de indicadores.
- P-203e (operação): com o e-mail de envio configurado, fazer um envio real de cada um dos cinco documentos.

### Frente 204 — homologação do envio de documentos por e-mail e fichas no celular (22/12/2026)
Resolvidas: P-203b (cartas enviadas na ficha da multa), P-203c (fichas sem transbordo no celular), P-179d (relatório da contabilidade no celular), P-193e (PDF e e-mail da reserva conferidos).
Continuam abertas, com situação atualizada: P-184e (componente das miniaturas não declarado; nada instalado), P-198b (sete imagens novas no Manual; faltam os demais capítulos).
- P-204a (dev, baixa): links de texto dentro de janelas com 32 px de toque no celular (regra antiga da folha de estilo geral).
- P-204b (dev, baixa): nome interno da empresa ("Empresa principal") ainda usado em documentos da Frota, do RH e do painel executivo.
- P-204c (dono): mostrar ou esconder o "Total estimado" no pedido de cotação enviado ao fornecedor.
- P-204d (QA): incluir a medição a 390 px e 360 px no roteiro de QA e repetir em aparelho real.

### Frente 205 — QA de telas no repositório e o que ele achou (23/12/2026)
Resolvidas: P-204d (roteiro de QA em `scripts/qa-telas/`), P-204a (links de texto com 40 px), P-204b (nome fantasia nos documentos e telas), P-198c (banco de demonstração com `ZAPDESK_DEMO=1`).
Continua aberta, com situação atualizada: P-198b (três imagens refeitas com dados; faltam os demais capítulos).
- P-205a (dono, teste): repetir num celular de verdade a conferência das fichas (a parte do P-204d que o navegador automatizado não cobre).
- P-205b (dev, baixa): corrigir na origem as duas regras de estilo contornadas em `public/css/205.css` (caixa de marcar em RH e Jurídico; largura da janela do Financeiro).

### Frente 207 — ensaio geral de um mês de operação (23/12/2026)
Seis defeitos corrigidos (207-01 a 207-06; ver docs/ENSAIO-GERAL-207.md). Dúvidas de regra, sem alteração:
- P-207a (dono): validade de 48 h da aprovação derruba reserva feita com antecedência quando não há pagamento online.
- P-207b (dono): atraso além da tolerância cobra diária inteira + km + proteção; não há hora extra no RAC.
- P-207c (dono): base da taxa administrativa de 20% no fechamento.
- P-207d (dono): receita do Fleet fora da rentabilidade por carro; critério de receita por vencimento.
- P-207e (dono/contador): combustível e peças do estoque não chegam à Contabilidade.
- P-207f (dono): recibo parcial de fatura não escolhe conta do Caixa.
- P-207g (dono): caução em dinheiro não movimenta o Caixa.
- P-207h (dono): contrato continua ativo quando o pedido vence ou é no-show.
- P-207i (dono): pedido com entrega no endereço fica sem unidade.
- P-207j (dono): BI e Diretoria mostram "inadimplência" com contas diferentes.
- P-207k (dono): revisar os perfis prontos.
- P-207l (dono): ocupação conta o dia de retirada e o de devolução.
- P-207m (dev, baixa): o ensaio não confere PDF nem parcelamento, e não exercita pagamento online.

### Frente 206 — Manual conferido na tela (23/12/2026)
Resolvida: P-198b (imagem em 267 de 278 capítulos). P-185b continua aberta só na parte que depende das pessoas de cada área.
- P-206a (dono): perfil pronto "Balcão" sem a permissão de registrar saída, devolução e vistoria.
- P-206b (dono): não há perfil pronto de Compras nem de Faturamento.
- P-206c (dev, baixa): "Abrir esta tela" na primeira abertura do módulo Qualidade.
- P-206d (dev, baixa): 11 capítulos sem imagem e telas fotografadas com lista vazia.
- P-206e (dev, baixa): revisar as legendas das 203 imagens novas.
- P-206f (dev, baixa): teste que cria a pasta `data/` na raiz.
- P-206g (dev, avaliar): conferência do selo "Sem acesso" no repositório.

### Frente 208 — segunda parte do ensaio: pagamento online, virada do ano e perfis (23/12/2026)
Cinco defeitos corrigidos (208-01 a 208-05; ver docs/ENSAIO-GERAL-208.md). Resolvida: P-207m. P-207k atualizada com a tabela de perfis e a proposta de sete itens.
- P-208a a P-208i, P-208k, P-208l, P-208m (dono): dúvidas de regra do pagamento online, do parcelamento, do reajuste e da simulação de fechamento; nada alterado.
- P-208j (dev): alerta para multa repassada sem conta a pagar ao órgão.
- P-208n (dev, baixa): régua sem "enviar agora", indicadores sem PDF para baixar, DRE impressa sem ponto de milhar.
- Pagamento online entra como receita na data do pagamento, sem usar a conta de adiantamentos: segue com o contador (P-54).

### Frente 209 — ensaio da migração com base grande (23/12/2026)
Seis defeitos corrigidos (ver docs/ENSAIO-MIGRACAO-209.md). Resolvida: P-179c.
- P-209a, P-209b, P-209c, P-209d, P-209f, P-209g (dono): dúvidas de regra da migração; nada alterado.
- P-209h (equipe): completar a CNH na primeira locação do cliente migrado.
- P-209e, P-209i (dev): lista de clientes e Financeiro com muitos registros; inadimplência do painel com títulos migrados.
- O layout real do LOCAVIA continua não confirmado (P-23, P-04): a lista do que conferir quando o arquivo chegar está na seção 9 do documento.

### Frente 210 — auditoria de acesso (23/12/2026)
Nove falhas corrigidas (2 altas, 4 médias, 3 baixas; nenhuma crítica; ver docs/AUDITORIA-ACESSO-210.md).
- P-210a, P-210c, P-210e (dono): busca de origens por unidade, o que o atendente vê dos colegas, SVG em anexos.
- P-210b, P-210d, P-210f, P-210g (dev): código de resposta de duas rotas, reforço das funções que dependem da rota, erros das rotas de máquina, teste que chama o PNCP.

### Frente 211 — pendências de desenvolvimento (23/12/2026)
Resolvidas: P-208j, P-208n, P-206c, P-206f, P-206g, P-205b, P-201b, P-189b, P-189c, P-170-07. Atualizadas e ainda abertas: P-206d, P-206e, P-189d, P-170-02.
- P-211b (dono): régua de cobrança com "enviar agora".
- P-211a, P-211c, P-211d, P-211e (dev): multa cobrada sem caminho para a conta a pagar; telefone e marca fixos no código; termos em inglês na Auditoria; menu do robô no chat do site.
- Avaliadas, sem alteração: P-197f (recomendação: registro interno visível só a administrador, com o "sim" do dono) e P-196f (recomendação: não fazer agora).

### Frente 214 — pendências de desenvolvimento restantes (23/12/2026)
Resolvidas: P-211a, P-211c, P-211d, P-211e, P-209e, P-209i, P-210b, P-210g. Atualizadas e ainda abertas: P-210d, P-206d, P-206e.
- P-214a (dono): frase do robô quando o setor escolhido não tem opções.
- P-214b (dev, baixa): frases em negrito do Manual que não são nome de botão.

### Frente 212 — uso simultâneo e carga (23/12/2026)
Defeitos corrigidos: caução do cartão capturada ou liberada em dobro, cobrança cancelada em dobro, ficha gravada por cima em silêncio, procura do Financeiro e totais do extrato limitados a 1.000 (ver docs/ENSAIO-CARGA-212.md).
- P-212a, P-212b (dono): aviso de ficha alterada; trava do número do contrato.
- P-212c, P-212d, P-212e (dev): listas com teto sem aviso; travas que faltam; consultas de 0,4 a 0,8 s.

### Frente 213 — restauração da cópia de segurança e datas (23/12/2026)
Defeitos corrigidos: cópia sem cifra truncada era "restaurada" e deixava banco quebrado; restaurar arquivos terminava com sucesso sem abrir nenhum; chave 2 saía errada no arquivo de chaves quando vinha da variável do servidor; servidor religado com a chave errada não avisava; banco acima de 150 MB não subiria ao Dropbox; cópia do dia danificada travava os backups seguintes (ver docs/ENSAIO-DESASTRE-213.md).
- P-189d resolvida.
- P-213b, P-213d (equipe), P-213c (dono): repetir o roteiro em servidor de teste; apagar cópias sem cifra; perda máxima de 24 horas.
- P-213a, P-213e (dev): envio em partes contra o Dropbox real; banco inteiro em memória.

### Frente 215 — listas com teto e travas (23/12/2026)
Defeitos corrigidos: exportação CSV de faturas parava em 500; procura e planilha do Relatório de atendimento só olhavam 2.000; filtros "Rateadas" e "Sem rateio" aplicados depois do corte de 1.000; "Atualizar" da caução em dobro; multa de nome com acento não achada.
- P-212c e P-212d resolvidas.
- P-215a a P-215d (dev): demais listas com teto; corte antes do filtro de unidade; procura sem acento; medição com base grande.

### Frentes 216 e 217 — desempenho, cifra em fluxo e imagens do Manual (23/12/2026)
- P-212e, P-213e, P-206e, P-214b e P-206d resolvidas.
- P-216a, P-216b (dev): gravações da Contabilidade e medição em produção; teto de 64 GiB da cifra.
- P-217a, P-217b, P-217c, P-217f (dev) e P-217d (dono): imagens do site, telas vazias, defeitos de tela vistos nas imagens, grafia; texto fixo que cita a SAL.

### Frente 219 — unidade na consulta, procura sem acento e mais listas com aviso (23/12/2026)
Defeito corrigido: pessoa restrita às suas unidades via a lista vazia ou incompleta em Pedidos, Contratos, Multas, Ordens de serviço, Abastecimentos e Pedágios quando a empresa tinha mais registros que o teto (o corte vinha antes do filtro de unidade).
- P-215a a P-215d resolvidas.
- P-219a a P-219e (dev): demais listas com teto; telas sem filtro; totais do alto; procura sem acento no restante; medições que faltam.

### Frente 218 — defeitos de tela (24/12/2026)
- P-217c resolvida; P-217f reduzida à conferência de grafia.
- P-218a, P-218b (dev): atalho do Manual no celular; telas corrigidas pela mesma causa e não olhadas, nomes técnicos que sobraram.

### Frente 221 — aviso de corte nas listas que crescem (24/12/2026)
Defeitos corrigidos: em A faturar, itens já faturados escondiam os que faltavam; pessoa restrita via 0 em Fechamentos, A fechar, Prorrogações, Reservas, Sinistros, Apólices e Garantias quando a empresa passava do teto; filtro de validade dos Documentos aplicado depois do corte; planilha de reservas parava no teto.
- P-219a resolvida; P-221a a P-221c (dev).

### Frente 220 — atalho do Manual no celular e sobras (24/12/2026)
- P-218a, P-218b, P-219b, P-219c, P-219d resolvidas; P-220a (dev).

### Frente 223 — imagens do Manual (24/12/2026)
- P-217a, P-217b, P-217f resolvidas; P-223a, P-223b (dev); P-217d (dono) ampliada.

### Frente 222 — listas restantes e medição (24/12/2026)
- P-221a, P-221b, P-221c, P-220a resolvidas; P-222a, P-222b (dev).

### Frente 224 — teto no cruzamento de garantias e defeitos de tela (25/12/2026)
- P-222a, P-222b, P-223a, P-223b resolvidas; P-224a, P-224b (dev).

### Frente 225 — medições com volume, Contabilidade e leituras com autor (25/12/2026)
- P-224a, P-224b, P-219e resolvidas; P-216a e P-210d reduzidas; P-225a, P-225b (dev).

### Frente 226 — itens parciais do comparativo com o LOCAVIA (25/12/2026)
Comparativo: 221 Coberto, 13 Parcial, 0 Falta, 4 Não confirmado, 36 Depende de terceiro ou do dono = 274.
- P-226a (dono): rever os padrões do reajuste em lote e a base do plano de manutenção.
- P-226b (dev): imagem do Manual e conferência visual dos relatórios novos.
- P-186c, P-186j e P-186e atendidas em parte (reajuste em lote como proposta; faturas do contrato; relatórios de seminovos sem comissão).

### Frente 227 — sobras das frentes 225 e 226 (25/12/2026)
- P-226b, P-225b, P-210d resolvidas; P-227a (dev).

### Frente 228 — imagens do Manual, gráfico no celular e funções de acesso (25/12/2026)
- P-227a resolvida; P-228a (dev); P-228b (dono).

### Frente 229 — funções que paravam na validação antes de olhar o autor (25/12/2026)
- P-228a resolvida; P-229a (dev); P-229b (dono).

### Frente 230 — prova de não-regressão da frente 229 (25/12/2026)
- P-229a resolvida; P-230a (dev). Nenhuma regressão achada.

### Frente 231 — operações sem teste, roteiros de ensaio e permissão por dentro (25/12/2026)
- P-230a resolvida; P-231a (dev). Nenhum defeito de plataforma achado.

