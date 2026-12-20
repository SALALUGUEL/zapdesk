# 🦁 Lion — assistente interno da equipe (132)

O Lion também atende a equipe dentro do ZapDesk/SAL: explica telas e processos, mostra números que a pessoa pode
ver e lista o que precisa de atenção. **Ele só orienta e consulta.** Nunca aprova nem executa operações
financeiras, contratuais, fiscais, contábeis ou jurídicas.

Código: `src/lion/assistente.js` (rotas `/api/lion/assistente/*`), `src/lion/setores.js` (encaminhamento e
migração `132_lion_assistente`), `public/lion-assistente.js`, `public/css/lion.css`. Testes:
`test/lion-assistente.test.js`, `test/lion-encaminhamento.test.js`.

## Como abrir
1. **Barra de cima › 🦁 Lion** — abre na "Visão geral" (ou em "Atendimento", se há conversa aberta). O número no
   botão é a quantidade de avisos urgentes.
2. **Botão 🦁 Lion no cabeçalho de um módulo** (Frota, Financeiro, Comercial…) — o Lion recebe o **módulo** e a
   **aba** abertos (ex.: "Frota › Veículos"; aba Ordens de serviço → módulo Manutenção; aba Contratos → Contratos).

No painel aparecem a **empresa ativa**, a **pessoa** e o **módulo/aba**, com o selo "sem permissão" ou "só pessoas"
quando for o caso. Abas:
- **💬 Conversa** — sugestões rápidas do módulo (somem depois da primeira pergunta), estado "O Lion está
  pensando…" e erros claros com **Tentar de novo**. A conversa fica guardada por módulo enquanto a página estiver aberta.
- **🔔 Avisos** — contas feitas pelo sistema, só leitura (ver abaixo), com botão **Abrir** para o módulo.
- **🕘 Histórico** — as perguntas da própria pessoa. Administrador (ou "Segurança: ver") marca **Toda a atividade do
  Lion na empresa** (painel, WhatsApp, chat do site e encaminhamentos). O administrador também liga/desliga o
  assistente na empresa.

Celular: o painel ocupa a tela inteira; toques com pelo menos 40 px. Modo escuro: usa os tokens do `ds.css`.

## O que o Lion recebe (contexto por módulo)
- Só o que **a pessoa** pode ver: módulo sem permissão → o Lion não recebe nenhum dado dele e diz que é preciso pedir
  a permissão ao administrador. Unidades: o funcionário restrito vê só as contas das suas unidades.
- **Módulos só de pessoas** (permissão de leitura em `HUMAN_ONLY`: Financeiro, Faturamento, Contabilidade, Fiscal,
  Jurídico, RH, Manutenção/OS, Sinistros, Compras/estoque, Orçamento, Licitações, Compliance, Patrimônio, Governança):
  a IA **não recebe dados**, nem para quem tem a permissão; o Lion explica onde a pessoa vê na tela. Isso segue a regra
  já registrada em RESUMO-PARA-IA ("o Lion nunca vê…").
- Nos demais (Comercial, CRM, Contratos, Frota, Solicitações, Tarefas, Qualidade, Marketing) a IA recebe **só
  contagens** (ex.: `revisoes: 4`, `pedidos_aguardando_decisao: 2`), nunca nomes, documentos ou valores de clientes.
- Nada de outra empresa: tudo sai da empresa ativa (`companyOf(req.user)`).

## Avisos operacionais (só leitura)
Calculados pelo servidor com as permissões da pessoa — **não passam pela IA**:

| Aviso | Permissão |
|---|---|
| Carros com revisão vencida / chegando, documento de carro vencido, devolução atrasada, multas com prazo de indicação | frota.ver |
| Pedidos de reserva aguardando decisão, retiradas confirmadas hoje | reservas.ver |
| Documentos de cliente para conferir | docs.ver |
| Contratos vencidos sem renovação / vencendo em 15 dias | contratos.ver |
| Solicitações do site atrasadas / sem resposta | solicitacoes.ver |
| Tarefas da própria pessoa atrasadas | todos |
| Cobranças que vencem hoje / vencidas em aberto | financeiro.ver (só pessoas) |
| OS aguardando aprovação / atrasadas | manutencao.ver (só pessoas) |
| Apólices vencidas / vencendo | sinistros.ver (só pessoas) |
| Itens abaixo do estoque mínimo | estoque.ver (só pessoas) |
| Compras aguardando aprovação | compras.aprovar (só pessoas) |
| Prazos jurídicos vencidos / em 7 dias | juridico.ver (só pessoas) |

## Regra absoluta: só pessoas aprovam e executam
- O Lion **não tem ferramentas**: a IA só devolve texto. Nenhuma rota do assistente altera dados de negócio.
- Pedido para o Lion executar ("aprove", "pague", "dê baixa", "emita", "cancele", "lance", "confira", "transfira",
  "estorne", "feche o mês"…) recebe **recusa na hora, sem chamar a IA**, registrada como `bloqueado`
  (`lion.assistente.recusa` na auditoria). "Como faço para aprovar?" é pergunta e é respondida.
- As rotas exigem uma **pessoa logada**; o ator Lion não tem nenhuma permissão de `HUMAN_ONLY` (testado).

## Rastreabilidade
Cada ação fica em `lion_assist_log`: empresa, quem pediu (`user_id`; vazio no atendimento ao cliente), canal
(`painel`, `whatsapp`, `site`), tipo (`pergunta`, `recusa`, `encaminhamento`), módulo, aba, pergunta (até 500
caracteres), resposta (até 2.000), situação (`ok`, `bloqueado`, `erro`, `sem_ia`) e hora. Perguntas e recusas também
vão para a auditoria (`lion.assistente.pergunta` / `.recusa`, com módulo e situação); encaminhamentos como
`lion.encaminhou` (sem dados pessoais).

## Limites e custos
- Até 20 perguntas por pessoa a cada 5 minutos (`LIMITE_PERGUNTAS`); cada pergunta é uma chamada curta à IA
  (modelo escolhido em Ajustes › IA e geral).
- Sem a chave da IA, o painel avisa e os avisos continuam funcionando.

## Atendimento ao cliente: coleta e encaminhamento
Ver LION-COTACAO.md, seção "Assunto de outro setor".
