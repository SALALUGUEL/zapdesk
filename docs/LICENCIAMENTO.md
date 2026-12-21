# 🤝 Licenciados e franquias (Missão M22)

Botão **🤝 Licenciados** na barra lateral (computador). Ele **só aparece para a matriz (SAL)**: usuários da empresa 1 com "Licenciamento: ver" (o administrador tem sempre) ou o superadministrador. O administrador de qualquer outra empresa, inclusive a de um licenciado, **não** vê o botão nem consegue usar as rotas. Alterar exige "Licenciamento: gerenciar". As duas permissões são **só de pessoas**: o Lion nunca recebe.

**Nada comercial vem pré-cadastrado.** Não há planos, valores, percentuais de royalty, territórios nem cláusulas prontos. A SAL preenche quando decidir o modelo comercial (pendência **P-22**). Até lá, a tela mostra **"definir (P-22)"**.

Código: `src/licenciamento.js` (migração `062_licenciamento`), tela `public/licenciamento.js`, rotas `/api/licenciamento`, testes `test/licenciamento.test.js`.

## Decisão de modelo: cada licenciado é uma empresa isolada

O licenciado (parceiro ou franqueado que opera com a Plataforma SAL) **ganha uma empresa própria** na tabela `companies`, o mesmo modelo de multiempresa que já existe (`src/core/tenancy.js`). Motivos:

- Tudo o que os módulos novos gravam leva o `company_id` da empresa e é filtrado por ele. O isolamento já é coberto por `test/isolamento.test.js` (empresa B não lista nem abre dados da A em 18 módulos). Usando uma empresa por licenciado, esse isolamento vale para ele **sem nenhum código novo**.
- Os indicadores de uso (usuários, carros e unidades) saem direto da empresa do licenciado.
- Os módulos e limites do plano ficam gravados nas configurações da empresa dele (`company_settings`), prontos para o bloqueio quando houver login.

O cadastro comercial (`lic_*`) pertence à **matriz** (empresa 1). A empresa do licenciado:

- é criada **sem nenhum usuário**, com o nome fantasia (ou a razão social);
- fica **inativa** (`companies.active = 0`) fora da situação "ativo" e ativa quando o licenciado é ativado (hoje esse campo é só informativo);
- recebe `licenciamento.licenciado_id`, `licenciamento.situacao`, `licenciamento.plano_id` e `licenciamento.modulos` em `company_settings`.

A empresa 1 **nunca** é alterada. Este módulo não cria login nem mexe em autenticação ou 2FA (o login do licenciado é da migração 111, abaixo).

### Login do licenciado (migração 111)

O núcleo antigo do atendimento (conversas, mensagens, respostas rápidas, etiquetas e agendamentos do WhatsApp, em `src/db.js`) **não tem `company_id`**: ele é da empresa principal (há um WhatsApp só). Desde a migração 111 (`src/core/empresa-ativa.js`) o licenciado pode ter login com segurança:

- **Usuários do licenciado:** o administrador da matriz libera a si mesmo o acesso à empresa do licenciado como administrador (menu do usuário › **🏢 Acessos a outras empresas**), troca a empresa ativa no topo e cadastra a equipe em Configurações › Usuários. Os usuários ficam **presos à empresa do licenciado** (empresa de origem = a dele); o administrador do licenciado também cadastra a própria equipe.
- **Sem conversas da SAL:** quem está com a empresa do licenciado ativa recebe **403** em todas as rotas do atendimento (conversas, mensagens, arquivos, setores, respostas rápidas, etiquetas, chat interno, relatórios, configurações gerais, backup, WhatsApp), o tempo real recusa a conexão, a fila e o chat interno não o avisam e o CRM dele não puxa conversa nem arquivo pelo número. A tela mostra só os módulos.
- **Setores da SAL escondidos (154):** RH, Tarefas, Qualidade e Lion não listam os setores da SAL para a empresa do licenciado (lista vazia).
- **Licenciado suspenso ou encerrado** (empresa inativa): a equipe dele não entra (login 403 `EMPRESA_INATIVA`) e as sessões abertas caem.
- **Ainda não:** WhatsApp próprio do licenciado (outra conexão por empresa e `company_id` nas conversas). O bloqueio dos módulos fora do plano e dos limites existe desde a 126 como **opção desligada** (veja "Regras do plano (126)").

## 1. Licenciados

- Razão social, nome fantasia, **CNPJ** (dígitos conferidos, único), e-mail e telefone **da empresa**, plano, **situação**, início e fim do contrato e observações.
- **Responsável** (nome, CPF conferido, e-mail e telefone): fica **cifrado no banco** (AES-256-GCM, mesma chave dos documentos) e só aparece descifrado para quem vê o licenciamento. **Nunca** entra em `audit()`, no histórico nem nos logs.
- **Situação:** prospecção → ativo → suspenso → encerrado (qualquer ordem), com histórico. **Ativar exige plano** (e plano não arquivado). **Suspender e encerrar exigem motivo.** Ativar com conflito de território mostra um aviso.
- **Contrato vencido:** licenciado ativo com fim do contrato no passado aparece marcado.
- **Documentos** (contrato assinado, documentos societários etc.): PDF ou imagem de até 10 MB, **cifrados** em `DATA_DIR/licenciamento`, pasta incluída no backup dos arquivos (`src/backup-arquivos.js`). Abrir fica registrado no audit. Arquivar mantém o arquivo.
- **Histórico** (`lic_events`): criação, alterações (só os nomes dos campos, sem os valores pessoais), plano, situação, território e documentos, com quem e quando.
- Nada se apaga: licenciado é encerrado, território é removido (marcado) e documento é arquivado.

## 2. Planos

- Nome, descrição e **módulos incluídos**, escolhidos na lista dos módulos que já existem na plataforma (atendimento, comercial, CRM, contratos, solicitações/portais, frota, manutenção, sinistros, logística, licitações, financeiro, caixa, faturamento, compras, RH, jurídico, contabilidade, fiscal, orçamento/BI, precificação, compliance, integrações, qualidade, tarefas, empresas/unidades).
- **Limites:** usuários, carros e unidades. Vazio = limite não definido.
- **Valores:** taxa de adesão (R$), mensalidade (R$), royalty (%) e base do royalty (texto). **Ficam vazios até a SAL preencher**: na tela aparecem "definir (P-22)". O sistema não sugere nenhum valor.
- Mudar módulos ou limites do plano atualiza a empresa de todos os licenciados dele.
- Arquivar só é possível quando nenhum licenciado em prospecção, ativo ou suspenso usa o plano.

## 3. Territórios

- Cidade e UF por licenciado. Desde a 126: **vários municípios de uma vez** (separados por `;` ou quebra de linha) ou a **UF inteira** ("Todo o estado"), que sobrepõe todas as cidades daquela UF. A comparação ignora acentos, maiúsculas e espaços ("Cuiabá" = "cuiaba").
- **Conflito:** duas licenças **ativas** na mesma cidade e UF (ou uma delas com a UF inteira). Com a opção padrão o sistema **avisa** (ao incluir a cidade, ao ativar o licenciado, na aba Territórios, no detalhe do licenciado e no selo do botão), mas **não bloqueia**: a exclusividade depende do contrato (P-22). Um licenciado em prospecção na mesma cidade gera aviso "vale quando este licenciado for ativado".
- Remover uma cidade a marca como removida (fica no histórico).

## 4. Isolamento comercial e indicadores

- **Um licenciado não vê dados de outro nem da SAL:** cada um tem a sua empresa, e todo módulo novo filtra por empresa (provado em `test/isolamento.test.js` e em `test/licenciamento.test.js`).
- **O licenciamento é exclusivo da matriz:** qualquer usuário de outra empresa recebe 403, mesmo sendo administrador. O Lion consulta só os contadores da matriz.
- **Módulos do plano:** `moduleAllowed(empresa, módulo)` diz se o módulo está no plano da empresa. A matriz e as empresas que não são de licenciado têm tudo. Licenciado suspenso, encerrado ou sem plano não tem nenhum. O bloqueio nas rotas existe desde a 126 como opção global **desligada** ("Regras do plano (126)").
- **Indicadores** (aba 📈, somente leitura; o bloqueio é opção da 126): por licenciado ativo ou suspenso, usuários ativos, carros em operação (sem vendidos e inativos) e unidades ativas na empresa dele × limites do plano, com "no limite" e "acima do limite". Contadores gerais: ativos, prospecção, suspensos, encerrados, planos, conflitos, acima do limite e contratos vencidos. **Nada é bloqueado automaticamente.**

## 5. Royalties

**Nenhuma cobrança é gerada**: nenhuma conta a receber, fatura ou lançamento, porque operação financeira é humana. Na aba Planos há só o relatório **"O que seria devido"**: para cada licenciado ativo, a mensalidade do plano (se definida) e o royalty (texto). O royalty em % **não é calculado**, porque a base (sobre o quê) depende do contrato. Sem valores definidos, o total aparece como "definir (P-22)".

### Relatório mensal do que seria devido (119)

Logo abaixo, **📅 Por mês** (`src/licenciamento-royalties.js`, migração `119_lic_royalty_bases`): escolha o mês e veja, por licenciado ativo, a **mensalidade** do plano, a **taxa de adesão** (só no mês do início do contrato) e o **royalty = % do plano × base do mês**. A base do mês (ex.: o faturamento que o licenciado declarou, conforme a base escrita no plano) é **informada pela equipe** na própria tabela (`licenciamento.gerenciar`; auditado `licenciamento.royalty_base`); o sistema não estima base nenhuma. Sem percentual aparece "definir (P-22)"; sem base, "informe a base do mês". "Total calculável" soma só o que tem valor, e a linha fica marcada "incompleto". **⬇️ CSV** para conferência (auditado `licenciamento.royalties_csv`). Continua **sem gerar cobrança** nem lançamento. Testes: `test/com-fin-portais-royalties.test.js`.

## Regras do plano (126) — opções configuráveis, desligadas por padrão

Código `src/licenciamento-regras.js` (migração `126_lic_regras`: coluna `lic_plans.limit_mode` e tabela `lic_limit_exceptions`), aba **🛡️ Regras** no 🤝 Licenciados, testes `test/lic-regras.test.js` e `test/lic-regras-servidor.test.js`. O modelo comercial é decisão do dono (**P-22**): nenhuma regra vem ligada e nenhum valor é sugerido. **Sem mexer nas opções, tudo funciona exatamente como antes.**

O portão (`guardaLicenciado`) roda dentro de `auth()` (`src/server.js`). Para a **empresa principal (1)** e para empresas que não são de licenciado ele sai na primeira linha; erro interno do portão nunca recusa o pedido (só registra no log).

### 1. Limites do plano (usuários, carros, unidades)

- **Por plano**, campo "Ao passar do limite": **Só avisar** (padrão) ou **Bloquear novos cadastros**. Fica no formulário do plano e em `PUT /planos/:id/limite-modo`.
- Vale para a **equipe da empresa licenciada** nas rotas de criação: `POST /api/users`, `POST /api/frota/veiculos`, `POST /api/frota/importar` (recusada quando já está no limite) e `POST /api/empresas/unidades`. Limite vazio no plano = sem limite.
- **Só avisar:** o cadastro segue; a resposta leva o cabeçalho `X-Licenciamento-Aviso` (a tela mostra o aviso) e fica no audit da matriz (`licenciamento.limite_aviso`).
- **Bloquear:** 403 `LIMITE_DO_PLANO` com "Limite do plano atingido: X de Y …; peça à SAL a troca de plano ou uma exceção" (audit `licenciamento.limite_bloqueado`).
- **Exceção:** o **administrador da SAL** (matriz, papel administrador ou superadmin, com "Licenciamento: gerenciar") libera N cadastros a mais de um recurso, com **motivo obrigatório** e validade opcional. Revogar também exige motivo. Fica no histórico do licenciado e no audit (`licenciamento.excecao_limite`, `licenciamento.excecao_revogada`). Limite efetivo = plano + exceções vigentes.
- **Desde a 127** o mesmo limite vale também fora das rotas de criação (`limiteDoPlano`, `limiteUnitario`, `mensagemLimiteLote` e `auditLimiteLote` em `src/licenciamento-regras.js`; testes `test/lic-limites-lote.test.js`):
  - **Reativar um usuário inativo** (`PATCH /api/users/:id` com `active: true`): no limite, "bloquear" recusa com 403 `LIMITE_DO_PLANO` antes de gravar qualquer campo do pedido; "só avisar" reativa com o cabeçalho de aviso. Conta a empresa do usuário reativado.
  - **Planilha da frota** (`POST /api/frota/importar`): cada carro que passa a operar (novo, ou vendido/inativo que volta a operar) é contado **linha a linha**. "Bloquear": cadastra só o que cabe; o resto fica de fora (a placa aparece em "Placas não reconhecidas" com "(limite do plano)"; carro vendido que voltaria a operar fica como estava) e o resultado diz quantos ficaram de fora. "Só avisar": cadastra tudo e avisa. A simulação mostra o mesmo texto, sem audit. Quando já está no limite, o portão da 126 continua recusando a importação inteira no modo "bloquear".
  - **Migração de dados** (`/api/migracao`, lote de veículos): na simulação e na importação, a linha que passa do limite é **recusada** ("limite do plano: N carros") no modo "bloquear" ou entra **com aviso** no "só avisar"; o resumo do lote leva o texto (`summary.limite_plano`).
  - Exceções vigentes contam (limite efetivo = plano + exceções). Audit na matriz: `licenciamento.limite_bloqueado` / `licenciamento.limite_aviso` com `lote: true`. Empresa principal, empresas que não são de licenciado e plano sem limite do recurso: nada muda.

### 2. Exclusividade territorial

- Opção da matriz **"Sobreposição de território com licenciado ativo"**: **Só avisar** (padrão, como antes) ou **Bloquear**.
- **Bloquear:** incluir cidade (ou a UF inteira) que sobrepõe o território de outro licenciado **ativo** é recusado (409 `TERRITORIO_EXCLUSIVO`, nada do pedido é gravado, audit `licenciamento.territorio_bloqueado`), e **ativar** um licenciado cujo território sobrepõe o de um ativo também é recusado.
- **Relatório de sobreposições** (aba 🛡️ Regras, `GET /sobreposicoes`, `GET /sobreposicoes.csv` auditado): cada par de licenciados não encerrados com área em comum; **conflito** (os dois ativos) ou **potencial** (um em prospecção ou suspenso).

### 3. Módulos fora do plano

- Opção **global** da matriz, **desligada**: "Bloquear os módulos fora do plano para a equipe dos licenciados".
- Ligada, quem é da empresa licenciada recebe 403 `MODULO_FORA_DO_PLANO` ("O módulo … não está no plano do seu licenciamento") nas rotas dos módulos que o plano não inclui (`moduleAllowed`). Mapa rota → módulo em `ROTAS_MODULO` (ex.: `/api/rh` → RH, `/api/financeiro`, `/api/cobranca`, `/api/pagamentos` → Financeiro, `/api/lion/reservations`, `/api/rent` → Comercial). Em "Empresas do grupo e unidades" só as alterações são barradas (as outras telas leem as unidades).
- **Nunca** afeta a empresa principal, as empresas que não são de licenciado, a equipe da matriz trabalhando na empresa do licenciado (empresa de origem = 1) nem o atendimento (que já é só da empresa principal, 111). Rotas gerais (login, `/api/me`, e-mail, avisos) nunca são barradas.
- `GET /meu-plano` (qualquer usuário logado): diz se a empresa ativa é de licenciado, os módulos do plano, se o bloqueio está ligado (`bloqueio_modulos`), se a tela deve esconder os módulos (`esconder_modulos`: opção ligada **e** pessoa da equipe do licenciado, a mesma regra do portão) e o uso × limite.
- **Tela (127):** com `esconder_modulos`, o painel de módulos (`public/menu-modulos.js`, computador e celular) esconde os cartões dos módulos fora do plano (Comercial, Clientes, Solicitações, Frota, Licitações, Financeiro, Faturamento, Compras, RH, Jurídico, Contabilidade, Fiscal, Orçamento e BI, Compliance, Integrações, Qualidade, Tarefas, conforme o mapa `PLANO_BTN`, com as mesmas chaves de `ROTAS_MODULO`). O plano é lido uma vez, depois do login. Opção desligada, empresa principal ou equipe da matriz: nada muda.
- **Abas internas (128):** com o mesmo `meu-plano` (sem chamada nova), somem também as abas que usam rota de **outro** módulo do plano (mapa `ABAS_PLANO` em `public/menu-modulos.js`, conferido com `moduloDaRota` em `test/lic-abas-plano.test.js`): na 🚗 Frota, 🔧 Ordens de serviço (Manutenção), 🛡️ Sinistros e seguros (Sinistros), ⛽ Combustível e pedágio e 🚚 Entregas e retiradas (Logística); no 🦁 Comercial, 📄 Contratos (Contratos) e 💡 Precificação; no 💰 Financeiro, 🏦 Contas e caixa, 🔄 Conciliação, 📈 Fluxo de caixa, 🏷️ Categorias, 🎯 Cenários, 🤖 Regras de conciliação, ✂️ Rateio e 💳 Cartões corporativos (Caixa, `/api/caixa` e `/api/financas`). Abas do mesmo módulo do cartão (ex.: 🆘 Assistência 24h na Frota, 🗓️ Locações no Comercial) continuam. Opção desligada, empresa principal ou equipe da matriz: nada muda.
- **Atalhos do atendimento (128):** na mesma situação (`esconder_modulos`) e com `/api/me` dizendo `atendimento: false`, os cartões 👥 Equipe, ➕ Nova e 📣 Disparos e, nas opções do celular, Conversas fechadas, Web, Nova conversa e Robô somem (o servidor já os recusa desde a 111). Correção junto: o `public/empresa-ativa.js` carrega depois do `app.js` e, quando o `/api/me` voltava antes, a tela "sem atendimento" da 111 não era aplicada (a lista de conversas ficava); agora é aplicada também nesse caso, e com o painel de módulos o aviso vai para o topo do painel em vez de apagar os cartões.

## Permissões

| Permissão | O que libera |
|---|---|
| `licenciamento.ver` | Ver licenciados (com o responsável), planos, territórios, indicadores, o relatório e os documentos |
| `licenciamento.gerenciar` | Cadastrar e alterar licenciados, planos, territórios, situação e documentos |

As duas estão em `HUMAN_ONLY` e valem **só na matriz** (empresa 1) ou para o superadministrador. Ficam em Ajustes › Usuários (colunas "Licenciamento"). Toda mudança e toda abertura de documento passam por `audit()`, sem dados pessoais.

## Rotas (`/api/licenciamento`)

`GET /meta`, `GET /resumo`, `GET /indicadores`, `GET /royalties`, `GET /devido?mes=AAAA-MM`, `GET /devido.csv?mes=`, `PUT /devido/:id/base` (`{ mes, base, note }`; base vazia limpa) · `GET|POST /planos`, `PUT /planos/:id`, `POST /planos/:id/arquivar` · `GET|POST /licenciados`, `GET|PUT /licenciados/:id`, `POST /licenciados/:id/situacao`, `POST /licenciados/:id/territorios`, `POST /licenciados/:id/documentos` (multipart, campo `file`) · `GET /territorios`, `POST /territorios/:id/remover` · `POST /documentos/:id/arquivar`, `GET /documentos/:id/arquivo` · 126: `GET /meu-plano`, `GET|PUT /opcoes` (`{ territorio_modo, bloquear_modulos }`), `PUT /planos/:id/limite-modo` (`{ limit_mode }`), `GET /limites`, `GET|POST /excecoes` (`{ licensee_id, resource, extra, valid_until, reason }`), `POST /excecoes/:id/revogar` (`{ reason }`), `GET /sobreposicoes`, `GET /sobreposicoes.csv`. `POST /licenciados/:id/territorios` aceita `{ cidade: "A; B", uf }` ou `{ todo_estado: true, uf }`.

## O que falta

- **Modelo comercial (P-22):** planos reais, valores, royalties e a base de cálculo, território e exclusividade, contrato padrão. Dono e jurídico.
- **WhatsApp do licenciado:** o login já existe (migração 111), mas sem atendimento: falta decidir se cada licenciado terá número próprio (outra conexão por empresa e `company_id` nas conversas de `src/db.js`).
- **Ligar as regras da 126** (limite por plano, exclusividade, módulos): decisão do dono no P-22; o sistema já está pronto e desligado.
- Abas internas fora do plano: resolvido na 128 para as abas listadas acima. Aba nova que use rota de outro módulo precisa entrar em `ABAS_PLANO` (o teste confere só as que estão no mapa); fora dele o servidor continua recusando ao abrir (`MODULO_FORA_DO_PLANO`).
- **Marketplace** (vitrine pública de licenciados/franquias): fora do escopo desta missão.
- Cartão no Painel do gestor e aviso de contrato de licenciado vencendo.
