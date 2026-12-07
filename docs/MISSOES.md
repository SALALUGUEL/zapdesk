# Acompanhamento das missões — ZAPDESK EVOLUTION

Legenda: ✅ concluída · 🟡 parcial (base pronta) · ⏳ não iniciada

| Missão | Situação | Resumo |
|---|---|---|
| 001 Diagnóstico e arquitetura | ✅ | [DIAGNOSTICO.md](DIAGNOSTICO.md), [ARQUITETURA.md](ARQUITETURA.md) |
| 002 Multiempresa e banco | 🟡 | `companies`, `company_id`, migrações versionadas, auditoria, permissões. Atendimento antigo ainda é de uma empresa |
| 003 Interface e painel administrativo | ✅ Entrega 9 | Módulo 🦁 Comercial e painel executivo (📊 Painel) |
| 004 Omnichannel | 🟡 Entrega 11 | Chat do site pronto ([CHAT-DO-SITE.md](CHAT-DO-SITE.md)). Cloud API oficial, Instagram, Messenger, e-mail e Telegram aguardam credenciais |
| 005 LION FLOW (editor visual) | ✅ Entregas 5 e 13 | Blocos e conexões, menus/submenus/perguntas/respostas/condições/setores/Lion, modelos (atual e LION 7 departamentos), testar, versões, estatísticas |
| 006 CRM | ✅ Entrega 2 | Clientes PF/PJ, contatos por canal sem duplicidade, união de cadastros, condutores, funil, lembretes, notas, LGPD |
| 007 LION PRICE | ✅ | Motor de preços, tabela de preços, proteções, adicionais, testes |
| 008 LION DOCS | ✅ Entrega 3 | Documentos criptografados, conferência humana, leitura por IA com divergências, validade, pedido pelo WhatsApp, guarda e LGPD |
| 009 Comercial e reservas | 🟡 | Cotação no painel, pedido de reserva, envio da proposta pelo WhatsApp |
| 010 Aprovação humana | ✅ | Painel de decisão, justificativa, versões congeladas, histórico |
| 011 Checkout e gateways | 🟡 | Adaptadores, webhook assinado e idempotente, modo demo. Gateways reais aguardam contrato |
| 012 Frota | ⏸️ Adiada (decisão da empresa) | Cadastro de modelos já existe no catálogo; placas e manutenções ficam para depois |
| 013 Contratos | ✅ Entrega 7 | Emissão de reserva aprovada, modelo versionado, texto congelado (hash), aceite por link com prova, papel assinado, cancelamento, LGPD. Assinatura com certificado depende de fornecedor |
| 014 Segurança e LGPD | ✅ Entrega 10 | Cabeçalhos HTTP, auditoria, permissões, sessão em hash, CSRF, testes antes de publicar, relatório do titular, prazo de guarda automático |
| 015 Testes integrados | 🟡 | 18 testes unitários e de fluxo + teste de navegador (Playwright) |
| 016 Produção | 🟡 Entrega 12 | Tela Sistema (saúde), backup conferido, alertas no celular, healthcheck do Docker, detecção de atualização não aplicada |

---

## Entrega 1 — 05/12/2026

### Arquivos criados
- `src/core/migrate.js`: migrações versionadas (tabela `schema_migrations`)
- `src/core/tenancy.js`: empresas, configurações por empresa, auditoria
- `src/core/permissions.js`: permissões e o ator "Lion" sem poderes humanos
- `src/lion/pricing.js`: motor de preços (cálculo puro, em centavos)
- `src/lion/catalog.js`: categorias, veículos, pacotes de km, proteções e adicionais
- `src/lion/reservations.js`: pedidos de reserva, versões, decisões e histórico
- `src/lion/payments.js`: adaptadores de pagamento, checkout e webhook
- `src/lion/routes.js`: API `/api/lion/*` e `/api/payments/webhook/:provider`
- `src/lion/index.js`: carrega os módulos e aplica as migrações
- `test/pricing.test.js`, `test/reservations.test.js`
- `docs/*`

### Arquivos alterados
- `src/server.js`: cabeçalhos de segurança, corpo bruto do webhook, empresa e permissões no login, rotas novas
- `public/index.html`, `public/app.js`, `public/style.css`: módulo 🦁 Comercial, botão 💰 Cotar na conversa, coluna "Aprova reservas" em Usuários
- `package.json`: `npm test`
- `.env.example`: variáveis de pagamento (demo desligado)

### Testes
`npm test`: **18 de 18 aprovados**, cobrindo os 12 itens obrigatórios:

| # | Teste | Resultado |
|---|---|---|
| 1 | Desconto de 1 dia (0%) | ✅ |
| 2 | Desconto de 2 dias (2%) | ✅ |
| 3 | Desconto de 3 dias (4%) | ✅ |
| 4 | Limite de 62% | ✅ |
| 5 | Km acumulada (300 × 5 = 1.500) | ✅ |
| 6 | Km livre a partir de 3 dias, tarifa de 1.000 km | ✅ |
| 7 | Proteção sem desconto | ✅ |
| 8 | Taxas adicionais separadas e sem desconto | ✅ |
| 9 | Aprovação humana obrigatória (Lion e atendente sem permissão bloqueados) | ✅ |
| 10 | Checkout bloqueado antes da aprovação, após alteração e após expirar | ✅ |
| 11 | Pagamento só por webhook assinado, idempotente e com valor conferido | ✅ |
| 12 | Isolamento entre empresas | ✅ |

Teste de navegador (Playwright): administrador cadastra preços e veículo → atendente cota a partir da conversa → pedido aguardando análise → atendente não consegue aprovar (nem pela API) → administrador aprova com justificativa → libera pagamento (demo) → webhook com assinatura errada é recusado (401) → webhook certo confirma → webhook repetido é ignorado. Celular sem rolagem lateral. Teste geral do painel antigo sem regressões.

### Pendências
- Gateways reais (Mercado Pago, Asaas, Pagar.me): precisam de contrato, credenciais e homologação.
- Pesquisa de preços de concorrentes: precisa de fontes autorizadas. Não há API pública oficial da Localiza, Movida ou Unidas. Raspar os sites deles pode violar os termos de uso.
- Lion (IA) ainda não chama a cotação sozinho no WhatsApp. A API e as permissões do ator "lion" já estão prontas para isso.
- Reembolso e estorno pelo painel.
- Margem mínima e custo por veículo na recomendação de preço.
- Menu padrão LION (7 departamentos): **não** foi aplicado automaticamente para não trocar o menu que está em uso. Disponível como modelo no LION FLOW (Entrega 5).

### Riscos
- Commits no `main` vão para produção em até 10 minutos (updater).
- As proteções precisam de validação jurídica antes de serem oferecidas.

### Próximo passo
Missão 006 (CRM: cadastro unificado de clientes PF/PJ sem duplicidade entre canais) e 008 (LION DOCS), que alimentam o pedido de reserva. Depois, ligar o Lion à cotação no WhatsApp.

---

## Entrega 2 — CRM (Missão 006)

### O que foi feito
- **Cadastro único de clientes** (PF e PJ) por empresa: CPF/CNPJ com dígitos verificadores conferidos, CNH (com aviso de vencida), endereço, representante legal (PJ), observações e situação (lead, cliente, inativo).
- **Sem duplicidade entre canais:** cada contato (WhatsApp, e-mail e, no futuro, Instagram/Messenger/site) é uma identidade única que aponta para um só cliente. O mesmo CPF/CNPJ não se repete na empresa.
- **Conversa → cliente:** na 🪪 Ficha da conversa, "Abrir cadastro no CRM" acha o cliente pelo número, depois pelo CPF/CNPJ e depois pelo e-mail; só cria se não achar. Conversas `@lid` (sem número) são reconhecidas pelo documento.
- **Reserva → cliente:** todo pedido de reserva novo é ligado automaticamente ao cliente (e cria o cadastro se for preciso).
- **Possíveis duplicados** (mesmo nome, telefone ou e-mail) aparecem em destaque, com o botão **Unir a este**. A união leva contatos, notas, condutores, oportunidades, lembretes, reservas e documentos, e completa os campos vazios.
- **Condutores autorizados** para clientes PJ.
- **Funil de vendas** (novo contato → qualificação → proposta → negociação → ganho/perdido). Perda exige motivo; ganho muda o lead para cliente.
- **Lembretes** por atendente, com bolinha vermelha no botão 📇 quando vencem.
- **Histórico e notas internas** (inclui mudanças de etapa e de consentimento).
- **Importar das conversas** (administrador): cria um cadastro para cada conversa individual, sem duplicar e sem grupos.
- **LGPD:** consentimento de marketing com data; **anonimizar** (só administrador, com motivo) apaga os dados pessoais e mantém reservas e pagamentos sem identificação. Tudo vai para o `audit_log`.
- Permissões novas: `crm.ver` e `crm.editar` (todo atendente tem). O Lion só pode **ver** (`crm.ver`).

### Testes
25 testes automáticos (7 novos): CPF/CNPJ/telefone/datas, recusa de documento inválido e repetido, conversa que não duplica (inclusive `@lid` pelo CPF), união de cadastros, funil, isolamento entre empresas e anonimização.
Navegador: importar conversas, cadastro com CPF inválido recusado, oportunidade, lembrete vencido com bolinha, nota, aviso de duplicado e união, funil, "feito" no lembrete, Ficha → CRM, atendente sem botões de administrador, celular sem rolagem lateral. Pedido de reserva pela API criou e ligou o cliente.

### Próximo passo
Missão 008 — LION DOCS (documentos do cliente com criptografia, validade e conferência humana).

---

## Entrega 3 — LION DOCS (Missão 008)

### O que foi feito
- Documentos do cliente (CNH, RG/CPF, comprovante de endereço, contrato social, cartão CNPJ, documento do representante, outro) **criptografados** (AES-256-GCM).
- Entrada pelo WhatsApp (botão 🪪 nos arquivos da conversa) ou pelo painel.
- Conferência **só por pessoa** com `docs.validar`. Recusa exige motivo; CNH exige validade; documento vencido não é aprovado; versão anterior vira "substituída".
- **Leitura por IA** opcional (Claude, saída em JSON) com **divergências** contra o cadastro. Deixa claro que não comprova autenticidade.
- Lista do que **falta** e **pedido pelo WhatsApp** com um clique.
- Rotina de **vencimento** e de **prazo de guarda** (180 dias para recusados/substituídos).
- **Anonimizar** o cliente apaga os arquivos. Toda visualização vai para o `audit_log`.
- Detalhes: `docs/LION-DOCS.md`.

### Testes
33 testes automáticos (8 novos): arquivo ilegível no disco e idêntico ao abrir, formato disfarçado recusado, arquivo repetido, conferência só por pessoa autorizada (atendente e Lion recusados), motivo e validade obrigatórios, substituição, faltando, vencimento, divergências da leitura, isolamento entre empresas e LGPD.
Navegador: atendente salva arquivo da conversa como CNH, repetido é recusado, PDF falso é recusado, abre o arquivo decifrado, não vê "Conferir"; administrador recusa (exige motivo), aprova (exige validade da CNH); pedido pelo WhatsApp avisa quando o WhatsApp está desconectado.
**Não testado aqui:** a leitura por IA com a API real (este ambiente não tem a chave). Ela usa a mesma chave da IA já configurada no painel.

### Riscos
- Sem `DOCS_ENCRYPTION_KEY`, a chave fica em `data/docs.key`, no mesmo disco. Ver `docs/LION-DOCS.md`.
- O backup automático não inclui `data/docs/`.

### Próximo passo
Missão 012 (Frota) foi adiada a pedido da empresa. Próximas: LION FLOW (editor do robô) e Lion cotando no WhatsApp.

---

## Entrega 4 — Lion cotando no WhatsApp

### O que foi feito
- O Lion atende o setor escolhido (desligado por padrão), pergunta datas, mostra opções com os preços da tabela, resume a cotação e, com o "SIM" do cliente, cria o **pedido de reserva aguardando aprovação humana**, ligado ao cliente no CRM.
- A IA só extrai dados (saída JSON); valores e textos com preço são montados pelo sistema.
- Passa para a equipe em qualquer dúvida; para na hora quando um atendente entra.
- Sem alerta de espera enquanto o Lion conversa; conversa nunca fica presa se o WhatsApp falhar.
- Detalhes: `docs/LION-COTACAO.md`.

### Testes
42 testes automáticos (9 novos), com WhatsApp e IA simulados: fluxo completo até o pedido (preço igual ao da tabela, status "solicitada", origem "lion", cliente no CRM, volta para a fila), ATENDENTE sem chamar a IA, datas inválidas, pergunta da devolução, atendente assumindo, erro da IA, áudio, Lion desligado e Lion sem poder aprovar.
Integração com o menu real: com o WhatsApp desconectado a conversa cai na fila normal. Tela de configuração: só liga com a IA configurada.
**Não testado aqui:** a leitura das mensagens pela IA real (sem chave neste ambiente). Recomendado testar com um número da equipe antes de ligar para os clientes.

### Próximo passo
LION FLOW (editor do menu do robô) — quando a empresa quiser.

---

## Entrega 5 — LION FLOW (Missão 005)

### O que foi feito
- Editor visual por **blocos e conexões** (arrastar, ligar pelas opções, painel de edição), sem programação.
- Blocos: menu, pergunta (guarda na ficha, valida CPF/CNPJ e e-mail), resposta automática, setor, Lion e condição (horário/almoço).
- Modelos: menu atual e **Menu padrão LION** (7 departamentos e subdivisões, sem agendamento).
- Conferência antes de publicar (erros e avisos), **simulador** com o mesmo motor do WhatsApp, **versões** com restauração, **estatísticas** por bloco, nota interna com o caminho escolhido.
- Nada muda sem publicar; "Voltar ao menu clássico" a qualquer momento.
- Detalhes: `docs/LION-FLOW.md`.

### Testes
51 testes automáticos (9 novos): motor (menu, condição, inválidas, pergunta com CPF, Lion), validação (repetidos, destino inexistente, laço), modelos, publicação/versões/restauração/despublicação, estatísticas e limpeza de dados.
Integração com o robô real: sem fluxo publicado o menu clássico segue igual; com fluxo publicado, pergunta de CPF → menu → submenu → fila do Financeiro, com notas e estatísticas.
Navegador: modelo LION, edição, arrastar, novo bloco, conferência, simulador até o Lion, publicação, versões, celular sem rolagem lateral, atendente sem acesso (403).

### Próximo passo
Missão 014 (segurança): token de sessão guardado só como hash e proteção CSRF.

---

## Entrega 6 — Segurança (Missão 014)

### O que foi feito
- Sessões em hash: `src/core/sessions.js` (`hashToken`, migração `008_session_hash`). Login, troca de contas, remover conta e sair usam o hash. Ninguém é deslogado na atualização.
- CSRF: middleware em `/api` (`sameOrigin`) bloqueia, com 403, alterações vindas de outro site. Webhooks de pagamento ficam de fora.
- Testes antes de publicar: o `Dockerfile` roda `npm test`. Se falhar, a montagem para e a versão anterior continua no ar. `deploy/auto-update.sh` avisa no log. Para o updater já ligado, essa mensagem nova só aparece depois que ele for reiniciado; o bloqueio pelos testes já vale.

### Testes
- `test/security.test.js` (2 testes): conversão das sessões antigas e regras de origem. Total: 53 passando.
- Conferido no servidor local:
  - Login, `/api/me`, sair, adicionar/trocar/remover conta.
  - Pedido de outro site bloqueado.
  - Smoke Playwright.

### Próximo passo
Missão 004 (canais) ou 013 (contratos). Pendentes da 014: retenção automática e relatório de dados do titular.

---

## Entrega 7 — Contratos (Missão 013)

### Arquivos criados
`src/contracts/store.js` (migração `009_contracts`), `src/contracts/routes.js`, `test/contracts.test.js`, `docs/CONTRATOS.md`.

### Arquivos alterados
- `src/core/permissions.js`: novas permissões `contratos.ver` e `contratos.emitir`; `contratos.emitir` é só para pessoas. Quem já aprovava reservas recebeu `contratos.emitir`.
- `src/crm/documents.js`: novo tipo de documento "Contrato assinado".
- `src/lion/index.js`, `src/server.js`.
- `public/index.html`, `public/app.js`, `public/style.css`.
- `docs/API.md`, `docs/SEGURANCA-E-TESTES.md`, `README.md`, `.env.example`.

### O que foi feito
- **Emissão:** a partir da reserva aprovada, na mesma versão. Bloqueia sem os dados da locadora ou sem o cadastro completo do cliente. Pendências de documentos ou CNH exigem justificativa.
- **Modelo:** texto simples com campos, versões, pré-visualização com dados de exemplo e todo valor escapado.
- **Texto congelado:** HTML + SHA-256. A reserva alterada deixa o contrato "desatualizado".
- **Aceite por link:** token só em hash, 7 dias, confere o CPF/CNPJ, 5 tentativas, prova com IP, navegador e data, nota na conversa.
- **Papel e cancelamento:** papel assinado vai para os documentos criptografados; cancelamento com motivo; histórico; LGPD.

### Testes
- **Automáticos:** 6 novos, 59 no total, todos passando.
- **Navegador (Playwright):**
  - dados da empresa e pré-visualização do modelo;
  - emissão com pendência e justificativa;
  - página de impressão;
  - aceite pelo celular: documento errado é recusado, o certo é aceito e a página mostra "Contrato aceito";
  - atendente vê os contratos, mas não emite nem altera o modelo;
  - celular sem rolagem lateral.
- **Smoke:** sem regressões (só os 2 artefatos conhecidos de "novo grupo").

### Pendências
- Assinatura com certificado ICP-Brasil ou plataforma de assinatura: depende de contrato com fornecedor.
- O texto do modelo padrão precisa de revisão jurídica.
- PDF é gerado pelo "Imprimir / salvar PDF" do navegador; não há gerador de PDF no servidor.

### Riscos
- **Validade jurídica:** o aceite por link é uma assinatura eletrônica simples. Confirme com o jurídico se atende.
- **Endereço do link:** se o painel ficar atrás de outro endereço, defina `PUBLIC_URL` para os links saírem certos.

### Próximo passo
Missão 004 (outros canais) ou o painel executivo (003). Pendentes da 014: retenção automática e relatório de dados do titular.

### Complemento da Entrega 7 — modelo completo
- **Modelo padrão completo:** 17 cláusulas, incluindo caução, combustível, limpeza, atraso, multas, proteção e franquia, uso proibido, rastreamento/LGPD, cancelamento e rescisão.
- **Regras e valores editáveis** com valores sugeridos de mercado: veja a tabela em CONTRATOS.md. Os valores ficam congelados em cada contrato emitido.
- **A pré-visualização** usa os dados e os valores reais da empresa.
- **Testes:** 60 passando, 1 deles novo, para as regras.

### Entrega 8 — tabela de preços sugerida cadastrada
- **O que foi cadastrado na empresa SAL:** 8 categorias com diária e km excedente, 32 preços de pacote de km, 22 veículos com FIPE aproximada, 5 adicionais ligados e os textos das 3 proteções.
- **Regra:** só preenche o que estava vazio. Veículos só entram se a frota estiver vazia.
- **Testes:** 65 passando, 3 deles novos (`test/suggested-prices.test.js`). Esses testes cotam todos os 22 veículos em todos os pacotes de km e confirmam que nenhum valor já cadastrado é sobrescrito.

## Entrega 9 — painel executivo (Missão 003)

### O que mostra (Comercial › 📊 Painel)
- **Agora:**
  - pedidos esperando decisão;
  - aprovados esperando pagamento e valor a receber;
  - contratos sem aceite;
  - documentos para conferir;
  - fila do WhatsApp.
- **Vendas no período:**
  - receita recebida, reservas pagas e ticket médio;
  - pedidos e valor cotado;
  - conversão (pedido → pago);
  - aprovados e tempo médio até aprovar;
  - perdidos e reembolsos.
- **Comparação:** cada número traz a variação em relação ao período anterior. Verde quando melhorou, vermelho quando piorou.
- **Gráficos:** receita e pedidos por dia, ou por mês em "Este ano" e em períodos acima de 92 dias.
- **Tabelas:**
  - por categoria;
  - veículos mais pedidos;
  - origem do pedido (atendente, Lion, site);
  - situação dos pedidos.
- **Contratos e clientes:** contratos emitidos, aceitos, assinados e cancelados; clientes novos; oportunidades abertas.
- **Atendimento no WhatsApp:** atendimentos abertos e finalizados, 1ª resposta, duração e nota.
- **Períodos:** hoje, 7 dias, 30 dias, este mês, mês passado, este ano ou datas escolhidas. O botão Imprimir também salva em PDF.

### Regras
- **Receita:** pagamentos confirmados pelo gateway e dinheiro conciliado com nota, contados pela data do pagamento. Reembolso aparece à parte. Ticket médio: só pedidos pagos.
- **Fuso:** dias no horário de Cuiabá (UTC−4).
- **Leitura:** o painel só lê; não altera nada.
- **Acesso:**
  - Permissão nova `painel.ver`, só para pessoas (o Lion nunca recebe).
  - O administrador vê tudo.
  - A chave "Aprova reservas" também dá acesso ao painel.
  - A migração 012 liberou o painel para quem já aprovava.
- **Empresas:** cada empresa vê só os próprios números.

### Arquivos
- `src/lion/dashboard.js`: cálculos e migração 012.
- `GET /api/lion/dashboard`.
- Aba no `public/`.
- `test/dashboard.test.js` (3 testes).

### Testes
- 68 automáticos passando.
- Navegador, com 70 pedidos de exemplo:
  - desktop, celular sem rolagem lateral e impressão;
  - o atendente comum não vê a aba e recebe 403 na API.

### Próximo passo
Missão 004 (outros canais), que depende de credenciais oficiais de cada canal. Ou os pendentes da 014: retenção automática e relatório de dados do titular.

## Entrega 10 — LGPD: relatório do titular e prazo de guarda (Missão 014)

### O que entrou
- **Relatório do titular** (Clientes › 📄 Relatório LGPD, só administrador):
  - Traz tudo o que a empresa guarda sobre o cliente, com finalidades, bases legais, com quem os dados são compartilhados, prazo de guarda e direitos.
  - Pode ser impresso, salvo em PDF ou baixado em JSON.
  - Cada geração fica registrada.
- **Prazo de guarda automático** (Ajustes › LGPD, **desligado por padrão**):
  - Anonimiza clientes sem nenhuma atividade há X meses.
  - Protege quem tem algo em andamento.
  - O botão **Simular** mostra antes quem entraria, sem alterar nada.
  - Roda a cada 12 horas.
- **Registro de ações LGPD:** relatórios gerados, anonimizações (pela equipe ou automáticas) e mudanças no prazo.
- **Correção:** a anonimização feita pela equipe agora registra quem a fez. Antes o registro ficava sem o usuário.

### Arquivos
- `src/crm/lgpd.js`.
- Rotas em `src/crm/routes.js`.
- Aba "LGPD" em Ajustes e botão no cliente (`public/`).
- `test/lgpd.test.js` (3 testes).

### Testes
- 71 automáticos passando.
- Navegador:
  - simulação e cancelamento sem salvar;
  - relatório aberto a partir do cliente;
  - atendente comum recebe 403.

### Decisão pendente da empresa
Se a anonimização deve também apagar as conversas do WhatsApp do cliente. Hoje elas são mantidas.

## Entrega 11 — chat do site (Missão 004)

### O que entrou
- **No site:** botão de chat (script `/webchat.js`) e link direto `/webchat`.
- **No painel:** a conversa cai na fila do ZapDesk com o selo 🌐.
- **Respostas:** o atendente responde pelo painel normalmente. O robô, o menu de setores, o horário de atendimento e a avaliação também funcionam.
- **Ajustes › Chat do site:** ligar e desligar, título, boas-vindas, cor, sites autorizados, código para colar e link.
- **Ficha do cliente:** usa os dados que o visitante informou, sem duplicar.
- Detalhes em [CHAT-DO-SITE.md](CHAT-DO-SITE.md).

### Testes
- 76 automáticos passando, 5 deles novos (`test/webchat.test.js`).
- Navegador, de ponta a ponta:
  - um site de teste em outro endereço, visitante no celular;
  - menu do robô, resposta da atendente e ✓✓ de leitura.

### Próximo passo
Os outros canais precisam das credenciais oficiais: Meta para Instagram, Messenger e Cloud API; servidor de e-mail; bot do Telegram.

## Entrega 12 — produção: saúde do sistema e alertas (Missão 016)

### O que entrou
- **Ajustes › Sistema:** cada item em verde, amarelo ou vermelho:
  - banco;
  - WhatsApp;
  - último backup (conferido, tamanho, Dropbox);
  - espaço em disco;
  - atualização automática (versão no ar, ou aviso de que a versão baixada **não entrou no ar**);
  - erros da última hora;
  - memória.
  - Também lista os erros das últimas 24 horas.
- **Aviso no botão Ajustes:** bolinha vermelha para administradores quando algo está com erro.
- **Alertas no celular** dos administradores:
  - quando o WhatsApp cai por mais de 10 minutos, o backup falha ou atrasa, o disco está quase cheio ou a atualização não foi aplicada;
  - avisa de novo quando volta ao normal;
  - não repete o mesmo aviso antes de 12 horas.
- **Backup conferido:** depois de copiar, o sistema abre a cópia, roda a verificação de integridade do SQLite e conta os registros. Cópia vazia ou estragada vira erro.
- **Docker:** `HEALTHCHECK` (`/healthz`). O `docker ps` mostra healthy ou unhealthy.
- **docker-compose:** monta `src`, `public` e `.git` do servidor em `/app/.repo`, somente leitura, para o painel comparar o código no ar com o baixado.

### Arquivos
- `src/system.js`.
- `verifyBackup` em `src/backup.js`.
- Rotas `/healthz` e `/api/system/health`.
- `test/system.test.js` (4 testes).

### Testes
- 80 automáticos passando.
- Navegador:
  - tela Sistema;
  - o atendente comum recebe 403.

## Entrega 13 — Missão corretiva LION FLOW (editor profissional e responsivo)

### Diagnóstico (causas)
- **Editor visual:**
  - O SVG tinha largura fixa (soma das posições) dentro de uma caixa com rolagem: no celular os blocos ficavam cortados e não havia zoom.
  - A barra de ferramentas quebrava em várias linhas e ocupava meia tela.
  - O painel de propriedades ficava embaixo da tela, com altura livre.
  - Todas as saídas de um menu saíam do mesmo ponto, com no máximo 10 px de espaço (números 1–6 empilhados).
  - O arrasto usava a rolagem da própria página.
- **Lógica do fluxo (validação):** os problemas eram só textos soltos, sem indicar o bloco. Não conferia número de opção com caractere inválido, "sim" e "não" iguais, nem resposta sem texto. A conferência só acontecia ao salvar.
- **Execução (robô):**
  - Um cliente no meio do menu continuava num estado da versão antiga depois de uma nova publicação.
  - Um cliente que aguardava no menu clássico quando o fluxo era publicado seguia no menu clássico.

### O que mudou
- **Tela:**
  - Ocupa todo o espaço disponível.
  - Zoom: botões, Ctrl + roda do mouse e pinça.
  - Navegação: arrastar o fundo, ajustar à tela, centralizar, tela cheia, lista de blocos com busca.
  - Teclado: Ctrl+Z/Y, Ctrl+S, Delete, Ctrl+D.
- **Blocos:**
  - Cada saída numa linha com seu ponto ● (no menu, uma por opção), e as ligações saem separadas.
  - Seta de direção e destaque das ligações do bloco selecionado.
  - "↩ Menu principal" em vez de linhas atravessando o fluxo.
- **Ligações:**
  - Ligar: arrastar o ponto até o bloco, ou tocar no ponto e depois no bloco.
  - Soltar no vazio cria um bloco novo já ligado.
  - Selecionar uma ligação permite trocar o destino ou remover.
  - Ligações que travariam o robô são recusadas.
  - Saídas sem destino ficam em vermelho.
- **Celular:**
  - Tela cheia própria e barra compacta com ícones.
  - Menus ➕ e ⋯ recolhidos.
  - Gaveta de propriedades que sobe de baixo, com rolagem própria.
  - Zoom no rodapé; deitado, o painel vai para a lateral.
  - A página não rola enquanto se mexe na tela.
- **Salvar:**
  - Indicador "Não salvo / Salvo hh:mm".
  - Cópia de segurança no aparelho, oferecida para recuperar ao reabrir.
  - Aviso ao fechar ou recarregar.
- **Conferência ao vivo** (`POST /api/flow/:canal/validate`): mesmas regras da publicação; problemas por bloco (`issues`) com "!" no bloco.
- **Robô:**
  - Se a versão publicada mudou, o cliente recomeça pela versão no ar.
  - Com fluxo publicado, quem estava no menu clássico passa para o fluxo.
- **Preservação:**
  - Ids, ligações, conteúdos e versões intactos; nenhuma migração de banco.
  - Fluxos salvos pelo editor antigo, cujos blocos agora se sobreporiam, são reposicionados (só as posições) e marcados como "não salvo".

### Testes
- 82 automáticos passando (`test/flow.test.js` +2):
  - problemas por bloco;
  - conferência sem gravar;
  - posições e ids preservados;
  - proteções do motor.
- Navegador: roteiro de 16 passos em 320, 375, 390, 430, 768, 1024, 1280, 1440 e 1920 px. **213 verificações, 0 falhas**:
  - sem rolagem horizontal e sem botões cortados;
  - toque, pinça e arrasto no celular.

## Entrega 14 — LION FLOW: ligações que contornam os blocos, submenus recolhíveis e mapa do fluxo

### O que mudou
- **Ligações:**
  - Seguem em ângulo reto e dão a volta nos blocos; nenhuma atravessa um bloco.
  - Sem caminho livre, a ligação aparece tracejada em vermelho (continua existindo e o robô a usa).
  - Ligações para o mesmo destino podem se juntar num trecho; trechos de destinos diferentes não se sobrepõem.
- **Submenus recolhíveis:**
  - Um bloco que leva a blocos exclusivos ganha **▾ Recolher**. Recolhido, mostra "▸ N blocos escondidos" e esconde só os blocos que apenas ele leva.
  - Selecionar um bloco escondido (pela lista ou por uma ligação) abre o submenu.
  - Ao abrir, os blocos de baixo na mesma coluna descem para dar lugar.
  - Menu ⋯: **Recolher submenus** e **Expandir tudo**. Depois de recolher, a tela se ajusta para mostrar os blocos que sobraram.
  - Recolher é só visual: o campo `collapsed` fica no bloco e o robô ignora.
- **Mapa do fluxo:**
  - Miniatura no canto com todos os blocos e a área visível; tocar ou arrastar nela leva a tela até o ponto.
  - No celular começa oculto; ⋯ › **Mostrar mapa** / **Ocultar mapa** muda, e a escolha fica salva neste aparelho.
- **Arquivos:** `public/flow-route.js` (novo: geometria das ligações, sem tela, testado em Node), `public/app.js`, `public/index.html`, `public/style.css`, `src/flow/store.js` (mantém `collapsed` ao salvar), `src/server.js` (versão do cache para `flow-route.js`), `docs/LION-FLOW.md` e `docs/API.md`.
- Sem migração de banco: `collapsed` é opcional e fluxos já salvos continuam válidos.

### Limites conhecidos
- Duas ligações diferentes ainda podem se cruzar entre si. O critério é não atravessar blocos e não dividir trecho com outro destino; cruzamentos entre linhas não foram medidos.

### Testes
- Node: **91 passando, 0 falhas** (82 anteriores + 9 novos em `test/flow-route.test.js`: alvos por tipo de bloco, recolher só o exclusivo, ligação reta, contorno de bloco no meio do caminho, ligação para trás, linhas separadas, cantos arredondados, layouts aleatórios e desempenho do fluxo LION).
- Fluxo LION carregado no ambiente de teste (74 ligações, medido em 1440 px): 74 com caminho, 0 atravessam blocos, 0 trechos compartilhados com destinos diferentes.
- Navegador: roteiro de 21 passos em 320, 375, 390, 430, 768, 1024, 1280, 1440 e 1920 px: **267 verificações, 0 falhas**. Em todas: sem rolagem horizontal, sem botões cortados e sem erros de JavaScript. São 30 por largura de toque e 29 por largura de computador, porque o passo 14 usa o gesto de cada aparelho (dedo e pinça, ou roda do mouse).

## Entrega 15 — LION FLOW: editor simples em lista (substitui o painel visual)

### O que mudou
- **Editor refeito**, sem tela de desenho, sem arrastar, sem zoom e sem mapa:
  - Lista de blocos em níveis: cada bloco vem seguido das suas opções, e cada opção mostra para onde leva.
  - Formulário do bloco: nome, tipo, textos, opções com destino escolhido em lista, setor, "Chegam aqui" e "Usar como primeiro bloco".
  - Aba **▶ Testar**: a mesma conversa do robô (fora do horário e almoço), sem enviar nada.
  - Celular: três abas (Blocos, Editar, Testar). Computador: lista à esquerda; formulário e teste à direita.
- **Mantido:** os seis tipos de bloco; modelos "Menu atual (setores)" e "Modelo LION (7 áreas)"; versões (copiar para o rascunho); publicar com nota; voltar ao menu clássico; conferência ao vivo (erros e avisos); 👣 visitas dos últimos 30 dias; cópia de segurança neste aparelho para alterações não salvas.
- **Removido:** ligações desenhadas e arrastadas, zoom e pinça, mapa do fluxo, submenus recolhíveis, "Organizar" e desfazer (Ctrl+Z).
- **Sem mudança** no motor do robô (`src/flow/*`), no formato do fluxo e no banco. `x`, `y` e `collapsed` de fluxos antigos continuam sendo guardados, mas o editor novo não os usa.

### Arquivos
- `public/flow-editor.js` (novo): o editor inteiro.
- `public/app.js`: bloco antigo do LION FLOW removido (−1.034 linhas).
- `public/index.html`: diálogo do editor refeito; `app.js` carrega antes de `flow-editor.js`.
- `public/style.css`: estilos do canvas removidos; estilos novos `fx-*`.
- `src/server.js`: versão do cache aponta para `flow-editor.js` no lugar de `flow-route.js`.
- Removidos: `public/flow-route.js` e `test/flow-route.test.js`.
- `test/robot.test.js` (novo): 10 testes do robô de ponta a ponta.
- `docs/LION-FLOW.md`, `docs/API.md` e este registro.

### Testes
- Robô (`test/robot.test.js`): **10 passando, 0 falhas**. Cada teste roda uma conversa completa pelo motor e pelo chat do site:
  - sem fluxo publicado: menu de setores e encaminhamento;
  - resposta que não é número repete o menu e, na 3ª vez, vai para a fila geral;
  - fluxo publicado: menu, resposta inválida, submenu, voltar com 0 e fila do setor;
  - opção de Lion com o Lion desligado encaminha para o setor escolhido;
  - pergunta guarda a resposta na ficha da conversa e depois encaminha;
  - trocar a versão no ar reinicia a conversa em andamento na versão nova;
  - desfazer a publicação volta ao menu clássico, também para quem estava no meio do fluxo;
  - com o menu de setores desligado, o robô não responde;
  - depois que um atendente assume, o robô fica calado;
  - com o chat do site desligado, nenhuma conversa nova é aberta.
- Suíte completa (`node --test test/*.test.js`): **92 passando, 0 falhas** (eram 91: saíram os 9 de `flow-route` e entraram os 10 do robô).
- Navegador (Chromium): **375 verificações em 9 larguras** (320, 375, 390, 430, 768, 1024, 1280, 1440 e 1920 px), **0 falhas** e **0 erros de JavaScript ou HTTP**. Em todas: sem rolagem horizontal e sem botões cortados. O roteiro cobre modelo, edição, destinos, publicação recusada com erro, apagar, salvar, publicar, simulador ("oi" → "Não entendi"), restaurar versão, voltar ao menu clássico e reabrir com o bloco salvo.
- Ao vivo, pelo chat do site (HTTP, servidor de teste, fluxo publicado): "oi" recebeu o aviso de horário (o relógio do servidor estava fora do horário) e o menu de setores; "2" encaminhou para "Licitação" com a mensagem de confirmação.

### Limites conhecidos
- **WhatsApp não testado aqui:** este ambiente não tem o WhatsApp conectado. O robô foi testado pelo chat do site, que usa o mesmo motor e a mesma regra de envio; a ponte com o WhatsApp não foi exercitada.
- Sem desfazer no editor: para voltar ao que estava no ar, use 🕘 Versões.
- O script do navegador fica na pasta de trabalho, fora do repositório, e não roda na suíte `node --test`.
