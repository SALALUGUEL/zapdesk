# 🔐 Segurança, acessos e pedidos LGPD (SAL SECURITY + SAL CORE, migrações 093 e 105)

Código: `src/seguranca.js` (regras e rotas `/api/seguranca`), `public/seguranca.js` (telas). Ganchos pequenos em `src/server.js` (login e sessão). Testes: `test/seguranca-login.test.js` e `test/seguranca-r2-login.test.js` (sobem o servidor de verdade), `test/seguranca-lgpd.test.js` e `test/seguranca-r2-lgpd.test.js`.

Onde fica:
- **Seu nome (canto de cima) › 🖥️ Minhas sessões e aparelhos**: para todo mundo.
- **🛡️ Compliance**, abas novas: **🖥️ Sessões e senhas**, **👥 Perfis e acessos**, **📜 Auditoria** (precisam de "Segurança: ver") e **🧾 Pedidos LGPD** (precisa de "LGPD: atender"). O administrador vê tudo.

## 1. Minhas sessões e aparelhos

- Mostra cada aparelho em que a conta está aberta: navegador e sistema (ex.: "Chrome no Android"), IP, quando entrou e o último uso. O aparelho atual aparece marcado.
- **Encerrar** derruba aquele aparelho na hora: no próximo clique, ele pede login. **Encerrar todas as outras sessões** mantém só o aparelho atual.
- A sessão atual não se encerra por aqui: use "Sair desta conta".
- Sessões abertas antes da atualização aparecem como "Aberta antes da atualização (sem detalhes)".
- **Tempo real derrubado junto (105):** quando uma sessão acaba (encerrada aqui, pelo administrador, por senha trocada, por "Sair", por inatividade ou porque a pessoa foi desativada), a conexão de tempo real (socket.io) daquela sessão cai **na hora**: a tela recebe o aviso `session:ended` e volta para o login. As outras sessões continuam conectadas. Além disso, a cada minuto o servidor confere as conexões abertas (pega a inatividade e o vencimento de 30 dias). Se essa conferência falhar, ninguém é desconectado.

### Trocar a própria senha (105)

- **Ajustes › Trocar senha** agora pede a **senha atual** e a nova. Na lista de usuários, quem troca a própria senha também digita a atual.
- O administrador trocando a senha de **outra pessoa** não precisa da senha dela (é o caminho para quem esqueceu). Isso fica na auditoria (`usuario.senha_trocada_admin`) e derruba as sessões da pessoa.
- Errar a senha atual **não conta como tentativa de login** e não bloqueia a entrada de ninguém. Tem um limite próprio: 5 erros em 15 minutos (depois disso, espera ou pede ao administrador). Cada erro fica na auditoria (`usuario.senha_atual_incorreta`).
- Depois de trocar a própria senha, os **outros aparelhos** da conta saem (este continua). Auditoria: `usuario.senha_trocada`.

### Lista de usuários por empresa (105)

- `GET /api/users` mostra só a equipe da empresa de quem pede (a empresa vem do login). A empresa 1 continua vendo os seus em todas as telas (atribuição de conversas, responsáveis, setores).
- Usuário criado em Ajustes › Usuários entra na empresa de quem criou (antes ia sempre para a empresa 1).
- O administrador só troca nome, senha, celular, função, situação e setores de usuários da própria empresa (os de outra empresa dão 404).

## 2. Sessões e senhas (Compliance)

### Política (só o administrador muda; tudo fica na auditoria `seguranca.politica`)

| Regra | Padrão | Faixa |
|---|---|---|
| Tamanho mínimo da senha | 8 | 6 a 64 |
| Tentativas erradas antes do bloqueio | 5 (como antes) | 3 a 10 |
| Minutos de bloqueio | 15 (como antes) | 5 a 60 |
| Encerrar sessão parada há | **Desligado** (30 dias desde o login, como antes) | 15 min, 30 min, 1 h, 2 h, 4 h, 8 h ou 24 h |
| Avisar no WhatsApp ao entrar por um aparelho novo | **Desligado** | liga/desliga |
| Prazo interno dos pedidos LGPD (dias) | 15 | 1 a 90 |

- **A política de senha vale só quando a senha é criada ou trocada** (Ajustes › Usuários e troca da própria senha). Nunca no login: ninguém é trancado por ter uma senha antiga curta.
- Além do tamanho, a senha nova não pode ser igual ao usuário, nem uma senha muito comum (ex.: `12345678`, `senha123`), nem um caractere repetido. Máximo de 72 caracteres.
- **Troca periódica:** vem **desligada**. O administrador pode ligar em Compliance › ⚙️ Sistema (ver "Regras de senha (176)" no fim deste documento), junto com a composição da senha e o histórico.
- **Inatividade:** ligada, a sessão parada há mais tempo que o limite cai no próximo uso (auditoria `seguranca.sessao_expirada_inatividade`). O "último uso" é anotado no máximo uma vez por minuto. Sessão aberta antes da atualização começa a contar no primeiro uso, sem cair de cara. Se algo falhar nessa conferência, a sessão continua valendo (não tranca ninguém).

### Bloqueados agora e desbloquear
- Lista quem passou do limite de tentativas erradas e quando libera sozinho.
- **Desbloquear** (administrador) zera a contagem daquela pessoa na hora (`login_unlocks`, auditoria `seguranca.login_desbloqueado`). O limite por IP (20 em 15 min) continua igual.

### Sessões abertas da equipe
- Quem tem "Segurança: ver" vê todas as sessões da empresa. O administrador **encerra** uma sessão ou **todas as sessões de uma pessoa** (auditoria `seguranca.sessao_encerrada` / `seguranca.sessoes_encerradas`). A sessão do próprio administrador não cai junto.
- Desativar um usuário ou trocar a senha dele já derrubava as sessões (continua igual).

### Aviso de login em aparelho novo
- "Aparelho" = navegador + sistema. O IP vai só na mensagem (celular troca de IP o tempo todo; alertar por IP seria spam).
- Todo login por aparelho novo fica na auditoria (`seguranca.login_aparelho_novo`), com ou sem aviso. O primeiro login de uma pessoa não conta.
- Os aparelhos conhecidos foram preenchidos com o histórico de logins na migração, para ninguém receber aviso à toa depois da atualização.
- Com o aviso ligado, a pessoa recebe no **próprio celular cadastrado em Ajustes › Usuários** (o mesmo da verificação em duas etapas): *"🔐 Novo acesso à sua conta do ZapDesk: Chrome no Android, IP …, em 19/12/2026 14:30 (horário de Cuiabá). Se foi você, pode ignorar. Se NÃO foi, troque sua senha agora e avise o administrador."*
- Precisa do WhatsApp do ZapDesk conectado. O envio acontece em segundo plano: se falhar, o login segue normal e a falha fica na auditoria (`seguranca.alerta_login_falhou`). A mensagem não entra no histórico de conversas. Com o provedor oficial (Meta), texto livre só chega a quem falou com a empresa nas últimas 24 h.

## 3. Perfis e acessos

- **Modelos prontos:** Atendente (só o padrão), Comercial, Financeiro, Frota e Gestor (vê todos os módulos e aprova reservas, OS, compras e férias; sem administrar empresas, integrações, alçadas, segurança e RH sensível). Abra cada um para ver a lista. **São pontos de partida: confira antes de aplicar.**
- **Perfis da empresa:** o administrador cria do zero ou copia um modelo, escolhe as permissões, edita e arquiva.
- **Aplicar** (administrador): as permissões avulsas da pessoa passam a ser **exatamente** as do perfil. O nome do perfil aparece na matriz. Fica na auditoria `usuario.perfil_aplicado`, com o antes e o depois. Administrador não recebe perfil (já tem todas). Depois de aplicar, dá para ajustar nas colunas de Ajustes › Usuários, como sempre.
- **Quem tem acesso a quê:** matriz pessoa × permissão (👑 administrador, ✅ avulsa, ☑️ padrão de todo atendente; 🔒 = só pessoas, o Lion nunca recebe), com filtro e exportação em **CSV** e **Excel (XLSX)** (auditoria `seguranca.matriz_exportada`).

## 4. Auditoria

- Mostra o registro de auditoria **da empresa**, com filtros: período (horário de Cuiabá), pessoa, tipo de ator (pessoa, Lion, sistema, gateway), "ação contém", entidade e ID. São 100 por página.
- **Exportar** em CSV ou Excel: até 10.000 linhas com os filtros escolhidos. A exportação também fica registrada (`seguranca.auditoria_exportada`).
- Senhas, códigos e documentos nunca são gravados na auditoria.

## 5. Pedidos LGPD do titular

Base: Lei 13.709/2018, art. 18 (direitos do titular) e art. 19 (confirmação e acesso). Fonte: https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709.htm

- **Registrar pedido:** tipo (os incisos do art. 18 e a oposição do § 2º), nome do titular, CPF/CNPJ (**só os 4 últimos dígitos ficam guardados**; o documento inteiro fica no CRM), contato para resposta, por onde chegou, data de recebimento, nº do cliente no CRM (opcional), responsável e o que foi pedido. Recebe o protocolo `LGPD-0001`.
- **Prazo:**
  - **Confirmação e acesso:** prazo **legal** de até 15 dias do requerimento (art. 19, II).
  - **Demais tipos:** a lei remete a regulamento (art. 18, § 5º). O prazo mostrado é **interno da empresa** (padrão 15 dias, ajustável), e a tela diz isso.
  - Vencidos aparecem em destaque e no contador da aba.
- **Andamento:** responsável, ligação ao cliente, **conferência de identidade** (obrigatório dizer como foi conferida), resposta, situação (recebido, em andamento, atendido, indeferido, cancelado) e notas. Tudo vai para o histórico do pedido e para a auditoria (`lgpd.pedido_registrado`, `lgpd.pedido_atualizado`).
  - **Atendido** exige identidade conferida e a resposta dada.
  - **Indeferido** exige as razões de fato ou de direito (art. 18, § 4º).
  - Pedido encerrado só aceita nota.
- **Ações:**
  - **📄 Relatório do titular:** é o relatório do CRM (administrador).
  - **🧹 Anonimizar o cliente:** usa a mesma anonimização do CRM. Só o administrador, só em pedidos de anonimização, eliminação, revogação ou oposição, com o cliente ligado, a identidade conferida e confirmação. Não pode ser desfeita. Faturas, recibos e lançamentos contábeis continuam guardados (guarda legal, P-17).
  - **📦 Portabilidade (105):** em pedidos de **portabilidade** ou **acesso**, com o cliente ligado e a identidade conferida, o administrador baixa a cópia estruturada em **JSON** ou **CSV** (`seção;item;campo;valor`): cadastro, contatos, condutores, documentos (só a lista), reservas, pagamentos, contratos, **faturas** (do cliente ou com o mesmo CPF/CNPJ), conversas resumidas (quantidade de mensagens e período), solicitações de manutenção e avaliações. Datas em ISO 8601. Base: art. 18, V, e art. 19, § 3º ("em formato que permita a sua utilização subsequente"). **Não entram** anotações e observações internas do cadastro, restrições internas, oportunidades de venda e observações internas das faturas (segredo comercial, art. 19, § 3º). Fica no histórico do pedido e na auditoria (`lgpd.portabilidade_gerada`).
  - **📣 Comunicação a quem recebeu os dados (105):** em pedidos de correção, anonimização, eliminação, revogação ou oposição, registra-se a comunicação aos agentes de tratamento que receberam os dados, para que repitam o procedimento (art. 18, § 6º). Para cada destinatário: procedimento (correção, eliminação, anonimização, bloqueio), situação (comunicado, comprovadamente impossível ou esforço desproporcional), por onde e quando. As exceções exigem justificativa. O pedido mostra "nenhuma registrada" até haver um registro (não impede concluir). A tela sugere destinatários conforme o que está ligado (WhatsApp, IA, Dropbox, gateway); a equipe completa (seguradora, contador…). Auditoria: `lgpd.comunicacao_registrada`.
- **O sistema não envia nada ao titular nem à ANPD:** a resposta é dada pelo canal combinado e registrada aqui. O atendimento é gratuito (art. 18, § 5º).

## 6. Permissões

| Permissão | O que libera |
|---|---|
| `seguranca.ver` | Auditoria (ver e exportar), matriz de acesso, perfis (ver), sessões da equipe (ver) e bloqueados (ver) |
| `lgpd.atender` | Registrar e atender pedidos LGPD do titular |
| administrador | Política, desbloquear, encerrar sessões de outra pessoa, criar/editar/aplicar perfis, anonimizar pelo pedido |
| (nenhuma) | Minhas sessões |

As duas permissões são **só de pessoas** (HUMAN_ONLY): o Lion nunca recebe. Para ver as abas, a pessoa precisa também abrir o 🛡️ Compliance (administrador ou "Compliance: ver").

## 7. Rotas (`/api/seguranca`)

- `GET /minhas-sessoes` e `POST /minhas-sessoes/:id/encerrar` (`:id` = número da sessão ou `outras`).
- `GET /meta`, `PUT /politica`, `GET /bloqueados`, `POST /bloqueados/:userId/desbloquear`.
- `GET /sessoes`, `POST /sessoes/:id/encerrar`, `POST /usuarios/:id/encerrar-sessoes`.
- `GET|POST /perfis`, `PUT /perfis/:id`, `POST /perfis/:id/arquivar`, `POST /usuarios/:id/aplicar-perfil` (`{ perfil: 'financeiro' | 'p12' }`).
- `GET /matriz`, `GET /matriz/exportar?formato=csv|xlsx`. Desde a frente 202 a planilha segue a tela: uma linha por permissão (nome por extenso, sem o número interno da frente), o código numa coluna própria ("Código interno") e uma coluna por pessoa; as três primeiras linhas trazem o login, a situação e o perfil de cada pessoa.
- `GET /auditoria?de=&ate=&user_id=&actor_type=&acao=&entidade=&entidade_id=&limit=&offset=`, `GET /auditoria/filtros`, `GET /auditoria/exportar?…&formato=csv|xlsx`.
- `GET /lgpd/meta`, `GET|POST /lgpd/pedidos`, `GET|PUT /lgpd/pedidos/:id`, `POST /lgpd/pedidos/:id/anonimizar` (`{ confirm: true }`).
- 105: `GET /lgpd/pedidos/:id/portabilidade?formato=json|csv`, `POST /lgpd/pedidos/:id/comunicacoes`, `GET /lgpd/destinatarios`.
- 105 (em `src/server.js`): `PATCH /api/users/:id` com `{ password, current_password }` quando é a própria senha.

## 8. Banco (migração 093_seguranca, só acrescenta)

- `sessions`: colunas novas `ip`, `user_agent`, `last_seen`. As sessões continuam guardadas só como hash.
- `users.perm_profile`: nome do último perfil aplicado.
- Tabelas novas: `login_unlocks`, `known_devices`, `perm_profiles`, `lgpd_requests` e `lgpd_request_events`.
- Migração **105_seguranca_r2**: tabela `lgpd_request_communications` (comunicações do art. 18, § 6º).

## Aparência e avisos (frente 136)
- Tela no padrão visual da SAL (docs/UX-PADRAO.md e public/css/pessoas.css): indicadores em cartões, filtros em
  linha, tabelas com cabeçalho e linhas alternadas (rolam dentro da própria caixa no celular), etiquetas de situação
  com as cores do padrão (legíveis no modo escuro) e alvos de toque de pelo menos 40 px no celular.
- Confirmações, motivos e justificativas usam a janela padrão do sistema (dsConfirm/dsPrompt) e os avisos aparecem
  no canto da tela (dsToast); mensagens longas que precisam ser lidas abrem numa janela com "Entendi".
  Cancelar a janela não faz nada. As regras e o que cada botão faz continuam os mesmos.
## 9. Rastreio dos ajustes antigos (137)

As rotas antigas de `src/server.js` que mudam pessoas e ajustes não gravavam a auditoria. Desde a frente 137, `rastreioAjustes()` (em `src/core/integridade.js`, uma linha em `server.js`) observa essas rotas e, **só quando a rota responde com sucesso e há uma pessoa logada**, grava no `audit_log`:

| Ação | Quando | Detalhe gravado |
|---|---|---|
| `usuario.criado` | Ajustes › Usuários › novo | usuário e perfil (nunca a senha) |
| `usuario.perfil_alterado` | troca administrador ↔ atendente | de / para |
| `usuario.desativado` / `usuario.reativado` / `usuario.nome_alterado` | edição do usuário | — / de, para |
| `usuario.setores` | setores do atendente | antes / depois (ids) |
| `setor.criado` / `setor.alterado` | Ajustes › Setores e robô | nome / campos |
| `ajustes.alterados` | Ajustes gerais, Fiscalização, Avisos, Chat do site, Encaminhamento | **nomes** dos ajustes mudados; chave/senha/token aparece só como "(trocada)", nunca o valor |
| `disparo.criado` / `alterado` / `pause` / `resume` / `cancel` / `retry` / `apagado` | Disparos em massa | id e nome |
| `respostas_rapidas.*`, `etiqueta.apagada` | textos padrão e etiquetas | atalho / id |
| `whatsapp.desconectado`, `whatsapp.pareamento_pedido`, `backup.executado`, `backup.dropbox_desconectado` | conexões | — |
| `mcp.chave_gerada` / `mcp.chave_revogada` / `mcp.pedido_decidido`, `canal_oficial.credencial_*` | chaves e credenciais | tipo / nome (nunca o valor) |

Pedido recusado (403/400) não grava nada. Também na 137:
- `audit()` passou a aceitar o ator no formato das rotas (`{ type: 'user', user }`): registros do CRM (cliente criado/alterado/importado/anonimizado), LION DOCS, Flow e portais ficavam **sem a pessoa** (`actor_id` nulo) e agora gravam quem fez.
- CRM: `crm.oportunidade_criada` e `crm.oportunidade_etapa` (com o motivo da perda).
- Licitações: `licitacao.composicao_custo` ao incluir, alterar (antes/depois) e remover custo da composição de preço.

## 10. Conferência de integridade (137)

`GET /api/integridade` (permissão **`seguranca.ver`**, só pessoas) roda uma conferência **só de leitura** dos dados da empresa e devolve `{ ok, problemas, itens: [{ key, label, onde, total, exemplos }] }` (até 20 ids de exemplo por item). Cada conferência fica na auditoria (`seguranca.integridade_conferida`). Nada é corrigido sozinho e nada é apagado: cada item diz onde a pessoa resolve.

| Item | O que aponta |
|---|---|
| `fatura_paga_cobranca_aberta` / `fatura_emitida_cobranca_paga` / `fatura_ativa_cobranca_cancelada` | fatura e cobrança do Financeiro em situações diferentes |
| `fatura_total_itens` | total da fatura ≠ soma dos itens − desconto |
| `pago_sem_data` | lançamento "pago" sem data de pagamento |
| `baixa_em_dobro_caixa` | duas baixas ativas da mesma cobrança no Caixa |
| `veiculo_locado_sem_saida` / `saida_aberta_carro_disponivel` | situação do carro × saída em aberto na Frota |
| `fechamento_sem_cobranca` | locação fechada com valor a cobrar sem conta a receber ativa |
| `contrato_ativo_reserva_encerrada` | contrato ativo de pedido cancelado, recusado ou expirado |
| `os_concluida_sem_custo` | OS concluída sem o lançamento de manutenção feita |
| `lancamento_contabil_desequilibrado` | lançamento contábil lançado com débito ≠ crédito |
| `saldo_estoque_divergente` | saldo item × local ≠ soma das movimentações |
| `cliente_documento_repetido` | mesmo CPF/CNPJ gravado com e sem pontuação |

**Tela (frente 142)**: 🛡️ Compliance › **🧪 Integridade** (ao lado da 📜 Auditoria; a aba só aparece com `seguranca.ver`,
como as outras abas da 093 — o Compliance em si pede `compliance.ver`). Chama `GET /api/integridade`, mostra cada
conferência com selo **✓ ok / ⚠ N caso(s) / erro**, os itens com problema primeiro, e lista os casos com um rótulo legível
("Fatura nº 12 · Cliente", "Placa ABC1D23 · Mobi", "Saída #4 · placa … · cliente") vindo de
`POST /api/painel/integridade-rotulos` (`seguranca.ver`, só registros da empresa ativa). **Abrir ›** fecha o Compliance e
abre o módulo e a aba onde se resolve (pelo botão original do rail), já procurando a placa/número/cliente quando a lista tem
busca. **⬇️ Exportar CSV** baixa todas as conferências e casos (separador `;`, com o cabeçalho padrão de relatório).
Nada é corrigido pela tela.

## 9. Rodada 4 (frente 138): varredura automática das rotas e correções

**Varredura automática** — `test/seguranca-rotas.test.js` sobe o servidor de verdade, lê a lista de TODAS as rotas do app
Express (`src/core/rotas.js`; o servidor grava a lista só quando recebe `ZAPDESK_ROTAS_ARQUIVO`, nos testes) e confere:

1. **Sem login**: toda rota `/api/*` e da área logada do portal (`/portal/api/*`) responde **401**, fora a lista revisada
   `PUBLICAS` (login/sair, webhook do gateway, aceite do contrato/aditivo e fatura pelo link com token, formulários e login do
   portal). **Rota nova sem `auth` faz o teste falhar** — proteja a rota ou, se ela é pública de propósito, revise e inclua na lista.
2. **Atendente só com as permissões padrão**: as áreas sensíveis (financeiro, caixa, cobrança, faturamento, contabilidade, fiscal,
   RH, jurídico, segurança, compliance, integrações, licenciamento, migração, webhooks, diretoria, orçamento, precificação,
   patrimônio, sinistros, manutenção, compras, backup e ajustes) não respondem 2xx, fora as rotas "minhas/meu" revisadas
   (`AGENTE_PODE`: próprias despesas e cartões, "eu" do RH, minhas sessões, minha 2FA, meu plano). Nenhum erro 500.
3. **Administrador de outra empresa**: chama TODAS as rotas (GET e as que alteram, com ids da empresa 1) e nenhuma resposta traz
   dado da empresa 1; a assinatura (hash) de todas as linhas da empresa 1 é a mesma antes e depois.
4. **Restrito às suas unidades**: nada da outra unidade aparece em nenhuma rota GET (exceções revisadas abaixo).
5. **Lion**: nunca tem permissão HUMAN_ONLY; só `LION_ALLOWED`; e os lugares do código que agem "como Lion" ficam presos a
   cotação, criar pedido, vínculo com o CRM e auditoria (uso novo do ator Lion faz o teste falhar para revisão).
6. Cabeçalhos, cookie, limite de tentativas, CSRF, arquivo `.html` da conversa e registro de acesso LGPD (abaixo).

**Correções desta rodada**

| Gravidade | Onde | O que acontecia | Correção |
|---|---|---|---|
| Alta | `GET /media/:file` (`src/server.js`) | Documento recebido pelo WhatsApp com tipo `text/html` era gravado como `.html` e aberto na própria página do sistema: o script do remetente rodaria com a sessão de quem abriu (XSS armazenado vindo de fora) | Fora da lista de tipos seguros (foto, áudio, vídeo, PDF, texto): sempre **download** (`attachment`) e documento isolado (`Content-Security-Policy: default-src 'none'; sandbox`) |
| Alta | `/api/portal/settings`, `/api/portal/dbx/*`, `/api/portal/mail/test`, `/api/portal/docs/test` | O administrador de **outra empresa** (licenciado) alterava as configurações da INSTALAÇÃO (site, e-mail SMTP, pastas e conexão do Dropbox — tabela `settings`, sem empresa) | Só com a **empresa principal** ativa; as demais recebem **403** `SO_EMPRESA_PRINCIPAL` |
| Média | Pedidos e contratos (`/api/lion/reservations`, `/api/contracts`, `/api/rent/*`, `/api/frota/checkout/*`, `/api/frota/caucao/reserva|contrato/:id`, `/api/marketing/pedidos/:id/marketing`) | O funcionário restrito via pedidos/contratos de outra unidade | Escopo pela unidade do pedido/contrato (`reservationGuard`, `keepReservationsInScope`, `keepContractsInScope` em `src/core/escopo.js`); sem unidade continua visível |
| Média | `GET/POST /api/compras/os/:id/avaliacao`, `GET /api/ligacoes/compras/pedidos/:id` | Restrito via/avaliava OS de carro e compra de outra unidade | 404 fora do escopo (mesma regra de `purchaseOf`/carro) |
| Baixa | Página principal | Sem CSP; sem HSTS | CSP de base em todas as respostas (`object-src 'none'; base-uri 'self'; frame-ancestors 'self'; form-action 'self'`) e HSTS atrás de HTTPS. Scripts e estilos não foram restringidos: a tela usa estilos inline e janelas de impressão com script (ver pendências) |
| Baixa (LGPD) | Ficha do cliente, cliente 360 e dados sensíveis do RH | Abrir a ficha não deixava registro de acesso | `lgpd.dados_acessados` na auditoria (uma vez a cada 30 min por pessoa e registro), também no relatório do titular (`src/core/acesso-dados.js`) |
| Baixa (LGPD) | Relatório do titular | Não trazia cobranças, faturas e multas ligadas ao cliente | Seções novas `cobrancas`, `faturas`, `multas` (JSON e página). A anonimização continua NÃO apagando lançamentos financeiros e documentos fiscais (guarda por obrigação legal, art. 16, I) |

**Conferido e mantido**: cookie da sessão `HttpOnly; SameSite=Lax` e `Secure` atrás de HTTPS; bloqueio por tentativas (5 em 15 min por
usuário, 20 por IP → 429); 2FA (aplicativo e WhatsApp — `test/2fa-whatsapp.test.js`); CSRF por Origem/Referer; uploads com limite de tamanho
em todos os `multer` (nome do arquivo gerado pelo servidor, `path.basename` nas leituras); injeção SQL — varredura com aspas, `--` e chaves
JSON maliciosas em todas as rotas sem nenhum erro de SQL (as consultas montadas com nomes de coluna usam listas fixas do código);
telas — varredura dos `innerHTML` de `public/*.js`: os dados vindos do servidor passam por `esc()`.

**Escopo por unidade — o que fica de fora (revisado)**: telas que mostram só NOMES (unidades, contas, locais, centros de custo) para
escolher; o local padrão no cadastro de itens do estoque (catálogo da empresa); contabilidade, orçamento, jurídico, auditoria de
segurança e as listas de usos de cupom, indicações e NPS do Marketing (áreas centrais, sem unidade por natureza).

## 10. Frente 144: CSP rígida de scripts no painel e dados da instalação no portal

**CSP do painel** — a página do painel (`/` e `/index.html`, `src/server.js`, constante `CSP_PAINEL`) agora sai com
`script-src 'self'; script-src-attr 'none'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'; form-action 'self'`:
só rodam os arquivos `.js` do próprio servidor — nenhum `<script>` inline, nenhum `onclick=`/`onerror=` em HTML montado, nenhum
`javascript:`, `eval` ou `new Function`. Um XSS que conseguisse injetar HTML na tela não executa script. Estilos inline continuam
liberados (a tela usa `style=`). `/ajuda.html`, o portal, o chat do site e as páginas de impressão/2ª via (que têm
botão "Imprimir" com `onclick`) continuam com a CSP de base da rodada 4. `/ds-guia.html` recebe a `CSP_PAINEL` desde a frente 145
(o script inline e o `onsubmit=` do guia foram para `public/ds-guia.js`; rota própria em `src/server.js` antes do `express.static`).

O que mudou para isso: o tema claro/escuro saiu do `<script>` inline para `public/tema-inicial.js`; os três handlers inline de
`public/app.js` viraram `addEventListener` (imagem que não carrega some por um ouvinte único em `img[data-sem-erro]`; ✕ do resumo);
as impressões da ata (Governança), do aviso de férias coletivas e do espelho de ponto (RH) usam o quadro oculto `printHtml()`
(sem `window.open` + `document.write`; o quadro herda a CSP e não tem script). `test/144-csp-ux.test.js` **falha se surgir handler
inline, `<script>` inline, `javascript:`, `eval`, `setTimeout` com texto ou `document.write`** em `public/*.js`/`index.html`, e confere o
cabeçalho do painel e das outras páginas. Conferido no navegador (Playwright): 42 telas de módulo e 183 abas abertas sem nenhuma
violação de CSP nem erro de JavaScript.

**`/api/portal/meta`** — o servidor e o usuário do e-mail de envio (SMTP), a conta e a chave do app do Dropbox e as pastas-raiz do
portal são da INSTALAÇÃO: só o administrador com a empresa principal ativa (quem pode alterá-los, regra 138) os recebe. Os demais
(atendentes e o administrador de empresa licenciada) recebem só o que a tela de solicitações usa: portal ligado, aviso por WhatsApp,
login, `mail_ready` (sim/não) e `dbx_company.connected` (sim/não), com `pode_configurar: false` — a aba ⚙️ Ajustes do portal fica só de
leitura com o aviso "Só na empresa principal".

## 11. Frente 147: CSP rígida também nas páginas do servidor e CSP do painel completa

Código: `src/core/csp.js` (políticas, middleware `cspHtmlRigida`, `cspPainel`, `botaoImprimir`), `public/imprimir.js`,
`public/aceite.js`. Teste: `test/147-csp-paginas.test.js` (trava: falha se aparecer `onclick=`/`on*=`, `<script>` inline sem nonce,
`javascript:` ou `script-src 'unsafe-inline'` em qualquer HTML montado em `src/**/*.js`).

**Páginas HTML do servidor** — impressão e 2ª via da fatura e do recibo (painel e Minha conta), link público da fatura (com o
bloco Pix/boleto), contrato e aditivo (impressão, link público, aceite e "aceito"), documento gerado e notificação do Jurídico,
relatório jurídico, relatório LGPD do titular, etiquetas do estoque, termo/etiquetas do patrimônio, mapa/pedido/contagem de
suprimentos, relatórios da contabilidade, `/ajuda.html` e as telas de aviso (link vencido, arquivo não encontrado):
- nenhuma tem mais script ou handler inline. O botão "Imprimir" é `<button data-imprimir>` e o clique é tratado por
  `public/imprimir.js` (carregado com `?v=` = hash do arquivo); o Pix copia e cola usa `data-selecionar`/`data-copiar`;
  o formulário de aceite do contrato/aditivo foi para `public/aceite.js` (o formulário leva `data-de`/`data-para`);
- toda resposta `text/html` que não define política própria recebe `script-src 'self'; script-src-attr 'none'` + a CSP de base
  (middleware `cspHtmlRigida` em `src/server.js`; JSON, PDF, imagens e downloads não mudam). As que já tinham política própria
  (`default-src 'none'; style-src 'unsafe-inline'; …`) trocaram `script-src 'unsafe-inline'` por `script-src 'self'; script-src-attr 'none'`;
- o certificado da Qualidade já usava nonce (mantido); a janela do **chat do site** passou de `'unsafe-inline'` para **nonce**
  novo a cada página (`script-src 'self' 'nonce-…'; script-src-attr 'none'`).
- Ficou de fora: `/ds-guia.html` (guia do design system, de outra frente, tem `<script>` inline) — segue só com a CSP de base.
  Observação: quem SALVAR a página de impressão no computador e abrir o arquivo local fica sem o botão (o script é do servidor);
  Ctrl+P continua funcionando.

**Painel (`/`)** — `cspPainel(host)`:
`script-src 'self'; script-src-attr 'none'; connect-src 'self' ws://HOST wss://HOST; img-src 'self' data: blob: https:;
media-src 'self' blob: data:; font-src 'self' data:; style-src 'self' 'unsafe-inline'; worker-src 'self'; manifest-src 'self'` + base.
- `connect-src`: a tela só fala com o próprio servidor (fetch `/api` e socket.io no mesmo host). O ws/wss do host do pedido entra
  explícito porque Safari antigo não casa `'self'` com WebSocket; host com caractere estranho é ignorado (fica só `'self'`).
- `img-src … https:` — **ficou largo de propósito**: até a 147 a foto do modelo de veículo (Comercial › Tabela de preços ›
  Veículos) era só um endereço digitado pela equipe, de qualquer site. **Frente 148:** a foto do modelo passou a ser ENVIADA como
  arquivo (JPG/PNG/WEBP conferido pelo conteúdo, até 5 MB, cifrado em `DATA_DIR/modelos-fotos`, no backup) e servida pelo próprio
  servidor (`/api/lion/models/:id/foto`); o formulário não oferece mais o campo de endereço para modelo novo. **Avaliação da 148:**
  o `https:` **continua** porque os modelos que já tinham endereço seguem mostrando essa foto (requisito: dados existentes não
  quebram) — é a ÚNICA dependência de imagem externa do painel: fotos da frota, avatares e mídia do WhatsApp (`/media`), logos
  (`/icons/...`) e a foto do modelo enviada vêm do próprio servidor; QR do 2FA e gráficos são `data:`, miniaturas antes do envio
  são `blob:`. A lista de veículos da Tabela de preços marca "· foto por endereço" em cada modelo que ainda depende disso.
  **Para fechar:** quando nenhum modelo tiver essa marca (envie a foto como arquivo ou apague o endereço), tire `https:` do
  `img-src` em `cspPainel` (`src/core/csp.js`). Endereço novo gravado pela API só é aceito se começar com `https://`.
- `style-src 'unsafe-inline'` — **ficou**: o painel inteiro usa `style="…"` e blocos `<style>` nas impressões pelo quadro oculto;
  tirar exigiria reescrever as telas. Estilo inline não executa script; o risco que sobra é de "CSS injection" (vazamento visual),
  menor que o de script.
- Sem `default-src`/`frame-src`: o e-mail abre num `<iframe sandbox>` do próprio servidor e o quadro de impressão é `about:blank`.
- Conferido no Playwright (iPhone 13 e 1366×768, claro e escuro): painel, RH, Jurídico, Compras e as páginas de impressão/públicas
  sem violação de CSP nem erro de JavaScript; o botão Imprimir das páginas do servidor chama a impressão pelo script externo.

## 12. Regras de senha (frente 176) — Compliance › ⚙️ Sistema
Decisão registrada em `docs/DECISOES-2026-12-21.md` §7. Só o **administrador** muda (o Lion nunca); cada mudança fica na
auditoria `seguranca.regras_senha` (antes e depois). Vale por empresa.

| Regra | Padrão | Faixa |
|---|---|---|
| Tamanho mínimo (seção 2, "Política") | 8 | 6 a 64 |
| Pelo menos uma letra | **ligado** | liga/desliga |
| Pelo menos um número | **ligado** | liga/desliga |
| Letra maiúscula / letra minúscula / caractere especial | desligados | liga/desliga |
| Não repetir as últimas senhas | **5** | 0 (pode repetir) a 12 |
| Senha expira a cada (dias) | **0 = não expira** | 0 a 730 |
| Avisar quantos dias antes de expirar | 7 | 0 a 30 |

- **Vale só na próxima vez que a senha é criada ou trocada.** Ninguém é obrigado a trocar agora e as senhas atuais continuam
  entrando normalmente (as regras nunca são conferidas no login).
- **Histórico:** o sistema guarda só o **hash** das senhas antigas (o mesmo que já existia; nunca a senha), no máximo 12 por
  pessoa, e recusa a senha nova igual à atual ou a uma das últimas N (`SENHA_REPETIDA`). Composição não atendida → `SENHA_COMPOSICAO`
  com o que faltou, em português.
- **Expiração (opcional):** ligar não expira ninguém na hora — o prazo conta a partir do dia em que foi ligada (ou da última
  troca, o que for mais recente). Perto do prazo a pessoa vê um aviso ao entrar; vencida, o painel abre a troca de senha e o
  servidor responde 403 `SENHA_EXPIRADA` a tudo, menos: ver a própria conta, trocar a **própria** senha, sessões, empresa
  ativa e sair. Vale para todos, administrador incluído. O administrador pode trocar a senha de quem esqueceu a atual
  (Ajustes › Usuários), como sempre.
- Rotas (`/api/sistema-176`): `GET /minha-senha` (situação e exigências, para a tela), `GET|PUT /senha` (administrador).
- Banco (migração `176_a_regras_senha`, só acrescenta): `users.password_changed_at`, tabela `password_history` e o gatilho
  `trg176_senha_trocada` (anota a data e guarda o hash antigo em qualquer troca, por qualquer caminho).
- Não faz: tamanho **máximo** configurável (fica em 72, limite do algoritmo); recuperação de senha por e-mail (depende do SMTP, P-10).

### Itens por página (176)
Menu do usuário › 📄 Itens por página nas listas: 10, 25, 50, 100 ou "padrão de cada lista". É da pessoa (tabela `user_prefs`,
migração `176_d`), vale em qualquer aparelho, nas listas que já têm páginas: **Auditoria** e **E-mail**. Rotas
`GET|PUT /api/sistema-176/preferencias`. As demais listas não paginam (mostram tudo ou têm limite fixo) e não mudaram.

## Auditoria em leitura comum (frente 201)

A aba **📜 Auditoria** e a exportação mostram cada registro para quem não é programador. **Só a apresentação mudou**: a tabela
`audit_log`, o que cada módulo grava nela e os filtros continuam iguais.

- `src/core/auditoria-leitura.js` traduz: `acaoLegivel('frota.vistoria_assinada')` → "Frota · Vistoria assinada" (dicionário
  `ACOES` para as mais vistas; as demais são derivadas do nome do módulo em `MODULOS` + as palavras do código com acento — nunca
  o código cru); `entidadeLegivel('fleet_inspection')` → "Vistoria"; `detalheItens(detail)` → lista `[{ rotulo, valor }]` com
  data em dd/mm/aaaa (e hh:mm de Cuiabá), valor em R$ (campos `*_cents`), percentual, sim/não e situação por extenso.
- **Frente 202:** o dicionário ganhou os nomes próprios das ações do dia a dia (reservas, locações, frota, financeiro,
  faturamento, clientes, compras, segurança/acesso) em `src/core/auditoria-acoes-202.js` — lá fica só o texto depois do nome do
  módulo. Ação nova e frequente: acrescente uma linha lá (frase completa, com concordância). `test/202-apresentacao.test.js`
  falha se alguma ação do código sair com sublinhado ou ponto, ou se o dicionário citar ação que o código não registra.
- **Frente 218 (P-217c):** o registro "Ajustes · Alterados" guarda quais ajustes mudaram pelo nome do campo do formulário
  (`hours_enabled`, `menu_text`). A linha do detalhe passou a se chamar **Ajustes alterados** (era "Chaves") e cada ajuste sai com
  o nome de tela, de `src/core/auditoria-rotulos-218.js` (`AJUSTES_218`). Ajuste novo nas rotas de Ajustes sem nome lá faz
  falhar `test/218-a-auditoria-ajustes.test.js`.
- `GET /api/seguranca/auditoria` **acrescenta** a cada linha `action_label`, `entity_label`, `detail_itens` e `quando`; os campos
  `action`, `entity`, `detail` e `at` continuam como eram. `GET /api/seguranca/auditoria/filtros` acrescenta `acoes_label` e
  `entidades_label` (o valor enviado ao filtro continua sendo o código).
- Tela (`public/seguranca.js`): Quando · Quem · Ação · Registro · Detalhe ("Campo: valor"). O código da ação, o nome técnico do
  registro e o JSON gravado ficam recolhidos em **Ver detalhe técnico**. Em "Ação contém", escolher o nome do módulo (ex.: Frota)
  envia o código de sempre; digitar um trecho do código continua funcionando.
- Exportação (CSV/Excel): Quando, Quem, Tipo de ator, Ação, Registro, Nº do registro, Detalhe e, no fim, as três colunas técnicas
  (Ação, Registro e Detalhe como gravados).
- Ação nova num módulo: não precisa fazer nada (o nome é derivado). Para dar um nome melhor, acrescente a linha em `ACOES`; campo
  novo no detalhe, em `CAMPOS`. `test/201-linguagem-de-tela.test.js` falha se alguma ação registrada no código sair como código.
