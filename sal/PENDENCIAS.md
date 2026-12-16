# Pendências e aprovações

Tudo o que está bloqueado por algo externo. Cada linha diz o que falta, quem resolve e o impacto (coluna "Bloqueia"). O resto do projeto segue em paralelo. Quando a dependência for resolvida, a tarefa volta para `MISSOES.md`.

| ID | O que falta | Quem resolve | Bloqueia | Situação |
|---|---|---|---|---|
| P-01 | Documento detalhado do **escopo SAL** "previamente definido" (subsetores e funcionalidades de cada módulo). Hoje o catálogo usa a lista da Missão Mestra. | Dono: colocar o arquivo em `sal/escopo/` ou colar no chat | Detalhamento do catálogo; o % real | aberta |
| P-02 | Habilitar a integração contínua no GitHub. O token desta sessão pode não ter permissão para criar workflows; se o push do `.github/workflows` falhar, o dono adiciona o arquivo pelo site do GitHub. | Dono | CI no GitHub | **resolvida em 16/12/2026**: o workflow foi aceito e roda com sucesso |
| P-03 | Formato da numeração SAL: o primeiro contrato de uma base é `3218/1` ou `3218`? | Dono | Ajuste fino da numeração | **resolvida em 16/12/2026**: o dono definiu `3218/1`, depois 3218/2, 3218/3… (como foi implementado) |
| P-04 | Inventário do **LOCAVIA**: último número de contrato e de fatura por CNPJ, e forma de exportação (planilha/API). | Dono | Continuação das sequências; migração (o mecanismo já existe: contratos em M03; faturas e recibos por CNPJ em 🧾 Faturamento › Numeração, M06 — falta só informar os números) | aberta |
| P-05 | Escolha do banco ou gateway (Pix e boleto com baixa automática): Asaas, Efí, Mercado Pago, banco próprio… Envolve contratação. | Dono (decisão comercial) | Baixa automática, reserva paga no site | aberta |
| P-06 | Fornecedor da API de rastreamento já contratada e acesso à documentação/credencial | Dono | Rastreamento e telemetria | aberta |
| P-07 | Clicksign: conta e token de API (sandbox primeiro) | Dono | Assinatura digital de contratos | aberta |
| P-08 | Servidor ou ambiente de **homologação** separado. Exige decisão de infraestrutura e possivelmente custo. | Dono (autorização) | Homologação formal antes da produção | aberta |
| P-09 | WhatsApp API oficial (Meta): conta empresarial verificada e número | Dono | Canal oficial | aberta |
| P-10 | E-mail (SMTP da Locaweb) para enviar códigos e avisos por e-mail. A senha deve ser digitada pelo dono na tela Ajustes, nunca no chat. | Dono | Login por e-mail no site | aberta |
| P-11 | Certificado digital e prefeitura para NFS-e (e NF-e de entrada para Compras, M11); regime tributário de cada CNPJ | Dono e contador | Fiscal | aberta |
| P-12 | SENATRAN/DETRAN: convênio ou credencial para consulta de multas | Dono | Consulta automática de multas | aberta |
| P-13 | Publicar o site com as últimas mudanças (abas Financeiro e pré-cadastro) pelo terminal do hPanel | Dono | Site atualizado | aberta |
| P-14 | Baixar as chaves de recuperação do backup (Ajustes › Backup) e guardar fora do Dropbox | Dono | Recuperação dos arquivos | aberta |
| P-15 | 129 pastas de clientes no Dropbox para revisão manual do nome | Equipe | Vínculo das pastas | aberta |
| P-16 | Cadastrar, em Ajustes › 🏢 Empresas e unidades, os demais CNPJs do grupo, o regime tributário de cada um (com a data de início), o quadro societário, os documentos societários e as unidades com os funcionários. Só a empresa padrão (SAL, dados do contrato) foi criada automaticamente. | Dono e contador | Faturamento por CNPJ (M06) e fiscal com dados reais; a tela e o código já estão prontos | aberta |
| P-17 | Decisão sobre LGPD × guarda fiscal: faturas e recibos guardam o nome e o CPF/CNPJ do cliente no texto congelado; a anonimização LGPD hoje **não** mexe neles (guarda legal). Confirmar com o contador/jurídico o prazo de guarda. Vale também para as descrições das linhas de extrato bancário importadas (ex.: "PIX RECEBIDO NOME"), que a anonimização não cobre. Vale também para os **dados de RH** (M13): colaboradores, documentos (ASO, CNH), afastamentos e ponto não são anonimizados nem apagados, e o desligado fica inativo. É preciso definir o prazo de guarda e o descarte de cada tipo de dado. Referências: FGTS, 5 anos; ação trabalhista, até 2 anos depois do desligamento; ASO/PCMSO, 20 anos (NR-7). Ver docs/RH.md. | Dono, contador e jurídico | Política de retenção (M20) | aberta |
