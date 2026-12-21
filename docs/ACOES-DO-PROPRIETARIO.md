# Ações do proprietário — Plataforma SAL

Data: 21/12/2026. Relatório único com tudo o que **só o dono** pode fazer (ou mandar fazer pela equipe, pelo contador ou
pelo jurídico) para a plataforma sair da conclusão técnica e entrar em uso real. Entram aqui **só as pendências não
resolvidas** de `sal/PENDENCIAS.md` (P-01 a P-75). Cada item cita a pendência (P-xx) e o arquivo de onde veio o passo a
passo.

> **Regra de ouro.** Nenhuma senha, chave ou token vai neste documento, no WhatsApp, no e-mail ou no chat. Toda
> credencial é **digitada pelo dono na tela do painel** (o valor nunca volta para a tela: `docs/MANUAL-ADMINISTRATIVO.md`,
> seção 4.1). Mudança **no servidor** (arquivos de configuração, variáveis, reinício, DNS, hospedagem) só com a
> autorização expressa do dono.

Fontes: `sal/PENDENCIAS.md`, `sal/CATALOGO-MODULOS.md`, `sal/PAINEL-FRENTES.md`, `docs/RELATORIO-AUDITORIA-FUNCIONAL.md`,
`docs/RELATORIO-SEGURANCA.md`, `docs/RELATORIO-VISUAL-RESPONSIVO.md`, `docs/HISTORICO-COMMITS-PUBLICACOES.md`,
`docs/MANUAL-OPERACAO.md`, `docs/MANUAL-ADMINISTRATIVO.md`, `docs/BACKUP-RECUPERACAO.md`,
`docs/INTEGRACOES-E-DEPENDENCIAS.md` e os documentos de módulo citados em cada item.

---

## Quadro-resumo

Cada pendência aberta aparece **uma vez**, no grupo principal; quando toca outro grupo, há uma remissão ("ver também").

| Grupo | Assunto | Pendências | Quantidade |
|---|---|---|---:|
| A | Urgente para segurança e continuidade | P-14, P-75, P-50, P-20, P-73, P-70 | 6 |
| B | Credenciais e contas de terceiros | P-05, P-09, P-10, P-56, P-07, P-06, P-12, P-11, P-21, P-36, P-23 | 11 |
| C | Decisões de regra comercial, financeira e contratual | P-19, P-22, P-27, P-30, P-31, P-35, P-37, P-41, P-45, P-46, P-48, P-49, P-52, P-53, P-54, P-55, P-59, P-60, P-61, P-67, P-68, P-71 | 22 |
| D | Dados e cadastros a preencher no painel | P-01, P-04, P-16, P-24, P-25, P-26, P-28, P-32, P-38, P-42, P-43, P-44, P-51 | 13 |
| E | Contador (Agilize) e jurídico | P-17, P-18, P-29, P-33, P-34, P-39, P-40, P-66 | 8 |
| F | Equipe (revisões operacionais) | P-15, P-62, P-65, P-69, P-72 | 5 |
| G | Homologação | P-08 | 1 |
| | **Total de pendências não resolvidas** | | **66** |

Situação das 75 pendências de `sal/PENDENCIAS.md`:

| Situação | Pendências | Quantidade |
|---|---|---:|
| Resolvida | P-02, P-03, P-13, P-47, P-74 | 5 |
| Decidida pelo dono e já implementada (fora deste relatório) | P-57 (frente 149, publicação `94c2145`), P-58 (permissão `lion.faq.revisar`, publicação `f13a10e`), P-63 (publicação `3287455`), P-64 (frente 150, publicação `a6af969`) | 4 |
| Decidida, mas ainda depende de ação do dono ou da equipe | P-05 (abrir a conta do gateway e colar a chave), P-10 (cada pessoa cadastrar a própria caixa de e-mail) | 2 |
| Em andamento | P-04 (inventário do LOCAVIA, depende de P-23) | 1 |
| Adiada pelo dono | P-11, P-19, P-21, P-22 | 4 |
| Aberta | as demais | 59 |
| **Não resolvidas (somam as quatro linhas anteriores)** | | **66** |

As decisões já implementadas deixaram ações de equipe que continuam abertas: P-65 (de P-57), P-69 e P-72 (de P-64).
Estão no grupo F.

---

## A. Urgente para segurança e continuidade

### A1. Baixar e guardar as chaves de recuperação (P-14) e a chave dos documentos (P-50)
**Por quê:** sem as chaves, a cópia do banco e os arquivos do Dropbox **não abrem** numa restauração, e as credenciais do
cofre (chave do Claude, senha do SMTP, segredos do canal oficial) teriam de ser digitadas de novo
(`docs/BACKUP-RECUPERACAO.md`, seção 1.4). Quem faz: o dono (só administrador; fica na auditoria).

1. Clique em **⚙️** › aba **Backup** (o Dropbox precisa estar conectado).
2. Desça até **🔑 Chaves de recuperação**.
3. Clique em **🔑 Baixar chaves de recuperação**. Baixa o arquivo `zapdesk-sal-chaves-de-recuperacao.txt`, com duas
   chaves: 1) chave dos documentos (abre documentos, fotos, anexos e a cópia cifrada do banco); 2) chave dos segredos do
   painel.
4. Abra o arquivo e confira que ele mostra a linha `DOCS_ENCRYPTION_KEY=`.
5. Guarde **fora do Dropbox** (gerenciador de senhas ou pen drive no cofre). **Nunca** mande por WhatsApp ou e-mail.
6. P-50: a mesma chave dos documentos (`DOCS_ENCRYPTION_KEY` ou `data/docs.key` no servidor) deve ficar guardada junto,
   porque ela também protege a chave do Claude, a senha do SMTP e os segredos do canal oficial (`sal/PENDENCIAS.md`,
   P-50). O arquivo do passo 3 já traz essa chave na linha 1.

### A2. Ligar a cifra da cópia do banco (P-75) — só depois de A1
**Por quê:** até ligar, a cópia diária do banco (com nome, CPF, telefone e conversas de clientes) sobe **legível** para o
Dropbox (risco R1 de `docs/RELATORIO-SEGURANCA.md`). O código está pronto e começa desligado de propósito. Passo a passo:
`docs/BACKUP-RECUPERACAO.md`, seção 1.6.

1. **⚙️** › aba **Backup**.
2. Em **🔒 Cifra da cópia do banco**, marque **"Já baixei e guardei as chaves de recuperação fora do Dropbox — cifrar a
   cópia do banco"**.
3. Clique em **🔒 Ligar a cifra do banco**. Deve aparecer **"🔒 Ligada por (seu nome) em (data)"**.
4. Para conferir na hora: **Fazer backup agora** e veja no Dropbox o arquivo `zapdesk-dia-DD.db.zde` do dia.
5. Depois de ver os arquivos `.db.zde` chegando, **decida** se apaga à mão, no Dropbox, as cópias antigas
   `zapdesk-dia-DD.db` (sem cifra). O sistema não apaga nada lá.

O sistema recusa ligar se as chaves nunca foram baixadas. As 14 cópias locais em `data/backups` (dentro do servidor)
continuam sem cifra (`docs/RELATORIO-SEGURANCA.md`, R1).

### A3. Dar permissão de envio à tarefa agendada (P-20)
**Por quê:** as sessões automáticas da tarefa agendada "SAL — desenvolvimento contínuo" (00h10, 12h10, 18h10) não
conseguem enviar ao GitHub, e o trabalho delas se perde com o contêiner temporário (aconteceu em 16/12 às 18h10).

1. Entre em **claude.ai/code**.
2. Abra a tarefa agendada **"SAL — desenvolvimento contínuo"**.
3. Nas fontes da tarefa, adicione o repositório **SALALUGUEL/zapdesk** com **permissão de envio (push)**.
4. Salve.

### A4. Conferir o proxy e a senha inicial do administrador no servidor (P-73)
**Por quê:** riscos R7 e R8 de `docs/RELATORIO-SEGURANCA.md`. O IP usado no bloqueio por tentativas vem do primeiro valor
de `X-Forwarded-For`; só é seguro se o proxy (Caddy) substituir esse cabeçalho. E, sem a variável `ADMIN_PASSWORD`, o
usuário inicial `admin` nasce com a senha padrão do código. **Só leitura, sem alterar configuração.** Quem faz: o dono, ou
o desenvolvimento com autorização dele.

Conferir no servidor (VPS):
1. que a porta 3000 do ZapDesk **não** está exposta para fora;
2. que o Caddy **não** repassa o `X-Forwarded-For` enviado pelo cliente;
3. que `ADMIN_PASSWORD` está definida e que a senha do `admin` já foi trocada no primeiro acesso;
4. que `DOCS_ENCRYPTION_KEY`/`ZAPDESK_SECRET_KEY` (ou os arquivos de chave) existem e estão guardados também fora do
   servidor (recomendação 2 de `docs/RELATORIO-SEGURANCA.md`, seção 7).

Se algum ponto não estiver como acima, a correção é mudança no servidor: só com autorização do dono.

### A5. Republicar o site (P-70)
**Por quê:** a versão `20261221a` do site corrige a situação da reserva cortada no celular e troca os diálogos nativos da
Minha conta pelos do site (auditoria 151). O site é publicado à parte do ZapDesk (`sal/LEIA-ME-PRIMEIRO.md`).

1. Entre no **hPanel** da Hostinger e abra o **terminal do navegador** do servidor.
2. Rode o modo **arquivos** do script `site-aluguenasal/deploy/no-servidor.sh` (o comando completo, com `| bash -s
   arquivos`, está em `site-aluguenasal/LEIA-ME.md`; é o mesmo já usado na P-13). Esse modo só troca os arquivos do site;
   não mexe no ZapDesk nem no Caddy (`docs/RESUMO-PARA-IA.md`).
3. Abra o site no celular e confira a tela de acompanhamento da reserva.

Ver também: **Chat do site** (botão de chat no site), que só entra no ar com o site publicado **e** a opção ligada em
**⚙️ › Chat do site › "Ligar o chat do site"** (`docs/MANUAL-ADMINISTRATIVO.md`, seção 3; catálogo, linha "Chat do
site").

---

## B. Credenciais e contas de terceiros

Dois tipos de integração (fonte: `docs/INTEGRACOES-E-DEPENDENCIAS.md` e `docs/INTEGRACOES.md`):
- **🟡 preparada:** o código existe e foi testado; falta a conta ou a chave → a integração passa a funcionar depois do
  passo do dono;
- **⛔ dependente de terceiro:** o código da integração **ainda não existe**. A Central de integrações já tem o campo no
  cofre, mas **guardar a credencial não liga nada**: depois de o dono obter a conta e a documentação, o desenvolvimento
  ainda precisa escrever a integração (`docs/INTEGRACOES.md`, seção 2).

| # | Pendência | Tipo | O que é preciso | Onde configurar | O que libera |
|---|---|---|---|---|---|
| B1 | P-05 Asaas | 🟡 | Conta no Asaas (sandbox, depois produção), chave de API e webhook | 🔌 Integrações › Gateway de pagamento — Asaas | Pix, boleto e link na fatura com baixa automática; pagamento online da reserva; caução no cartão |
| B2 | P-09 WhatsApp oficial | 🟡 | Conta empresarial verificada na Meta, número e credenciais do provedor | Variáveis do servidor (mudança no servidor, exige autorização) e depois ⚙️ › Canal oficial | Canal oficial; reduz a dependência do celular conectado (R4) |
| B3 | P-10 E-mail (SMTP) | 🟡 | Servidor, usuário e senha do e-mail da Locaweb | Solicitações › ⚙️ Ajustes; caixas pessoais em 📧 E-mail | Códigos de acesso por e-mail, faturas e régua por e-mail, relatórios agendados |
| B4 | P-56 Claude (IA) | 🟡 | Chave da API da Anthropic e teto de custo do Lion interno | ⚙️ › IA e geral | Sugerir resposta, Resumir, Ler documento, Lion |
| B5 | P-07 Clicksign | ⛔ | Conta e token de API (sandbox primeiro) | Cofre: 🔌 Integrações (linha Clicksign) | Assinatura digital de contratos (hoje: aceite por link ou papel) |
| B6 | P-06 Rastreador | ⛔ | Nome do fornecedor já contratado, documentação da API e token | Cofre: 🔌 Integrações (linha Rastreamento) | Rastreamento e telemetria |
| B7 | P-12 SENATRAN/DETRAN | ⛔ | Convênio ou credencial de consulta | Cofre: 🔌 Integrações (linha SENATRAN/DETRAN) | Consulta automática de multas (hoje: lançamento manual) |
| B8 | P-11 Certificado digital / NFS-e | ⛔ (adiada pelo dono) | Certificado A1, acesso à prefeitura, regime de cada CNPJ | Cofre: 🔌 Integrações (linha NFS-e: senha do certificado) | Emissão de NFS-e; NF-e de entrada na SEFAZ |
| B9 | P-21 Plataformas de reserva | ⛔ (adiada pelo dono) | Decidir quais plataformas e obter documentação e chave | Cofre: 🔌 Integrações (linha Plataformas de reserva) | Reservas vindas de plataformas externas |
| B10 | P-36 ComprasNet e licitações | ⛔ | Credencial do licitante (ComprasNet, BLL, Licitanet), certificado e gov.br | — (sem integração; propostas e certidões seguem manuais) | Propostas, lances e certidões/SICAF automáticos |
| B11 | P-23 WhatsApp do LOCAVIA e da Agilize | configuração | Números de WhatsApp do suporte do LOCAVIA e da contabilidade; chave de ação do MCP | ZapDesk (primeira mensagem) e ⚙️ › Canal oficial › Chaves do Claude (MCP) | Inventário do LOCAVIA (P-04) e ajustes com a contabilidade |

### B1. Asaas (P-05) — decidido pelo dono em 17/12/2026; falta abrir a conta
Passo a passo de `docs/MANUAL-ADMINISTRATIVO.md`, seção 4.2 (completo em `docs/PAGAMENTOS.md`):
1. Crie a conta de testes em **sandbox.asaas.com**.
2. No Asaas: menu do usuário › **Integrações** › **Chaves de API** › **Gerar chave de API** (nome: "Plataforma SAL") e
   copie a chave (aparece uma vez só).
3. Na SAL: **🔌 Integrações** › linha **Gateway de pagamento — Asaas** › **Ambiente: Sandbox** › cole a chave em **Chave
   de API do Asaas** › **💾 Guardar** › **Testar a chave** (deve aparecer "Chave conferida").
4. Na mesma linha: **🔑 Gerar token do webhook** e copie o token e o **Endereço do webhook**.
5. No Asaas: **Integrações › Webhooks › Adicionar webhook** — URL e token copiados, versão v3, fila de sincronização
   ativada, envio sequencial, eventos de **Cobranças** (no mínimo recebida, confirmada, removida, estornada, vencida).
6. Teste: gere uma cobrança Pix numa fatura de teste e use "Confirmar pagamento" no sandbox; a fatura deve ficar paga
   sozinha.
7. Produção: conta real com o CNPJ que recebe, chave real no cofre (troca a de testes), **Ambiente: Produção**, token
   novo e webhook na conta real.
8. Peça ao Asaas o enquadramento **MCC 7512** (locação de veículos) e o **prazo estendido de pré-autorização** para a
   caução no cartão. Três pontos da caução precisam ser conferidos no sandbox com o desenvolvimento
   (`docs/INTEGRACOES-E-DEPENDENCIAS.md`, seção 2).

Ainda dependem de P-05, sem código pronto: estorno iniciado pelo sistema, boleto/Pix nas parcelas dos acordos e extrato
direto do banco (`docs/INTEGRACOES-E-DEPENDENCIAS.md`).

### B2. WhatsApp oficial (P-09)
Passos do dono em `docs/WHATSAPP-OFICIAL.md`, seção 3 (Meta direto, 360dialog ou Telnyx em Coexistence):
1. Ter o **Meta Business verificado** e o número ativo no aplicativo **WhatsApp Business** (não desregistrar o número).
2. Fazer o cadastro no provedor escolhido (o documento descreve o caminho Telnyx e os limites de cada um).
3. Autorizar a colocação das credenciais nas **variáveis do servidor** (mudança no servidor).
4. Em **⚙️ › Canal oficial**, usar **Verificar credenciais**.
5. Só depois, **com autorização do dono**, trocar o provedor (`wa_provider`).

### B3. E-mail de saída do sistema (P-10) — decidido em 17/12/2026
1. **Solicitações** › **⚙️ Ajustes** › **E-mail para os códigos de acesso**.
2. Preencha servidor, porta e usuário e **digite a senha do e-mail você mesmo**.
3. Salve e use **🔄 Testar conexão agora** na linha **E-mail de saída (SMTP)** da 🔌 Central de integrações.
4. Cada pessoa da equipe cadastra a **própria caixa** em **📧 E-mail** (`docs/MANUAL-OPERACAO.md`, seção 1.5).

### B4. Chave do Claude e teto de custo do Lion (P-56)
1. Crie a chave em **console.anthropic.com › API Keys** (conta do dono; o uso é cobrado pela Anthropic).
2. Na SAL: **⚙️ › IA e geral** › **Chave da API da Claude** › cole › salve.
3. Escolha o **Modelo da IA** e escreva as **Informações da empresa para a IA**.
4. Confira na 🔌 Central (linha **API do Claude**) que aparece "Configurada".
5. **Decisões:** confirmar o teto de custo (padrão: 20 perguntas a cada 5 min por pessoa) e decidir se o Lion pode
   responder assuntos financeiros ao cliente, com qual regra de confirmação de identidade (P-56).
6. Para a cotação automática pelo WhatsApp: **🦁 Comercial › Tabela de preços › Configurações › "Ligar o Lion"**
   (`docs/MANUAL-ADMINISTRATIVO.md`, seção 3).

### B5 a B10. Integrações ⛔ (P-07, P-06, P-12, P-11, P-21, P-36)
Para cada uma, o dono:
1. contrata ou obtém o acesso (conta, convênio, certificado ou credencial — tabela acima);
2. entrega ao desenvolvimento **a documentação da API** (nunca a senha);
3. quando houver campo no cofre, digita a credencial em **🔌 Integrações** › linha da integração › **💾 Guardar**;
4. autoriza o desenvolvimento a escrever a integração. Até lá a linha fica **Bloqueada** na Central.

P-11 e P-21 foram **adiadas pelo dono** em 17/12/2026 ("NFS depois vejo"; "veremos depois"). P-11 também envolve o
contador (grupo E).

### B11. Conversas com o LOCAVIA e com a Agilize (P-23)
1. Obtenha os números de WhatsApp do suporte do LOCAVIA e da contabilidade (Agilize).
2. Envie a **primeira mensagem** pelo ZapDesk (isso abre a conversa).
3. Gere a chave de ação do MCP em **⚙️ › Canal oficial › Chaves do Claude (MCP)**. Cada mensagem proposta pelo Claude só
   sai depois que um administrador aprova no painel.

---

## C. Decisões de regra comercial, financeira e contratual

A decisão é do dono. Onde a pendência traz recomendação técnica, ela aparece como **Recomendação**. Até a decisão, o
sistema funciona como está descrito em "Hoje".

### C1. Repasse, licenciamento e franquia
| Pendência | Pergunta objetiva | Hoje / recomendação |
|---|---|---|
| P-19 (adiada) | Qual a regra de repasse ao proprietário/investidor: percentual sobre receita bruta ou resultado, quais custos entram, periodicidade, taxa de administração da SAL, e se o repasse vira conta a pagar? | Portal do proprietário mostra só a rentabilidade com "Repasse a definir"; nenhum percentual inventado |
| P-22 (adiada) | Quais os planos do licenciamento (módulos, limites, adesão, mensalidade, royalty e sua base, território/exclusividade, suspensão, contrato padrão)? Envolve o jurídico | Campos prontos e vazios em 🤝 Licenciados; nenhuma cobrança gerada (`docs/LICENCIAMENTO.md`) |
| P-49 | Avisos de Financeiro, Frota e Governança/GED de **outras empresas (licenciados)** podem sair pelo WhatsApp da SAL e ficar gravados na conversa? | Hoje gravam (dados do licenciado podem aparecer para atendentes da matriz); só importa quando houver licenciado em uso |
| P-67 | Os licenciados vão organizar o trabalho por setor? | Setores são únicos para o grupo. **Recomendação da pendência:** se sim, acrescentar `company_id` aos setores |

### C2. Preço, cotação e locação
| Pendência | Pergunta objetiva | Hoje / recomendação |
|---|---|---|
| P-31 | Quais tarifas semanal/mensal e de temporada usar na cotação? | Preço de locações longas segue a diária |
| P-41 | Ligar a tarifa semanal/mensal (`rent_tarifa_periodo`) e o mapa pela Frota (`rent_capacidade_frota`)? | Ambos desligados; onde ligar: 🦁 Comercial › 🗓️ Locações › 🔧 Opções |
| P-46 | Ligar `rent_temporada_cotacao` (temporadas na cotação) e `estoque_custo_por_local`? Frequências da curva ABC? Cada licenciado terá WhatsApp próprio? Cada troca de cargo muda o risco (RH/PCMSO)? Também: contas de passivo dos tributos retidos (contador), WhatsApp como notificação extrajudicial (advogado) e mensagens fora do horário por canal (gestor) | Opções desligadas (`docs/MANUAL-ADMINISTRATIVO.md`, seção 3) |
| P-61 | O pedido de reserva gerado de um contrato público deve usar o **valor contratado** em vez da Tabela de preços? | Usa a Tabela de preços |
| P-71 | A disponibilidade e a aprovação devem contar a Frota real? | Contam as unidades da Tabela de preços (a migração 014 pôs 100 carros por modelo; a tela mostra "502" na Popular). **Recomendação da pendência:** ligar a opção 468 (contagem pela Frota real) quando a Frota estiver completa |
| P-54 | A locação paga online (lançamento `reserva_online`, sem placa) deve entrar na Rentabilidade do carro? | Não entra. **Opção registrada:** copiar a placa da saída para o lançamento |
| P-30 | Qual a política de devolução antecipada e a franquia de avaria por plano de proteção? (com o jurídico) | Valores informados à mão no fechamento |

### C3. Cobrança, faturamento e acordos
| Pendência | Pergunta objetiva | Hoje / recomendação |
|---|---|---|
| P-48 | Confirmar: (1) cobrança cancelada por acordo mantém o benefício de marketing como usado; (2) a origem do cadastro do cliente vale mais que a do pedido. Quer reajuste automático dos recorrentes (índice e data-base)? | Regras (1) e (2) já ativas como descritas; reajuste só manual |
| P-52 | Como tratar o recibo parcial de fatura, que ainda não vira movimento no Caixa nem lançamento contábil? (com o contador) | Saldo de Clientes no balancete pode divergir; depois da decisão, o desenvolvimento implementa |
| P-53 | Cobrança faturada que entra em acordo: o acordo **bloqueia**, **cancela a fatura** ou **só avisa**? Reclassificar/desfazer origem contabilizada refaz o lançamento? (com Financeiro e contador) | A cobrança é cancelada, a fatura continua emitida |
| P-35 | A justificativa de cotação mais cara deve **bloquear** o envio para aprovação? Qual a alçada do ajuste de inventário? | Só alerta |

### C4. Marketing, clientes e atendimento
| Pendência | Pergunta objetiva | Hoje / recomendação |
|---|---|---|
| P-27 | Validar pontos e faixas da classificação de clientes e definir os níveis da fidelidade | Classificação em "sugestão inicial"; fidelidade desligada. Onde: CRM › 🤝 Relacionamento › Configurar (`docs/CRM.md`) |
| P-37 | Qual o benefício e as regras da indicação? Revisar e ligar o convite NPS? Quem recebe `marketing.desconto.aprovar`? | Indicação e NPS automático desligados; só o administrador aplica cupom |
| P-45 | Benefício de indicação em percentual exige teto em R$? Ligar os avisos ativos da governança? | A alçada aprova como R$ 0 e o desconto é sobre o subtotal |
| P-60 | Haverá perfil só leitura no CRM? | Todo atendente tem "CRM: editar"; consentimento de marketing exige evidência. Impacto baixo |

### C5. Acesso por unidade, permissões e canais
| Pendência | Pergunta objetiva | Hoje / recomendação |
|---|---|---|
| P-55 | Contabilidade, orçamento, jurídico e listas de cupons/NPS devem ser filtrados por unidade para o funcionário restrito? Pedido/contrato sem unidade continua visível a ele? | Não filtrados (R10 de `docs/RELATORIO-SEGURANCA.md`) |
| P-59 | Quem recebe `compliance.ver` (aba de integridade do painel)? | Só o administrador |
| P-68 | Qual o canal e o remetente oficiais para enviar o pedido de compra ao fornecedor? | Envio automático não existe |

---

## D. Dados e cadastros a preencher no painel

| Pendência | O que preencher | Onde | Quem | Sem isso |
|---|---|---|---|---|
| P-16 | Demais CNPJs do grupo, regime tributário de cada um com data de início, quadro societário, documentos societários, unidades e funcionários | ⚙️ › 🏢 Empresas e unidades | Dono e contador | Faturamento por CNPJ e fiscal sem dados reais; só a empresa padrão existe |
| P-24 | Regras de devolução: valor por 1/8 de tanque, lavagem, lavagem especial, tolerância de atraso | 🦁 Comercial › 🗓️ Locações › ⚙️ Regras | Dono/gerente | Fechamento fica "a informar" e pede os valores à mão |
| P-25 | Multa, juros e cláusula do contrato; decidir se liga a régua (ao ligar, os lembretes antigos de cobrança param) | 💰 Financeiro › 📏 Régua › Encargos | Dono/financeiro | Nenhum encargo calculado; régua desligada |
| P-26 | Permissões novas: `financeiro.negociar`, `crm.restricao.aprovar` (2+ pessoas), `locacoes.gerenciar`/`fechar`, `frota.vender`, `ged.*`, metas/relatórios | Aba "👥 Quem pode"/"Quem acessa" de cada módulo, ⚙️ › Usuários ou 🛡️ Compliance › 👥 Perfis e acessos | Administrador | Só o administrador usa as funções novas |
| P-32 | Planos preventivos (intervalos por modelo, do manual do fabricante) e política de renovação da frota | 🚗 Frota › 🗓️ Preventiva › ➕ Novo plano; 🏷️ Renovação e venda | Gestor da frota | Agenda preventiva vazia |
| P-38 | Prazos (SLA), distribuição e motivos de encerramento | ⚙️ › ⏱️ SLA, filas e motivos | Gestor do atendimento | Nada muda no dia a dia |
| P-43 | Premissas dos cenários de caixa, centros de custo, cartões corporativos (CNPJ do emissor), regras de alçada `despesa_equipe` e `financeiro.aprovar_despesas` | 💰 Financeiro › 🎯 Cenários e 💳 Cartões corporativos; 📊 Orçamento e BI › Centros de custo; ✍️ Alçadas | Dono/financeiro | Cenários vazios; despesas da equipe sem aprovador |
| P-44 | Expediente da empresa, feriados estaduais/municipais de Cuiabá (com a fonte) e quais opções de horas úteis ligar | ⚙️ › 🏢 Empresas e unidades › ⏰ Calendário de horas úteis | Dono | Tudo continua em tempo corrido |
| P-28 | Faixas salariais dos cargos (a parte do layout do CSV fica com a Agilize, grupo E) | 👥 RH (cargos) | RH/dono | Sem alerta de fora da faixa |
| P-42 | Periodicidade do ASO por cargo (PCMSO), descanso mínimo nas escalas (convenção) e `rh.escalas` aos líderes; a Agilize confirma o cálculo das férias coletivas | 👥 RH | RH/dono + médico do trabalho + contabilidade | Alertas de ASO limitados; coletivas são estimativa |
| P-51 | Regra de repasse de cada carro de parceiro e documentos que o proprietário vê; base mensal do royalty (depois da P-22); uma base de teste (cópia do banco) para a importação de teste do LOCAVIA | Frota (ficha do carro, proprietário) e 🤝 Licenciados | Equipe/dono | Portal do proprietário mostra "a definir" |
| P-04 | Último número de contrato e de fatura de cada CNPJ do LOCAVIA e forma de exportação (em andamento desde 17/12; depende de P-23) | Contratos (M03) e 🧾 Faturamento › Numeração (M06); plano em `sal/MIGRACAO-LOCAVIA.md` | Dono, com o suporte do LOCAVIA | Sequências e migração não continuam |
| P-01 | Documento detalhado do escopo SAL "previamente definido" | Colocar em `sal/escopo/` ou entregar ao desenvolvimento | Dono | Catálogo segue a lista da Missão Mestra; o percentual não reflete o escopo original |

Passos das telas mais usadas:
- **Empresas (P-16)** — `docs/MANUAL-ADMINISTRATIVO.md`, seção 2.1: 1) **⚙️ › 🏢 Empresas e unidades**; 2) **➕ Nova
  empresa (CNPJ)** com razão social, CNPJ, nome fantasia, IE, IM, CNAE e endereço; 3) **Regime tributário por período**
  (uma linha por regime "a partir de" uma data); 4) **Quadro societário** (soma até 100%); 5) **Documentos societários**
  com validade; 6) na mesma tela, as **unidades** ligadas a cada CNPJ e os **funcionários** de cada unidade.
- **Regras de devolução (P-24)** — `docs/LOCACOES.md`: há uma linha padrão da empresa e uma por categoria; a da
  categoria vale sobre a padrão; campo em branco usa a padrão.
- **Planos preventivos (P-32)** — `docs/FROTA.md`: em **🗓️ Preventiva › ➕ Novo plano**, informe nome, marca, modelo e os
  itens do manual do fabricante com intervalo em km e/ou meses. O sistema não traz intervalos prontos.
- **Permissões (P-26)** — `docs/MANUAL-ADMINISTRATIVO.md`, seção 1.3; para conferir: 🛡️ Compliance › 👥 Perfis e acessos
  › **Quem tem acesso a quê**.

Outras opções que vêm desligadas e que o dono decide ligar estão na tabela da seção 3 de
`docs/MANUAL-ADMINISTRATIVO.md` (avisos automáticos, régua, Lion, chat do site, NPS, horas úteis etc.).

---

## E. Contador (Agilize) e jurídico

| Pendência | Com quem | O que perguntar / entregar | Onde entra no sistema |
|---|---|---|---|
| P-18 | Contador | Sistema contábil usado e layout de importação; plano de contas oficial de cada CNPJ e o código de cada conta; data de reconhecimento das cobranças/pagamentos; juros/descontos na baixa; depreciação e provisões; adições/exclusões do Lucro Real (LALUR) | Contabilidade: hoje exporta CSV/XLSX genérico e usa um plano **sugerido** (`docs/CONTABILIDADE.md`) |
| P-66 | Contador | Confirmar as contas sugeridas para juros e descontos na baixa (3.3.01, 3.2.02, 5.3.01) e definir a conta "adiantamentos a funcionários" | Hoje adiantamento sem categoria vai para outras despesas e a devolução para outras receitas (resultado bate, DRE infla) |
| P-40 | Contador | Regras de retenção, taxas de depreciação e modo de baixa do carro vendido (com P-18) | Rascunhos de retenção ficam sem taxa |
| P-11 (grupo B) | Contador | Regime e data de início de cada CNPJ; tabelas (anexos do Simples, presunção, CBS/IBS 2027+); ISS por tipo de receita e município; composição da receita bruta; base competência/caixa e RBT12; calendário de obrigações (lista completa em `docs/FISCAL.md`) | Fiscal (M16) funciona como **estimativa** marcada "conferir" |
| P-28 / P-42 (grupo D) | Contador | Layout do CSV mensal do RH; cálculo das férias coletivas | 👥 RH › exportação contábil |
| P-17 | Contador e jurídico | Prazo de guarda e descarte de cada tipo de dado (clientes, conversas, documentos, financeiro/fiscal, RH, jurídico, logs, anexos), inclusive faturas, extratos importados, dados de RH e históricos contábeis que não são anonimizados | 🛡️ Compliance › Retenção: prazos **vazios de propósito**; o sistema só relata, nunca apaga sozinho (`docs/COMPLIANCE.md`) |
| P-29 | Jurídico | Prazo interno dos pedidos LGPD, nomear o encarregado (DPO) e o canal do titular no site | 🛡️ Compliance › 🖥️ Sessões e senhas (prazo, padrão 15 dias) e › 🧾 Pedidos LGPD (R11) |
| P-33 | Jurídico | Usar ou não o Datajud do CNJ (termo de uso "não comercial") para andamentos automáticos | ⚖️ Jurídico: andamentos continuam manuais |
| P-34 | Advogado | Redigir o modelo de notificação de cobrança | ⚖️ Jurídico › Modelos (sem modelo não há notificação) |
| P-39 | Dono, contador e jurídico | Compor o comitê de ética, decidir o canal de ética público, cadastrar as obrigações societárias com data e fonte | 🧭 Governança |
| P-46 (grupo C) | Contador e advogado | Contas de passivo de cada tributo retido; WhatsApp como meio de notificação extrajudicial | Contabilidade e ⚖️ Jurídico |
| P-22, P-30 (grupo C) | Jurídico | Contrato padrão do licenciamento; política de devolução antecipada e franquia de avaria | 🤝 Licenciados; fechamento da locação |
| P-52, P-53 (grupo C) | Contador | Tratamento contábil do recibo parcial e do acordo sobre cobrança faturada | Contabilidade e Faturamento |

Sugestão de roteiro para a reunião com o contador: P-18 → P-66 → P-40 → P-11 → P-52/P-53 → P-28/P-42 → P-17. A conversa
pelo ZapDesk com a Agilize depende de P-23 (grupo B).

---

## F. Equipe (revisões operacionais)

| Pendência | Quem | O que fazer | Risco se não fizer |
|---|---|---|---|
| P-65 | Equipe da Frota | Abrir cada carro que mostra o aviso de revisão do custo fixo, tirar seguro e IPVA do custo fixo mensal (agora vêm dos documentos) e clicar **"Já revisei"** | Esses carros contam seguro/IPVA **duas vezes** |
| P-69 | Equipe da Frota | Nos carros com documento de seguro **e** apólice com prêmio, clicar **"Ligar à apólice"** (aviso na ficha e na apólice); cadastrar a lista de carros da apólice de frota | Contam os dois; apólice sem lista usa todos os carros ativos |
| P-72 | Equipe da Frota/Financeiro | Em **🚗 Frota › Documentos e chaves › "Parcelas do prêmio"**, conferir as parcelas sugeridas e clicar **"Ligar à apólice"** (vai junto com a P-69) | Parcelas contam duas vezes no custo do carro |
| P-15 | Equipe | Revisar manualmente o nome de 129 pastas de clientes no Dropbox | Pastas sem vínculo com o cliente |
| P-62 | Equipe comercial | Em **🦁 Comercial › Tabela de preços**, reenviar como arquivo as fotos marcadas "· foto por endereço"; depois o desenvolvimento tira `https:` do `img-src` da CSP | Segurança, impacto baixo (R3 de `docs/RELATORIO-SEGURANCA.md`) |

Também cabe a cada pessoa da equipe: cadastrar a própria caixa de e-mail (P-10), ativar as notificações no aparelho
(🔔 Avisos) e ligar a verificação em duas etapas (seu nome › 🔐 Segurança) — `docs/INTEGRACOES-E-DEPENDENCIAS.md`,
seção 9, e `docs/MANUAL-ADMINISTRATIVO.md`, seção 6.

---

## G. Homologação

- **Nenhuma funcionalidade está validada operacionalmente.** As 586 linhas das quatro auditorias (151–154) registram
  "validada: aguarda homologação" e não há registro de uso real pela equipe (`docs/RELATORIO-AUDITORIA-FUNCIONAL.md`,
  seção 2, critério 5).
- **Validação operacional (cabe ao dono):** a equipe usar o sistema no dia a dia, nos fluxos reais (cotação → reserva →
  contrato → saída → devolução → fechamento → fatura → baixa; frota e OS; financeiro e contabilidade), e registrar o
  resultado de cada fluxo. O LOCAVIA continua em uso e **não deve ser interrompido nem substituído** sem homologação e
  decisão do dono (`docs/INTEGRACOES-E-DEPENDENCIAS.md`, seção 7).
- **Ambiente de homologação (P-08):** não existe servidor separado. Exige decisão de infraestrutura e possivelmente custo;
  quem autoriza é o dono. Enquanto não houver, a P-51 registra a ideia de uma base de teste (cópia do banco) para a
  importação de teste do LOCAVIA.
- Sem pentest externo: contratar um teste de intrusão é decisão do dono (R12 de `docs/RELATORIO-SEGURANCA.md`).

Roteiro sugerido para o dono:
1. Resolver o grupo A.
2. Autorizar (ou não) o ambiente de homologação (P-08).
3. Escolher uma pessoa por área para testar os fluxos do `docs/MANUAL-OPERACAO.md` com dados reais ou de teste.
4. Registrar o que funcionou e o que falhou; cada falha vira uma tarefa para o desenvolvimento.
5. Decidir, área por área, quando a plataforma substitui o LOCAVIA.

---

## Limitações deste documento

- Foi montado só a partir dos arquivos do repositório listados no topo, em 21/12/2026. **Nada foi conferido no servidor
  de produção, no Dropbox, no GitHub nem nas contas de terceiros**; se o dono já resolveu algo fora do repositório (por
  exemplo, as chaves da P-14), a pendência continua aqui até ser marcada em `sal/PENDENCIAS.md`.
- A situação de cada pendência é a escrita em `sal/PENDENCIAS.md`. As linhas sem coluna "Situação" (P-43 em diante)
  foram tratadas como abertas, salvo as marcadas "RESOLVIDA"/"RESOLVIDO" (P-47, P-74) ou "DECIDIDO" com implementação
  registrada em publicação (P-57, P-58, P-63, P-64).
- A distribuição pelos grupos A a G é editorial: várias pendências envolvem mais de um responsável (por exemplo, P-11,
  P-46 e P-53) e aparecem em um grupo com remissão nos outros. As contagens do quadro-resumo contam cada pendência uma
  vez só.
- Os passos de tela vêm dos manuais e dos documentos de módulo; os nomes dos botões podem mudar em versões futuras.
- Para as integrações ⛔, obter a credencial não basta: o código ainda precisa ser escrito pelo desenvolvimento.
- As recomendações técnicas citadas são as que constam da própria pendência ou dos relatórios; nenhuma decisão de
  negócio foi tomada por este documento.
