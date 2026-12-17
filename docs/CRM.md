# CRM — Ficha 360º e Segmentos

O CRM (📇 Clientes) é o cadastro único de clientes PF/PJ, com funil, lembretes, condutores, documentos (LION DOCS, ver `docs/LION-DOCS.md`) e LGPD. Este documento cobre duas partes: a **ficha 360º** e os **segmentos** (filtros salvos usados como público de um Disparo).

Código: `src/crm/c360.js`, `src/crm/segmentos.js`, rotas em `src/crm/routes.js`, tela em `public/crm360.js`. Migração `069_crm_360_segmentos` (só cria a tabela `crm_segments`). Testes: `test/crm-360.test.js` e `test/crm-segmentos.test.js`.

## 1. Ficha 360º

Na ficha do cliente, a seção **🔭 Visão 360º** (botão "Abrir") junta numa tela só:

- **Resumo:** origem, número de reservas e contratos, saldo em aberto (e quanto está vencido), multas e nota média do atendimento.
- **Conversas** (WhatsApp e chat do site), com link para abrir a conversa.
- **Reservas** (código, valor, situação, categoria, período), com link para o pedido.
- **Contratos** (número, valor, situação).
- **Faturas e recibos** (saldo de cada fatura = total − recibos emitidos) e **cobranças avulsas do Financeiro**. A cobrança que nasceu de uma fatura não conta duas vezes.
- **Multas** atribuídas ao cliente (pelo cadastro ou pelo CPF/CNPJ).
- **Solicitações do site**.
- **Tarefas** ligadas ao cliente (pelo CPF/CNPJ ou nome do vínculo "Cliente"), aos contratos ou às reservas dele.
- **Avaliações:** notas do atendimento (pesquisa de satisfação) e convites para avaliar no Google.
- **Linha do tempo única**, do mais novo ao mais antigo, com os eventos de todos os blocos que a pessoa pode ver (e as notas do CRM).

API: `GET /api/crm/customers/:id/360` (exige login e "CRM: ver").

### Quem vê cada bloco

Cada bloco só vem da API se a pessoa tiver a permissão do módulo. Os que faltam aparecem na tela como "Sem permissão para ver: …" e não entram na linha do tempo.

| Bloco | Permissão |
|---|---|
| Dados do cliente, notas, conversas, avaliações | `crm.ver` |
| Origem (Marketing) | `marketing.ver` ou `marketing.gerenciar` |
| Reservas | `reservas.ver` |
| Contratos | `contratos.ver` |
| Faturas, recibos e saldo | `faturamento.ver` (cobranças avulsas do Financeiro: `financeiro.ver`) |
| Multas | `frota.ver` (funcionário restrito às suas unidades só vê multas dos carros das unidades dele) |
| Solicitações do site | `solicitacoes.ver` |
| Tarefas | qualquer pessoa da equipe, com a visibilidade normal das tarefas (admin vê todas; os demais, as suas, as do seu setor e as sem setor) |

Regras:

- Tudo é filtrado pela empresa de quem pede (`company_id`). Cliente de outra empresa responde "Cliente não encontrado".
- As conversas do WhatsApp e do chat do site pertencem à empresa 1 (como no Marketing e no portal): nas demais empresas o bloco vem vazio.
- Só leitura: abrir a ficha não altera nada e não grava nada no console nem na auditoria. O Lion não usa a ficha 360º.

## 2. Segmentos

Aba **🎯 Segmentos** no CRM. Um segmento é um conjunto de filtros salvo com um nome. Ele é **recalculado na hora** sempre que é usado (contagem, lista, CSV, disparo): nada fica congelado.

### Filtros

| Filtro | Como funciona | Permissão extra |
|---|---|---|
| Tipo | PF ou PJ | — |
| Situação | Lead, Cliente ou Inativo | — |
| Cidade | sem diferenciar maiúsculas e acentos ("cuiaba" = "Cuiabá") | — |
| UF | sigla | — |
| Origem | canal registrado no Marketing (primeiro toque; a marcação manual vale mais), ou "Sem origem registrada" | `marketing.ver`/`marketing.gerenciar` |
| Campanha | campanha do Marketing | `marketing.ver`/`marketing.gerenciar` |
| Contrato ativo | contrato não cancelado cuja devolução da reserva ainda não passou (ou sem data), ou saída de locação aberta na Frota | `contratos.ver` |
| Última locação há mais de N dias | data da última locação = início da reserva confirmada ou contratada, emissão do contrato ou saída na Frota. Quem nunca alugou **não** entra | `reservas.ver` |
| Faturas em atraso | fatura emitida vencida, ou cobrança avulsa do Financeiro vencida em aberto | `faturamento.ver` |
| Categoria já alugada | categoria de reserva confirmada ou com contrato | `reservas.ver` |
| Aceita receber mensagens | autorizou marketing no cadastro **e** não respondeu SAIR **e** tem WhatsApp | — |

Clientes anonimizados (LGPD) nunca entram.

### Contagem, lista e CSV

- **Contagem prévia** enquanto os filtros são escolhidos: total, com WhatsApp, **podem receber disparo** (têm conversa no WhatsApp e não responderam SAIR), quantos responderam SAIR e quantos não autorizaram marketing.
- **Lista** (até 2.000 linhas na tela) com a situação de mensagens de cada cliente.
- **CSV** (separador `;`, com BOM para o Excel) com id, tipo, nome, fantasia, CPF/CNPJ, WhatsApp, e-mail, cidade, UF, situação, autorização de marketing, SAIR, conversa e se pode receber disparo. Exige `crm.ver` **e** `relatorios.ver`.

### Permissões e auditoria

- Ver, contar e listar: `crm.ver`. Salvar, editar, arquivar e reativar: `crm.editar`. Só pessoas (o Lion não usa).
- Filtros de outros módulos exigem a permissão daquele módulo (tabela acima), também para abrir um segmento salvo por outra pessoa.
- `audit()` em: `crm.segmento_salvo`, `crm.segmento_arquivado`, `crm.segmento_reativado`, `crm.segmento_exportado` e `crm.segmento_usado_disparo`. O detalhe guarda nome do segmento, os nomes dos filtros e a contagem — nunca dados de clientes.
- Arquivar não apaga (o segmento fica guardado e pode ser reativado). Segmento arquivado não pode ser usado em disparo e, se já estava num disparo agendado, não alcança ninguém.

API (todas sob `/api/crm`):

| Rota | O quê |
|---|---|
| `GET /segmentos/meta` | opções dos filtros (cidades, UFs, canais, campanhas, categorias) e o que a pessoa pode usar |
| `GET /segmentos?all=1` | segmentos (com `all`, inclui os arquivados) |
| `POST /segmentos/previa` | `{ filters }` → contadores e amostra (não salva) |
| `POST /segmentos` · `PUT /segmentos/:id` | salvar / editar (`{ name, description, filters, active }`) |
| `GET /segmentos/:id/clientes` | lista recalculada |
| `GET /segmentos/:id/clientes.csv` | CSV |

## 3. Segmento como público de um Disparo

Na tela **📣 Disparos**, em "Quem recebe", há a opção **"Só um segmento do CRM"**. Na lista de um segmento, o botão **📣 Usar em um disparo** abre um disparo novo já com o segmento marcado.

- O segmento **só alimenta a lista de destinatários** do fluxo atual de `src/broadcast.js`. O disparo continua sendo criado, revisado e **confirmado por um administrador**, com as mesmas travas (horário, intervalos aleatórios, lotes com pausa, limite por dia, rodapé "responda SAIR", pausa automática por falhas/recusas).
- Nada é enviado sozinho: salvar, contar, exportar ou escolher um segmento não cria disparo nem manda mensagem. A lista é montada só quando chega a hora marcada do disparo e cada envio ainda espera o WhatsApp conectado.
- Quem respondeu **SAIR** (com ou sem o 9 da frente) nunca entra, com qualquer filtro, e o motor confere de novo antes de cada envio. Números da própria equipe também ficam de fora, como em qualquer disparo.
- Como os demais públicos, só alcança quem **já tem conversa** no WhatsApp.
- Só administradores (a mesma regra dos Disparos). O segmento precisa ser da empresa do administrador e estar ativo. Ao agendar ou editar o disparo, fica na auditoria `crm.segmento_usado_disparo` com o número do disparo.
