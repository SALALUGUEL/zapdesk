# Manual administrativo — Plataforma SAL

Para o **dono** e para quem for **administrador** da SAL. Explica, em passos numerados, como cuidar dos usuários e das
permissões, das empresas e unidades, das opções que vêm desligadas, das integrações, da verificação em duas etapas
e da auditoria.

> Regra de ouro: tudo o que está aqui se faz **pela tela**. Nenhuma senha, chave ou token deve ser mandado por
> WhatsApp, e-mail ou chat. Mudanças **no servidor** (arquivos de configuração, reinício, DNS, hospedagem) só com a
> autorização expressa do dono.
>
> Onde algo depende de uma conta, contrato ou credencial de terceiros, aparece **"pendente de configuração: …"** com
> o número da pendência em `sal/PENDENCIAS.md`.

---

## 1. Usuários

### 1.1 Criar um usuário
1. Clique em **⚙️** (barra de cima) › aba **Usuários**.
2. No formulário do fim da página, preencha **Nome** (aparece na assinatura das mensagens), **Usuário de login**,
   **Senha** e **Celular/WhatsApp com DDD** (é para esse número que vai o código da verificação em duas etapas).
3. Escolha o perfil: **Atendente** ou **Administrador**. Dê **Administrador** só a quem realmente administra
   (o administrador tem todas as permissões).
4. Clique em **Adicionar usuário**. O usuário entra na empresa de quem o criou.

A senha precisa ter o tamanho mínimo da política (padrão 8 caracteres) e não pode ser uma senha comum
(ex.: `12345678`). A regra vale quando a senha é criada ou trocada, nunca no login.

### 1.2 Trocar senha, desativar, setores
- Na lista de **Ajustes › Usuários** você troca nome, senha, celular, perfil, situação e **setores** (setores vazios =
  vê a fila de todos).
- Trocar a senha de outra pessoa não pede a senha dela, fica na auditoria e **derruba as sessões** dela.
- **Desativar** um usuário derruba as sessões na hora. Ninguém é apagado.
- Cada pessoa troca a própria senha em **Ajustes › Minha senha** (pede a senha atual).

### 1.3 Três jeitos de dar permissões
1. **Colunas em Ajustes › Usuários**: um botão por permissão principal (Aprova reservas, Edita frota, Financeiro,
   Faturamento, Manutenção (OS), Aprova OS, RH, Jurídico, Contabilidade, Fiscal, Orçamento, Integrações, E-mail…).
   Clique em **Não** para virar **✅ Sim**.
   - A coluna **Aprova reservas** liga juntas: aprovar reservas, liberar pagamentos, conferir documentos, emitir
     contratos e ver o painel executivo.
2. **Aba "👥 Quem pode" / "Quem acessa" de cada módulo** (Locações, Relatórios salvos, SAL DOCS, Frota › Renovação e
   venda…): para as permissões que não têm coluna em Usuários.
3. **Perfis** (🛡️ Compliance › **👥 Perfis e acessos**): modelos prontos (Atendente, Comercial, Financeiro, Frota,
   Gestor) ou perfis da empresa. **Aplicar** troca as permissões avulsas da pessoa **exatamente** pelas do perfil
   (fica na auditoria com o antes e o depois). Confira o perfil antes de aplicar.

Para conferir quem tem o quê: 🛡️ Compliance › **👥 Perfis e acessos › Quem tem acesso a quê** (matriz pessoa ×
permissão, com exportação em CSV e Excel). Legenda: 👑 administrador, ✅ avulsa, ☑️ padrão de todo atendente,
🔒 só pessoas.

### 1.4 O que todo atendente já tem
Sem marcar nada, todo usuário **Atendente** tem: ver e criar pedidos de reserva, ver e editar clientes (CRM), ver
documentos dos clientes, ver contratos, ver e atender as solicitações do site e ver a frota.

### 1.5 O Lion (IA) e as permissões "só pessoas" (🔒)
- O Lion só pode **ver reservas, criar pedidos de reserva (aguardando aprovação) e consultar o CRM**.
- As permissões marcadas 🔒 na tabela abaixo (**HUMAN_ONLY**) **nunca** vão para o Lion nem para automações, mesmo
  que alguém tente. São as operações financeiras, contratuais, fiscais, contábeis, jurídicas e de gestão.

### 1.6 Lista completa das permissões
Lista de 21/12/2026, tirada de `src/core/permissions.js` (98 permissões, 85 só de pessoas). Permissões criadas depois
aparecem sempre na matriz "Quem tem acesso a quê" (seção 1.3), que é a lista viva.
A coluna "Sugestão" é um ponto de partida para o dono decidir; não é regra do sistema. O administrador já tem todas.
Pendência relacionada: **P-26** (dar as permissões novas às pessoas; hoje só o administrador usa várias funções).

| Permissão | O que libera | Só pessoas (HUMAN_ONLY) | Sugestão de quem deve ter |
|---|---|---|---|
| `precos.gerenciar` | Editar tabela de preços, proteções e taxas | 🔒 sim | Gerente comercial |
| `reservas.ver` | Ver pedidos de reserva | não | Todo atendente (já vem) |
| `reservas.criar` | Criar cotações e pedidos de reserva | não | Todo atendente (já vem) |
| `reservas.aprovar` | Aprovar, rejeitar ou devolver pedidos de reserva | 🔒 sim | Quem aprova reservas (coluna "Aprova reservas") |
| `pagamentos.liberar` | Liberar o pagamento de um pedido aprovado | 🔒 sim | Vem com "Aprova reservas" |
| `crm.ver` | Ver clientes, funil e lembretes (CRM) | não | Todo atendente (já vem) |
| `crm.editar` | Cadastrar e editar clientes, oportunidades e notas | não | Todo atendente (já vem) |
| `crm.restricao.aprovar` | CRM: aprovar, recusar e encerrar restrições internas de clientes (quem propõe não decide a própria proposta) | 🔒 sim | Pelo menos 2 pessoas da gerência (quem propõe não decide; P-26) |
| `docs.ver` | Ver documentos dos clientes | não | Todo atendente (já vem) |
| `docs.validar` | Conferir (aprovar ou recusar) documentos dos clientes | 🔒 sim | Vem com "Aprova reservas" |
| `contratos.ver` | Ver contratos | não | Todo atendente (já vem) |
| `contratos.emitir` | Emitir, enviar e cancelar contratos | 🔒 sim | Vem com "Aprova reservas" |
| `painel.ver` | Ver o painel executivo (vendas, receita e indicadores) | 🔒 sim | Vem com "Aprova reservas"; gestores |
| `solicitacoes.ver` | Ver as solicitações do site (clientes e fornecedores) | não | Todo atendente (já vem) |
| `solicitacoes.atender` | Atender solicitações do site: responder, mudar status, prazo e responsável | não | Todo atendente (já vem) |
| `fornecedores.aprovar` | Aprovar, reprovar ou bloquear fornecedores | 🔒 sim | Compras |
| `frota.ver` | Ver a frota: veículos, manutenções, com quem está cada carro e pendências | não | Todo atendente (já vem) |
| `frota.editar` | Cadastrar veículos, lançar manutenções, saídas e devoluções, importar planilha | não | Equipe da frota e do pátio |
| `frota.checklist` | Frota: configurar o checklist de vistoria da empresa (itens, obrigatórios e o que aparece para o motorista no portal) | 🔒 sim | Gestor da frota |
| `frota.lote` | Frota: mudar a unidade ou a situação de vários carros de uma vez (ação em lote, com motivo e registro carro a carro) | 🔒 sim | Gestor da frota |
| `frota.vender` | Frota: vender/baixar carro — aceitar proposta de compra, registrar a venda ou outra baixa (perda total, furto, devolução) e a política de renovação | 🔒 sim | Dono ou gestor da frota |
| `licitacoes.ver` | Ver licitações, contratos públicos e certidões da empresa | 🔒 sim | Equipe de licitações |
| `licitacoes.editar` | Cadastrar e alterar licitações, contratos públicos, notas fiscais e certidões | 🔒 sim | Equipe de licitações |
| `financeiro.ver` | Ver o financeiro: cobranças de clientes e pagamentos a fornecedores | 🔒 sim | Financeiro |
| `financeiro.editar` | Lançar, importar, dar baixa e avisar cobranças e pagamentos (aparecem na Minha conta do site) | 🔒 sim | Financeiro |
| `financeiro.negociar` | Aprovar, cancelar e quebrar acordos de dívida, configurar encargos por atraso e a régua de cobrança | 🔒 sim | Gerente financeiro |
| `empresas.gerenciar` | Cadastrar empresas do grupo, CNPJs, sócios, documentos societários e unidades | 🔒 sim | Dono/administrador |
| `faturamento.ver` | Ver faturas, recibos e notas fiscais registradas | 🔒 sim | Financeiro/faturamento |
| `faturamento.emitir` | Emitir e cancelar faturas e recibos, registrar notas fiscais, dar baixa | 🔒 sim | Financeiro/faturamento |
| `manutencao.ver` | Ver as ordens de serviço de manutenção (oficina, orçamento, custos e anexos) | 🔒 sim | Equipe da frota |
| `manutencao.editar` | Abrir e editar ordens de serviço, lançar orçamento, anexos, iniciar, concluir e cancelar | 🔒 sim | Equipe da frota |
| `manutencao.aprovar` | Aprovar ou reprovar orçamentos de manutenção (ordens de serviço) | 🔒 sim | Gestor da frota (outra pessoa, não quem abre a OS) |
| `sinistros.ver` | Ver sinistros e apólices de seguro (valores, terceiros, anexos) | 🔒 sim | Equipe da frota |
| `sinistros.editar` | Registrar e editar sinistros e apólices, anexos, andamento, imobilizar o carro e abrir OS do conserto | 🔒 sim | Equipe da frota |
| `sinistros.decidir` | Decisões com dinheiro em sinistros: registrar aprovação/negativa e indenização da seguradora e cobrar o cliente | 🔒 sim | Gestor ou financeiro |
| `estoque.ver` | Ver o estoque: itens, saldos, custo médio, movimentações e alertas de estoque mínimo | 🔒 sim | Almoxarifado |
| `estoque.movimentar` | Cadastrar itens e locais, lançar entradas, saídas (inclusive em OS), devoluções e transferências, receber compras | 🔒 sim | Almoxarifado |
| `estoque.ajustar` | Ajustar o inventário (com motivo) e autorizar saldo negativo | 🔒 sim | Gestor do estoque |
| `compras.solicitar` | Abrir requisições de compra | 🔒 sim | Quem pede compras |
| `compras.gerenciar` | Cotar com fornecedores, escolher a cotação, emitir e cancelar pedidos de compra | 🔒 sim | Comprador |
| `compras.aprovar` | Aprovar ou reprovar compras (requisições com cotação escolhida) | 🔒 sim | Gestor (não o comprador) |
| `rh.ver` | Ver o RH: lista de colaboradores (sem CPF, salário e dados bancários), férias e afastamentos | 🔒 sim | Líderes de equipe |
| `rh.gerenciar` | RH: dados sensíveis (CPF, salário, dados bancários), documentos, admissão, desligamento, programar férias, afastamentos e ponto | 🔒 sim | RH |
| `rh.aprovar_ferias` | Aprovar ou recusar férias dos colaboradores | 🔒 sim | Dono ou gestor |
| `rh.escalas` | Montar as escalas de trabalho (turnos e folgas); inclui ver o RH sem dados sensíveis | 🔒 sim | Líderes que montam escalas (P-42) |
| `juridico.ver` | Ver o Jurídico: processos, partes, andamentos, audiências, prazos, custos, documentos e modelos | 🔒 sim | Jurídico |
| `juridico.gerenciar` | Jurídico: cadastrar e alterar processos, partes, andamentos, audiências, prazos, custos (acordos e condenações), documentos e modelos | 🔒 sim | Jurídico |
| `contabil.ver` | Ver a Contabilidade: plano de contas, lançamentos, de-para, balancete, DRE, razão e exportação ao contador | 🔒 sim | Contabilidade/financeiro |
| `contabil.lancar` | Contabilidade: criar e lançar lançamentos, gerar rascunhos do Financeiro, estornar, plano de contas e de-para | 🔒 sim | Responsável contábil |
| `contabil.fechar` | Contabilidade: fechar o mês contábil de cada CNPJ (reabrir só o administrador) | 🔒 sim | Responsável contábil |
| `fiscal.ver` | Ver o Fiscal: apuração ESTIMADA por CNPJ, guias pagas, tabelas tributárias, simulação IBS/CBS e calendário de obrigações | 🔒 sim | Financeiro |
| `logistica.ver` | Ver a agenda de entregas e retiradas de veículos (Frota › Entregas e retiradas); o motorista inicia e conclui a própria | 🔒 sim | Frota e motoristas |
| `logistica.gerenciar` | Logística: agendar entregas e retiradas, escolher o motorista, mudar a situação, cancelar e criar a tarefa do motorista | 🔒 sim | Coordenador de logística |
| `assistencia.ver` | Ver a Assistência 24h (Frota › 🆘 Assistência 24h): chamados de pane, acidente, chaveiro e pneu, prestadores, prazos e linha do tempo | 🔒 sim | Plantão e frota |
| `assistencia.atender` | Assistência 24h: abrir chamados (do site, do WhatsApp ou pela equipe), assumir o plantão, despachar prestador, pedir carro reserva, encaminhar para OS/sinistro e registrar mensagens ao cliente | 🔒 sim | Plantão da assistência 24h |
| `orcamento.ver` | Ver o Orçamento: versões, orçado × realizado e centros de custo | 🔒 sim | Gestores |
| `orcamento.editar` | Orçamento: montar e alterar versões em rascunho (linhas, importação, revisão, descarte) e centros de custo | 🔒 sim | Controladoria |
| `orcamento.aprovar` | Orçamento: APROVAR uma versão do orçamento anual (a versão aprovada fica travada) | 🔒 sim | Dono/diretoria |
| `relatorios.ver` | Ver o hub de Relatórios (BI) e exportar CSV/XLSX — cada relatório exige também a permissão do próprio módulo | 🔒 sim | Gestores |
| `relatorios.agendar` | BI: agendar o ENVIO de relatórios salvos por e-mail/WhatsApp (diário, semanal ou mensal) — só para pessoas que podem ver o relatório | 🔒 sim | Gestores |
| `metas.gerenciar` | BI: cadastrar, alterar, copiar e desativar METAS por mês (empresa, CNPJ, unidade ou vendedor) | 🔒 sim | Diretoria ou gerência comercial |
| `precos.ver` | Ver a Precificação: custo por categoria, ponto de equilíbrio, ocupação, sugestões de preço e histórico | 🔒 sim | Gerência comercial |
| `precos.aprovar` | Precificação: alterar as regras e ACEITAR ou rejeitar sugestões de preço (o aceite grava a diária na Tabela de preços) | 🔒 sim | Dono/diretoria |
| `compliance.ver` | Ver o Compliance: matriz de riscos, políticas de retenção e relatório do que passou do prazo, incidentes de segurança/LGPD e quem da equipe tem verificação em duas etapas | 🔒 sim | Dono ou responsável por compliance (P-59) |
| `compliance.gerenciar` | Compliance: cadastrar e revisar riscos, definir políticas de retenção (o sistema só relata; nada é apagado) e registrar incidentes (nada é enviado à ANPD) | 🔒 sim | Responsável por compliance |
| `integracoes.gerenciar` | Central de integrações: ver o status e os logs de todas as integrações e gravar, rotacionar ou revogar credenciais do cofre (o valor nunca volta para a tela) | 🔒 sim | Só o dono/administrador |
| `qualidade.ver` | Ver a Qualidade e treinamento da equipe: trilhas e progresso de todos, registros de capacitação, treinamentos externos e certificados, aceites dos POPs, não conformidades e indicadores | não | RH/qualidade e líderes |
| `qualidade.gerenciar` | Qualidade e treinamento: cadastrar materiais, trilhas, POPs (versões novas), registrar treinamentos externos com certificado e tratar não conformidades (nunca conclui treinamento por outra pessoa) | 🔒 sim | RH/qualidade |
| `licenciamento.ver` | Ver o Licenciamento (só na matriz SAL): licenciados, planos, territórios, indicadores de uso × limites e o relatório do que seria devido | 🔒 sim | Dono (só na matriz) |
| `licenciamento.gerenciar` | Licenciamento (só na matriz SAL): cadastrar e alterar licenciados, planos, territórios, situação e documentos (nenhuma cobrança é gerada) | 🔒 sim | Dono (só na matriz) |
| `patrimonio.ver` | Ver o Patrimônio: bens não veiculares, valor contábil, depreciação, movimentações, termos, inventários e relatórios | não | Administrativo |
| `patrimonio.gerenciar` | Patrimônio: cadastrar e alterar bens e categorias, transferir, anexar, inventariar, dar BAIXA/VENDER e gerar os lançamentos de depreciação (com "Contabilidade: lançar") | 🔒 sim | Administrativo |
| `marketing.ver` | Ver o Marketing: campanhas (investido, link com UTM), cupons e usos, origem dos leads e o relatório de leads, reservas, contratos e receita por origem/campanha | não | Marketing |
| `marketing.gerenciar` | Marketing: cadastrar e alterar campanhas e CUPONS DE DESCONTO, registrar e decidir o uso de cupom (o desconto é só sugerido; a equipe aplica onde couber) e marcar a origem dos leads | 🔒 sim | Marketing |
| `marketing.desconto.aprovar` | Marketing: APROVAR o desconto de cupom e o benefício de indicação (conforme as alçadas; quem registrou não aprova o próprio) | 🔒 sim | Quem aprova cupons pela alçada (P-37) |
| `governanca.alcadas` | Governança: cadastrar os níveis e as REGRAS DE ALÇADA de aprovação (faixa de valor, 1 ou 2 aprovações, autoaprovação) e ver todo o histórico | 🔒 sim | Dono |
| `diretoria.ver` | Diretoria: ver o painel consolidado (grupo e por CNPJ/unidade) e exportar; cada bloco exige também a permissão do módulo de origem | 🔒 sim | Dono/diretoria |
| `email.usar` | E-mail na plataforma: cadastrar a PRÓPRIA caixa de e-mail (IMAP/SMTP), receber, ler e enviar por ela (cada pessoa só vê a própria caixa e as caixas compartilhadas em que o administrador a incluiu) | 🔒 sim | Quem usa e-mail no trabalho |
| `ged.ver` | Documentos da empresa (SAL DOCS): ver o repositório central (contratos com fornecedores, licenças, apólices, laudos, políticas), versões, vencimentos, modelos e a busca única (cada módulo continua exigindo a própria permissão) | 🔒 sim | Administrativo |
| `ged.gerenciar` | Documentos da empresa (SAL DOCS): cadastrar documentos e versões novas, pastas, etiquetas de confidencialidade, arquivar, modelos e gerar PDF, tarefa de renovação e ver a trilha de acesso | 🔒 sim | Administrativo |
| `ged.confidencial` | Documentos da empresa (SAL DOCS): ver e baixar os documentos com etiqueta CONFIDENCIAL | 🔒 sim | Dono/diretoria |
| `atendimento.gerir` | Atendimento (WhatsApp e chat do site): prazos (SLA) e distribuição automática por fila, motivos de encerramento, respostas rápidas por setor e relatório de atendimento | 🔒 sim | Gestor do atendimento |
| `webhooks.gerenciar` | Webhooks de saída: cadastrar URLs que recebem os eventos da plataforma (assinados com HMAC), ver as entregas e reenviar | 🔒 sim | Administrador/TI |
| `fiscal.gerenciar` | Fiscal: alterar tabelas tributárias e tipos de receita, salvar e CONFERIR apurações estimadas, registrar guias pagas e obrigações (nada é transmitido) | 🔒 sim | Responsável fiscal (confere com o contador) |
| `seguranca.ver` | Segurança (093): ver a auditoria da empresa (com filtros e exportação), a matriz de quem tem acesso a quê, os perfis de permissão, as sessões abertas da equipe e quem está bloqueado por tentativas | 🔒 sim | Dono ou responsável pela segurança |
| `lgpd.atender` | LGPD (093): registrar e atender pedidos do titular (acesso, correção, eliminação/anonimização…) com prazo, conferência de identidade e resposta; anonimizar continua só com o administrador | 🔒 sim | Encarregado LGPD (P-29) |
| `locacoes.gerenciar` | Locações: BLOQUEAR e desbloquear vagas do calendário por categoria (manutenção programada, evento, carro separado); o bloqueio tira a vaga da aprovação de reservas | 🔒 sim | Gerente de locações |
| `financeiro.aprovar_despesas` | Financeiro: APROVAR adiantamentos, reembolsos e prestações de contas da equipe (pela alçada; ninguém aprova o próprio) | 🔒 sim | Quem aprova despesas pela alçada (P-43) |
| `locacoes.fechar` | Locações: conferir e FECHAR a locação na devolução (atraso, devolução antecipada, km excedente, combustível, avarias, lavagem) e lançar a conta a receber em aberto no Financeiro; cancelar fechamento | 🔒 sim | Quem confere a devolução (balcão/gerente) |
| `governanca.ver` | Governança: ver reuniões e atas, todo o plano de ação 5W2H, o calendário de obrigações societárias e os indicadores de SLA das aprovações | 🔒 sim | Dono/diretoria |
| `governanca.gerenciar` | Governança: registrar reuniões, escrever e APROVAR atas, criar deliberações/ações 5W2H, cadastrar obrigações societárias e definir o SLA das aprovações | 🔒 sim | Dono/diretoria |
| `empresas.acessos` | Empresas: LIBERAR a um usuário o acesso a outra empresa do sistema (troca de empresa ativa no topo) e retirar o acesso; só na empresa principal | 🔒 sim | Administrador da empresa principal |
| `migracao.ver` | Migração de dados (118): ver os lotes de importação, o relatório por linha, o histórico importado do sistema antigo e a conferência lado a lado | 🔒 sim | Responsável pela migração |
| `migracao.importar` | Migração de dados (118): CARREGAR planilhas, mapear colunas, simular, IMPORTAR e DESFAZER lotes, e informar a continuação da numeração (esta última só com administrador) | 🔒 sim | Responsável pela migração |
| `financeiro.reajustar` | Financeiro: APROVAR (aplicar) ou recusar o reajuste por índice de recorrentes/contratos e ligar/desligar essa opção (125) | 🔒 sim | Dono ou gerente financeiro |
| `governanca.etica` | Governança: TRATAR os relatos do canal de ética (ler, responder, concluir e marcar impedidos); o conteúdo é confidencial | 🔒 sim | Comitê de ética (P-39) |
| `lion.faq` | Lion: cadastrar e alterar as perguntas frequentes que o Lion usa para responder clientes no WhatsApp e no chat do site (140); ficam aguardando revisão | 🔒 sim | Atendimento/comercial (escreve as respostas) |
| `lion.faq.revisar` | Lion: REVISAR e ATIVAR (ou desativar) as perguntas frequentes — decisão do dono (P-58, 20/12/2026): quem revisa é o dono/administrador; não dê a outros sem ordem dele | 🔒 sim | **Só o dono** (P-58). Não dar a outros sem ordem dele |

**Atenção a duas permissões:**
- **`lion.faq.revisar`** — decisão do dono em 20/12/2026 (P-58): **quem revisa e ativa as perguntas frequentes do
  Lion é o dono**. Só o administrador tem por padrão. Não dê a outra pessoa sem ordem dele. Quem tem `lion.faq`
  escreve e altera as respostas (ficam "Aguardando revisão do dono") e pode desativar uma resposta errada. Onde:
  **Ajustes › 🦁 Lion**.
- **`crm.restricao.aprovar`** — quem propõe uma restrição não decide a própria proposta; por isso, dê a **pelo menos
  duas pessoas**.

---

## 2. Empresas, CNPJs e unidades

### 2.1 Empresas do grupo (CNPJs)
1. **⚙️ › 🏢 Empresas e unidades** (só administrador).
2. **➕ Nova empresa (CNPJ)**: razão social e CNPJ (conferidos), nome fantasia, IE, IM, CNAE, endereço, telefone,
   e-mail.
3. **Empresa padrão**: sempre existe uma; é a usada quando ninguém escolhe outra (contratos, faturas). Para trocar,
   abra a outra empresa e marque "Empresa padrão".
4. **Regime tributário por período**: uma linha por regime "a partir de" uma data (MEI, Simples, Presumido, Real).
5. **Quadro societário**: sócios com CPF/CNPJ e participação (a soma dos ativos não passa de 100%).
6. **Documentos societários e licenças** (contrato social, alvará, certificado digital…), com validade e arquivo
   cifrado.
- Pendente de configuração: cadastrar os demais CNPJs do grupo, o regime de cada um com a data de início, o quadro
  societário, os documentos e as unidades (P-16, dono e contador). Só a empresa padrão foi criada automaticamente.

### 2.2 Unidades (filiais) e funcionários restritos
1. Na mesma tela, cadastre as **unidades**, cada uma ligada a um CNPJ, e marque os **funcionários** de cada unidade.
2. Marque **"restrito às suas unidades"** para quem só deve ver os carros e registros das unidades dele (Frota,
   vistorias, OS, sinistros, combustível, pedágios, entregas, multas, Contas e caixa, Financeiro, Faturamento, RH,
   Compras). Carro sem unidade não aparece para ele.
3. Informe a unidade de cada carro no formulário da Frota.
- Decisão pendente do dono: se contabilidade, orçamento, jurídico e listas do marketing também devem ser filtrados por
  unidade (P-55).

### 2.3 Calendário de horas úteis
**⚙️ › 🏢 Empresas e unidades › ⏰ Calendário de horas úteis**: salve o expediente por dia da semana e os feriados
estaduais/municipais (com a fonte). Sem expediente salvo, tudo conta em tempo corrido. Pendente de configuração:
expediente e feriados de Cuiabá (P-44).

### 2.4 Outras empresas do sistema (licenciados) e troca de empresa ativa
- Cada licenciado é uma **empresa separada e isolada** (🤝 Licenciados, só na empresa principal).
- **Empresas: liberar acesso** (`empresas.acessos`) permite dar a uma pessoa da matriz o acesso a outra empresa; ela
  troca a **empresa ativa** no topo da tela (fica na auditoria).
- O atendimento do WhatsApp é **só da empresa principal**.

---

## 3. Opções que vêm desligadas

Todas abaixo vêm **desligadas**: enquanto ninguém liga, o sistema funciona como antes. Ligar ou desligar fica na
auditoria. Antes de ligar, confira o que cada uma faz.

| Opção | O que faz quando ligada | Onde ligar | Quem pode |
|---|---|---|---|
| Avisos automáticos (chave geral) | Manda sozinho, no WhatsApp do cliente, os avisos marcados (devolução chegando, revisão, cobrança antes e depois do vencimento, solicitação esperando; CNH vencendo, aniversário, devolução atrasada e oferta de renovação vêm desmarcados) | ⚙️ › 🔔 Avisos automáticos › "Ligar os avisos automáticos" › Salvar | Administrador |
| Lion — cotação automática no WhatsApp | O Lion pergunta datas, mostra preços da tabela e cria o pedido **aguardando aprovação humana** | 🦁 Comercial › Tabela de preços › Configurações › "Ligar o Lion" | Administrador (precisa da chave do Claude) |
| Chat do site | Mostra o botão de chat no site; as conversas caem na fila | ⚙️ › Chat do site › "Ligar o chat do site" | Administrador |
| Régua de cobrança | Envia lembretes por etapa (D-3, D0, D+3…) por WhatsApp ou e-mail; com ela ligada, os dois lembretes de cobrança dos Avisos param (sem mensagem em dobro) | 💰 Financeiro › 📏 Régua de cobrança | "Financeiro: negociar" |
| Tarifa semanal/mensal na cotação (`rent_tarifa_periodo`) | A cotação usa a tarifa semanal/mensal do veículo | 🦁 Comercial › 🗓️ Locações › 🔧 Opções | "Editar tabela de preços" |
| Mapa pela Frota (`rent_capacidade_frota`) | O mapa de disponibilidade conta os carros da Frota e filtra por unidade | 🦁 Comercial › 🗓️ Locações › 🔧 Opções | "Locações: gerenciar" |
| Temporadas na cotação (`rent_temporada_cotacao`) | Aplica as temporadas/feriados da Precificação na cotação, prorrogação, devolução antecipada, troca e diárias de atraso | 🦁 Comercial › 🗓️ Locações › 🔧 Opções | "Aprova preços" |
| Horas úteis por módulo (atendimento, governança, fiscal, licitações) | Conta prazos só dentro do expediente | ⚙️ › 🏢 Empresas e unidades › ⏰ Calendário de horas úteis (só depois de salvar o expediente) | Administrador |
| Reajuste de recorrentes por índice | Permite aplicar o reajuste por índice informado por uma pessoa | 💰 Financeiro › 📈 Reajustes | "Financeiro: reajustar" |
| Custo médio por local (estoque) | Cada local do estoque passa a ter o seu custo médio | 📦 Compras › estoque (aba "Custo por local") | "Ajusta estoque" |
| Justificativa obrigatória da cotação | Escolher cotação mais cara que a menor exige justificativa (10 letras) | 📦 Compras › Compras › ⚙️ Opções de compras | "Aprova compras" |
| SLA, distribuição automática e motivo obrigatório | Prazos por setor, rodízio/menor carga e motivo ao finalizar | ⚙️ › ⏱️ SLA, filas e motivos | "Atendimento: gerir" |
| Aviso de tarefa por WhatsApp ao colaborador | Avisa no WhatsApp quando uma tarefa é atribuída (ritmo limitado) | 👥 RH › Colaboradores (fim da página) | Administrador |
| Aviso automático de vencimento (SAL DOCS) | Cria uma tarefa de renovação para o responsável | 🗂️ Documentos › ⏰ Vencimentos › 🔔 Aviso automático | "Documentos: gerenciar" |
| Alertas diários do Jurídico | Resumo de prazos, audiências e contratos por e-mail/WhatsApp | ⚖️ Jurídico › 📊 Carteira e provisão | "Jurídico: gerenciar" |
| Avisos ativos da Governança | Avisa responsáveis de obrigações e ações 5W2H (push; WhatsApp opcional) | 🧭 Governança › 🔔 Avisos | "Governança: gerenciar" |
| Avisos ativos da Qualidade | Lembretes de trilhas e POPs (WhatsApp e e-mail são ajustes à parte) | 🏅 Qualidade › Indicadores › 🔔 Avisos ativos | "Qualidade: gerenciar" |
| NPS automático por WhatsApp | Convite de nota depois da devolução | 📣 Marketing | "Marketing: gerenciar" |
| Programa de indicação | Fica desligado até ter benefício definido | 📣 Marketing | "Marketing: gerenciar" |
| Anexo (.xlsx/.pdf) nos relatórios agendados | O envio leva a planilha com as linhas que a pessoa pode ver | 📊 Orçamento e BI › 🧩 Relatórios salvos (no agendamento) | "Relatórios: agendar" |
| Regras do plano dos licenciados (limites, território, bloqueio de módulos) | Avisar ou bloquear conforme o plano; nunca afeta a empresa principal | 🤝 Licenciados › 🛡️ Regras | "Licenciamento: gerenciar" (matriz) |
| Encerrar sessão parada | Derruba sessões sem uso (15 min a 24 h) | 🛡️ Compliance › 🖥️ Sessões e senhas | Administrador |
| Aviso no WhatsApp ao entrar por aparelho novo | Avisa a pessoa quando a conta dela entra por outro navegador/sistema | 🛡️ Compliance › 🖥️ Sessões e senhas | Administrador |
| Anonimização automática antiga (LGPD) | Prazo de guarda automático de clientes | ⚙️ › LGPD | Administrador |
| Exigir pedido de reserva na saída de locação | A saída de locação sem pedido/contrato é recusada | 🚗 Frota › formulário 🔑 Registrar saída | Administrador |
| Incluir contato nos webhooks de saída | O evento leva nome e telefone do cliente (dado pessoal) | ⚙️ › 🔗 Webhooks de saída | "Webhooks de saída: gerenciar" |

Decisões do dono ligadas a estas opções: P-25 (régua), P-37 (indicação e NPS), P-38 (SLA), P-41 e P-46 (tarifa
semanal/mensal, temporadas, mapa, custo por local), P-44 (horas úteis), P-45 (avisos da governança).

---

## 4. Integrações (🔌 Integrações)

### 4.1 A Central de integrações
1. Clique em **🔌 Integrações** (cartão 🏛️ Gestão). Só o administrador e quem tem "Integrações: gerenciar".
2. Aba **Integrações**: cada integração com a situação — **Ativa**, **Inativa**, **Pendente** (falta configurar
   aqui) ou **Bloqueada** (depende de algo de fora). Vermelho = erro nas últimas 24 h.
3. Clique numa linha para ver o detalhe e o botão **🔄 Testar conexão agora** (só leitura, sem custo; 1 teste a cada
   30 s).
4. Aba **Logs**: sucessos e erros, com filtro.
- **Cofre**: as credenciais ficam cifradas. **O valor nunca volta para a tela** (só "Configurada em DD/MM por
  Fulano" e, às vezes, os 4 últimos caracteres). Gravar de novo = trocar (rotacionar). **Revogar** descarta o valor.
- **Guardar a credencial não liga nada sozinho**: a integração só funciona quando o código dela existe e a
  pendência foi resolvida.

A lista completa, com o que falta em cada uma, está em `docs/INTEGRACOES-E-DEPENDENCIAS.md`.

### 4.2 Asaas (Pix, boleto, link e caução no cartão) — pendente de configuração: conta e chave (P-05)
Comece pelo ambiente de testes (sandbox):
1. Crie a conta de testes em **https://sandbox.asaas.com**.
2. No Asaas: menu do usuário › **Integrações** › **Chaves de API** › **Gerar chave de API** (nome: "Plataforma SAL")
   e copie a chave (começa com `$aact_`; aparece uma vez só).
3. Na SAL: **🔌 Integrações** › linha **Gateway de pagamento — Asaas** › **Ambiente: Sandbox** › cole a chave no campo
   **Chave de API do Asaas** › **💾 Guardar** › **Testar a chave** (deve aparecer "Chave conferida").
4. Na mesma linha: **🔑 Gerar token do webhook** e copie o token e o **Endereço do webhook** que a tela mostra.
5. No Asaas: **Integrações › Webhooks › Adicionar webhook** — Nome: Plataforma SAL; URL: o endereço copiado; Versão
   da API: v3; Token de autenticação: o token; Fila de sincronização: ativada; Tipo de envio: sequencial; Eventos de
   **Cobranças** (no mínimo: recebida, confirmada, removida, estornada, vencida). Salve.
6. Teste: gere uma cobrança Pix numa fatura de teste e use "Confirmar pagamento" no painel do sandbox. A fatura deve
   ficar paga sozinha.
7. Produção: crie a conta real com o CNPJ que vai receber, gere a chave real, cole no cofre (troca a de testes), mude
   o **Ambiente** para **Produção**, gere **token novo** e cadastre o webhook também na conta real.
8. Peça ao Asaas: enquadramento como **locação de veículos (MCC 7512)** e o **prazo estendido de pré-autorização**
   (até 25 dias) para a caução no cartão.
Passo a passo completo: `docs/PAGAMENTOS.md`.

### 4.3 WhatsApp
- **WhatsApp por QR Code (o que está em uso)**: **⚙️ › WhatsApp**. No celular da empresa: WhatsApp › Dispositivos
  conectados › Conectar dispositivo, e aponte para o QR Code (ou use **Gerar código**). Só o administrador vê o QR.
- **WhatsApp oficial (Meta / Telnyx / 360dialog)** — pendente de configuração: conta empresarial verificada, número e
  credenciais (P-09). O código está pronto, mas **nada está ligado**. Os passos que dependem do dono estão em
  `docs/WHATSAPP-OFICIAL.md` (seção 3). As credenciais do canal oficial vão nas **variáveis do servidor**: isso é
  mudança no servidor e **precisa da autorização do dono**. Depois, em **⚙️ › Canal oficial**, use **Verificar
  credenciais**. A troca do provedor só é feita com autorização do dono.

### 4.4 E-mail de saída do sistema (SMTP) — pendente de configuração: senha do e-mail (P-10)
Serve para os códigos de acesso da Minha conta por e-mail, o envio de faturas por e-mail, a régua por e-mail e os
relatórios agendados.
1. **Solicitações** › **⚙️ Ajustes** (ajustes do portal do site) › **E-mail para os códigos de acesso**.
2. Preencha servidor, porta, usuário e **digite a senha do e-mail você mesmo** (nunca no chat).
3. Salve e use **🔄 Testar conexão agora** na linha **E-mail de saída (SMTP)** da Central (conecta sem enviar
   e-mail).
- As caixas **de cada pessoa** (📧 E-mail) são outra coisa: cada um cadastra a sua (veja o manual de operação, 1.5).

### 4.5 Dropbox (backup e pastas da empresa)
- **Backup**: **⚙️ › Backup** › siga os 4 passos da tela (criar o app em dropbox.com/developers/apps, **Scoped
  access › App folder**, permissões `files.metadata.read`, `files.content.read`, `files.content.write`, copiar a
  **App key**) › **Conectar** › na página do Dropbox, **Continuar › Permitir** › cole o código › **Concluir**.
  Detalhes em `docs/BACKUP-RECUPERACAO.md`.
- **Pastas da empresa (7-CLIENTES e 5-FORNECEDORES)**: **Solicitações › ⚙️ Ajustes** › "Pastas da empresa no
  Dropbox" (conexão separada, só mexe nessas duas pastas). Sem ela, o portal usa a pasta do app do backup.
- Pendente: revisão manual do nome de 129 pastas de clientes (P-15, equipe).

### 4.6 Claude (inteligência artificial)
1. Crie a chave em **console.anthropic.com › API Keys** (conta do dono; o uso é cobrado pela Anthropic).
2. Na SAL: **⚙️ › IA e geral** › campo **Chave da API da Claude** › cole › salve. A chave vai para o cofre e nunca
   mais aparece.
3. Escolha o **Modelo da IA** (Econômico ou Mais inteligente) e escreva as **Informações da empresa para a IA**.
4. Confira na Central (linha **API do Claude**): o teste **não chama a API** (cada chamada custa), só diz se a chave
   está configurada.
- O que depende da chave: Sugerir resposta, Resumir, Fiscalização com nota da IA, Ler documento com IA, Lion
  (cotação e assistente interno).
- Pendente de decisão do dono: teto de custo das respostas do Lion interno e se o Lion pode responder assuntos
  financeiros ao cliente (P-56).

### 4.7 Integrações que não dependem de credencial
- **Web Push (notificações)**: cada pessoa ativa em 🔔 Avisos no próprio aparelho.
- **Webhooks de saída**: ⚙️ › 🔗 Webhooks de saída (URLs https, assinadas com HMAC).
- **Acesso do Claude ao sistema (MCP)**: ⚙️ › Canal oficial › Chaves do Claude (MCP). Cada ação pedida pelo Claude só
  acontece depois que um administrador aprova no painel.
- **PNCP (licitações)**: consulta pública, sem credencial, quando alguém clica em Buscar.

---

## 5. Segurança das sessões e política de senha

Em **🛡️ Compliance › 🖥️ Sessões e senhas** (só o administrador muda; tudo fica na auditoria):

| Regra | Padrão |
|---|---|
| Tamanho mínimo da senha | 8 (de 6 a 64) |
| Tentativas erradas antes do bloqueio | 5 (de 3 a 10) |
| Minutos de bloqueio | 15 (de 5 a 60) |
| Encerrar sessão parada | desligado |
| Aviso no WhatsApp ao entrar por aparelho novo | desligado |
| Prazo interno dos pedidos LGPD | 15 dias |

- **Bloqueados agora**: lista quem errou a senha demais; **Desbloquear** libera na hora.
- **Sessões abertas da equipe**: o administrador encerra uma sessão ou todas de uma pessoa.
- Cada pessoa vê e encerra os próprios aparelhos em **seu nome (canto de cima) › 🖥️ Minhas sessões e aparelhos**.

---

## 6. Verificação em duas etapas (2FA) pelo WhatsApp

Decisão do dono (dez/2026): o código vai **por mensagem do WhatsApp**. A 2FA é **obrigatória para
administradores** (regra padrão "exigir dos administradores").

### 6.1 Administrador, uma vez
1. **⚙️ › Usuários** › coluna **WhatsApp** de cada pessoa › cadastre o celular com DDD (ex.: `65 99999-1234`).
   Só o administrador cadastra ou troca (fica na auditoria).
2. Tenha **pelo menos dois administradores** (um zera a 2FA do outro se alguém perder o celular).

### 6.2 Cada pessoa, para ligar
1. No primeiro login (quando a empresa exige) ou em **seu nome › 🔐 Segurança**, clique em **"📱 Receber código pelo
   WhatsApp (recomendado)"**.
2. Confira o número (aparece escondido, ex.: `(65) •••••-1234`) ou digite o seu com DDD.
3. **"Mandar código pelo WhatsApp"** → chega um código de 6 dígitos (vale 5 minutos).
4. Digite e clique em **"Confirmar e entrar"**.
5. Aparecem os **10 códigos de recuperação** uma única vez: **"⬇️ Baixar .txt"** e guarde fora do celular.
- Não chegou? Espere 1 minuto e **"Reenviar código"**.
- Administrador que ainda não configurou pode **adiar no máximo 3 vezes em 7 dias**; depois, só entra configurando.
- A alternativa é o aplicativo autenticador (Google Authenticator, Authy…), na mesma tela.

### 6.3 Perdeu o celular
1. **Com os códigos de recuperação**: no login, digite um código de recuperação no campo do código; depois desligue e
   ligue a 2FA de novo em 🔐 Segurança.
2. **Sem os códigos**: um administrador abre **🛡️ Compliance › Segurança da equipe** › **"Zerar 2FA…"** ao lado do
   nome, digita a **própria senha**, confirma que conferiu a identidade e escreve o motivo. Ninguém zera a própria
   2FA por esse botão.
3. **WhatsApp do ZapDesk fora do ar**: use um código de recuperação ou peça a outro administrador.
- A "válvula de emergência" (suspender a exigência) é uma mudança **no servidor**: só com autorização do dono e por
  quem cuida do servidor (detalhe em `docs/COMPLIANCE.md`, seção 4).
- Com o canal oficial (Meta), o código por texto só chega a quem falou com a empresa nas últimas 24 h; fora disso,
  vale o código de recuperação (modelo aprovado pendente, junto com P-09).

---

## 7. Auditoria

1. **🛡️ Compliance › 📜 Auditoria** (administrador ou "Segurança: ver").
2. Filtre por período (horário de Cuiabá), pessoa, tipo de ator (pessoa, Lion, sistema, gateway), "ação contém",
   entidade e ID. São 100 linhas por página.
3. **Exportar** em CSV ou Excel (até 10.000 linhas; a exportação também fica registrada).
- Senhas, códigos e o conteúdo de documentos **nunca** entram na auditoria.
- O que fica registrado, por exemplo: logins e aparelhos novos, troca de senha, permissões e perfis aplicados,
  aprovações (reservas, OS, compras, férias, orçamento), credenciais gravadas/trocadas/revogadas (sem o valor),
  download das chaves de recuperação do backup, documentos abertos, opções ligadas e desligadas.
- Pedidos LGPD do titular: **🛡️ Compliance › 🧾 Pedidos LGPD** (permissão "LGPD: atender"; anonimizar continua só
  com o administrador). Pendente: nomear o encarregado (DPO) e o canal do titular (P-29).

---

## 8. Rotina do administrador

| Quando | O que fazer |
|---|---|
| Toda semana | 🔌 Integrações: alguma em vermelho? Logs de erro |
| Toda semana | 🛡️ Compliance › Segurança da equipe: quem ainda não tem 2FA; bloqueados |
| Todo mês | ⚙️ › Backup: último backup do banco e dos arquivos com ✅ (veja `docs/BACKUP-RECUPERACAO.md`) |
| Todo mês | Matriz "Quem tem acesso a quê": retirar permissões de quem mudou de função ou saiu |
| Todo mês | Exportar a auditoria do mês, se a empresa quiser guardar fora do sistema |
| A cada pessoa nova | Criar usuário, cadastrar o celular, dar as permissões da função, pedir que ligue a 2FA |
| A cada pessoa que sai | Desativar o usuário (derruba as sessões) e retirar permissões |
