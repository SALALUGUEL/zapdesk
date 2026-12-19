# Atendimento (SAL CONNECT): SLA, distribuição, motivos e relatório

Este documento cobre o que a migração `100_atendimento_avancado` acrescentou ao atendimento do ZapDesk (WhatsApp e chat do site). O recebimento e o envio de mensagens **não mudaram**. As opções novas começam desligadas e, assim, nada muda até alguém ligá-las.

- Código: `src/atendimento-avancado.js`. Tela: `public/atendimento-avancado.js`. Testes: `test/connect-atendimento.test.js`.
- Onde fica: **Ajustes › ⏱️ SLA, filas e motivos**.
- Permissão: **"Atendimento: gerir"** (`atendimento.gerir`). O administrador já tem. Só pessoas podem ter essa permissão (HUMAN_ONLY): o Lion nunca configura nada aqui.
- O núcleo do atendimento (conversas, setores e atendimentos, em `src/db.js`) ainda não tem `company_id` e pertence à empresa 1 (veja docs/LICENCIAMENTO.md). Por isso as rotas `/api/atendimento` respondem 404 para usuários de outras empresas.

## 1. O que já existia (não foi duplicado)

| Recurso | Onde |
|---|---|
| Filas por setor, transferência, assumir e devolver | `src/server.js` (`/api/chats/:id/assign`), `src/bot.js` |
| Atendimentos com abertura, 1ª resposta, fechamento e nota | tabela `tickets` (`src/db.js`, `src/chats.js`) |
| Pesquisa de satisfação de 1 a 5 ao finalizar | `rating_enabled` e `msg_rating` em Ajustes › Setores e robô (`src/bot.js`). Vale para o WhatsApp e para o chat do site |
| Horário de atendimento, almoço e mensagem fora do horário | Ajustes › Setores e robô (iguais para todos os canais) |
| Alerta de cliente esperando e fiscalização com nota da IA | `src/server.js` (`wait_alert_minutes`), `src/supervisor.js` |
| Etiquetas na conversa | `tags` e `chat_tags`, na ficha do cliente |
| Respostas rápidas (atalho `/`) | `quick_replies`, Ajustes › Respostas rápidas |
| Relatório por atendente e setor, com CSV | Ajustes › Relatórios (`src/reports.js`) |

## 2. Prazos (SLA) por fila

Cada setor pode ter dois prazos, em **minutos corridos** (0 quer dizer sem prazo):

- **1ª resposta:** tempo até a primeira resposta de um atendente pelo painel.
- **Resolução:** tempo até finalizar.

**Quando o relógio começa:** na entrada da conversa na fila do setor, quando o cliente escolhe o setor no menu ou quando alguém transfere. O tempo que o cliente passa no menu do robô não conta. Atendimentos antigos, sem esse registro, contam desde a abertura.

**Como é conferido:** a cada minuto, só no horário de atendimento (se o horário estiver ligado):

- Cada atendimento que passar do prazo gera **um registro por tipo** (`atd_sla_events`). O mesmo prazo nunca é registrado duas vezes.
- Também gera:
  - uma nota interna na conversa;
  - um **push** para quem tem "Atendimento: gerir";
  - uma mensagem no **WhatsApp do supervisor**, se a Fiscalização estiver ligada;
  - o evento de webhook `atendimento.sla_violado`.

**Limitação:** o prazo conta tempo corrido. Uma conversa que entra às 17h50 com prazo de 30 minutos estoura à noite, e o alerta sai quando o atendimento abre no dia seguinte. Prazo em "horas úteis" não foi feito (veja a seção 8).

**Horas úteis (opção, 108):** com `horas_uteis_atendimento_sla` ligada e o expediente salvo em Ajustes › Empresas e
unidades › ⏰ Calendário de horas úteis, o prazo conta só os minutos dentro do expediente (sem fins de semana e
feriados). Desligada (padrão), minutos corridos como sempre. O relatório continua em tempo corrido. Ver `docs/HORAS-UTEIS.md`.

**Presença por empresa (108):** a lista online/ausente/offline (`GET /api/presence` e o evento `presence`) mostra só as
pessoas da empresa de quem está logado (`src/core/presenca.js`). O evento e o formato não mudaram.

## 3. Distribuição automática

Cada fila tem um modo de distribuição:

- **Desligada** (é o padrão).
- **Rodízio:** um atendente de cada vez, na ordem, começando depois do último que recebeu.
- **Menor carga:** vai para quem tem menos conversas "em atendimento". No empate, segue a ordem do rodízio.

Regras:

- Só recebe conversa quem está **ativo**, com status **🟢 online**, **com o ZapDesk aberto naquele momento** e **cadastrado no setor** (Ajustes › Usuários). O status "online" gravado não basta: com o painel fechado, a pessoa aparece como offline. Quem não tem setor atende tudo manualmente, mas não entra na distribuição.
- **Máximo por atendente** (0 quer dizer sem limite): quem já tem esse número de conversas em atendimento fica de fora.
- A distribuição acontece cerca de 1,5 s depois de a conversa entrar na fila, para o robô terminar as mensagens dele.
- A cada minuto, o sistema tenta de novo as conversas que ficaram na fila porque ninguém estava livre.
- A conversa fica "em atendimento" com o atendente escolhido. Entra uma nota interna ("Distribuição automática (rodízio): conversa entregue a Fulano") e sai o evento `atendimento.atribuido`.
- **Grupos do WhatsApp nunca são distribuídos.** Conversas já assumidas também não. A troca é feita dentro de uma transação, por isso não sobrescreve quem assumiu no mesmo instante.

## 4. Motivos de encerramento

- O gestor cadastra a lista de motivos (ex.: "Dúvida resolvida", "Reserva fechada"). Um motivo pode ser desativado e reativado, mas nunca é apagado, para o histórico continuar.
- **"Exigir motivo ao finalizar"** vem desligado. Só dá para ligar com pelo menos um motivo ativo.
- Ao clicar em **Finalizar**, se houver motivos cadastrados, abre uma janela com o motivo e uma observação opcional.
  - Se o motivo for obrigatório, o servidor recusa (400) finalizar sem motivo.
  - Se for opcional e ninguém escolher, finaliza como antes.
- O motivo fica no atendimento (`atd_ticket_info`), na nota interna "finalizou o atendimento (motivo: …)", no relatório e no evento `atendimento.finalizado`.
- Encerramentos automáticos (fim do expediente, inatividade) não passam pela tela e ficam "Sem motivo".

## 5. Respostas rápidas por setor e variáveis

- Em Ajustes › ⏱️ SLA, filas e motivos, cada resposta rápida pode ter um **setor** (vazio quer dizer todos os setores).
- O atendente vê as respostas de todos os setores, as dos setores dele e as do setor da conversa aberta.
- O administrador, quem tem "Atendimento: gerir" e quem não tem setor veem todas.
- **Variáveis** preenchidas ao escolher a resposta (pelo menu ou pelo atalho `/`):

| Variável | Vira |
|---|---|
| `{nome}` | nome do cliente |
| `{primeiro_nome}` | primeiro nome do cliente |
| `{atendente}` | nome de quem está atendendo |
| `{setor}` | setor da conversa |
| `{telefone}` | telefone do cliente (+55…) |
| `{saudacao}` | bom dia / boa tarde / boa noite (horário de Cuiabá) |

## 6. Relatório de atendimento

Em Ajustes › ⏱️ SLA, filas e motivos, escolha o período e veja:

- os totais;
- os números **por canal** (WhatsApp × Chat do site), **por atendente**, **por setor** e **por motivo**;
- os prazos estourados.

Para cada grupo, o relatório mostra:

- atendimentos abertos e finalizados;
- 1ª resposta média (desde a entrada na fila) e duração média;
- nota média da pesquisa e número de avaliações;
- % dentro do SLA de 1ª resposta e de resolução.

O botão **⬇️ Exportar CSV** gera uma planilha que abre no Excel (separador `;`). Grupos do WhatsApp ficam de fora. E-mails não são atendimentos (são caixas de e-mail, docs/EMAIL.md) e não entram nesse relatório.

## 7. Rotas (`/api/atendimento`)

| Método e rota | O que faz | Quem |
|---|---|---|
| `GET /meta` | Modos, canais, variáveis e se a pessoa pode gerir | qualquer usuário da empresa 1 |
| `GET /filas` | Regras por setor e atendentes (online ou não) | atendimento.gerir |
| `PUT /filas/:setor` | `{ sla_first_min, sla_resolve_min, dist_mode, dist_max }` (auditado) | atendimento.gerir |
| `GET /motivos` | Motivos ativos e se o motivo é obrigatório (usado ao finalizar) | qualquer usuário da empresa 1 |
| `POST /motivos`, `PUT /motivos/:id` | Criar, renomear, desativar ou reativar (auditado) | atendimento.gerir |
| `PUT /motivo-obrigatorio` | `{ obrigatorio }` (auditado) | atendimento.gerir |
| `GET /respostas` | Respostas rápidas visíveis para a pessoa | qualquer usuário da empresa 1 |
| `PUT /respostas/:id/setor` | `{ department_id }` (null = todos; auditado) | atendimento.gerir |
| `GET /relatorio?from=AAAA-MM-DD&to=AAAA-MM-DD` | Relatório em JSON | atendimento.gerir |
| `GET /relatorio.csv?from=&to=` | Relatório em CSV | atendimento.gerir |

A rota antiga `POST /api/chats/:id/close` aceita também `{ reason_id, reason_note }`.

## 8. O que ficou de fora

- **Horário de atendimento e mensagem fora do horário diferentes por canal** (WhatsApp × site): hoje são os mesmos para todos os canais (Ajustes › Setores e robô). Fazer separado exige mexer no robô, que está em produção. Fica como próxima etapa.
- **Pesquisa de satisfação ligada ou desligada por canal:** a pesquisa vale para o WhatsApp e o chat do site juntos. O relatório já separa a nota por canal.
- **SLA em horas úteis** (descontando noites e fins de semana): hoje conta em minutos corridos e só alerta no horário de atendimento.
- **Etiquetas por equipe:** as etiquetas continuam globais.
- **Canal oficial do WhatsApp (Meta), Instagram e Messenger:** dependem de conta e credenciais (P-09). As conversas do canal oficial, quando ligado, entram como "WhatsApp" no relatório.
