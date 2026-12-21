# 🔌 Central de integrações (Missão M23)

Botão **🔌 Integrações** na barra lateral. Aparece só para o **administrador** e para quem recebeu **"Integrações: gerenciar"** em Ajustes › Usuários. Essa permissão é só de pessoas: o Lion e as automações nunca a recebem.

A tela tem duas abas:
- **Integrações:** a lista, com o status, a última atividade, a pendência e as credenciais.
- **Logs:** os eventos de sucesso e erro, com filtro.

Código:
- `src/integracoes.js`: catálogo, detectores de status, cofre e rotas `/api/integracoes`.
- `src/core/integracoes-log.js`: `logIntegration()`, a função leve que os módulos chamam.
- `src/integracoes-testar.js`: o botão **🔄 Testar conexão agora** (seção 4-A).
- `public/integracoes.js`: as telas.

Situação de cada integração e o que falta, em linguagem simples: `docs/INTEGRACOES-E-DEPENDENCIAS.md`.

Migração **060_integracoes**. Testes em `test/integracoes.test.js` e `test/integracoes-testar.test.js`.

## 1. Status: de onde vem

A central **não faz nenhuma chamada externa** para montar a tela (o único momento em que ela fala com um serviço de fora é quando a pessoa clica em **🔄 Testar conexão agora**, seção 4-A). Cada integração tem um detector que lê só o que o sistema já sabe. Nada é simulado.

Situações:
- **Ativa:** funcionando.
- **Inativa:** desligada, não usada ou ainda sem uso.
- **Pendente:** falta configurar algo aqui no sistema.
- **Bloqueada:** depende de algo de fora, como contratação, conta ou convênio (pendência P-xx de `sal/PENDENCIAS.md`).

A situação fica **vermelha ("com erro")** em dois casos: houve erro registrado no log nas últimas 24 h, ou o detector achou um problema conhecido (por exemplo, o último backup falhou).

| Integração | Como o status é obtido | Onde se configura |
|---|---|---|
| WhatsApp (conexão por QR Code) | Estado ao vivo da conexão, que o servidor informa (`setProbe('whatsapp')` em `src/server.js`). Última atividade: última conversa do WhatsApp. Sem o servidor (testes, scripts), mostra "estado ao vivo indisponível" e **nunca** "conectado". Fica inativa quando o canal oficial está ligado. | Ajustes › WhatsApp |
| WhatsApp oficial (Meta, 360dialog, Telnyx) — **P-09** | `wa_provider` e o estado do canal (`canalStatus()`, informado pelo servidor). Desligado: **bloqueada — aguardando P-09**, com quantas credenciais já estão cadastradas. Desde a 116 os segredos ficam neste cofre (seção 2-A); números e endereço público continuam em `src/core/segredos.js`. | Ajustes › Canal oficial |
| API do Claude | Existe chave no painel ou no servidor (`aiEnabled()`). O valor nunca aparece. | Ajustes › IA e geral |
| Dropbox: backup do banco e dos arquivos | Conexão do backup (`dropbox_refresh_token`), resultado do último backup do banco (`last_backup`) e dos arquivos (`last_files_backup`). | Ajustes › Backup |
| Dropbox: pastas da empresa | Conexão separada das pastas de clientes e fornecedores (`portal_dbx_refresh_token`). Sem ela, o portal usa a pasta do app do backup. | Solicitações › ⚙️ Ajustes |
| Dropbox: relatório de saúde do WhatsApp | Depende da conexão do backup. O envio de hora em hora registra no log os erros sempre e o sucesso no máximo 1 vez por dia. | Ajustes › Backup |
| E-mail de saída (SMTP) — **P-10** | `mailConfigured()`. Sem configuração: **pendente — aguardando P-10**. Última atividade: último código de acesso enviado por e-mail. | Solicitações › ⚙️ Ajustes › E-mail para os códigos de acesso |
| Avaliação no Google | Ligada, com link, e convites dos últimos 30 dias. | Ajustes › Setores e robô |
| Chat do site | `webchat_enabled` e a última visita. | Ajustes › Chat do site |
| Site: Minha conta e formulários | Último login e última solicitação do site **da empresa**. | Solicitações |
| Acesso do Claude ao sistema (MCP) | Existe chave (só a impressão digital fica guardada) e as chamadas recusadas nas últimas 24 h (`mcp_audit`). | Ajustes › Canal oficial › Chaves do Claude (MCP) |
| Notificações (Web Push) | Chaves VAPID e quantos aparelhos estão inscritos. | 🔔 Avisos de cada pessoa |
| Importação de extratos (OFX/CSV) | `fin_statement_imports` da empresa. | 💰 Financeiro › Caixa |
| Importação de combustível e pedágio | `fleet_cost_imports` da empresa. | Frota |
| Outras importações de planilhas | Histórico de auditoria da empresa: cadastros do sistema de locação, frota, ponto, plano de contas e orçamento. | Em cada módulo |
| Gateway de pagamento — Asaas — **P-05** | Chave de API e token do webhook no cofre (077, `src/pagamentos`). Sem chave: **bloqueada — aguardando P-05**; chave sem token: pendente; as duas: ativa (sandbox ou produção). "Demo" do checkout aparece como inativa. Passo a passo: docs/PAGAMENTOS.md | Faturamento › fatura › 💳 Cobrança |
| PNCP — Portal Nacional de Contratações Públicas (106) | Consultas reais registradas pelo módulo de Licitações (`src/licitacoes/pncp.js`, chave `pncp` no log), **por empresa**. Sem consulta ainda: **inativa** (API pública, sem credencial; só consulta quando alguém clica em Buscar). Última consulta ok: ativa. Última consulta com falha: ativa com aviso. Mostra quantas licitações vieram do portal. | 🏛️ Licitações › Buscar no PNCP |
| Rastreamento — **P-06**, Clicksign — **P-07**, NFS-e — **P-11**, SENATRAN/DETRAN — **P-12**, Plataformas de reserva | Sempre **bloqueadas** (integrações da M24, que ainda não existem). As plataformas de reserva não têm pendência numerada: falta o dono decidir quais. | — |

As integrações **da instalação** (WhatsApp, Dropbox, API do Claude, e-mail, avaliação no Google, chat do site, MCP e Web Push) usam ajustes globais e pertencem à **empresa 1**. Nas outras empresas, aparecem como inativas, com a explicação "da instalação principal". Portal, importações, gateway e as integrações da M24 são **por empresa**.

A última situação vista de cada integração fica guardada em `integrations`, por empresa. Quando ela muda, entra uma linha no log ("Situação mudou: pendente → ativa"). Cada integração tem também uma **observação** livre, salva com auditoria.

## 2. Cofre de credenciais

- Guarda as credenciais das integrações que declaram campos:
  - gateway: chave de API e segredo do webhook;
  - rastreamento: token;
  - Clicksign: token de acesso;
  - NFS-e: senha do certificado A1;
  - SENATRAN/DETRAN: credencial;
  - plataformas de reserva: chave de API.

  As integrações antigas (chave do Claude, senha do SMTP, segredos do canal oficial) também ficam aqui desde a 116, mas continuam sendo trocadas na tela delas (seção 2-A).
- **Cifra AES-256-GCM** com a chave dos documentos (`src/crm/documents.js`), amarrada a **empresa + integração + campo**. Um valor cifrado copiado para outra empresa não abre (há teste).
- **O valor nunca volta pela API**, nem em parte. A tela mostra só:
  - "Configurada em DD/MM/AAAA por Fulano";
  - a versão;
  - os **4 últimos caracteres**, e só quando o valor tem 12 caracteres ou mais.

  O campo de digitação é do tipo senha e é limpo ao enviar.
- **Gravar de novo = rotacionar:** substitui o valor e soma 1 à versão. **Revogar** descarta o valor cifrado, mas a linha fica, com quem revogou e quando. Nada é apagado.
- Toda gravação, rotação ou revogação vai para o **registro de auditoria**:
  - `integracoes.credencial_gravada`, `integracoes.credencial_rotacionada` ou `integracoes.credencial_revogada`;
  - o detalhe tem só o campo e a versão, nunca o valor;
  - também entra uma linha no log da integração.
- **Guardar a credencial não liga nada:** a integração continua bloqueada até a pendência ser resolvida e o código da M24 ser escrito.
- O valor em claro só sai por `readCredential(empresa, integração, campo, { type: 'system' })`, para os módulos do servidor que forem usar a credencial no futuro. **Não existe rota que chame essa função.** O Lion, as pessoas e qualquer outro ator são recusados.
- Nunca cole credenciais no chat nem no repositório. A tela é o único caminho.

## 2-A. Cofre das integrações antigas (migração 116)

A chave da API do Claude, a senha do SMTP (e-mail dos códigos de acesso) e os **segredos** do canal oficial
(`TELNYX_API_KEY`, `TELNYX_PUBLIC_KEY`, `TELNYX_WABA_ID`, `WA_META_*`, `WA_D360_*`) ficam no mesmo cofre, na empresa 1
(`src/core/cofre-instalacao.js`). O número do WhatsApp e o endereço público não são segredos e continuam onde estavam.

- **Migração 116_cofre_integracoes_antigas:** copia para o cofre o valor que estava gravado. Não apaga o lugar antigo,
  não para o servidor se algo falhar (aquela credencial fica no lugar antigo) e registra na auditoria só
  `integracoes.credencial_migrada` com o campo, nunca o valor. Variáveis de ambiente do servidor não são copiadas nem
  alteradas.
- **Leitura com reserva:** valor no cofre → usa o cofre. Apagado no cofre → fica apagado (não volta para o valor
  antigo). Sem linha no cofre, ou valor que não decifra (por exemplo, banco restaurado em outro servidor sem a chave
  dos documentos) → lê o lugar antigo, como antes.
- **Prioridade das variáveis de ambiente, igual a antes:** canal oficial — a variável vence o painel; Claude — o
  painel vence `ANTHROPIC_API_KEY`, e a variável vale quando não há chave no painel.
- **Trocar ou apagar continua na tela de sempre** (Ajustes › IA e geral; Solicitações › ⚙️ Ajustes › E-mail; Ajustes ›
  Canal oficial). A tela grava no cofre (nova versão, auditoria e log sem o valor) e limpa o ajuste antigo — a chave
  do Claude deixa de ficar em texto puro nos ajustes. Na Central, essas credenciais aparecem só como "Configurada /
  Não configurada", de onde vêm (cofre, local antigo ou servidor) e a data da troca, sem os 4 últimos caracteres; os
  botões de gravar e revogar da Central respondem `CONFIGURE_NA_TELA`.
- **Chave dos documentos:** os segredos do canal oficial passaram a usar a chave dos documentos (antes, a chave de
  `src/core/segredos.js`). Guarde `DOCS_ENCRYPTION_KEY`/`data/docs.key` junto com as chaves de recuperação (P-14).
- Testes: `test/seguranca-cofre-antigas.test.js`.

## 3. Logs

`integration_logs` guarda, por empresa: a integração, sucesso ou erro, uma mensagem curta, a origem (sistema, pessoa ou verificação) e a data. Nada é apagado.

A aba **Logs** filtra por integração, resultado (só erros ou só sucessos) e período (24 h, 7, 30 ou 90 dias, 1 ano). Mostra até 500 eventos.

Para registrar a partir de um módulo:

```js
import { logIntegration } from './core/integracoes-log.js';
logIntegration(companyId, 'dropbox_backup', ok, 'mensagem curta sem dados pessoais');
```

- **Nunca lança erro** e nunca muda o fluxo de quem chama (tudo fica em `try/catch`).
- **Mascara segredos:** trechos como `token=…` e sequências de 24 caracteres ou mais viram "…". Mesmo assim, não passe tokens nem dados de clientes.
- **Evita repetição:** se o último evento da mesma integração tiver o mesmo resultado e a mesma mensagem há menos de 60 s, não grava de novo. O prazo muda com `{ dedupe: segundos }`.

Pontos que já registram:
- backup do banco no Dropbox (`src/backup.js`);
- backup dos arquivos (`src/backup-arquivos.js`);
- conexão e queda do WhatsApp (`src/whatsapp.js`). O reinício normal 515 não conta como erro;
- envio de e-mail (`src/core/mailer.js`), sem o destinatário;
- relatório de saúde no Dropbox (`src/server.js`).

## 4. Painel e selo do botão

- **Painel:** o cartão "Integrações com erro nas últimas 24 h" aparece depois do primeiro evento registrado na empresa. Ele mostra quais integrações tiveram erro e quantas estão ativas, pendentes e bloqueadas.
- **Selo do botão 🔌:** mostra o mesmo número de integrações com erro.

## 4-A. Botão "🔄 Testar conexão agora"

Fica no detalhe de cada integração (clique na linha). Só o **administrador** ou quem tem **"Integrações: gerenciar"** (permissão só de pessoas: o Lion nunca testa). O resultado aparece ao lado do botão: **✅ Funcionando** ou **❌ Falhou**, o tempo em milissegundos e a mensagem.

Todo teste é **somente leitura, sem efeito colateral e sem custo**: nada é enviado, criado, cobrado nem alterado.

| Integração | O que o teste faz |
|---|---|
| WhatsApp (QR Code) | Lê o estado atual da conexão na memória do servidor. |
| WhatsApp oficial | Lê o estado do canal (a última verificação guardada); não chama a Meta. Sem canal ligado: "aguardando P-09". |
| Dropbox: backup e relatório de saúde | Pergunta ao Dropbox quem é a conta conectada (`users/get_current_account`), com o token já guardado. O e-mail e o nome da conta não aparecem. |
| E-mail de saída (SMTP) | Conecta e faz login no servidor (`verify`), **sem enviar e-mail**. Sem configuração: "aguardando P-10". |
| E-mail de cada pessoa | Só o estado da última sincronização gravado no banco. Nenhuma caixa é aberta. |
| API do Claude | **Não chama a API** (cada chamada custa). Diz se a chave está configurada e o último resultado registrado no log, se houver. |
| Asaas | Consulta só de leitura `GET /v3/finance/balance` ("Recuperar saldo da conta", docs.asaas.com) no ambiente escolhido. O saldo **não** aparece na tela nem no log. Sem chave: "aguardando P-05". |
| Futuras (M24) e as que não têm conexão externa | Botão desabilitado, com o motivo escrito ao lado. |

Regras:
- Prazo de **10 segundos** por teste; passou disso, vira ❌ "tempo esgotado". Erro nunca derruba o servidor.
- **1 teste por integração a cada 30 segundos** (por empresa). Antes disso a resposta é "Aguarde N s".
- O resultado entra nos **Logs** (origem "teste") e na **auditoria** (`integracoes.teste_conexao`, com ok e tempo), sem senhas nem tokens.
- As integrações da instalação (WhatsApp, Dropbox, Claude, SMTP) só são testadas na empresa 1.

## 5. API

Todas as rotas exigem "Integrações: gerenciar" e usam a empresa do login:

| Método e rota | O que faz |
|---|---|
| `GET /api/integracoes` | Lista com status e resumo |
| `GET /api/integracoes/resumo` | Contagens (ativas, pendentes, bloqueadas, com erro em 24 h) |
| `GET /api/integracoes/meta` | Situações, categorias, pendências e nomes |
| `GET /api/integracoes/logs?key=&ok=0\|1&days=` | Logs com filtro |
| `GET /api/integracoes/:key` | Detalhe com credenciais (só o estado) e os últimos eventos |
| `PUT /api/integracoes/:key/observacao` | `{ notes }` |
| `PUT /api/integracoes/:key/credenciais/:campo` | `{ value }`: grava ou rotaciona. A resposta traz só o estado |
| `POST /api/integracoes/:key/credenciais/:campo/revogar` | Revoga |
| `POST /api/integracoes/:key/testar` | Teste ao vivo, só leitura: `{ key, ok, ms, message, at }`. 409 se a integração não tem teste; 429 se testou há menos de 30 s |

## 5.1 Webhooks de saída

A integração `webhooks_saida` aparece na lista com os destinos ligados e um aviso quando alguma entrega desistiu nas últimas 24 h. As falhas de entrega vão para os logs desta central, sem segredos. O cadastro fica em Ajustes › 🔗 Webhooks de saída e o catálogo de eventos em docs/WEBHOOKS.md.

## 6. O que ficou de fora

- ~~Mover as credenciais antigas para o cofre~~ — feito na 116 (seção 2-A). O ajuste antigo só é limpo quando a pessoa troca a credencial na tela; até lá fica como reserva.
- **Teste das pastas da empresa no Dropbox** (`dropbox_pastas`): o botão fica desabilitado; use o teste do Dropbox do backup. As pastas são conferidas ao abrir uma pasta em Solicitações.
- **As integrações da M24 em si** continuam bloqueadas pelas pendências P-05, P-06, P-07, P-09, P-10, P-11 e P-12.

## Aparência e avisos (frente 136)
- Tela no padrão visual da SAL (docs/UX-PADRAO.md e public/css/pessoas.css): indicadores em cartões, filtros em
  linha, tabelas com cabeçalho e linhas alternadas (rolam dentro da própria caixa no celular), etiquetas de situação
  com as cores do padrão (legíveis no modo escuro) e alvos de toque de pelo menos 40 px no celular.
- Confirmações, motivos e justificativas usam a janela padrão do sistema (dsConfirm/dsPrompt) e os avisos aparecem
  no canto da tela (dsToast); mensagens longas que precisam ser lidas abrem numa janela com "Entendi".
  Cancelar a janela não faz nada. As regras e o que cada botão faz continuam os mesmos.
